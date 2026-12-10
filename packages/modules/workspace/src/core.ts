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
