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

import { cleanDisplayLine, type Actor, type CanvasContents, type ContextPiece, type CoreModule, type Item } from "@isocan/core";
import type { CredentialRef } from "@isocan/core/keys";

export const PROTOTYPE_PROPS = {
  tier: "prototype.tier",
  prompt: "prototype.prompt",
  delegatedSession: "prototype.delegatedSession",
  multiFile: "prototype.multiFile",
  sourceHost: "prototype.sourceHost",
  sourcePath: "prototype.sourcePath",
  /** Explicit document role (`"spec" | "brief" | "plan"` — OS1 ADR 0352 D1). */
  docKind: "prototype.docKind",
  /** Provenance of `docKind` (`"explicit"` only; passive keyword heuristics are forbidden). */
  docKindSource: "prototype.docKindSource",
  /** Rendering lane (`"prototype" | "working_view" | "magic_tool" | "dashboard"` — OS1 ADR 0360). */
  surfaceMode: "prototype.surfaceMode",
  /** Serialized Lane 1 Working View spec JSON (OS1 ADR 0360 Wave 1). */
  workingView: "prototype.workingView",
  /** Reversible graduation backup holding prior Lane 1 Working View (<= 64 KB — OS1 ADR 0360 D8). */
  priorWorkingView: "prototype.priorWorkingView",
  /** Serialized Lane 2 `window.isocan` bounded artifactState JSON (<= 16 KB — OS1 ADR 0360 D6). */
  artifactState: "prototype.artifactState",
} as const;

/** Rendering modes separating dormant app prototypes from always-live GenUI surfaces (OS1 ADR 0360). */
export const PROTOTYPE_SURFACE_MODES = ["prototype", "working_view", "magic_tool", "dashboard"] as const;
/** Union of {@link PROTOTYPE_SURFACE_MODES}. */
export type PrototypeSurfaceMode = (typeof PROTOTYPE_SURFACE_MODES)[number];

/** Lane 1 Working View archetypes (OS1 ADR 0360 D3). */
export const WORKING_VIEW_ARCHETYPES = [
  "gallery",
  "comparison",
  "analytics",
  "board",
  "checklist",
  "briefing",
  "composed",
] as const;
/** Union of {@link WORKING_VIEW_ARCHETYPES}. */
export type WorkingViewArchetype = (typeof WORKING_VIEW_ARCHETYPES)[number];

/** Shared Lane 1 Working View building blocks (OS1 ADR 0360 D3). */
export const WORKING_VIEW_BLOCKS = [
  "filter_bar",
  "card_grid",
  "comparison_table",
  "analytics_section",
  "lanes",
  "checklist",
  "briefing_player",
  "action_row",
] as const;

/** Default reading-scale canvas sizes per Working View archetype (OS1 ADR 0360). */
export const WORKING_VIEW_DEFAULT_SIZES: Readonly<
  Record<WorkingViewArchetype, { readonly width: number; readonly height: number }>
> = {
  gallery: { width: 760, height: 600 },
  comparison: { width: 820, height: 560 },
  analytics: { width: 840, height: 620 },
  board: { width: 840, height: 580 },
  checklist: { width: 560, height: 540 },
  briefing: { width: 580, height: 500 },
  composed: { width: 820, height: 640 },
};

/** Byte cap for the reversible graduation `priorWorkingView` slot (OS1 ADR 0360 D8). */
export const PRIOR_WORKING_VIEW_MAX_BYTES = 65_536;

/** Target binding modes for MagicTools reusable canvas modifiers (OS1 ADR 0360 W2-D1). */
export const CONTROL_TARGET_MODES = ["follow_selection", "pinned", "create_new"] as const;
/** Union of {@link CONTROL_TARGET_MODES}. */
export type ControlTargetMode = (typeof CONTROL_TARGET_MODES)[number];

/** Output modes for MagicTools actions (OS1 ADR 0360 W2-D2/W2-D3). */
export const ACTION_OUTPUT_MODES = ["apply_in_place", "branch_variant", "create_new"] as const;
/** Union of {@link ACTION_OUTPUT_MODES}. */
export type ActionOutputMode = (typeof ACTION_OUTPUT_MODES)[number];

