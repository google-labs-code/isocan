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

import type { Actor, CanvasContents, ContextPiece, CoreModule, Item } from "@isocan/core";

export const WORKSPACE_PROPS = {
  kind: "workspace.kind",
  url: "workspace.url",
  docId: "workspace.docId",
  syncedAt: "workspace.syncedAt",
  /** Last known Google Drive `modifiedTime` ISO timestamp (OS1 ADR 0364 D11). */
  modifiedTime: "workspace.modifiedTime",
  /** Last time freshness was checked against Drive metadata (OS1 ADR 0364 D11). */
  checkedAt: "workspace.checkedAt",
} as const;

export const WORKSPACE_IMPORT_ROUTE = "/api/m/workspace/import";
export const WORKSPACE_SYNC_ROUTE = "/api/m/workspace/sync";

export type WorkspaceKind = "docs" | "sheets" | "slides" | "drive";

export interface ParsedWorkspaceUrl {
  kind: WorkspaceKind;
  docId: string;
  url: string;
  exportUrl: string;
  mimeType: "text/markdown" | "text/csv" | "text/html";
  extension: "md" | "csv" | "html";
  /** Preserved Google Drive `resourcekey` query parameter when present. */
  resourceKey?: string;
  /** Validated `#slide=...` fragment for Google Slides when present. */
  slideAnchor?: string;
}

/** Validated live-embed and external-open URLs for Focus fullscreen (OS1 ADR 0339 Amendment F1). */
export interface WorkspaceEmbedUrls {
  readonly kind: WorkspaceKind;
  readonly docId: string;
  readonly liveEditUrl: string;
  readonly presentUrl: string | null;
  readonly openUrl: string;
}

export type WorkspaceFocusViewMode = "live" | "snapshot";

/** Ambiguous Drive lookup candidate (OS1 Release 0357 Wave 1A R1–R3). */
export interface WorkspaceDriveCandidate {
  readonly id: string;
  readonly title: string;
  readonly kind: WorkspaceKind;
  readonly url: string;
  readonly owner?: string;
  readonly modifiedTime?: string;
  readonly thumbnailUrl?: string;
}

export interface WorkspaceDriveLookupResolution {
  readonly status: "resolved" | "ambiguous" | "empty";
  readonly selected?: WorkspaceDriveCandidate;
  readonly candidates: readonly WorkspaceDriveCandidate[];
}

export interface WorkspaceImportRequest {
  canvasId: string;
  url: string;
  title?: string;
  oauthToken?: string;
  actor?: Actor;
}

export interface WorkspaceImportResponse {
  itemId: string;
  versionId: string;
  kind: WorkspaceKind;
  docId: string;
  url: string;
  syncedAt: string;
  mimeType: string;
}

export interface WorkspaceSyncRequest {
  canvasId: string;
  itemId: string;
  oauthToken?: string;
  actor?: Actor;
}

export interface WorkspaceSyncResponse {
  itemId: string;
  versionId: string;
  kind: WorkspaceKind;
  docId: string;
  url: string;
  syncedAt: string;
  mimeType: string;
}

const PATH_PATTERNS: ReadonlyArray<{
  kind: WorkspaceKind;
  regex: RegExp;
  exportPath: (id: string) => string;
  mimeType: "text/markdown" | "text/csv" | "text/html";
  extension: "md" | "csv" | "html";
}> = [
  {
    kind: "docs",
    regex: /^\/document\/(?:u\/\d+\/)?d\/([a-zA-Z0-9_-]{8,})/,
    exportPath: (id) => `https://docs.google.com/document/d/${id}/export?format=md`,
    mimeType: "text/markdown",
    extension: "md",
  },
  {
    kind: "sheets",
    regex: /^\/spreadsheets\/(?:u\/\d+\/)?d\/([a-zA-Z0-9_-]{8,})/,
    exportPath: (id) => `https://docs.google.com/spreadsheets/d/${id}/export?format=csv`,
    mimeType: "text/csv",
    extension: "csv",
  },
  {
    kind: "slides",
    regex: /^\/presentation\/(?:u\/\d+\/)?d\/([a-zA-Z0-9_-]{8,})/,
    exportPath: (id) => `https://docs.google.com/presentation/d/${id}/export?format=html`,
    mimeType: "text/html",
    extension: "html",
  },
];

/**
 * Parse a Google Docs, Sheets, Slides, or Drive file URL into its workspace kind,
 * document ID, export metadata, and optional `resourcekey` / `#slide=` anchor.
 * Enforces strict HTTPS on `docs.google.com` / `drive.google.com` with no userinfo
 * (OS1 ADR 0339 Amendment F1). Pure — shared across server, web, CLI, and tests.
 */
export function parseWorkspaceUrl(rawUrl: string): ParsedWorkspaceUrl | null {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl.trim());
  } catch {
    return null;
  }
  if (parsed.protocol !== "https:") return null;
  if (parsed.username || parsed.password) return null;

  const host = parsed.hostname.toLowerCase();
  const resourceKey = parsed.searchParams.get("resourcekey")?.trim() || undefined;
  const rawHash = parsed.hash;
  const slideAnchor = /^#slide=id\.[a-zA-Z0-9_-]{1,64}$/.test(rawHash) ? rawHash : undefined;

  if (host === "drive.google.com") {
    const match = /^\/file\/(?:u\/\d+\/)?d\/([a-zA-Z0-9_-]{8,})/.exec(parsed.pathname);
    if (match?.[1]) {
      const docId = match[1];
      return {
        kind: "drive",
        docId,
        url: parsed.href,
        exportUrl: `https://drive.google.com/uc?export=download&id=${docId}`,
        mimeType: "text/html",
        extension: "html",
        ...(resourceKey ? { resourceKey } : {}),
      };
    }
    return null;
  }

  if (host !== "docs.google.com") return null;

  for (const entry of PATH_PATTERNS) {
    const match = entry.regex.exec(parsed.pathname);
    if (match?.[1]) {
      const docId = match[1];
      return {
        kind: entry.kind,
        docId,
        url: parsed.href,
        exportUrl: entry.exportPath(docId),
        mimeType: entry.mimeType,
        extension: entry.extension,
        ...(resourceKey ? { resourceKey } : {}),
        ...(entry.kind === "slides" && slideAnchor ? { slideAnchor } : {}),
      };
    }
  }
  return null;
}

/**
 * Build strictly validated HTTPS embed/present/open URLs for live Google Workspace
 * fullscreen (OS1 ADR 0339 Amendment F1). Preserves `resourcekey` and validated
 * Slides `#slide=` anchors.
 */
