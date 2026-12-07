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
import { type BuiltinKind, type ItemKind } from "./kinds.js";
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
export declare const CONTENT_NODE_MAX_EDGE = 8192;
/**
 * Long-edge cap in world pixels for calibrated media placement.
 * Lifted to `undefined` in ADR 0358 (`5988c369`) so native media lands at 100%
 * pixels bounded only by {@link CONTENT_NODE_MAX_EDGE}.
 */
export declare const MEDIA_CALIBRATED_LONG_EDGE: number | undefined;
/** Readable width stops for document items at zoom 1.0 (ADR 0257). */
export declare const DOCUMENT_WIDTH_BAND: readonly number[];
/** Single source of truth for per-kind calibrated defaults, bounds, and caps. */
export declare const KIND_SIZE_POLICY: Record<BuiltinKind, KindSizePolicy>;
/** Look up the sizing policy for any built-in or module-contributed item kind. */
export declare function sizePolicyFor(kind: ItemKind): KindSizePolicy;
/**
 * Determine whether a media asset is a 2× Retina capture (`@2x` filename or
 * `>= 140` dpi PNG `pHYs` metadata) so 100% native placement lands at 1×
 * logical screen size (ADR 0358 `5988c369`).
 */
export declare function hiDpiScaleFor(opts: {
    filename?: string | null | undefined;
    dpiX?: number | null | undefined;
    dpiY?: number | null | undefined;
}): 1 | 2;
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
export declare function calibratedSizeFor(kind: ItemKind, natural?: Size2D, opts?: {
    nativeScale?: 1 | 2;
}): Size2D;
/**
 * 100% natural ("Actual size") box for an item, capped cleanly only by the
 * kind's `8192×8192` hard guardrail so oversized 8K+ assets stay controllable.
 */
export declare function actualSizeFor(kind: ItemKind, natural?: Size2D, opts?: {
    nativeScale?: 1 | 2;
}): Size2D;
export {};