export const PROTOTYPE_TIERS = ["quick", "standard", "app"] as const;
export type PrototypeTier = (typeof PROTOTYPE_TIERS)[number];

/** Failure taxonomy for prototype builds (OS1 ADR 0325). */
export const PROTOTYPE_FAILURE_KINDS = [
  "rate_limited",
  "build_failed",
  "upstream_unavailable",
  "invalid_output",
] as const;
export type PrototypeFailureKind = (typeof PROTOTYPE_FAILURE_KINDS)[number];

export interface PrototypeFailureClassification {
  readonly kind: PrototypeFailureKind;
  readonly code: string;
  readonly httpStatus: number;
  readonly retryable: boolean;
  readonly headline: string;
}

/**
 * Split HTTP 429 rate limits from build/validation failures and transient upstream errors
 * (OS1 ADR 0325) so callers can show targeted recovery actions instead of a generic 502.
 */
export function classifyPrototypeFailure(input: {
  status?: number;
  validationFailed?: boolean;
  message?: string;
}): PrototypeFailureClassification {
  if (input.status === 429 || /\b429\b|rate[\s_-]?limit|quota/i.test(input.message ?? "")) {
    return {
      kind: "rate_limited",
      code: "prototype-rate-limited",
      httpStatus: 429,
      retryable: true,
      headline: "Prototype build hit a rate limit",
    };
  }
  if (input.validationFailed) {
    return {
      kind: "build_failed",
      code: "prototype-build-failed",
      httpStatus: 502,
      retryable: true,
      headline: "Prototype HTML build failed validation",
    };
  }
  return {
    kind: "upstream_unavailable",
    code: "prototype-upstream",
    httpStatus: 502,
    retryable: true,
    headline: "Prototype build upstream request failed",
  };
}

export const PROTOTYPE_BUILD_ROUTE = "/api/m/prototype/build";

/** D6 continuity guard refusal when a single-file build targets a multi-file workstation app (OS1 ADR 0330). */
export interface PrototypeOverwriteRefusal {
  readonly code: "prototype-multifile-locked";
  readonly error: string;
  readonly sourceHost?: string;
  readonly sourcePath?: string;
}

/** True when an item represents a multi-file workstation prototype whose source lives outside single-file HTML. */
export function isMultiFilePrototypeItem(item: Pick<Item, "properties"> | null | undefined): boolean {
  const props = item?.properties;
  if (!props) return false;
  return (
    props[PROTOTYPE_PROPS.multiFile] === "true" ||
    Boolean(props[PROTOTYPE_PROPS.delegatedSession]) ||
    Boolean(props["workbench.driver"]) ||
    Boolean(props["workbench.sourceRef"])
  );
}

/**
 * Pure D6 guard (OS1 ADR 0330): single-file HTML prototypes stay editable in
 * place, while multi-file workstation apps refuse in-place single-file
 * overwrites with actionable guidance to edit via workbench or fork a new item.
 */
export function prototypeOverwriteRefusal(
  item: Pick<Item, "id" | "title" | "properties"> | null | undefined,
): PrototypeOverwriteRefusal | null {
  if (!item || !isMultiFilePrototypeItem(item)) return null;
  const props = item.properties ?? {};
  const sourceHost = cleanDisplayLine(props[PROTOTYPE_PROPS.sourceHost] || props["workbench.driver"], 64) || undefined;
  const sourcePath = cleanDisplayLine(props[PROTOTYPE_PROPS.sourcePath] || props["workbench.workspace"] || props["workbench.sourceRef"], 120) || undefined;
  const where = [sourceHost ? `host ${sourceHost}` : "", sourcePath ? `path ${sourcePath}` : ""].filter(Boolean).join(", ");
  const location = where ? ` (${where})` : "";
  return {
    code: "prototype-multifile-locked",
    error: `Item ${item.id} is a multi-file workstation prototype${location} and cannot be overwritten in place as single-file HTML. Edit it via its workbench session, or omit itemId to fork a new single-file prototype.`,
    ...(sourceHost ? { sourceHost } : {}),
    ...(sourcePath ? { sourcePath } : {}),
  };
}

