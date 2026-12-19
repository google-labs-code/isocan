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
 * **Repo & Folder Source rules + Public GitHub Repo Summary guards**
 * (OS1 ADR 0381 Waves 1–2 & Slice A: `5bfd510b`, `4fde2983`..`3371b3a1`).
 *
 * Pure, dependency-free validation, share privacy allowlisting, linear PAX tar
 * header path extraction, and unbounded nested untrusted-tag stripping with
 * balanced truncation fences.
 */

/** Exhaustive origin kinds for a compact `source` item (OS1 ADR 0381). */
export const SOURCE_ORIGINS = [
  "local_repo",
  "local_folder",
  "drive_folder",
  "github_public",
] as const;

/** Union of origin kinds used to decide private vs. shareable `source` items (OS1 ADR 0381). */
export type SourceOrigin = (typeof SOURCE_ORIGINS)[number];

/** Compact metadata carried on a `source` item (zero secret/token fields). */
export interface SourceNodeSpec {
  readonly origin: SourceOrigin;
  readonly label: string;
  readonly canonicalUrl?: string;
  readonly owner?: string;
  readonly repo?: string;
  readonly ref?: string;
  readonly localPath?: string;
  readonly fileCount?: number;
  readonly totalBytes?: number;
}

/**
 * True when a `source` item originates from a private workstation repo, local
 * folder, or Google Drive folder and must be excluded fail-closed from shared
 * snapshots (OS1 ADR 0381 Wave 1A `5bfd510b`).
 */
export function isSourceOriginPrivate(origin: SourceOrigin): boolean {
  return origin !== "github_public";
}

/** Parsed public GitHub repository reference. */
export interface ParsedGithubRepoUrl {
  readonly owner: string;
  readonly repo: string;
  readonly ref?: string;
  readonly canonicalUrl: string;
}

const GITHUB_SEGMENT_RE = /^[A-Za-z0-9](?:[A-Za-z0-9._-]{0,98}[A-Za-z0-9])?$/;
const GITHUB_REF_RE = /^[A-Za-z0-9._/-]{1,128}$/;

/**
 * Parse and validate a public `https://github.com/<owner>/<repo>` URL
 * (optional `/tree/<ref>`), rejecting userinfo, non-HTTPS schemes, path
 * traversal, and `.git` suffixes (OS1 `4fde2983`, `c5abdf26`).
 */
export function parsePublicGithubRepoUrl(raw: string | null | undefined): ParsedGithubRepoUrl | null {
  if (typeof raw !== "string") return null;
  const trimmed = raw.trim();
  if (!trimmed || trimmed.length > 2048 || /[\s\p{Cc}]/u.test(trimmed)) return null;
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return null;
  }
  if (parsed.protocol !== "https:") return null;
  if (parsed.username || parsed.password) return null;
  const host = parsed.hostname.toLowerCase();
  if (host !== "github.com" && host !== "www.github.com") return null;

  const segments = parsed.pathname.split("/").filter(Boolean);
  if (segments.length < 2) return null;
  const owner = segments[0]!;
  let repo = segments[1]!;
  if (repo.endsWith(".git")) repo = repo.slice(0, -4);
  if (!GITHUB_SEGMENT_RE.test(owner) || !GITHUB_SEGMENT_RE.test(repo)) return null;
  if (owner === "." || owner === ".." || repo === "." || repo === "..") return null;

  let ref: string | undefined;
  if (segments.length >= 4 && segments[2] === "tree") {
    const candidateRef = segments.slice(3).join("/");
    if (
      !GITHUB_REF_RE.test(candidateRef) ||
      candidateRef.includes("..") ||
      candidateRef.startsWith("/") ||
      candidateRef.endsWith("/")
    ) {
      return null;
    }
    ref = candidateRef;
  }

  return {
    owner,
    repo,
    ...(ref ? { ref } : {}),
    canonicalUrl: `https://github.com/${owner}/${repo}${ref ? `/tree/${ref}` : ""}`,
  };
}

/**
 * Fail-closed share scrubber for `source` items (OS1 ADR 0381 Wave 1A):
 * returns `null` (drop item from `/share` snapshot) for any private origin;
 * for `github_public`, emits strictly the public allowlisted fields with zero
 * local paths.
 */
