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
 * **Node chrome zoom degradation** (Open Stitch phase 1B, ADR 0146).
 *
 * "A zoomed-out board is a map, and a map of info icons is noise." Every card
 * has a screen-constant label row holding three pieces: the kind icon (the map
 * marker and drag handle), the title, and auxiliary info icons. As zoom falls:
 *
 * 1. Info icons shed below 33% zoom.
 * 2. The title sheds when the card has less than 56 screen pixels of width.
 * 3. The kind icon NEVER sheds.
 *
 * Pure arithmetic so both the canvas renderer and tests share one answer.
 */
/** Zoom floor below which secondary info icons (badges, timestamps, counts) shed. */
export declare const CHROME_INFO_MIN_ZOOM = 0.33;
/** Screen-pixel width floor below which the item title sheds. */
export declare const CHROME_TITLE_MIN_WIDTH_PX = 56;
/** Optional interaction state and user preferences affecting chrome visibility. */
interface NodeChromeOptions {
    /** Pointer is currently over the card. */
    hovered?: boolean;
    /** Card is currently selected. */
    selected?: boolean;
    /** When true, title and info icons stay hidden until hovered or selected. */
    hoverReveal?: boolean;
    /** Optional user-configured zoom threshold below which non-hovered labels hide. */
    hideBelowZoom?: number;
}
/** Which parts of a card's label row should render at the current zoom and screen width. */
interface NodeChromeVisibility {
    /** The map marker — always true; never sheds at any zoom. */
    kindIcon: true;
    /** Whether the title text has room and is permitted to render. */
    title: boolean;
    /** Whether secondary info icons (version badge, status pills, comment counts) render. */
    infoIcons: boolean;
    /** True whenever any chrome piece renders (always true because `kindIcon` never sheds). */
    labelRow: true;
}
/**
 * Compute which parts of a node's label row should show at `zoom` and
 * `screenWidthPx`. Pure arithmetic with no DOM or framework coupling.
 */
export declare function nodeChromeVisibility(zoom: number, screenWidthPx: number, opts?: NodeChromeOptions): NodeChromeVisibility;
/** Unified Figma-blue selection border token across light & dark themes (OS1 ADR 0339). */
export declare const SELECTION_ACCENT_COLOR = "#0c8ce9";
/** Minimum rendered width or height in screen px below which zoomed-out resize handles hide. */
export declare const MIN_HANDLE_SCREEN_PX = 24;
/**
 * Whether corner resize handles should render for a selected node (OS1 ADR 0339).
 *
 * Always `true` at `zoom >= 1` so short single-line text items keep corner handles
 * at 100%+ zoom; hides only when zoomed out (`zoom < 1`) and rendered width or
 * height falls below `MIN_HANDLE_SCREEN_PX` (24 px).
 */
export declare function shouldShowResizeHandles(width: number, height: number, zoom: number): boolean;
/** Lower bound of the neutral zoom band where cards remain naturally `height: auto`. */
export declare const RESPONSIVE_ZOOM_NEUTRAL_MIN = 0.8;
/** Upper bound of the neutral zoom band where cards remain naturally `height: auto`. */
export declare const RESPONSIVE_ZOOM_NEUTRAL_MAX = 1.2;
/** Quantized responsive zoom band so pan/zoom gestures avoid per-frame React re-renders. */
export type ResponsiveZoomBand = 0.5 | 1 | 1.5;
/** Quantize continuous zoom into `0.5` (<0.8), `1` (0.8..1.2), or `1.5` (>1.2) (OS1 ADR 0339). */
export declare function quantizeResponsiveZoomBand(zoom: number): ResponsiveZoomBand;
/** True outside `0.8..1.2` zoom when cards lock `naturalHeight` with `overflow: hidden` (OS1 ADR 0339). */
export declare function shouldLockNaturalHeight(zoom: number): boolean;
/**
 * Attribute marking in-node markdown footers and strips that participate in
 * ADR 0339 / ADR 0352 D6 responsive zoom scaling (`50%..200%`).
 */
export declare const RESPONSIVE_NODE_CHROME_ATTR = "data-responsive-node-chrome";
/**
 * Compute the inverse-compensated typography/chrome scale for in-node document
 * footers and inline strips (`50%..200%` zoom, OS1 ADR 0352 D6).
 *
 * Uses the quantized zoom band (`0.5 | 1 | 1.5`) so panning/zooming never
 * triggers per-frame layout thrash while keeping footers legible when zoomed out.
 */
export declare function computeResponsiveChromeScale(zoom: number): {
    readonly band: ResponsiveZoomBand;
    readonly fontScale: number;
    readonly compact: boolean;
};
/** Clamped responsive inner viewport width (`360..1440` px) for zoomed dashboard/site frames (OS1 ADR 0339). */
export declare function computeResponsiveInterfaceViewport(cardWidth: number, zoom: number, opts?: {
    minWidth?: number;
    maxWidth?: number;
}): {
    innerWidth: number;
    cssScale: number;
};
export declare const FOCUS_MOBILE_MAX_WIDTH = 500;
export declare const FOCUS_TABLET_MAX_WIDTH = 1024;
export declare const FOCUS_WEB_VIEWPORT_ASPECT: number;
/**
 * Canonical above-the-fold Focus viewport height for screen/HTML items
 * (Stitch `focusViewport.ts`): `<= 500` mobile (390×884), `501..1024` tablet
 * (768×1024), `> 1024` desktop (16:10). Returns `undefined` for document/markdown
 * items so they keep width-only 1:1 framing instead of device-ratio clamping.
 */
export declare function resolveFocusViewportHeight(width: number, opts?: {
    kind?: string;
}): number | undefined;
export interface FocusFrameLayout {
    readonly scale: number;
    readonly frameWidth: number;
    readonly frameHeight: number;
    readonly iframeHeight: number;
    /** Unscaled crop height for native iframe scroll (identical across View/Edit/Interact), or null when un-cropped. */
    readonly cropHeight: number | null;
    readonly left: number;
    readonly top: number;
}
/**
 * Compute crisp `scale <= 1` Focus frame geometry (Stitch `focusLayout.ts`):
 * frames `Math.min(nodeHeight, viewportHeight)` above the fold while taller
 * screens crop to `iframeHeight` and scroll natively inside the frame.
 */
export declare function computeFocusFrameLayout(input: {
    stageWidth: number;
    stageHeight: number;
    nodeWidth: number;
    nodeHeight: number;
    insets?: {
        top?: number;
        right?: number;
        bottom?: number;
        left?: number;
    } | undefined;
    viewportHeight?: number | undefined;
}): FocusFrameLayout;
export {};