/** Static web bundle limits & path rules ported from OS1 ADR 0330 (`siteBundle`). */
export const SITE_BUNDLE_MAX_FILES = 200;
export const SITE_BUNDLE_MAX_FILE_BYTES = 5 * 1024 * 1024;
export const SITE_BUNDLE_MAX_TOTAL_BYTES = 15 * 1024 * 1024;
export const SITE_BUNDLE_MAX_PATH_CHARS = 512;
export const SITE_BUNDLE_MAX_PATH_BYTES = 900;

const SITE_BUNDLE_ALLOWED_EXTS: ReadonlySet<string> = new Set([
  "html", "htm", "js", "mjs", "cjs", "css", "json", "map", "txt", "svg",
  "png", "jpg", "jpeg", "gif", "webp", "avif", "ico", "woff", "woff2", "ttf", "otf", "eot",
  "mp3", "wav", "ogg", "m4a", "mp4", "webm", "vtt", "wasm", "glb", "gltf", "bin", "xml",
  "webmanifest", "pdf", "csv", "md", "glsl",
]);

/** Raw char-code path validation for static site bundles (never normalizes; rejects traversal, dotfiles, `__` root, `?`, `#`, `%`). */
export function validateSiteBundlePath(rawPath: string): { ok: true } | { ok: false; error: string } {
  if (!rawPath || rawPath.length > SITE_BUNDLE_MAX_PATH_CHARS) {
    return { ok: false, error: `bundle path must be 1..${SITE_BUNDLE_MAX_PATH_CHARS} chars` };
  }
  if (new TextEncoder().encode(rawPath).length > SITE_BUNDLE_MAX_PATH_BYTES) {
    return { ok: false, error: `bundle path exceeds ${SITE_BUNDLE_MAX_PATH_BYTES} UTF-8 bytes` };
  }
  if (rawPath.startsWith("/") || rawPath.endsWith("/") || rawPath.includes("//")) {
    return { ok: false, error: `bundle path "${rawPath}" must be a clean relative POSIX path` };
  }
  for (let i = 0; i < rawPath.length; i++) {
    const code = rawPath.charCodeAt(i);
    if (code < 0x20 || code === 0x7f || code === 0x5c || code === 0x25 || code === 0x3f || code === 0x23) {
      return { ok: false, error: `bundle path "${rawPath}" contains a disallowed character` };
    }
  }
  const segments = rawPath.split("/");
  if (segments[0]!.startsWith("__")) {
    return { ok: false, error: `bundle root segment "${segments[0]}" is reserved` };
  }
  for (const seg of segments) {
    if (!seg || seg === "." || seg === ".." || seg.startsWith(".")) {
      return { ok: false, error: `bundle path "${rawPath}" contains a dot or empty segment` };
    }
  }
  const leaf = segments[segments.length - 1]!;
  const dot = leaf.lastIndexOf(".");
  const ext = dot > 0 ? leaf.slice(dot + 1).toLowerCase() : "";
  if (!ext || !SITE_BUNDLE_ALLOWED_EXTS.has(ext)) {
    return { ok: false, error: `bundle file extension ".${ext || "(none)"}" is not allowed` };
  }
  return { ok: true };
}

/** Validate a static site bundle manifest (file count, per-file/total caps, root `index.html`, case-folded uniqueness). */
export function validateSiteBundleManifest(
  files: ReadonlyArray<{ path: string; size: number }>,
): { ok: true; totalBytes: number } | { ok: false; error: string } {
  if (files.length === 0) return { ok: false, error: "bundle must include at least index.html" };
  if (files.length > SITE_BUNDLE_MAX_FILES) {
    return { ok: false, error: `bundle exceeds ${SITE_BUNDLE_MAX_FILES} files` };
  }
  let totalBytes = 0;
  let hasIndex = false;
  const seenFolded = new Set<string>();
  for (const file of files) {
    const check = validateSiteBundlePath(file.path);
    if (!check.ok) return check;
    if (!Number.isInteger(file.size) || file.size < 0 || file.size > SITE_BUNDLE_MAX_FILE_BYTES) {
      return { ok: false, error: `bundle file "${file.path}" exceeds ${SITE_BUNDLE_MAX_FILE_BYTES} bytes` };
    }
    const folded = file.path.toLowerCase();
    if (seenFolded.has(folded)) {
      return { ok: false, error: `bundle contains duplicate path "${file.path}"` };
    }
    seenFolded.add(folded);
    if (file.path === "index.html") hasIndex = true;
    totalBytes += file.size;
    if (totalBytes > SITE_BUNDLE_MAX_TOTAL_BYTES) {
      return { ok: false, error: `bundle exceeds ${SITE_BUNDLE_MAX_TOTAL_BYTES} bytes total` };
    }
  }
  if (!hasIndex) return { ok: false, error: "bundle must include a root index.html" };
  return { ok: true, totalBytes };
}