export function buildWorkspaceEmbedUrls(rawUrl: string): WorkspaceEmbedUrls | null {
  const parsed = parseWorkspaceUrl(rawUrl);
  if (!parsed) return null;
  const rk = parsed.resourceKey ? `resourcekey=${encodeURIComponent(parsed.resourceKey)}` : "";
  const appendQuery = (base: string, extra: string): string => {
    const params = [rk, extra].filter(Boolean).join("&");
    return params ? `${base}?${params}` : base;
  };
  const anchor = parsed.slideAnchor ?? "";

  if (parsed.kind === "docs") {
    return {
      kind: "docs",
      docId: parsed.docId,
      liveEditUrl: appendQuery(`https://docs.google.com/document/d/${parsed.docId}/edit`, "embedded=true&rm=minimal"),
      presentUrl: null,
      openUrl: appendQuery(`https://docs.google.com/document/d/${parsed.docId}/edit`, ""),
    };
  }
  if (parsed.kind === "sheets") {
    return {
      kind: "sheets",
      docId: parsed.docId,
      liveEditUrl: appendQuery(`https://docs.google.com/spreadsheets/d/${parsed.docId}/edit`, "embedded=true&rm=minimal"),
      presentUrl: null,
      openUrl: appendQuery(`https://docs.google.com/spreadsheets/d/${parsed.docId}/edit`, ""),
    };
  }
  if (parsed.kind === "slides") {
    return {
      kind: "slides",
      docId: parsed.docId,
      liveEditUrl: `${appendQuery(`https://docs.google.com/presentation/d/${parsed.docId}/edit`, "embedded=true&rm=minimal")}${anchor}`,
      presentUrl: `${appendQuery(`https://docs.google.com/presentation/d/${parsed.docId}/embed`, "")}${anchor}`,
      openUrl: `${appendQuery(`https://docs.google.com/presentation/d/${parsed.docId}/edit`, "")}${anchor}`,
    };
  }
  return {
    kind: "drive",
    docId: parsed.docId,
    liveEditUrl: appendQuery(`https://drive.google.com/file/d/${parsed.docId}/preview`, ""),
    presentUrl: null,
    openUrl: appendQuery(`https://drive.google.com/file/d/${parsed.docId}/view`, ""),
  };
}

/** Canonical canvas embed dimensions for smart-pasted Google Workspace URLs (OS1 `67ce48df`). */
export const WORKSPACE_EMBED_CANONICAL_SIZES: Readonly<
  Record<WorkspaceKind, { readonly width: number; readonly height: number }>
> = {
  docs: { width: 560, height: 680 },
  sheets: { width: 720, height: 520 },
  slides: { width: 720, height: 480 },
  drive: { width: 520, height: 420 },
};

/**
 * Strip `resourcekey` credentials from both query and hash fragments before
 * placing a Workspace URL into plain-text Markdown cards (OS1 `67ce48df`).
 */
export function stripResourceKeyFromUrl(raw: string): string {
  const trimmed = raw.trim();
  if (!trimmed) return "";
  try {
    const parsed = new URL(trimmed);
    for (const key of [...parsed.searchParams.keys()]) {
      if (key.toLowerCase() === "resourcekey") parsed.searchParams.delete(key);
    }
    if (parsed.hash && /resourcekey=/i.test(parsed.hash)) {
      const cleanedHash = parsed.hash
        .slice(1)
        .split("&")
        .filter((seg) => !seg.toLowerCase().startsWith("resourcekey="))
        .join("&");
      parsed.hash = cleanedHash ? `#${cleanedHash}` : "";
    }
    return parsed.toString();
  } catch {
    return trimmed;
  }
}

/** Outcome of smart-pasting text onto a canvas for Google Workspace URLs (OS1 `67ce48df`). */
export type WorkspaceUrlPastePlan =
  | { readonly action: "plain_text"; readonly text: string }
  | { readonly action: "passthrough" }
  | { readonly action: "focus_existing"; readonly itemId: string; readonly notice: "Already on the canvas" }
  | {
      readonly action: "embed";
      readonly parsed: ParsedWorkspaceUrl;
      readonly width: number;
      readonly height: number;
      readonly pasteAsTextUrl: string;
    };

/**
 * Decide how a canvas paste of standalone text handles Google Docs, Slides,
 * Sheets, and Drive URLs (OS1 `67ce48df`):
 * - `plainTextEscape` (`Shift+Cmd/Ctrl+V`) bypasses smart embedding and strips `resourcekey`.
 * - If an item with the same Workspace `docId` is already on the canvas, focus it instead of duplicating.
 * - Otherwise return canonical embed sizing and a credential-stripped `pasteAsTextUrl` fallback.
 */
export function planWorkspaceUrlPaste(opts: {
  readonly rawText: string;
  readonly plainTextEscape?: boolean;
  readonly existingItems?: ReadonlyArray<{
    readonly id: string;
    readonly docId?: string | null;
    readonly url?: string | null;
  }>;
}): WorkspaceUrlPastePlan {
  const trimmed = opts.rawText.trim();
  if (!trimmed) return { action: "passthrough" };
  if (opts.plainTextEscape) {
    return { action: "plain_text", text: stripResourceKeyFromUrl(trimmed) };
  }
  if (/\s/.test(trimmed)) return { action: "passthrough" };
  const parsed = parseWorkspaceUrl(trimmed);
  if (!parsed) return { action: "passthrough" };

  for (const existing of opts.existingItems ?? []) {
    const existingId =
      existing.docId?.trim() ||
      (existing.url ? parseWorkspaceUrl(existing.url)?.docId : undefined);
    if (existingId && existingId === parsed.docId) {
      return { action: "focus_existing", itemId: existing.id, notice: "Already on the canvas" };
    }
  }

  const dims = WORKSPACE_EMBED_CANONICAL_SIZES[parsed.kind];
  return {
    action: "embed",
    parsed,
    width: dims.width,
    height: dims.height,
    pasteAsTextUrl: stripResourceKeyFromUrl(parsed.url),
  };
}

/**
 * Shared-canvas privacy gate for Workspace fullscreen (OS1 ADR 0339 Amendment F1):
 * on shared canvases, NEVER mount a live Google Workspace iframe — always force
 * `"snapshot"` mode. On personal canvases, default to `"live"` when a valid
 * Workspace URL is present.
 */