export function redactSourceForShare(spec: SourceNodeSpec): SourceNodeSpec | null {
  if (isSourceOriginPrivate(spec.origin)) return null;
  const parsed = spec.canonicalUrl ? parsePublicGithubRepoUrl(spec.canonicalUrl) : null;
  if (!parsed) return null;
  return {
    origin: "github_public",
    label: `${parsed.owner}/${parsed.repo}`,
    owner: parsed.owner,
    repo: parsed.repo,
    ...(parsed.ref ? { ref: parsed.ref } : {}),
    canonicalUrl: parsed.canonicalUrl,
  };
}

/**
 * Linear-time PAX extended tar header `path=` extractor with digit scanning
 * strictly bounded to `lineEnd` (OS1 `fc8654fd` + `3371b3a1`).
 */
export function parsePaxPathLinear(paxPayload: string): string | null {
  if (!paxPayload) return null;
  const len = paxPayload.length;
  let i = 0;
  let foundPath: string | null = null;
  while (i < len) {
    const lineEnd = paxPayload.indexOf("\n", i);
    const recordEnd = lineEnd === -1 ? len : lineEnd + 1;
    let p = i;
    let recordLen = 0;
    let digits = 0;
    while (p < recordEnd && digits < 8) {
      const code = paxPayload.charCodeAt(p);
      if (code < 0x30 || code > 0x39) break;
      recordLen = recordLen * 10 + (code - 0x30);
      digits++;
      p++;
    }
    if (digits === 0 || p >= recordEnd || paxPayload.charCodeAt(p) !== 0x20 || recordLen <= digits + 2) {
      break;
    }
    const nextOffset = Math.min(len, i + recordLen);
    if (nextOffset <= i) break;
    const kv = paxPayload.slice(p + 1, nextOffset).replace(/\n$/, "");
    if (kv.startsWith("path=")) {
      const candidate = kv.slice(5);
      if (candidate && !candidate.includes("\0")) {
        foundPath = candidate;
      }
    }
    i = nextOffset;
  }
  return foundPath;
}

/**
 * Strip nested untrusted fence tags (e.g. `untrusted-repo-content`) in linear
 * time without a fixed pass cap, and optionally truncate with a guaranteed
 * balanced truncation marker (OS1 `fc8654fd` + `3371b3a1`).
 */
export function stripUntrustedTagsLinear(
  raw: string,
  tagName: string,
  maxChars?: number,
): string {
  if (!raw) return "";
  const cleanTag = tagName.trim().toLowerCase();
  if (!cleanTag) return maxChars !== undefined && raw.length > maxChars ? raw.slice(0, maxChars) : raw;

  // Stack-less linear char-by-char removal of `<tagName...>` and `</tagName...>`
  // so nested smuggling like `<un<untrusted>trusted>` never reassembles.
  let out = raw;
  const openToken = `<${cleanTag}`;
  const closeToken = `</${cleanTag}`;
  for (;;) {
    const lower = out.toLowerCase();
    let changed = false;
    const parts: string[] = [];
    let i = 0;
    while (i < out.length) {
      const lt = out.indexOf("<", i);
      if (lt === -1) {
        parts.push(out.slice(i));
        break;
      }
      if (lt > i) parts.push(out.slice(i, lt));
      const isOpen = lower.startsWith(openToken, lt);
      const isClose = !isOpen && lower.startsWith(closeToken, lt);
      if (!isOpen && !isClose) {
        parts.push("<");
        i = lt + 1;
        continue;
      }
      const afterName = lt + (isOpen ? openToken.length : closeToken.length);
      const boundary = afterName < out.length ? out.charCodeAt(afterName) : 0x3e;
      const validBoundary =
        boundary === 0x3e || boundary === 0x2f || boundary === 0x20 || boundary === 0x09 || boundary === 0x0a || boundary === 0x0d;
      if (!validBoundary) {
        parts.push("<");
        i = lt + 1;
        continue;
      }
      const gt = out.indexOf(">", afterName);
      changed = true;
      if (gt === -1) {
        i = out.length;
        break;
      }
      i = gt + 1;
    }
    out = parts.join("");
    if (!changed) break;
  }

  if (maxChars !== undefined && maxChars > 0 && out.length > maxChars) {
    const suffix = "\n…[truncated]";
    const keep = Math.max(0, maxChars - suffix.length);
    return `${out.slice(0, keep)}${suffix}`;
  }
  return out;
}