export function isPrototypeTier(value: unknown): value is PrototypeTier {
  return typeof value === "string" && (PROTOTYPE_TIERS as readonly string[]).includes(value);
}

export interface PrototypeBuildRequest {
  canvasId: string;
  prompt: string;
  tier?: PrototypeTier;
  title?: string;
  itemId?: string;
  actor?: Actor;
}

export interface PrototypeBuiltResponse {
  delegated: false;
  itemId: string;
  versionId: string;
  tier: "quick" | "standard";
  model: string;
  credentialRef: CredentialRef;
  /** True when the first HTML draft failed validation and a single bounded repair turn fixed it (ADR 0325). */
  repaired?: boolean;
}

export interface PrototypeDelegatedResponse {
  delegated: true;
  tier: "app";
  route: "/api/m/workbench/start";
  hint: string;
}

export type PrototypeBuildResponse = PrototypeBuiltResponse | PrototypeDelegatedResponse;

/** Explicit document roles that carry spec/build affordances (OS1 ADR 0352 D1). */
export type ExplicitSpecDocKind = "spec" | "brief" | "plan";

const WORKSPACE_EMBED_PROP_KEYS = ["workspace.url", "workspace.docId", "workspace.kind"] as const;

/** True when an item is backed by a Google Workspace embed/import (never treated as an implicit build spec). */
export function isWorkspaceDocumentItem(item: Pick<Item, "properties"> | null | undefined): boolean {
  const props = item?.properties;
  if (!props) return false;
  return WORKSPACE_EMBED_PROP_KEYS.some((key) => Boolean(props[key]));
}

/**
 * Explicit build-spec identity predicate (OS1 ADR 0352 D1 & R5 Amendment).
 *
 * Passive keyword heuristics are intentionally disallowed: build/spec chrome
 * and in-place revision targeting appear ONLY on explicit build plans,
 * explicit `/grill-me` briefs, or documents explicitly marked/created as a
 * build spec (`docKind === "spec"` and `docKindSource === "explicit"`).
 * Google Workspace docs/slides/sheets always return `false`.
 */
export function isExplicitBuildSpec(
  item: Pick<Item, "properties" | "title"> | null | undefined,
): boolean {
  if (!item || isWorkspaceDocumentItem(item)) return false;
  const props = item.properties ?? {};
  const kind = props[PROTOTYPE_PROPS.docKind];
  const source = props[PROTOTYPE_PROPS.docKindSource];
  if (kind === "plan" || kind === "brief") return true;
  if (kind === "spec" && source === "explicit") return true;
  return false;
}

/** Property patch for `Mark as build spec` (OS1 ADR 0352 D2). */
export function markAsBuildSpecProps(): Record<string, string> {
  return {
    [PROTOTYPE_PROPS.docKind]: "spec",
    [PROTOTYPE_PROPS.docKindSource]: "explicit",
  };
}

/** Property patch for `Unmark as spec` (OS1 ADR 0352 D2). */
export function unmarkBuildSpecProps(): Record<string, string> {
  return {
    [PROTOTYPE_PROPS.docKind]: "",
    [PROTOTYPE_PROPS.docKindSource]: "",
  };
}

const REQUESTS_NEW_DOC_RE =
  /\b(?:new|another|separate|fresh)\s+(?:doc|document|note|notes|spec|plan|brief|page|markdown)\b/i;

