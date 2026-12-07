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
