#!/usr/bin/env node
/**
 * Copyright 2026 Google LLC
 *
 * Licensed under the Apache License, Version 2.0 (the "License");
 * you may not use this file except in compliance with the License.
 * You may obtain a copy of the License at
 *
 *     http://www.apache.org/licenses/LICENSE-2.0
 *
 * Unless required by applicable law or agreed to in writing, software
 * distributed under the License is distributed on an "AS IS" BASIS,
 * WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
 * See the License for the specific language governing permissions and
 * limitations under the License.
 */

/**
 * **At least one review (human or agent) for the commit that will merge.**
 *
 * Posts the `review-gate` commit status on a PR's current `head.sha`:
 * - Passes on trusted dependency bot PRs (Renovate / Dependabot; CI-gated).
 * - Fails if any non-author reviewer's latest GitHub review is CHANGES_REQUESTED.
 * - Passes if any non-author reviewer's latest GitHub review is APPROVED.
 * - Passes if a PR comment or review records a passing agent review for the
 *   current `head.sha` (matching either `<!-- agent-review: <sha> pass -->` or
 *   `<Agent> review of <sha>` without a blocking verdict). Pushing a new commit
 *   changes `head.sha`, so old agent reviews do not cover new commits.
 *
 * Usage (in CI):
 *   node scripts/review-gate.mjs --pr <number>
 */
import { execFileSync } from "node:child_process";
import { pathToFileURL } from "node:url";

export const REVIEW_GATE_CONTEXT = "review-gate";

const TRUSTED_DEP_BOTS = new Set([
  "renovate[bot]",
  "app/renovate",
  "dependabot[bot]",
  "app/dependabot",
]);

const MARKER_RE = /<!--\s*agent-review:\s*([0-9a-f]{7,40})\s+(pass|fail)\s*-->/gi;
const PROSE_REVIEW_RE = /\b(?:codex|claude|gemini|agent|reviewer)\s+review\s+of\s+`?([0-9a-f]{7,40})`?\b/gi;
const BLOCKING_VERDICT_RE = /\bverdict:\s*(?:needs_fix|fail|block|changes_requested)\b/i;

function shaMatches(candidate, headSha) {
  const clean = candidate.toLowerCase();
  return clean.length >= 7 && headSha.toLowerCase().startsWith(clean);
}

/**
 * Check a single comment or review body for an agent review targeting `headSha`.
 * Returns `"pass"`, `"fail"`, or `null` (not an agent review for `headSha`).
 */
function classifyAgentReview(body, headSha) {
  if (typeof body !== "string" || body.length === 0) return null;

  // Explicit HTML marker takes precedence if it targets headSha.
  let markerVerdict = null;
  for (const m of body.matchAll(MARKER_RE)) {
    if (shaMatches(m[1], headSha)) {
      markerVerdict = m[2].toLowerCase();
    }
  }
  if (markerVerdict) return markerVerdict;

  // Natural-language header (e.g. "Codex review of 1fc9fa66c: **No findings.**").
  for (const m of body.matchAll(PROSE_REVIEW_RE)) {
    if (shaMatches(m[1], headSha)) {
      return BLOCKING_VERDICT_RE.test(body) ? "fail" : "pass";
    }
  }

  return null;
}

const TRUSTED_ASSOCIATIONS = new Set(["OWNER", "MEMBER", "COLLABORATOR"]);
const TRUSTED_COLLAB_PERMISSIONS = new Set(["admin", "maintain", "write"]);

function isTrustedActor(entry, trustedLogins = new Set()) {
  const assoc = (entry?.author_association || "").toUpperCase();
  if (TRUSTED_ASSOCIATIONS.has(assoc)) return true;
  const login = (entry?.user?.login || "").toLowerCase();
  return Boolean(login && trustedLogins.has(login));
}

/**
 * Pure gate evaluation.
 *
 * @param {{
 *   headSha: string,
 *   author: string,
 *   reviews?: Array<{ user?: { login?: string }, author_association?: string, state?: string, commit_id?: string, body?: string, submitted_at?: string }>,
 *   comments?: Array<{ user?: { login?: string }, author_association?: string, body?: string, created_at?: string, updated_at?: string }>,
 *   trustedLogins?: Iterable<string>,
 * }} input
 * @returns {{ pass: boolean, reason: string }}
 */