export function resolveWorkspaceFocusMode(input: {
  isSharedCanvas: boolean;
  workspaceUrl?: string | null;
  requestedMode?: WorkspaceFocusViewMode;
}): WorkspaceFocusViewMode {
  if (input.isSharedCanvas) return "snapshot";
  if (!input.workspaceUrl || !parseWorkspaceUrl(input.workspaceUrl)) return "snapshot";
  return input.requestedMode ?? "live";
}

function isValidatedGoogleThumbnailUrl(raw?: string): boolean {
  if (!raw) return false;
  try {
    const u = new URL(raw);
    if (u.protocol !== "https:" || u.username || u.password) return false;
    const h = u.hostname.toLowerCase();
    return h === "lh3.googleusercontent.com" || h.endsWith(".googleusercontent.com") || h === "drive.google.com";
  } catch {
    return false;
  }
}

function normalizeDriveName(name: string): string {
  const lower = name.trim().toLowerCase();
  const dot = lower.lastIndexOf(".");
  const stem = dot > 0 ? lower.slice(0, dot) : lower;
  return stem.replace(/\s+/g, " ");
}

/**
 * Linear-time Drive candidate ranking & ambiguity detector (OS1 Wave 1A R1–R3, `c557ade1`).
 *
 * Returns `"resolved"` when a single candidate uniquely matches or clearly leads,
 * or `"ambiguous"` with the top 2–5 candidates (with validated Google-host
 * `thumbnailUrl`s) so callers ask the user instead of guessing.
 */
export function resolveDriveCandidates(
  query: string,
  rawCandidates: readonly WorkspaceDriveCandidate[],
  maxCandidates = 5,
): WorkspaceDriveLookupResolution {
  const sanitized: WorkspaceDriveCandidate[] = rawCandidates
    .filter((c) => Boolean(parseWorkspaceUrl(c.url)))
    .map((c) => {
      const { thumbnailUrl, ...rest } = c;
      return thumbnailUrl && isValidatedGoogleThumbnailUrl(thumbnailUrl)
        ? { ...rest, thumbnailUrl }
        : rest;
    });
  if (sanitized.length === 0) {
    return { status: "empty", candidates: [] };
  }
  const needle = normalizeDriveName(query);
  // Schwartzian transform for O(N log N) deterministic ranking without quadratic regexes.
  const scored = sanitized
    .map((candidate) => {
      const norm = normalizeDriveName(candidate.title);
      const exact = needle.length > 0 && norm === needle ? 2 : needle.length > 0 && norm.includes(needle) ? 1 : 0;
      const modified = candidate.modifiedTime ? Date.parse(candidate.modifiedTime) || 0 : 0;
      return { candidate, exact, modified };
    })
    .sort((a, b) => b.exact - a.exact || b.modified - a.modified || a.candidate.id.localeCompare(b.candidate.id));

  const top = scored.slice(0, Math.max(2, Math.min(5, maxCandidates)));
  if (top.length === 1) {
    return { status: "resolved", selected: top[0]!.candidate, candidates: [top[0]!.candidate] };
  }
  if (top[0]!.exact === 2 && top[1]!.exact < 2) {
    return { status: "resolved", selected: top[0]!.candidate, candidates: top.map((t) => t.candidate) };
  }
  return {
    status: "ambiguous",
    candidates: top.map((t) => t.candidate),
  };
}

/* -------------------------------------------------------------------------- */
/* Google Drive Picker classification, failure copy & freshness (ADR 0364)    */
/* -------------------------------------------------------------------------- */

/** Maximum Drive media download size (200 MB; OS1 ADR 0364 E1). */
export const DRIVE_MAX_BYTES = 200 * 1024 * 1024;

/** Strict Drive file ID format shared by picker downloads and canonical URLs. */
export const DRIVE_FILE_ID_RE = /^[A-Za-z0-9_-]{10,120}$/;

/** Drive MIME alias normalization table (OS1 ADR 0364 E2). */
export const DRIVE_MIME_ALIASES: Readonly<Record<string, string>> = {
  "image/jpg": "image/jpeg",
  "image/pjpeg": "image/jpeg",
  "audio/mp3": "audio/mpeg",
  "audio/x-wav": "audio/wav",
  "audio/wave": "audio/wav",
  "audio/vnd.wave": "audio/wav",
  "audio/x-m4a": "audio/mp4",
  "audio/m4a": "audio/mp4",
  "text/x-markdown": "text/markdown",
};

const WORKSPACE_NATIVE_MIMES: Readonly<Record<string, Exclude<WorkspaceKind, "drive">>> = {
  "application/vnd.google-apps.document": "docs",
  "application/vnd.google-apps.spreadsheet": "sheets",
  "application/vnd.google-apps.presentation": "slides",
};

const ALLOWED_DRIVE_UPLOAD_MIMES = new Set([
  "image/png",
  "image/jpeg",
  "image/webp",
  "image/gif",
  "image/avif",
  "image/svg+xml",
  "video/mp4",
  "video/webm",
  "video/quicktime",
  "audio/mpeg",
  "audio/wav",
  "audio/ogg",
  "audio/mp4",
  "audio/webm",
  "application/pdf",
  "model/gltf-binary",
  "text/markdown",
  "text/plain",
]);

const EXTENSION_MIME_MAP: Readonly<Record<string, string>> = {
  png: "image/png",
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  webp: "image/webp",
  gif: "image/gif",
  avif: "image/avif",
  svg: "image/svg+xml",
  mp4: "video/mp4",
  webm: "video/webm",
  mov: "video/quicktime",
  mp3: "audio/mpeg",
  wav: "audio/wav",
  ogg: "audio/ogg",
  m4a: "audio/mp4",
  pdf: "application/pdf",
  glb: "model/gltf-binary",
  md: "text/markdown",
  markdown: "text/markdown",
  txt: "text/plain",
};

/** Standard Drive import failure codes (OS1 ADR 0364 D12). */
export type DriveFailureCode =
  | "downloads-disabled"
  | "over-limit"
  | "no-access"
  | "shared-owner-only"
  | "unsupported-type"
  | "invalid-file-id";

/** Plain-language one-line failure copy for Drive link cards & chips (ADR 0364 D12). */
export function formatDriveFailureReason(code: DriveFailureCode): string {
  switch (code) {
    case "downloads-disabled":
      return "The owner turned off downloads";
    case "over-limit":
      return "Over 200 MB";
    case "no-access":
      return "You no longer have access";
    case "shared-owner-only":
      return "Only the canvas owner can add files to this shared canvas";
    case "unsupported-type":
      return "This file type isn't supported";
    case "invalid-file-id":
      return "Invalid Google Drive file link";
  }
}

