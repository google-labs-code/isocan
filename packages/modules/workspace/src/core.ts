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

import type { Actor, CanvasContents, ContextPiece, CoreModule } from "@isocan/core";

export const WORKSPACE_PROPS = {
  kind: "workspace.kind",
  url: "workspace.url",
  docId: "workspace.docId",
  syncedAt: "workspace.syncedAt",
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

/** Validated fullscreen viewer/editor iframe target (OS1 Release 0364 `adbbb22b`). */
export interface WorkspaceFocusTarget {
  readonly kind: WorkspaceKind;
  readonly docId: string;
  /** Clean viewer URL used by default on canvas cards and fullscreen View mode. */
  readonly iframeViewUrl: string;
  /** Full interactive `/edit?embedded=true` URL (or `/preview` for read-only Drive files). */
  readonly iframeEditUrl: string;
  /** True for Docs, Sheets, and Slides; false for read-only Drive file previews. */
  readonly canInlineEdit: boolean;
  /** External browser open URL on the canonical Google host. */
  readonly safeOpenUrl: string;
}

const SLIDE_HASH_RE = /^#slide=(?:id\.[A-Za-z0-9_.:-]{1,120}|[1-9]\d{0,4})$/;
const SHEET_GID_HASH_RE = /^#gid=\d{1,20}$/;

/**
 * Resolve a Google Workspace URL into strictly validated viewer (`/preview` or
 * `/embed`), inline-editor (`/edit?embedded=true`), and external-open URLs for
 * fullscreen Edit toggle (OS1 Release 0364 `adbbb22b`). Preserves `resourcekey`,
 * Sheets `gid` / `#gid=`, and Docs `tab` when safe.
 */
export function resolveWorkspaceFocusTarget(
  rawUrl: string | null | undefined,
): WorkspaceFocusTarget | null {
  if (typeof rawUrl !== "string") return null;
  const trimmed = rawUrl.trim();
  if (!trimmed) return null;
  const parsed = parseWorkspaceUrl(trimmed);
  if (!parsed) return null;

  let urlObj: URL;
  try {
    urlObj = new URL(trimmed);
  } catch {
    return null;
  }
  const rk = parsed.resourceKey ? `resourcekey=${encodeURIComponent(parsed.resourceKey)}` : "";
  const rawTab = urlObj.searchParams.get("tab")?.trim() ?? "";
  const tab = parsed.kind === "docs" && /^[A-Za-z0-9_.:-]{1,64}$/.test(rawTab) ? `tab=${encodeURIComponent(rawTab)}` : "";
  const rawGid = urlObj.searchParams.get("gid")?.trim() ?? "";
  const gid = parsed.kind === "sheets" && /^\d{1,20}$/.test(rawGid) ? `gid=${rawGid}` : "";
  const hash =
    parsed.kind === "slides" && SLIDE_HASH_RE.test(urlObj.hash)
      ? urlObj.hash
      : parsed.kind === "sheets" && !gid && SHEET_GID_HASH_RE.test(urlObj.hash)
        ? urlObj.hash
        : "";

  const build = (base: string, ...extras: string[]): string => {
    const query = [rk, tab, gid, ...extras].filter(Boolean).join("&");
    return `${query ? `${base}?${query}` : base}${hash}`;
  };

  if (parsed.kind === "docs") {
    return {
      kind: "docs",
      docId: parsed.docId,
      iframeViewUrl: build(`https://docs.google.com/document/d/${parsed.docId}/preview`),
      iframeEditUrl: build(`https://docs.google.com/document/d/${parsed.docId}/edit`, "embedded=true"),
      canInlineEdit: true,
      safeOpenUrl: build(`https://docs.google.com/document/d/${parsed.docId}/edit`),
    };
  }
  if (parsed.kind === "sheets") {
    return {
      kind: "sheets",
      docId: parsed.docId,
      iframeViewUrl: build(`https://docs.google.com/spreadsheets/d/${parsed.docId}/preview`),
      iframeEditUrl: build(`https://docs.google.com/spreadsheets/d/${parsed.docId}/edit`, "embedded=true"),
      canInlineEdit: true,
      safeOpenUrl: build(`https://docs.google.com/spreadsheets/d/${parsed.docId}/edit`),
    };
  }
  if (parsed.kind === "slides") {
    return {
      kind: "slides",
      docId: parsed.docId,
      iframeViewUrl: build(`https://docs.google.com/presentation/d/${parsed.docId}/embed`),
      iframeEditUrl: build(`https://docs.google.com/presentation/d/${parsed.docId}/edit`, "embedded=true"),
      canInlineEdit: true,
      safeOpenUrl: build(`https://docs.google.com/presentation/d/${parsed.docId}/edit`),
    };
  }
  return {
    kind: "drive",
    docId: parsed.docId,
    iframeViewUrl: build(`https://drive.google.com/file/d/${parsed.docId}/preview`),
    iframeEditUrl: build(`https://drive.google.com/file/d/${parsed.docId}/preview`),
    canInlineEdit: false,
    safeOpenUrl: build(`https://drive.google.com/file/d/${parsed.docId}/view`),
  };
}

/**
 * Pick the active fullscreen Workspace iframe URL (OS1 `adbbb22b`):
 * returns `null` on shared canvases (privacy gate), selects inline editor only
 * when `editMode && canEdit && !capture && target.canInlineEdit`, and falls
 * back to the clean viewer URL otherwise.
 */
export function resolveWorkspaceIframeSrc(
  target: WorkspaceFocusTarget,
  opts: {
    readonly canEdit: boolean;
    readonly editMode: boolean;
    readonly isSharedCanvas?: boolean;
    readonly capture?: boolean;
  },
): string | null {
  if (opts.isSharedCanvas) return null;
  const wantsEdit = Boolean(opts.editMode && opts.canEdit && !opts.capture && target.canInlineEdit);
  return wantsEdit ? target.iframeEditUrl : target.iframeViewUrl;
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

export const workspaceModule: CoreModule = {
  name: "@isocan/workspace",
  propertyKeys: [
    WORKSPACE_PROPS.kind,
    WORKSPACE_PROPS.url,
    WORKSPACE_PROPS.docId,
    WORKSPACE_PROPS.syncedAt,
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