/**
 * R5 no-silent-overwrite target resolver (OS1 ADR 0352 Amendment, `c557ade1`).
 *
 * Returns the item ID to update in place, or `null` to create a new document:
 * 1. An explicit `targetItemId` always wins (unless it is a Google Workspace embed).
 * 2. A prompt asking for a new/separate document always returns `null`.
 * 3. Without `targetItemId`, unselected non-plan docs and Google Workspace embeds
 *    are NEVER implicitly overwritten; only a single selected explicit spec/plan
 *    may be updated in place.
 */
export function resolveImplicitSpecTarget(input: {
  prompt: string;
  targetItemId?: string | null;
  selectedItemIds?: readonly string[];
  items: Readonly<Record<string, Pick<Item, "id" | "title" | "properties">>>;
}): string | null {
  if (input.targetItemId) {
    const explicit = Object.prototype.hasOwnProperty.call(input.items, input.targetItemId)
      ? input.items[input.targetItemId]
      : undefined;
    if (!explicit || isWorkspaceDocumentItem(explicit)) return null;
    return explicit.id;
  }
  if (REQUESTS_NEW_DOC_RE.test(input.prompt.trim())) return null;

  const selected = (input.selectedItemIds ?? []).filter((id) =>
    Object.prototype.hasOwnProperty.call(input.items, id),
  );
  if (selected.length !== 1) return null;
  const candidate = input.items[selected[0]!];
  return isExplicitBuildSpec(candidate) ? candidate!.id : null;
}

/**
 * Floating toolbar `Build prototype` visibility gate for video items
 * (OS1 ADR 0352 D8, `3f817629`): visible only on non-shared canvases for
 * videos with explicit live-capture provenance (`video.omniLiveCapture === "true"`
 * or an incoming capture provenance edge). General videos stay buildable via
 * context menu / prompt without resting toolbar chrome.
 */
export function shouldShowVideoBuildPrototype(
  item: Pick<Item, "properties"> | null | undefined,
  opts: { isSharedCanvas?: boolean; hasCaptureProvenanceEdge?: boolean } = {},
): boolean {
  if (!item || opts.isSharedCanvas) return false;
  if (opts.hasCaptureProvenanceEdge) return true;
  const props = item.properties ?? {};
  return props["video.omniLiveCapture"] === "true" || props["omniLiveCapture"] === "true";
}

/**
 * Extract and validate self-contained HTML output from a model response.
 * Rejects empty output or external `<script src>` / `<link href>` pointing outside allowed origins.
 */
export function validateSelfContainedHtml(
  raw: string,
): { ok: true; html: string } | { ok: false; error: string } {
  const fenced = /```(?:html)?\s*([\s\S]*?)```/i.exec(raw);
  const candidate = (fenced ? fenced[1]! : raw).trim();
  if (!candidate) {
    return { ok: false, error: "prototype HTML output is empty" };
  }
  if (!/<(?:!doctype\s+html|html|body|main|div|section)\b/i.test(candidate)) {
    return { ok: false, error: "prototype output does not look like an HTML document" };
  }
  // Disallow arbitrary external script URLs (self-contained HTML only; jsdelivr CDN is permitted by content CSP).
  for (const match of candidate.matchAll(/<script\b[^>]*\bsrc\s*=\s*["']([^"']+)["']/gi)) {
    const src = match[1]!;
    if (!src.startsWith("https://cdn.jsdelivr.net/")) {
      return { ok: false, error: `external script "${src}" is not allowed in self-contained prototypes` };
    }
  }
  const html = /^<!doctype\s+html>/i.test(candidate) ? candidate : `<!doctype html>\n${candidate}`;
  return { ok: true, html };
}

/**
 * True when an interactive item mounts live on first click with zero `Interact`
 * screenshot gate (OS1 ADR 0360 D4): Lane 1 Working Views, MagicTools, and
 * Lane 2 bespoke dashboards are always live, while standalone product prototypes
 * keep their dormant screenshot gate.
 */
export function isAlwaysLivePrototypeSurface(
  item: Pick<Item, "properties"> | null | undefined,
): boolean {
  const mode = item?.properties?.[PROTOTYPE_PROPS.surfaceMode];
  return mode === "working_view" || mode === "magic_tool" || mode === "dashboard";
}