/**
 * Build a clean canonical Google Drive / Workspace URL from a validated file ID,
 * never carrying picker `resourcekey=` tokens into canvas data (OS1 ADR 0364).
 */
export function canonicalDriveFileUrl(
  fileId: string,
  kind: WorkspaceKind = "drive",
): string | null {
  const id = fileId.trim();
  if (!DRIVE_FILE_ID_RE.test(id)) return null;
  if (kind === "docs") return `https://docs.google.com/document/d/${id}/edit`;
  if (kind === "sheets") return `https://docs.google.com/spreadsheets/d/${id}/edit`;
  if (kind === "slides") return `https://docs.google.com/presentation/d/${id}/edit`;
  return `https://drive.google.com/file/d/${id}/view`;
}

export type DriveFileClassification =
  | {
      readonly ok: true;
      readonly mode: "workspace";
      readonly kind: Exclude<WorkspaceKind, "drive">;
      readonly mimeType: string;
      readonly canonicalUrl: string;
    }
  | {
      readonly ok: true;
      readonly mode: "inline-text" | "binary-upload";
      readonly mimeType: string;
      readonly canonicalUrl: string;
    }
  | {
      readonly ok: false;
      readonly code: DriveFailureCode;
      readonly reason: string;
    };

/**
 * Pure Drive Picker file classifier (OS1 ADR 0364 E1/E2/E3):
 * - Normalizes Drive MIME aliases and resolves `application/octet-stream` by extension.
 * - Pre-checks the 200 MB streaming cap before any bytes move.
 * - Fails fast when a non-owner editor picks binary media on a shared canvas
 *   while still permitting Workspace docs and inline `.md`/`.txt` reads.
 */
export function classifyDriveFile(input: {
  readonly id: string;
  readonly name: string;
  readonly mimeType?: string | null;
  readonly sizeBytes?: number | null;
  readonly isSharedCanvas?: boolean;
  readonly isCanvasOwner?: boolean;
}): DriveFileClassification {
  const id = input.id.trim();
  if (!DRIVE_FILE_ID_RE.test(id)) {
    return { ok: false, code: "invalid-file-id", reason: formatDriveFailureReason("invalid-file-id") };
  }

  const rawMime = (input.mimeType ?? "").trim().toLowerCase();
  if (Object.prototype.hasOwnProperty.call(WORKSPACE_NATIVE_MIMES, rawMime)) {
    const kind = WORKSPACE_NATIVE_MIMES[rawMime]!;
    return {
      ok: true,
      mode: "workspace",
      kind,
      mimeType: rawMime,
      canonicalUrl: canonicalDriveFileUrl(id, kind)!,
    };
  }

  let resolvedMime = Object.prototype.hasOwnProperty.call(DRIVE_MIME_ALIASES, rawMime)
    ? DRIVE_MIME_ALIASES[rawMime]!
    : rawMime;

  if (!resolvedMime || resolvedMime === "application/octet-stream") {
    const dot = input.name.lastIndexOf(".");
    const ext = dot > 0 ? input.name.slice(dot + 1).trim().toLowerCase() : "";
    resolvedMime = Object.prototype.hasOwnProperty.call(EXTENSION_MIME_MAP, ext)
      ? EXTENSION_MIME_MAP[ext]!
      : "";
  }

  if (!resolvedMime || !ALLOWED_DRIVE_UPLOAD_MIMES.has(resolvedMime)) {
    return { ok: false, code: "unsupported-type", reason: formatDriveFailureReason("unsupported-type") };
  }

  if (typeof input.sizeBytes === "number" && Number.isFinite(input.sizeBytes) && input.sizeBytes > DRIVE_MAX_BYTES) {
    return { ok: false, code: "over-limit", reason: formatDriveFailureReason("over-limit") };
  }

  const isInlineText = resolvedMime === "text/markdown" || resolvedMime === "text/plain";
  if (!isInlineText && input.isSharedCanvas && !input.isCanvasOwner) {
    return { ok: false, code: "shared-owner-only", reason: formatDriveFailureReason("shared-owner-only") };
  }

  return {
    ok: true,
    mode: isInlineText ? "inline-text" : "binary-upload",
    mimeType: resolvedMime,
    canonicalUrl: canonicalDriveFileUrl(id, "drive")!,
  };
}

/**
 * True when a Workspace item's stored snapshot predates `remoteModifiedTime`
 * (OS1 ADR 0364 D11). Items lacking both `syncedAt` and `modifiedTime` count as stale.
 */
export function isWorkspaceItemStale(
  item: Pick<Item, "properties">,
  remoteModifiedTime: string | null | undefined,
): boolean {
  if (!remoteModifiedTime) return false;
  const remoteMs = Date.parse(remoteModifiedTime);
  if (!Number.isFinite(remoteMs)) return false;
  const stored = item.properties?.[WORKSPACE_PROPS.modifiedTime] ?? item.properties?.[WORKSPACE_PROPS.syncedAt];
  if (!stored) return true;
  const storedMs = Date.parse(stored);
  if (!Number.isFinite(storedMs)) return true;
  return remoteMs > storedMs;
}

export interface WorkspaceFreshnessResult {
  readonly refreshedIds: string[];
  readonly skippedIds: string[];
  readonly errors: Array<{ itemId: string; error: string }>;
}

/**
 * Pre-turn Workspace doc freshness orchestrator (OS1 ADR 0364 D11):
 * probes each Workspace item's `modifiedTime` and refreshes only stale docs
 * before an agent turn reads them. Never throws; individual failures are recorded.
 */
export async function refreshStaleWorkspaceItems(
  items: readonly Pick<Item, "id" | "properties">[],
  opts: {
    getModifiedTime: (docId: string, kind: WorkspaceKind) => Promise<string | null>;
    refreshItem: (itemId: string, docId: string, modifiedTime: string) => Promise<void>;
  },
): Promise<WorkspaceFreshnessResult> {
  const refreshedIds: string[] = [];
  const skippedIds: string[] = [];
  const errors: Array<{ itemId: string; error: string }> = [];

  for (const item of items) {
    const url = item.properties?.[WORKSPACE_PROPS.url];
    const docId = item.properties?.[WORKSPACE_PROPS.docId];
    if (!url || !docId) continue;
    const parsed = parseWorkspaceUrl(url);
    if (!parsed) continue;
    try {
      const remoteModified = await opts.getModifiedTime(docId, parsed.kind);
      if (!remoteModified || !isWorkspaceItemStale(item, remoteModified)) {
        skippedIds.push(item.id);
        continue;
      }
      await opts.refreshItem(item.id, docId, remoteModified);
      refreshedIds.push(item.id);
    } catch (err) {
      errors.push({
        itemId: item.id,
        error: err instanceof Error ? err.message : String(err),
      });
    }
  }

  return { refreshedIds, skippedIds, errors };
}