export function evaluateReviewGate({ headSha, author, reviews = [], comments = [], trustedLogins = [] }) {
  const shortSha = (headSha || "").slice(0, 7);
  const authorLower = (author || "").toLowerCase();
  const trustedSet = new Set(Array.from(trustedLogins, (l) => String(l).toLowerCase()).filter(Boolean));

  if (TRUSTED_DEP_BOTS.has(authorLower)) {
    return { pass: true, reason: `Trusted dependency bot (${author}); CI-gated` };
  }

  // Latest substantive GitHub review state per trusted non-author reviewer.
  const latestByReviewer = new Map();
  for (const review of reviews) {
    const login = review?.user?.login;
    const state = (review?.state || "").toUpperCase();
    if (!login || login.toLowerCase() === authorLower) continue;
    if (!isTrustedActor(review, trustedSet)) continue;
    if (state === "APPROVED" || state === "CHANGES_REQUESTED" || state === "DISMISSED") {
      latestByReviewer.set(login, { state, commitId: review?.commit_id || "" });
    }
  }

  for (const [login, { state }] of latestByReviewer) {
    if (state === "CHANGES_REQUESTED") {
      return { pass: false, reason: `Changes requested by @${login}` };
    }
  }
  for (const [login, { state, commitId }] of latestByReviewer) {
    if (state === "APPROVED" && (!commitId || commitId.toLowerCase() === headSha.toLowerCase())) {
      return { pass: true, reason: `Approved by @${login}` };
    }
  }

  // Agent review comments or reviews from trusted actors targeting headSha (newest wins).
  const entries = [
    ...comments
      .filter((c) => isTrustedActor(c, trustedSet))
      .map((c) => ({
        body: c?.body || "",
        at: c?.updated_at || c?.created_at || "",
      })),
    ...reviews
      .filter((r) => isTrustedActor(r, trustedSet))
      .map((r) => ({
        body: r?.body || "",
        at: r?.submitted_at || "",
      })),
  ].sort((a, b) => a.at.localeCompare(b.at));

  let agentVerdict = null;
  for (const entry of entries) {
    const v = classifyAgentReview(entry.body, headSha);
    if (v) agentVerdict = v;
  }

  if (agentVerdict === "pass") {
    return { pass: true, reason: `Agent review passed for ${shortSha}` };
  }
  if (agentVerdict === "fail") {
    return { pass: false, reason: `Agent review requested fixes for ${shortSha}` };
  }

  return {
    pass: false,
    reason: `Needs >= 1 human approval or agent review for ${shortSha}`,
  };
}

function ghJson(endpoint, { paginate = false } = {}) {
  const args = paginate ? ["api", "--paginate", "--slurp", endpoint] : ["api", endpoint];
  const out = execFileSync("gh", args, {
    encoding: "utf8",
    stdio: ["ignore", "pipe", "inherit"],
  });
  const parsed = JSON.parse(out);
  return paginate ? parsed.flat() : parsed;
}

/**
 * Resolve repo write/maintain/admin collaborators for logins whose REST
 * `author_association` is not already in `TRUSTED_ASSOCIATIONS` (for example,
 * private org members whose comments appear as `CONTRIBUTOR` under Actions'
 * `GITHUB_TOKEN`). Fails closed on any API error.
 */
function resolveTrustedCollaborators(repo, entries) {
  const candidates = new Set();
  for (const entry of entries) {
    if (isTrustedActor(entry)) continue;
    const login = entry?.user?.login;
    if (typeof login === "string" && login.length > 0) {
      candidates.add(login);
    }
  }
  const trusted = new Set();
  for (const login of candidates) {
    try {
      const perm = ghJson(`repos/${repo}/collaborators/${encodeURIComponent(login)}/permission`);
      if (TRUSTED_COLLAB_PERMISSIONS.has(String(perm?.permission || "").toLowerCase())) {
        trusted.add(login.toLowerCase());
      }
    } catch {
      // Fail closed: 403/404 or non-collaborator remains untrusted.
    }
  }
  return trusted;
}

function main() {
  const prIdx = process.argv.indexOf("--pr");
  const prNumber = prIdx >= 0 ? process.argv[prIdx + 1] : process.env.PR_NUMBER;
  const repo = process.env.GITHUB_REPOSITORY;
  if (!prNumber || !/^\d+$/.test(prNumber)) {
    throw new Error("Missing or invalid --pr <number>");
  }
  if (!repo) {
    throw new Error("Missing GITHUB_REPOSITORY");
  }

  const pr = ghJson(`repos/${repo}/pulls/${prNumber}`);
  const headSha = pr?.head?.sha;
  const author = pr?.user?.login || "";
  if (!headSha) throw new Error(`PR #${prNumber} has no head.sha`);

  const reviews = ghJson(`repos/${repo}/pulls/${prNumber}/reviews`, { paginate: true });
  const comments = ghJson(`repos/${repo}/issues/${prNumber}/comments`, { paginate: true });
  const trustedLogins = resolveTrustedCollaborators(repo, [...reviews, ...comments]);

  const verdict = evaluateReviewGate({ headSha, author, reviews, comments, trustedLogins });
  const state = verdict.pass ? "success" : "failure";
  const description = verdict.reason.slice(0, 140);

  execFileSync(
    "gh",
    [
      "api",
      "--method",
      "POST",
      `repos/${repo}/statuses/${headSha}`,
      "-f",
      `state=${state}`,
      "-f",
      `context=${REVIEW_GATE_CONTEXT}`,
      "-f",
      `description=${description}`,
    ],
    { encoding: "utf8", stdio: ["ignore", "pipe", "inherit"] },
  );

  console.log(`[review-gate] PR #${prNumber} @ ${headSha.slice(0, 7)}: ${state} — ${description}`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main();
}
