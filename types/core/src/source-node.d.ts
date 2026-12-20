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
export declare const SOURCE_ORIGINS: readonly ["local_repo", "local_folder", "drive_folder", "github_public"];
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
export declare function isSourceOriginPrivate(origin: SourceOrigin): boolean;
/** Parsed public GitHub repository reference. */
export interface ParsedGithubRepoUrl {
    readonly owner: string;
    readonly repo: string;
    readonly ref?: string;
    readonly canonicalUrl: string;
}
/**
 * Parse and validate a public `https://github.com/<owner>/<repo>` URL
 * (optional `/tree/<ref>`), rejecting userinfo, non-HTTPS schemes, path
 * traversal, and `.git` suffixes (OS1 `4fde2983`, `c5abdf26`).
 */
export declare function parsePublicGithubRepoUrl(raw: string | null | undefined): ParsedGithubRepoUrl | null;
/**
 * Fail-closed share scrubber for `source` items (OS1 ADR 0381 Wave 1A):
 * returns `null` (drop item from `/share` snapshot) for any private origin;
 * for `github_public`, emits strictly the public allowlisted fields with zero
 * local paths.
 */
export declare function redactSourceForShare(spec: SourceNodeSpec): SourceNodeSpec | null;
/**
 * Linear-time PAX extended tar header `path=` extractor with digit scanning
 * strictly bounded to `lineEnd` (OS1 `fc8654fd` + `3371b3a1`).
 */
export declare function parsePaxPathLinear(paxPayload: string): string | null;
/**
 * Strip nested untrusted fence tags (e.g. `untrusted-repo-content`) in linear
 * time without a fixed pass cap, and optionally truncate with a guaranteed
 * balanced truncation marker (OS1 `fc8654fd` + `3371b3a1`).
 */
export declare function stripUntrustedTagsLinear(raw: string, tagName: string, maxChars?: number): string;