/* -------------------------------------------------------------------------- */
/* Zero-cache Google Chat & private-only Gmail contracts (OS1 ADR 0370)       */
/* -------------------------------------------------------------------------- */

/** Structural-only keys allowed on a live Google Chat canvas item (OS1 ADR 0370 Wave 3 + ADR 0382 D7). */
export const CHAT_ALLOWED_DATA_KEYS: ReadonlySet<string> = new Set([
  "spaceId",
  "threadName",
  "displayTitle",
  "spaceKind",
]);

/** Exhaustive Google Chat space kinds (OS1 ADR 0382 D7). */
export const CHAT_SPACE_KINDS = ["space", "dm", "group_chat"] as const;
/** Union of Google Chat space kinds determining whether titles must be dropped (ADR 0382 D7). */
export type ChatSpaceKind = (typeof CHAT_SPACE_KINDS)[number];
const CHAT_SPACE_KIND_SET: ReadonlySet<string> = new Set(CHAT_SPACE_KINDS);

const CHAT_FORBIDDEN_DATA_KEYS: ReadonlySet<string> = new Set([
  "messages",
  "body",
  "text",
  "content",
  "sender",
  "senderemail",
  "authoremail",
  "email",
  "attachments",
  "transcript",
  "snippet",
  "html",
]);

/** Validated zero-cache Google Chat reference persisted on canvas items. */
export interface ZeroCacheChatNodeData {
  readonly spaceId: string;
  readonly threadName?: string;
  readonly spaceKind?: ChatSpaceKind;
  /** Omitted deterministically for `dm` and `group_chat` spaces so participant names never persist (ADR 0382 D7). */
  readonly displayTitle?: string;
}

/**
 * Strictly validate and strip a Google Chat item's persisted data so **zero**
 * message bodies, sender emails, DM/group participant titles, or attachments
 * ever enter canvas ops, snapshots, or shared exports (OS1 ADR 0370 Wave 3 + ADR 0382 D7).
 */
export function sanitizeChatNodeData(
  raw: unknown,
): { ok: true; data: ZeroCacheChatNodeData } | { ok: false; error: string } {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    return { ok: false, error: "chat node data must be an object" };
  }
  const obj = raw as Record<string, unknown>;
  for (const key of Object.keys(obj)) {
    if (CHAT_FORBIDDEN_DATA_KEYS.has(key.toLowerCase())) {
      return { ok: false, error: `chat node data must not persist cached field "${key}"` };
    }
    if (!CHAT_ALLOWED_DATA_KEYS.has(key)) {
      return { ok: false, error: `unexpected chat node data field "${key}"` };
    }
  }
  const spaceId = typeof obj.spaceId === "string" ? obj.spaceId.trim() : "";
  if (!/^[A-Za-z0-9_-]{4,128}$/.test(spaceId)) {
    return { ok: false, error: "chat node spaceId must be a valid Google Chat space id" };
  }
  let spaceKind: ChatSpaceKind | undefined;
  if (obj.spaceKind !== undefined && obj.spaceKind !== null && obj.spaceKind !== "") {
    if (typeof obj.spaceKind !== "string" || !CHAT_SPACE_KIND_SET.has(obj.spaceKind.trim())) {
      return { ok: false, error: `chat node spaceKind must be one of ${CHAT_SPACE_KINDS.join(", ")}` };
    }
    spaceKind = obj.spaceKind.trim() as ChatSpaceKind;
  }
  const isPrivateDmOrGroup = spaceKind === "dm" || spaceKind === "group_chat";
  const rawDisplayTitle = typeof obj.displayTitle === "string" ? obj.displayTitle.trim().slice(0, 160) : "";
  // ADR 0382 D7: deterministically drop titles on DMs and unnamed group chats so participant names never persist.
  const displayTitle = isPrivateDmOrGroup ? undefined : rawDisplayTitle;
  if (!isPrivateDmOrGroup && !displayTitle) {
    return { ok: false, error: "chat node displayTitle must be non-empty" };
  }
  let threadName: string | undefined;
  if (obj.threadName !== undefined && obj.threadName !== null && obj.threadName !== "") {
    if (typeof obj.threadName !== "string") {
      return { ok: false, error: "chat node threadName must be a string" };
    }
    const trimmedThread = obj.threadName.trim();
    if (!/^spaces\/[A-Za-z0-9_-]{4,128}\/threads\/[A-Za-z0-9_.-]{1,128}$/.test(trimmedThread)) {
      return { ok: false, error: "chat node threadName must match spaces/<spaceId>/threads/<threadId>" };
    }
    if (!trimmedThread.startsWith(`spaces/${spaceId}/threads/`)) {
      return { ok: false, error: "chat node threadName space id must match spaceId" };
    }
    const threadTail = trimmedThread.slice(`spaces/${spaceId}/threads/`.length);
    if (threadTail === "." || threadTail === ".." || threadTail.includes("..")) {
      return { ok: false, error: "chat node threadName contains invalid path segment" };
    }
    threadName = trimmedThread;
  }
  return {
    ok: true,
    data: {
      spaceId,
      ...(spaceKind ? { spaceKind } : {}),
      ...(threadName ? { threadName } : {}),
      ...(displayTitle ? { displayTitle } : {}),
    },
  };
}

/**
 * Strip forbidden cached Chat fields from an item property map before sharing
 * or persisting a `kind: "chat"` item (OS1 `8c55c2ad`).
 */
export function stripForbiddenChatProps(
  props: Readonly<Record<string, string>>,
): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [k, v] of Object.entries(props)) {
    const suffix = k.startsWith("chat.") ? k.slice(5).toLowerCase() : k.toLowerCase();
    if (CHAT_FORBIDDEN_DATA_KEYS.has(suffix)) continue;
    out[k] = v;
  }
  return out;
}

/** Parsed Google Chat space/thread URL (`https://chat.google.com/...` or `https://mail.google.com/chat/...`). */
export interface ParsedGoogleChatUrl {
  readonly spaceId: string;
  readonly threadId?: string;
  readonly canonicalUrl: string;
}