/** Bounded backup of a graduated Lane 1 Working View so server-side graduation remains reversible. */
export interface PriorWorkingViewRecord {
  readonly workingView: Record<string, unknown>;
  readonly workingViewState?: Record<string, unknown>;
  readonly graduatedAt: number;
}

const FORBIDDEN_VIEW_KEYS = new Set(["__proto__", "constructor", "prototype"]);

function hasForbiddenKeyRecursive(value: unknown, depth = 0): boolean {
  if (depth > 16 || value === null || typeof value !== "object") return false;
  if (Array.isArray(value)) return value.some((v) => hasForbiddenKeyRecursive(v, depth + 1));
  for (const key of Object.keys(value as Record<string, unknown>)) {
    if (FORBIDDEN_VIEW_KEYS.has(key)) return true;
    if (hasForbiddenKeyRecursive((value as Record<string, unknown>)[key], depth + 1)) return true;
  }
  return false;
}

/**
 * Validate a serialized or parsed `priorWorkingView` graduation backup within
 * {@link PRIOR_WORKING_VIEW_MAX_BYTES} (`65_536` UTF-8 bytes; OS1 ADR 0360 D8).
 */
export function normalizePriorWorkingView(raw: unknown): PriorWorkingViewRecord | null {
  let value = raw;
  if (typeof raw === "string") {
    if (!raw.trim() || new TextEncoder().encode(raw).length > PRIOR_WORKING_VIEW_MAX_BYTES) return null;
    try {
      value = JSON.parse(raw);
    } catch {
      return null;
    }
  }
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  if (hasForbiddenKeyRecursive(value)) return null;
  const rec = value as Record<string, unknown>;
  const wv = rec.workingView;
  if (!wv || typeof wv !== "object" || Array.isArray(wv)) return null;
  const state = rec.workingViewState;
  if (state !== undefined && (!state || typeof state !== "object" || Array.isArray(state))) return null;
  const graduatedAt = typeof rec.graduatedAt === "number" && Number.isFinite(rec.graduatedAt) ? rec.graduatedAt : 0;
  const normalized: PriorWorkingViewRecord = {
    workingView: wv as Record<string, unknown>,
    ...(state ? { workingViewState: state as Record<string, unknown> } : {}),
    graduatedAt,
  };
  const encoded = new TextEncoder().encode(JSON.stringify(normalized)).length;
  return encoded <= PRIOR_WORKING_VIEW_MAX_BYTES ? normalized : null;
}

/** Build a bounded JSON property backup when graduating a Working View to Lane 2 live HTML. */
export function buildGraduationPriorWorkingView(input: {
  workingView: Record<string, unknown>;
  workingViewState?: Record<string, unknown>;
  now?: number;
}): string | null {
  const rec = normalizePriorWorkingView({
    workingView: input.workingView,
    ...(input.workingViewState ? { workingViewState: input.workingViewState } : {}),
    graduatedAt: input.now ?? Date.now(),
  });
  return rec ? JSON.stringify(rec) : null;
}

/**
 * Resolve effective target item IDs for a MagicTool card (OS1 ADR 0360 W2-D1):
 * - Always excludes the MagicTool card itself (`toolItemId`).
 * - `create_new` returns `[]`.
 * - `pinned` filters `pinnedTargetIds` to existing compatible items.
 * - `follow_selection` prefers compatible items in `selectedIds`, retaining
 *   `lastCompatibleIds` when the user clicks the MagicTool card itself.
 */
