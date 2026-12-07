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

import { describe, expect, it } from "vitest";
// @ts-expect-error — .mjs CI script with no declaration file.
import { evaluateReviewGate } from "../scripts/review-gate.mjs";

const HEAD = "12673859abcdef0123456789abcdef0123456789";
const OLD = "00000000abcdef0123456789abcdef0123456789";

describe("evaluateReviewGate", () => {
  it("fails when there are no reviews or agent review comments", () => {
    const res = evaluateReviewGate({ headSha: HEAD, author: "dalmaer" });
    expect(res.pass).toBe(false);
    expect(res.reason).toContain("1267385");
  });

  it("passes on a trusted non-author human APPROVED review for headSha", () => {
    const res = evaluateReviewGate({
      headSha: HEAD,
      author: "dalmaer",
      reviews: [
        { user: { login: "dglazkov" }, author_association: "MEMBER", state: "APPROVED", commit_id: HEAD },
      ],
    });
    expect(res.pass).toBe(true);
    expect(res.reason).toContain("@dglazkov");
  });

  it("ignores stale human APPROVED reviews from an older commit", () => {
    const res = evaluateReviewGate({
      headSha: HEAD,
      author: "dalmaer",
      reviews: [
        { user: { login: "dglazkov" }, author_association: "MEMBER", state: "APPROVED", commit_id: OLD },
      ],
    });
    expect(res.pass).toBe(false);
  });

  it("ignores approvals and agent-review comments from untrusted external accounts", () => {
    const res = evaluateReviewGate({
      headSha: HEAD,
      author: "dalmaer",
      reviews: [
        { user: { login: "driveby" }, author_association: "NONE", state: "APPROVED", commit_id: HEAD },
      ],
      comments: [
        {
          user: { login: "driveby" },
          author_association: "CONTRIBUTOR",
          body: "<!-- agent-review: 12673859 pass -->",
          created_at: "2026-12-06T20:00:00Z",
        },
      ],
    });
    expect(res.pass).toBe(false);
  });

  it("fails when a trusted reviewer requested changes even if another approved", () => {
    const res = evaluateReviewGate({
      headSha: HEAD,
      author: "dalmaer",
      reviews: [
        { user: { login: "dglazkov" }, author_association: "MEMBER", state: "APPROVED", commit_id: HEAD },
        { user: { login: "nitagoogler" }, author_association: "COLLABORATOR", state: "CHANGES_REQUESTED", commit_id: OLD },
      ],
    });
    expect(res.pass).toBe(false);
    expect(res.reason).toContain("@nitagoogler");
  });

  it("fails when a prior approval was dismissed", () => {
    const res = evaluateReviewGate({
      headSha: HEAD,
      author: "dalmaer",
      reviews: [
        { user: { login: "dglazkov" }, author_association: "MEMBER", state: "APPROVED", commit_id: HEAD },
        { user: { login: "dglazkov" }, author_association: "MEMBER", state: "DISMISSED", commit_id: HEAD },
      ],
    });
    expect(res.pass).toBe(false);
  });

  it("passes on an explicit agent-review HTML marker for the current commit", () => {
    const res = evaluateReviewGate({
      headSha: HEAD,
      author: "dalmaer",
      comments: [
        {
          user: { login: "dalmaer" },
          author_association: "OWNER",
          body: "Looks good.\n<!-- agent-review: 12673859 pass -->",
          created_at: "2026-12-06T20:00:00Z",
        },
      ],
    });
    expect(res.pass).toBe(true);
    expect(res.reason).toContain("1267385");
  });

  it("passes on prose agent review header matching the current commit", () => {
    const res = evaluateReviewGate({
      headSha: HEAD,
      author: "dalmaer",
      comments: [
        {
          user: { login: "dalmaer" },
          author_association: "MEMBER",
          body: "Codex review of 12673859: **No findings.**",
          created_at: "2026-12-06T20:00:00Z",
        },
      ],
    });
    expect(res.pass).toBe(true);
  });

  it("ignores agent reviews for an older commit after a new push", () => {
    const res = evaluateReviewGate({
      headSha: HEAD,
      author: "dalmaer",
      comments: [
        {
          user: { login: "dalmaer" },
          author_association: "MEMBER",
          body: `Codex review of ${OLD.slice(0, 8)}: **No findings.**\n<!-- agent-review: ${OLD.slice(0, 8)} pass -->`,
          created_at: "2026-12-06T20:00:00Z",
        },
      ],
    });
    expect(res.pass).toBe(false);
  });

  it("fails when the agent review reports a blocking verdict", () => {
    const res = evaluateReviewGate({
      headSha: HEAD,
      author: "dalmaer",
      comments: [
        {
          user: { login: "dalmaer" },
          author_association: "MEMBER",
          body: "Agent review of `12673859`: Verdict: NEEDS_FIX — P1 bug in parser.",
          created_at: "2026-12-06T20:00:00Z",
        },
      ],
    });
    expect(res.pass).toBe(false);
    expect(res.reason).toContain("requested fixes");
  });

  it("uses the latest agent review when a follow-up overrides an earlier verdict", () => {
    const res = evaluateReviewGate({
      headSha: HEAD,
      author: "dalmaer",
      comments: [
        {
          user: { login: "dalmaer" },
          author_association: "MEMBER",
          body: "<!-- agent-review: 12673859 fail -->",
          created_at: "2026-12-06T20:00:00Z",
        },
        {
          user: { login: "dalmaer" },
          author_association: "MEMBER",
          body: "<!-- agent-review: 12673859 pass -->",
          created_at: "2026-12-06T20:05:00Z",
        },
      ],
    });
    expect(res.pass).toBe(true);
  });

  it("passes trusted dependency bots automatically", () => {
    expect(evaluateReviewGate({ headSha: HEAD, author: "renovate[bot]" }).pass).toBe(true);
    expect(evaluateReviewGate({ headSha: HEAD, author: "dependabot[bot]" }).pass).toBe(true);
  });

  it("trusts private org members verified via trustedLogins even when REST author_association is CONTRIBUTOR", () => {
    const res = evaluateReviewGate({
      headSha: HEAD,
      author: "dalmaer",
      comments: [
        {
          user: { login: "dalmaer" },
          author_association: "CONTRIBUTOR",
          body: "Claude review of 12673859\n<!-- agent-review: 12673859 pass -->",
          created_at: "2026-12-07T04:36:56Z",
        },
      ],
      trustedLogins: ["dalmaer"],
    });
    expect(res.pass).toBe(true);
    expect(res.reason).toContain("1267385");

    // External contributor NOT in trustedLogins still fails closed.
    const untrusted = evaluateReviewGate({
      headSha: HEAD,
      author: "dalmaer",
      comments: [
        {
          user: { login: "driveby" },
          author_association: "CONTRIBUTOR",
          body: "<!-- agent-review: 12673859 pass -->",
          created_at: "2026-12-07T04:36:56Z",
        },
      ],
      trustedLogins: ["dalmaer"],
    });
    expect(untrusted.pass).toBe(false);
  });
});