export function parseGoogleChatUrl(raw: string | null | undefined): ParsedGoogleChatUrl | null {
  if (typeof raw !== "string") return null;
  const trimmed = raw.trim();
  if (!trimmed || trimmed.length > 2048 || /[\s\p{Cc}]/u.test(trimmed)) return null;
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return null;
  }
  if (parsed.protocol !== "https:" || parsed.username || parsed.password || parsed.port) return null;
  const host = parsed.hostname.toLowerCase();
  if (host !== "chat.google.com" && host !== "mail.google.com") return null;

  // Match `/room/<spaceId>/<threadId?>` or `#chat/space/<spaceId>/<threadId?>`
  const source = `${parsed.pathname}${parsed.hash}`;
  const match = /(?:\/room\/|\/dm\/|#chat\/(?:space|dm)\/)([A-Za-z0-9_-]{4,128})(?:\/([A-Za-z0-9_.-]{1,128}))?/i.exec(source);
  if (!match) return null;
  const spaceId = match[1]!;
  const threadId = match[2];
  const canonicalUrl = threadId
    ? `https://chat.google.com/room/${encodeURIComponent(spaceId)}/${encodeURIComponent(threadId)}`
    : `https://chat.google.com/room/${encodeURIComponent(spaceId)}`;
  return {
    spaceId,
    ...(threadId ? { threadId } : {}),
    canonicalUrl,
  };
}

/** Explicit confirmation header required for human-initiated Gmail send (OS1 ADR 0370 Wave 2). */
export const GMAIL_USER_CONFIRM_SEND_HEADER = "x-isocan-user-confirm-send";
export const GMAIL_MAX_REFERENCES_CHARS = 8_192;
export const GMAIL_MAX_REFERENCES_TOKENS = 20;

/** Parsed Gmail thread/message URL (`https://mail.google.com/mail/...`). */
export interface ParsedGmailUrl {
  readonly threadId: string;
  readonly canonicalUrl: string;
}

export function parseGmailUrl(raw: string | null | undefined): ParsedGmailUrl | null {
  if (typeof raw !== "string") return null;
  const trimmed = raw.trim();
  if (!trimmed || trimmed.length > 2048 || /[\s\p{Cc}]/u.test(trimmed)) return null;
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return null;
  }
  if (parsed.protocol !== "https:" || parsed.username || parsed.password || parsed.port) return null;
  if (parsed.hostname.toLowerCase() !== "mail.google.com") return null;
  if (!parsed.pathname.startsWith("/mail/")) return null;
  const hashMatch = /^#[a-z0-9/_-]+\/([A-Za-z0-9_-]{10,128})$/i.exec(parsed.hash);
  const queryId = parsed.searchParams.get("th")?.trim();
  const threadId = hashMatch?.[1] ?? (queryId && /^[A-Za-z0-9_-]{10,128}$/.test(queryId) ? queryId : null);
  if (!threadId) return null;
  return {
    threadId,
    canonicalUrl: `https://mail.google.com/mail/u/0/#all/${encodeURIComponent(threadId)}`,
  };
}

/**
 * Linear-time RFC 2822 header sanitizer rejecting CR/LF/NUL header injection
 * (OS1 ADR 0370 Wave 2 `e51383ee` / `167aa398`).
 */
export function sanitizeMimeHeader(raw: string, maxLen = 998): string | null {
  if (typeof raw !== "string") return null;
  for (let i = 0; i < raw.length; i++) {
    const code = raw.charCodeAt(i);
    if (code === 0x0d || code === 0x0a || code === 0x00 || (code < 0x20 && code !== 0x09) || code === 0x7f) {
      return null;
    }
  }
  const trimmed = raw.trim();
  if (!trimmed || trimmed.length > maxLen) return null;
  return trimmed;
}

/**
 * Bound an email `References` header to the last 20 message-id tokens and at
 * most 8,192 characters (OS1 Release 0381 `8c55c2ad`).
 */
export function trimGmailReferences(raw: string): string {
  const clean = sanitizeMimeHeader(raw, 65_536);
  if (!clean) return "";
  const tokens = clean.split(/\s+/).filter(Boolean);
  const tail = tokens.slice(-GMAIL_MAX_REFERENCES_TOKENS);
  while (tail.length > 0 && tail.join(" ").length > GMAIL_MAX_REFERENCES_CHARS) {
    tail.shift();
  }
  return tail.join(" ");
}

const EMAIL_BLOCKED_TAGS: ReadonlySet<string> = new Set([
  "script", "iframe", "object", "embed", "form", "base", "meta", "link", "style", "svg", "math", "template", "noscript",
]);
const EMAIL_VOID_BLOCKED_TAGS: ReadonlySet<string> = new Set(["meta", "base", "link", "embed"]);

function findEmailHtmlCommentEnd(raw: string, lt: number): number {
  const len = raw.length;
  if (lt + 4 < len && raw.charCodeAt(lt + 4) === 0x3e) return lt + 5; // <!-->
  if (lt + 5 < len && raw.charCodeAt(lt + 4) === 0x2d && raw.charCodeAt(lt + 5) === 0x3e) return lt + 6; // <!--->
  let cursor = lt + 4;
  while (cursor < len) {
    const dash = raw.indexOf("--", cursor);
    if (dash === -1) return len;
    if (dash + 2 < len && raw.charCodeAt(dash + 2) === 0x3e) return dash + 3; // -->
    if (dash + 3 < len && raw.charCodeAt(dash + 2) === 0x21 && raw.charCodeAt(dash + 3) === 0x3e) return dash + 4; // --!>
    cursor = dash + 1;
  }
  return len;
}

function isEmailAsciiWs(code: number): boolean {
  return code === 0x20 || code === 0x09 || code === 0x0a || code === 0x0d || code === 0x0c;
}

function isEmailAttrChar(code: number): boolean {
  return (
    (code >= 0x61 && code <= 0x7a) ||
    (code >= 0x41 && code <= 0x5a) ||
    (code >= 0x30 && code <= 0x39) ||
    code === 0x2d ||
    code === 0x5f ||
    code === 0x3a
  );
}

