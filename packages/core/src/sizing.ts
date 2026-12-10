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
 * **Calibrated per-kind sizing** (Open Stitch phase 1B, ADR 0257, amended by
 * ADR 0358 `5988c369`).
 *
 * Zoom 1.0 is reading distance: media items land at 100% of their natural
 * pixels (halved for `@2x` / 144 dpi Retina screenshots) bounded only by the
 * `8192×8192` safety guardrail; documents live in a readable 480/640/800 width
 * band; screens default to a native desktop viewport (1280×800) or their
 * declared natural viewport; manual resize caps are lifted to `8192×8192`.
 *
 * Keeping defaults, clamps, caps and reading bands in one table per built-in
 * kind stops initial placement, resizer bounds, and `--actual-size` from
 * drifting apart.
 */

import { isBuiltinKind, type BuiltinKind, type ItemKind } from "./kinds.ts";

/** Explicit width and height in canvas world units. */
export interface Size2D {
  width: number;
  height: number;
}

/** Per-kind sizing contract used for initial drop, resize clamping, and actual-size resets. */
interface KindSizePolicy {
  /** Initial width at zoom 1.0 when no natural size is known. */
  defaultWidth: number;
  /** Initial height at zoom 1.0 when no natural size is known. */
  defaultHeight: number;
  /** Minimum legal width when resizing or clamping. */
  minWidth: number;
  /** Minimum legal height when resizing or clamping. */
  minHeight: number;
  /** Maximum legal width for calibrated placement and actual-size resets. */
  maxWidth: number;
  /** Maximum legal height for calibrated placement and actual-size resets. */
  maxHeight: number;
  /** Maximum long edge on initial drop for media kinds (true pixels below this cap). */
  mediaCapLongEdge?: number;
  /** Readable width stops for prose/document items (snapped on initial calibrated sizing). */
  widthBand?: readonly number[];
  /** Preserve aspect ratio when scaling natural dimensions into bounds. */
  lockAspect?: boolean;
}

/** Universal manual-resize & native-media safety guardrail in world pixels (ADR 0358). */
export const CONTENT_NODE_MAX_EDGE = 8192;

/**
 * Long-edge cap in world pixels for calibrated media placement.
 * Lifted to `undefined` in ADR 0358 (`5988c369`) so native media lands at 100%
 * pixels bounded only by {@link CONTENT_NODE_MAX_EDGE}.
 */
export const MEDIA_CALIBRATED_LONG_EDGE: number | undefined = undefined;

/** Readable width stops for document items at zoom 1.0 (ADR 0257). */
export const DOCUMENT_WIDTH_BAND: readonly number[] = [480, 640, 800];

/** Single source of truth for per-kind calibrated defaults, bounds, and caps. */
export const KIND_SIZE_POLICY: Record<BuiltinKind, KindSizePolicy> = {
  image: {
    defaultWidth: 640,
    defaultHeight: 480,
    minWidth: 64,
    minHeight: 64,
    maxWidth: CONTENT_NODE_MAX_EDGE,
    maxHeight: CONTENT_NODE_MAX_EDGE,
    lockAspect: true,
  },
  video: {
    defaultWidth: 640,
    defaultHeight: 360,
    minWidth: 160,
    minHeight: 90,
    maxWidth: CONTENT_NODE_MAX_EDGE,
    maxHeight: CONTENT_NODE_MAX_EDGE,
    lockAspect: true,
  },
  screen: {
    defaultWidth: 1280,
    defaultHeight: 800,
    minWidth: 240,
    minHeight: 200,
    maxWidth: CONTENT_NODE_MAX_EDGE,
    maxHeight: CONTENT_NODE_MAX_EDGE,
  },
  site: {
    defaultWidth: 1280,
    defaultHeight: 800,
    minWidth: 320,
    minHeight: 240,
    maxWidth: CONTENT_NODE_MAX_EDGE,
    maxHeight: CONTENT_NODE_MAX_EDGE,
  },
  document: {
    defaultWidth: 640,
    defaultHeight: 480,
    minWidth: 240,
    minHeight: 160,
    maxWidth: CONTENT_NODE_MAX_EDGE,
    maxHeight: CONTENT_NODE_MAX_EDGE,
    widthBand: DOCUMENT_WIDTH_BAND,
  },
  text: {
    defaultWidth: 240,
    defaultHeight: 240,
    minWidth: 120,
    minHeight: 48,
    maxWidth: CONTENT_NODE_MAX_EDGE,
    maxHeight: CONTENT_NODE_MAX_EDGE,
  },
  drawing: {
    defaultWidth: 480,
    defaultHeight: 360,
    minWidth: 48,
    minHeight: 48,
    maxWidth: CONTENT_NODE_MAX_EDGE,
    maxHeight: CONTENT_NODE_MAX_EDGE,
    lockAspect: true,
  },
  canvas: {
    defaultWidth: 480,
    defaultHeight: 320,
    minWidth: 200,
    minHeight: 140,
    maxWidth: CONTENT_NODE_MAX_EDGE,
    maxHeight: CONTENT_NODE_MAX_EDGE,
  },
  other: {
    defaultWidth: 360,
    defaultHeight: 240,
    minWidth: 120,
    minHeight: 80,
    maxWidth: CONTENT_NODE_MAX_EDGE,
    maxHeight: CONTENT_NODE_MAX_EDGE,
  },
};