export function resolveMagicToolTargets(input: {
  toolItemId: string;
  targetMode?: ControlTargetMode;
  pinnedTargetIds?: readonly string[];
  selectedIds?: readonly string[];
  lastCompatibleIds?: readonly string[];
  acceptsKinds?: readonly string[];
  items: Readonly<Record<string, Pick<Item, "id" | "properties">>>;
}): { readonly targetIds: string[]; readonly nextLastCompatibleIds: string[] } {
  const mode: ControlTargetMode =
    input.targetMode ?? ((input.pinnedTargetIds?.length ?? 0) > 0 ? "pinned" : "follow_selection");
  if (mode === "create_new") {
    return { targetIds: [], nextLastCompatibleIds: [] };
  }
  const acceptSet =
    input.acceptsKinds && input.acceptsKinds.length > 0
      ? new Set(input.acceptsKinds.map((k) => k.toLowerCase()))
      : null;
  const isCompatible = (id: string): boolean => {
    if (!id || id === input.toolItemId) return false;
    if (!Object.prototype.hasOwnProperty.call(input.items, id)) return false;
    if (!acceptSet) return true;
    const kind = (input.items[id]?.properties?.kind ?? "").toLowerCase();
    return acceptSet.has(kind);
  };
  const dedupe = (ids: readonly string[] | undefined): string[] => {
    const out: string[] = [];
    const seen = new Set<string>();
    for (const id of ids ?? []) {
      if (!seen.has(id) && isCompatible(id)) {
        seen.add(id);
        out.push(id);
      }
    }
    return out;
  };
  if (mode === "pinned") {
    const pinned = dedupe(input.pinnedTargetIds);
    return { targetIds: pinned, nextLastCompatibleIds: pinned };
  }
  const selected = input.selectedIds ?? [];
  const onlySelfSelected = selected.length === 1 && selected[0] === input.toolItemId;
  const liveSelected = dedupe(selected);
  if (liveSelected.length > 0) {
    return { targetIds: liveSelected, nextLastCompatibleIds: liveSelected };
  }
  if (onlySelfSelected) {
    const retained = dedupe(input.lastCompatibleIds);
    return { targetIds: retained, nextLastCompatibleIds: retained };
  }
  return { targetIds: [], nextLastCompatibleIds: [] };
}

/**
 * Strip canvas-specific bindings (`targetItemIds`, `targetNodeIds`,
 * `lastOutputItemId`, `lastOutputNodeId`) before saving a MagicTool into a
 * personal reusable library (OS1 ADR 0360 W2-D5).
 */
export function sanitizeMagicToolForLibrary<T extends Record<string, unknown>>(spec: T): Omit<
  T,
  "targetItemIds" | "targetNodeIds" | "lastOutputItemId" | "lastOutputNodeId"
> {
  const copy: Record<string, unknown> = {};
  for (const key of Object.keys(spec)) {
    if (
      key === "targetItemIds" ||
      key === "targetNodeIds" ||
      key === "lastOutputItemId" ||
      key === "lastOutputNodeId" ||
      FORBIDDEN_VIEW_KEYS.has(key)
    ) {
      continue;
    }
    copy[key] = spec[key];
  }
  return copy as Omit<T, "targetItemIds" | "targetNodeIds" | "lastOutputItemId" | "lastOutputNodeId">;
}

export const prototypeModule: CoreModule = {
  name: "@isocan/prototype",
  propertyKeys: [
    PROTOTYPE_PROPS.tier,
    PROTOTYPE_PROPS.prompt,
    PROTOTYPE_PROPS.delegatedSession,
    PROTOTYPE_PROPS.multiFile,
    PROTOTYPE_PROPS.sourceHost,
    PROTOTYPE_PROPS.sourcePath,
    PROTOTYPE_PROPS.docKind,
    PROTOTYPE_PROPS.docKindSource,
    PROTOTYPE_PROPS.surfaceMode,
    PROTOTYPE_PROPS.workingView,
    PROTOTYPE_PROPS.priorWorkingView,
    PROTOTYPE_PROPS.artifactState,
  ],
  contextPieces(canvas: CanvasContents): ContextPiece[] {
    const protos = Object.values(canvas.items)
      .filter((item) => Boolean(item.properties?.[PROTOTYPE_PROPS.tier]))
      .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
    if (protos.length === 0) return [];
    const list = protos
      .slice(0, 4)
      .map((i) => `${i.title} (${i.properties[PROTOTYPE_PROPS.tier]})`)
      .join(", ");
    return [
      {
        name: "Prototypes",
        source: "canvas",
        present: true,
        size: `${protos.length} prototype${protos.length === 1 ? "" : "s"} — ${list}`,
        updatedAt: protos[0]!.updatedAt,
      },
    ];
  },
};

export default prototypeModule;