function escapeEmailAttr(s: string): string {
  return s.replace(/&/g, "&amp;").replace(/"/g, "&quot;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}

function isSafeEmailUrl(val: string): boolean {
  const lower = val.toLowerCase();
  return (
    lower.startsWith("https://") ||
    lower.startsWith("http://") ||
    lower.startsWith("mailto:") ||
    lower.startsWith("cid:")
  );
}

/**
 * Linear-time email HTML sanitizer stripping active tags, event handlers, and
 * dangerous URL schemes without backtracking regexes (OS1 ADR 0370 Wave 2 `167aa398`).
 */
export function sanitizeEmailHtml(html: string): string {
  if (typeof html !== "string" || !html) return "";
  const out: string[] = [];
  const len = html.length;
  let i = 0;

  while (i < len) {
    const lt = html.indexOf("<", i);
    if (lt === -1) {
      out.push(html.slice(i));
      break;
    }
    if (lt > i) out.push(html.slice(i, lt));

    if (html.startsWith("<!--", lt)) {
      i = findEmailHtmlCommentEnd(html, lt);
      continue;
    }

    const gt = html.indexOf(">", lt + 1);
    if (gt === -1) break;

    let pos = lt + 1;
    while (pos < gt && isEmailAsciiWs(html.charCodeAt(pos))) pos++;
    const isClose = pos < gt && html.charCodeAt(pos) === 0x2f;
    if (isClose) pos++;

    const nameStart = pos;
    while (pos < gt && isEmailAttrChar(html.charCodeAt(pos))) pos++;
    const tagName = html.slice(nameStart, pos).toLowerCase();
    if (!tagName) {
      i = gt + 1;
      continue;
    }

    if (EMAIL_BLOCKED_TAGS.has(tagName)) {
      if (isClose || EMAIL_VOID_BLOCKED_TAGS.has(tagName)) {
        i = gt + 1;
        continue;
      }
      const closeNeedle = `</${tagName}`;
      const relClose = html.slice(gt + 1).toLowerCase().indexOf(closeNeedle);
      if (relClose !== -1) {
        const closeEnd = html.indexOf(">", gt + 1 + relClose + closeNeedle.length);
        i = closeEnd === -1 ? len : closeEnd + 1;
      } else {
        i = gt + 1;
      }
      continue;
    }

    if (isClose) {
      out.push(`</${tagName}>`);
      i = gt + 1;
      continue;
    }

    const keptAttrs: string[] = [];
    let selfClosing = false;
    while (pos < gt) {
      while (pos < gt && isEmailAsciiWs(html.charCodeAt(pos))) pos++;
      if (pos >= gt) break;
      if (html.charCodeAt(pos) === 0x2f) {
        selfClosing = true;
        pos++;
        continue;
      }
      const attrStart = pos;
      while (pos < gt && isEmailAttrChar(html.charCodeAt(pos))) pos++;
      const attrName = html.slice(attrStart, pos).toLowerCase();
      if (!attrName) {
        pos++;
        continue;
      }
      while (pos < gt && isEmailAsciiWs(html.charCodeAt(pos))) pos++;
      let hasVal = false;
      let attrVal = "";
      if (pos < gt && html.charCodeAt(pos) === 0x3d) {
        hasVal = true;
        pos++;
        while (pos < gt && isEmailAsciiWs(html.charCodeAt(pos))) pos++;
        if (pos < gt) {
          const q = html.charCodeAt(pos);
          if (q === 0x22 || q === 0x27) {
            const closeQ = html.indexOf(html[pos]!, pos + 1);
            if (closeQ !== -1 && closeQ < gt) {
              attrVal = html.slice(pos + 1, closeQ);
              pos = closeQ + 1;
            } else {
              attrVal = html.slice(pos + 1, gt);
              pos = gt;
            }
          } else {
            const valStart = pos;
            while (pos < gt && !isEmailAsciiWs(html.charCodeAt(pos))) pos++;
            attrVal = html.slice(valStart, pos);
          }
        }
      }

      if (
        attrName.startsWith("on") ||
        attrName === "srcdoc" ||
        attrName === "formaction" ||
        attrName === "xlink:href" ||
        attrName === "srcset" ||
        attrName === "poster" ||
        attrName === "background" ||
        attrName === "ping"
      ) {
        continue;
      }
      if (attrName === "href" || attrName === "src") {
        const trimmed = attrVal.trim();
        const safe = isSafeEmailUrl(trimmed) ? trimmed : "";
        keptAttrs.push(`${attrName}="${escapeEmailAttr(safe)}"`);
      } else if (hasVal) {
        keptAttrs.push(`${attrName}="${escapeEmailAttr(attrVal)}"`);
      } else {
        keptAttrs.push(attrName);
      }
    }

    const attrStr = keptAttrs.length > 0 ? ` ${keptAttrs.join(" ")}` : "";
    out.push(`<${tagName}${attrStr}${selfClosing ? " /" : ""}>`);
    i = gt + 1;
  }

  return out.join("");
}

/** Default strict CSP for email preview iframes: blocks remote tracking pixels (OS1 WKL-15). */
export const EMAIL_PREVIEW_DEFAULT_CSP = "default-src 'none'; style-src 'unsafe-inline'; img-src data:;";

/** Opt-in CSP for email preview iframes after the person clicks "Load remote images" (OS1 WKL-15). */
export const EMAIL_PREVIEW_REMOTE_IMAGES_CSP = "default-src 'none'; style-src 'unsafe-inline'; img-src data: https:;";

/**
 * Wrap sanitized email HTML in a full preview document that ALWAYS injects
 * `<meta name="referrer" content="no-referrer">` and a strict CSP (defaulting
 * to `img-src data:` so remote tracking pixels never auto-load; OS1 WKL-15/WKL-40).
 */
export function wrapEmailPreviewHtml(
  html: string,
  opts: { readonly allowRemoteImages?: boolean } = {},
): string {
  const clean = sanitizeEmailHtml(html);
  const csp = opts.allowRemoteImages ? EMAIL_PREVIEW_REMOTE_IMAGES_CSP : EMAIL_PREVIEW_DEFAULT_CSP;
  return [
    "<!doctype html>",
    "<html>",
    "<head>",
    `<meta charset="utf-8">`,
    `<meta name="referrer" content="no-referrer">`,
    `<meta http-equiv="Content-Security-Policy" content="${escapeEmailAttr(csp)}">`,
    "</head>",
    `<body>${clean}</body>`,
    "</html>",
  ].join("");
}

/**
 * Enforce ADR 0370 Wave 2 send policy: agent tools are strictly **draft-only**
 * and may never invoke direct Gmail send; human sends require an explicit
 * `x-isocan-user-confirm-send: true` confirmation header.
 */
export function canSendGmailDirect(opts: {
  readonly actorKind: "person" | "agent";
  readonly confirmHeader?: string | null;
}): boolean {
  if (opts.actorKind !== "person") return false;
  return (opts.confirmHeader ?? "").trim().toLowerCase() === "true";
}

/**
 * Enforce ADR 0382 D8 stage-first send policy for Google Chat: agent tools may
 * only stage a draft in the composer and must never direct-POST to
 * `spaces/{space}/messages`; human sends require explicit confirmation.
 */
export function canSendChatDirect(opts: {
  readonly actorKind: "person" | "agent";
  readonly confirmHeader?: string | null;
}): boolean {
  if (opts.actorKind !== "person") return false;
  return (opts.confirmHeader ?? "").trim().toLowerCase() === "true";
}

/**
 * Detect whether sanitized email HTML references remote `http(s)://` images
 * (handling HTML5 abrupt comments `<!-->`, `<!--->`, `--!>` per OS1 `e37a6af0` P1-1)
 * so the preview can offer an explicit "Load remote images" toggle.
 */
export function hasRemoteEmailImages(html: string): boolean {
  if (typeof html !== "string" || !html) return false;
  const clean = sanitizeEmailHtml(html);
  const len = clean.length;
  let i = 0;
  while (i < len) {
    const lt = clean.indexOf("<", i);
    if (lt === -1) break;
    if (clean.startsWith("<!--", lt)) {
      i = findEmailHtmlCommentEnd(clean, lt);
      continue;
    }
    const gt = clean.indexOf(">", lt + 1);
    if (gt === -1) break;
    const tag = clean.slice(lt + 1, gt);
    if (/^\s*img\b/i.test(tag) && /\bsrc\s*=\s*(?:"https?:\/\/|'https?:\/\/|https?:\/\/)/i.test(tag)) {
      return true;
    }
    i = gt + 1;
  }
  return false;
}

/* -------------------------------------------------------------------------- */
/* Bounded Drive visual image recall (OS1 ADR 0371 G4, `32dbb998`, `527b68cf`)*/
/* -------------------------------------------------------------------------- */

/** Maximum Drive image candidates fetched for multimodal ranking (ADR 0371 G4). */
export const DRIVE_IMAGE_RECALL_CANDIDATE_CAP = 50;
/** Maximum ranked Drive image matches returned to the picker (ADR 0371 G4). */
export const DRIVE_IMAGE_RECALL_TOP_K = 4;

/** Build a Drive v3 `q` query for image recall with escaped keywords and optional ISO time bounds. */
export function buildDriveImageSearchQuery(opts: {
  readonly keywords?: readonly string[];
  readonly afterIso?: string;
  readonly beforeIso?: string;
}): string {
  const clauses: string[] = ["trashed = false", "mimeType contains 'image/'"];
  const escapeQ = (s: string) => s.replace(/\\/g, "\\\\").replace(/'/g, "\\'");
  if (opts.keywords && opts.keywords.length > 0) {
    const terms = opts.keywords
      .map((k) => k.trim())
      .filter((k) => k.length > 0)
      .slice(0, 6);
    if (terms.length > 0) {
      const termClauses = terms.map((t) => {
        const esc = escapeQ(t);
        return `(name contains '${esc}' or fullText contains '${esc}')`;
      });
      clauses.push(`(${termClauses.join(" or ")})`);
    }
  }
  if (opts.afterIso && Number.isFinite(Date.parse(opts.afterIso))) {
    clauses.push(`modifiedTime >= '${escapeQ(new Date(opts.afterIso).toISOString())}'`);
  }
  if (opts.beforeIso && Number.isFinite(Date.parse(opts.beforeIso))) {
    clauses.push(`modifiedTime <= '${escapeQ(new Date(opts.beforeIso).toISOString())}'`);
  }
  return clauses.join(" and ");
}

/** Ranked Drive image candidate returned for picker selection (placed as an owned copy; `527b68cf`). */
export interface RankedDriveImageCandidate {
  readonly id: string;
  readonly name: string;
  readonly mimeType: string;
  readonly score: number;
  readonly modifiedTime?: string;
  readonly placementPolicy: "owned-copy";
}

/**
 * Bound Drive image candidates to `DRIVE_IMAGE_RECALL_CANDIDATE_CAP` (50),
 * rank by vision score (breaking ties by recency then id), and return at most
 * `DRIVE_IMAGE_RECALL_TOP_K` (4) matches marked `placementPolicy: "owned-copy"`
 * so chosen Drive images are copied into canvas blob storage (`527b68cf`).
 */
export function rankDriveImageCandidates(
  candidates: readonly {
    readonly id: string;
    readonly name: string;
    readonly mimeType: string;
    readonly modifiedTime?: string;
  }[],
  scoresById: Readonly<Record<string, number>>,
): RankedDriveImageCandidate[] {
  const bounded = candidates.slice(0, DRIVE_IMAGE_RECALL_CANDIDATE_CAP);
  return bounded
    .map((c) => ({
      id: c.id,
      name: c.name,
      mimeType: c.mimeType,
      score: Object.prototype.hasOwnProperty.call(scoresById, c.id) && Number.isFinite(scoresById[c.id])
        ? scoresById[c.id]!
        : 0,
      ...(c.modifiedTime ? { modifiedTime: c.modifiedTime } : {}),
      placementPolicy: "owned-copy" as const,
    }))
    .sort((a, b) => {
      if (b.score !== a.score) return b.score - a.score;
      const ma = a.modifiedTime ? Date.parse(a.modifiedTime) : 0;
      const mb = b.modifiedTime ? Date.parse(b.modifiedTime) : 0;
      if (mb !== ma) return mb - ma;
      return a.id.localeCompare(b.id);
    })
    .slice(0, DRIVE_IMAGE_RECALL_TOP_K);
}

export const workspaceModule: CoreModule = {
  name: "@isocan/workspace",
  propertyKeys: [
    WORKSPACE_PROPS.kind,
    WORKSPACE_PROPS.url,
    WORKSPACE_PROPS.docId,
    WORKSPACE_PROPS.syncedAt,
    WORKSPACE_PROPS.modifiedTime,
    WORKSPACE_PROPS.checkedAt,
  ],
  contextPieces(canvas: CanvasContents): ContextPiece[] {
    const linked = Object.values(canvas.items)
      .filter((item) => Boolean(item.properties?.[WORKSPACE_PROPS.docId]))
      .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
    if (linked.length === 0) return [];
    const summary = linked
      .slice(0, 4)
      .map((item) => `${item.title} (${item.properties[WORKSPACE_PROPS.kind] ?? "doc"})`)
      .join(", ");
    return [
      {
        name: "Workspace items",
        source: "canvas",
        present: true,
        size: `${linked.length} linked — ${summary}`,
        updatedAt: linked[0]!.updatedAt,
      },
    ];
  },
};

export default workspaceModule;