function validNatural(natural: Size2D | undefined): natural is Size2D {
  return (
    natural !== undefined &&
    Number.isFinite(natural.width) &&
    Number.isFinite(natural.height) &&
    natural.width > 0 &&
    natural.height > 0
  );
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

function roundSize(width: number, height: number): Size2D {
  return {
    width: Math.max(1, Math.round(width)),
    height: Math.max(1, Math.round(height)),
  };
}

function nearestBandStop(width: number, band: readonly number[]): number {
  let best = band[0]!;
  let bestDist = Math.abs(width - best);
  for (let i = 1; i < band.length; i++) {
    const candidate = band[i]!;
    const dist = Math.abs(width - candidate);
    if (dist < bestDist) {
      best = candidate;
      bestDist = dist;
    }
  }
  return best;
}

function fitWithinBounds(width: number, height: number, policy: KindSizePolicy, preserveAspect: boolean): Size2D {
  let w = width;
  let h = height;
  if (preserveAspect && w > 0 && h > 0) {
    if (w > policy.maxWidth || h > policy.maxHeight) {
      const scale = Math.min(policy.maxWidth / w, policy.maxHeight / h);
      w *= scale;
      h *= scale;
    }
    if (w < policy.minWidth || h < policy.minHeight) {
      const scale = Math.max(policy.minWidth / w, policy.minHeight / h);
      w = Math.min(policy.maxWidth, w * scale);
      h = Math.min(policy.maxHeight, h * scale);
    }
    return roundSize(clamp(w, policy.minWidth, policy.maxWidth), clamp(h, policy.minHeight, policy.maxHeight));
  }
  return roundSize(clamp(w, policy.minWidth, policy.maxWidth), clamp(h, policy.minHeight, policy.maxHeight));
}

/** Look up the sizing policy for any built-in or module-contributed item kind. */
export function sizePolicyFor(kind: ItemKind): KindSizePolicy {
  return isBuiltinKind(kind) ? KIND_SIZE_POLICY[kind] : KIND_SIZE_POLICY.other;
}

const HI_DPI_FILENAME_RE = /@2x(?:\.[^./\\]+)?$/i;
const HI_DPI_MIN_THRESHOLD = 140;

/**
 * Determine whether a media asset is a 2× Retina capture (`@2x` filename or
 * `>= 140` dpi PNG `pHYs` metadata) so 100% native placement lands at 1×
 * logical screen size (ADR 0358 `5988c369`).
 */
export function hiDpiScaleFor(opts: {
  filename?: string | null | undefined;
  dpiX?: number | null | undefined;
  dpiY?: number | null | undefined;
}): 1 | 2 {
  if (opts.filename && HI_DPI_FILENAME_RE.test(opts.filename.trim())) return 2;
  const x = opts.dpiX ?? 0;
  const y = opts.dpiY ?? 0;
  if (x >= HI_DPI_MIN_THRESHOLD && (y === 0 || y >= HI_DPI_MIN_THRESHOLD)) return 2;
  return 1;
}

/**
 * Calibrated reading-distance size for an item on initial drop (zoom 1.0).
 *
 * - Media kinds (`image`, `video`, `drawing`) land at 100% natural pixels
 *   (halved when `opts.nativeScale === 2` for Retina captures) bounded only by
 *   {@link CONTENT_NODE_MAX_EDGE} (`8192×8192`; ADR 0358).
 * - Documents snap to the nearest width in the 480 / 640 / 800 reading band.
 * - Screens and sites keep their natural viewport (or 1280×800 by default).
 * - Missing or invalid natural dimensions fall back to the kind's default box.
 */
export function calibratedSizeFor(
  kind: ItemKind,
  natural?: Size2D,
  opts?: { nativeScale?: 1 | 2 },
): Size2D {
  const policy = sizePolicyFor(kind);
  if (!validNatural(natural)) {
    return { width: policy.defaultWidth, height: policy.defaultHeight };
  }

  const div = opts?.nativeScale === 2 ? 2 : 1;
  let w = natural.width / div;
  let h = natural.height / div;

  if (policy.mediaCapLongEdge !== undefined) {
    const longEdge = Math.max(w, h);
    if (longEdge > policy.mediaCapLongEdge) {
      const scale = policy.mediaCapLongEdge / longEdge;
      w *= scale;
      h *= scale;
    }
    return fitWithinBounds(w, h, policy, true);
  }

  if (policy.widthBand && policy.widthBand.length > 0) {
    const snappedW = nearestBandStop(w, policy.widthBand);
    return roundSize(snappedW, clamp(h, policy.minHeight, policy.maxHeight));
  }

  return fitWithinBounds(w, h, policy, Boolean(policy.lockAspect));
}

/**
 * 100% natural ("Actual size") box for an item, capped cleanly only by the
 * kind's `8192×8192` hard guardrail so oversized 8K+ assets stay controllable.
 */
export function actualSizeFor(
  kind: ItemKind,
  natural?: Size2D,
  opts?: { nativeScale?: 1 | 2 },
): Size2D {
  const policy = sizePolicyFor(kind);
  if (!validNatural(natural)) {
    return { width: policy.defaultWidth, height: policy.defaultHeight };
  }
  const div = opts?.nativeScale === 2 ? 2 : 1;
  return fitWithinBounds(
    natural.width / div,
    natural.height / div,
    policy,
    Boolean(policy.lockAspect || policy.mediaCapLongEdge),
  );
}

// ---------- Media aspect inheritance & fitted-box guard (OS1 ADR 0367 Wave 1)

/** Canonical supported media aspect-ratio labels (`width:height`). */
export const MEDIA_ASPECT_RATIOS = [
  "1:1",
  "16:9",
  "9:16",
  "4:3",
  "3:4",
  "3:2",
  "2:3",
  "21:9",
  "4:5",
  "5:4",
] as const;

type MediaAspectRatio = (typeof MEDIA_ASPECT_RATIOS)[number];

/** How a media aspect ratio was selected (`arg > prompt > source > default`). */
type MediaAspectSource = "arg" | "prompt" | "source" | "default";

/** Visual source descriptor accepted by {@link singleSourceMediaAspect} and {@link resolveInheritedMediaAspect}. */
export interface MediaAspectSourceNode {
  readonly id?: string | undefined;
  readonly kind?: string | undefined;
  readonly width?: number | undefined;
  readonly height?: number | undefined;
  readonly naturalWidth?: number | undefined;
  readonly naturalHeight?: number | undefined;
}

const ASPECT_RATIO_VALUES: Readonly<Record<MediaAspectRatio, number>> = {
  "1:1": 1,
  "16:9": 16 / 9,
  "9:16": 9 / 16,
  "4:3": 4 / 3,
  "3:4": 3 / 4,
  "3:2": 3 / 2,
  "2:3": 2 / 3,
  "21:9": 21 / 9,
  "4:5": 4 / 5,
  "5:4": 5 / 4,
};

const VISUAL_MEDIA_KINDS = new Set(["image", "video", "drawing", "sketch", "screen", "site", "figma"]);

function normalizeAspectArg(
  raw: string | null | undefined,
  allowed: readonly MediaAspectRatio[] = MEDIA_ASPECT_RATIOS,
): MediaAspectRatio | null {
  if (typeof raw !== "string") return null;
  const cleaned = raw.trim().replace(/\s+/g, "");
  if (!cleaned) return null;
  const normalized = cleaned.replace(/[x×/]/gi, ":");
  return (allowed as readonly string[]).includes(normalized) ? (normalized as MediaAspectRatio) : null;
}

function positivePair(width: unknown, height: unknown): Size2D | null {
  if (
    typeof width === "number" &&
    typeof height === "number" &&
    Number.isFinite(width) &&
    Number.isFinite(height) &&
    width > 0 &&
    height > 0
  ) {
    return { width, height };
  }
  return null;
}

function nearestMediaAspect(
  width: number,
  height: number,
  allowed: readonly MediaAspectRatio[] = MEDIA_ASPECT_RATIOS,
): MediaAspectRatio {
  const ratio = width / height;
  let best: MediaAspectRatio = allowed[0] ?? "1:1";
  let bestDelta = Infinity;
  for (const label of allowed) {
    const delta = Math.abs(Math.log(ratio / ASPECT_RATIO_VALUES[label]));
    if (delta < bestDelta) {
      bestDelta = delta;
      best = label;
    }
  }
  return best;
}

/**
 * Extract an explicit aspect ratio mentioned in a user prompt (e.g. `"16:9"`,
 * `"9:16"`, `"vertical"`, `"portrait"`, `"widescreen"`, `"square"`).
 */
export function parsePromptMediaAspect(
  prompt: string | null | undefined,
  allowed: readonly MediaAspectRatio[] = MEDIA_ASPECT_RATIOS,
): MediaAspectRatio | null {
  if (typeof prompt !== "string" || !prompt.trim()) return null;
  const explicit = /\b(21|16|9|5|4|3|2|1)\s*[:/×x]\s*(21|16|9|5|4|3|2|1)\b/i.exec(prompt);
  if (explicit) {
    const candidate = `${explicit[1]}:${explicit[2]}`;
    const exact = normalizeAspectArg(candidate, allowed);
    if (exact) return exact;
  }
  const lower = prompt.toLowerCase();
  if (/\b(?:ultrawide|cinemascope|anamorphic)\b/.test(lower)) {
    return normalizeAspectArg("21:9", allowed) ?? normalizeAspectArg("16:9", allowed);
  }
  if (/\b(?:vertical|portrait|mobile|story|stories|reel|reels|tiktok|shorts)\b/.test(lower)) {
    return normalizeAspectArg("9:16", allowed) ?? normalizeAspectArg("3:4", allowed);
  }
  if (/\b(?:widescreen|landscape|wide\s+shot|cinematic\s+wide)\b/.test(lower)) {
    return normalizeAspectArg("16:9", allowed);
  }
  if (/\bsquare\b/.test(lower)) {
    return normalizeAspectArg("1:1", allowed);
  }
  return null;
}

/**
 * Infer a media aspect ratio strictly when there is **exactly one unique visual
 * source** (OS1 ADR 0367 Wave 1 Slice B):
 * - Ignores non-visual sources (e.g. `document`, `text`, `canvas`, `other`).
 * - Deduplicates repeated references to the same `id`.
 * - Evaluates `drawing`/`sketch` live box dimensions ahead of stale natural metadata.
 * - Pairs width/height strictly from the same object via `positivePair`.
 * - Returns `null` when 0 or 2+ distinct visual sources are supplied, or when
 *   `hasUnmatchedExtraSourceUrl` signals ambiguity.
 */
export function singleSourceMediaAspect(
  sources: readonly MediaAspectSourceNode[] | null | undefined,
  opts: {
    readonly allowed?: readonly MediaAspectRatio[];
    readonly hasUnmatchedExtraSourceUrl?: boolean;
  } = {},
): MediaAspectRatio | null {
  if (opts.hasUnmatchedExtraSourceUrl) return null;
  if (!sources || sources.length === 0) return null;

  const allowed = opts.allowed ?? MEDIA_ASPECT_RATIOS;
  const uniqueVisual: MediaAspectSourceNode[] = [];
  const seenIds = new Set<string>();

  for (const node of sources) {
    if (!node) continue;
    const kind = (node.kind ?? "image").toLowerCase();
    if (!VISUAL_MEDIA_KINDS.has(kind)) continue;
    if (node.id) {
      if (seenIds.has(node.id)) continue;
      seenIds.add(node.id);
    }
    uniqueVisual.push(node);
    if (uniqueVisual.length > 1) return null;
  }

  const single = uniqueVisual[0];
  if (!single) return null;

  const kind = (single.kind ?? "image").toLowerCase();
  const isDrawing = kind === "drawing" || kind === "sketch";
  // Drawings evaluate live box dimensions ahead of stale raster metadata (OS1 `0b9b0b2b`).
  const dims = isDrawing
    ? positivePair(single.width, single.height) ?? positivePair(single.naturalWidth, single.naturalHeight)
    : positivePair(single.naturalWidth, single.naturalHeight) ?? positivePair(single.width, single.height);

  if (!dims) return null;
  return nearestMediaAspect(dims.width, dims.height, allowed);
}

/**
 * Resolve media aspect ratio using strict OS1 ADR 0367 precedence:
 * `explicit arg > prompt cue > single unique visual source > default`.
 */
export function resolveInheritedMediaAspect(opts: {
  readonly aspectRatio?: string | null | undefined;
  readonly prompt?: string | null | undefined;
  readonly sources?: readonly MediaAspectSourceNode[] | null | undefined;
  readonly allowed?: readonly MediaAspectRatio[];
  readonly defaultAspect?: MediaAspectRatio;
  readonly hasUnmatchedExtraSourceUrl?: boolean;
}): { readonly aspectRatio: MediaAspectRatio; readonly source: MediaAspectSource } {
  const allowed = opts.allowed ?? MEDIA_ASPECT_RATIOS;
  const fallback = opts.defaultAspect ?? (allowed.includes("1:1") ? "1:1" : allowed[0] ?? "16:9");

  const fromArg = normalizeAspectArg(opts.aspectRatio, allowed);
  if (fromArg) return { aspectRatio: fromArg, source: "arg" };

  const fromPrompt = parsePromptMediaAspect(opts.prompt, allowed);
  if (fromPrompt) return { aspectRatio: fromPrompt, source: "prompt" };

  const fromSource = singleSourceMediaAspect(opts.sources, {
    allowed,
    ...(opts.hasUnmatchedExtraSourceUrl ? { hasUnmatchedExtraSourceUrl: true } : {}),
  });
  if (fromSource) return { aspectRatio: fromSource, source: "source" };

  return { aspectRatio: fallback, source: "default" };
}

/**
 * Compute an area-preserving canvas placeholder box matching a nominal media
 * aspect ratio within 2% (ADR 0367 Wave 1 consequence note for `4:3`, `3:4`,
 * `21:9`, `9:16`, etc.), clamped to the kind's size policy bounds.
 */
export function sizeForMediaAspect(
  kind: "image" | "video",
  aspectRatio: MediaAspectRatio,
  baseArea?: number,
): Size2D {
  const policy = KIND_SIZE_POLICY[kind];
  const area = baseArea ?? policy.defaultWidth * policy.defaultHeight;
  const ratio = ASPECT_RATIO_VALUES[aspectRatio] ?? 1;
  const width = Math.sqrt(area * ratio);
  const height = width / ratio;
  return fitWithinBounds(width, height, policy, true);
}

/**
 * Decide whether an already-fitted or user-resized media item box should be
 * preserved against an incoming stale background delta (OS1 `427812ef`
 * `preserveFittedMediaBox`). Allows updates when the version/content changed,
 * when `incoming.userResized === true`, or when the incoming resize preserves
 * the current aspect ratio within 2%.
 */
export function shouldPreserveFittedMediaBox(
  current: {
    readonly width: number;
    readonly height: number;
    readonly versionId?: string | undefined;
    readonly userResized?: boolean | undefined;
    readonly nativeFit?: boolean | undefined;
  },
  incoming: {
    readonly width?: number | undefined;
    readonly height?: number | undefined;
    readonly versionId?: string | undefined;
    readonly userResized?: boolean | undefined;
  },
): boolean {
  if (incoming.width === undefined || incoming.height === undefined) return false;
  if (incoming.userResized === true) return false;
  if (incoming.versionId && current.versionId && incoming.versionId !== current.versionId) {
    return false;
  }
  if (!current.userResized && !current.nativeFit) return false;
  const curDims = positivePair(current.width, current.height);
  const incDims = positivePair(incoming.width, incoming.height);
  if (!curDims || !incDims) return false;
  const curRatio = curDims.width / curDims.height;
  const incRatio = incDims.width / incDims.height;
  const relDiff = Math.abs(incRatio - curRatio) / curRatio;
  // Preserve when a background patch tries to snap a fitted/user-resized box to
  // a different aspect ratio (>2% drift) without changing the underlying media.
  return relDiff > 0.02;
}
