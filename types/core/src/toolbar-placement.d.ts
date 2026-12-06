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
 * **4-edge magnetic toolbar placement & above-chat stacking
 * (`@isocan/core/toolbar-placement`)** (OS1 `6fc4c25a`, Release 0357 Wave 1C).
 *
 * Pure geometry and persistence rules with zero DOM or framework dependencies:
 * - Persisted `ToolbarPlacement` model supporting 4 edges (`left | right | top | bottom`),
 *   `chat-top` stacking above an open side-docked chat drawer (with `fallbackEdge`),
 *   and normalized viewport-clamped `free` float with `horizontal | vertical` orientation.
 * - Backward-compatible migration from legacy `"left" | "right"` or `{ side }` values.
 * - Magnetic hit-testing priority: (1) `chat-top` band above open side-docked chat,
 *   (2) 56px open-canvas edge zones (suppressing occupied side-docked chat edge and
 *   lifting bottom placement above bottom-docked composer), (3) free-float drop.
 * - Effective placement resolution: auto-flips a same-side left/right toolbar to the
 *   opposite edge while side-docked chat is open, and parks `chat-top` on `fallbackEdge`
 *   when chat closes or docks bottom.
 */
export type ToolbarEdge = "left" | "right" | "top" | "bottom";
export type ToolbarSideEdge = "left" | "right";
export type ToolbarOrientation = "horizontal" | "vertical";
export type ChatDockPosition = "left" | "right" | "bottom" | "closed";
export type ToolbarPlacement = {
    readonly mode: "edge";
    readonly edge: ToolbarEdge;
} | {
    readonly mode: "chat-top";
    readonly fallbackEdge: ToolbarSideEdge;
} | {
    readonly mode: "free";
    readonly xRatio: number;
    readonly yRatio: number;
    readonly orientation: ToolbarOrientation;
};
export declare const DEFAULT_TOOLBAR_PLACEMENT: ToolbarPlacement;
/** Open-canvas magnetic edge snap zone width in screen pixels. */
export declare const TOOLBAR_EDGE_SNAP_PX = 56;
/** Height of the chat-top magnetic drop band above an open side-docked chat drawer. */
export declare const TOOLBAR_CHAT_TOP_BAND_PX = 64;
/** Composer top offset when toolbar stacks in `chat-top` mode (6px → 54px). */
export declare const TOOLBAR_CHAT_TOP_COMPOSER_OFFSET_PX = 54;
/**
 * Parse and migrate persisted toolbar placement values, accepting legacy
 * `"left" | "right"` strings and `{ side: "left" | "right" }` objects.
 */
export declare function parseToolbarPlacement(raw: unknown): ToolbarPlacement;
/** Orientation implied by an effective toolbar placement. */
export declare function toolbarOrientationFor(placement: ToolbarPlacement): ToolbarOrientation;
/** Flip a free-floating toolbar between vertical and horizontal orientations. */
export declare function flipFreeToolbarOrientation(placement: ToolbarPlacement): ToolbarPlacement;
/** Keyboard arrow-key move for toolbar edge docking (`ArrowLeft/Right/Up/Down`). */
export declare function nudgeToolbarEdge(key: "ArrowLeft" | "ArrowRight" | "ArrowUp" | "ArrowDown"): ToolbarPlacement;
export interface ToolbarDropContext {
    /** Pointer X in viewport pixels. */
    readonly x: number;
    /** Pointer Y in viewport pixels. */
    readonly y: number;
    readonly viewportWidth: number;
    readonly viewportHeight: number;
    readonly chatDock: ChatDockPosition;
    /** Width of the open side-docked chat drawer in px (0 when closed or bottom-docked). */
    readonly chatDrawerWidth?: number;
    /** Bottom inset reserved by a bottom-docked composer pill/card in px. */
    readonly bottomComposerInset?: number;
    /** Orientation preserved when dropping into `free` mode. */
    readonly currentOrientation?: ToolbarOrientation;
    /** Fallback edge preserved when snapping to `chat-top`. */
    readonly fallbackEdge?: ToolbarSideEdge;
}
/**
 * Pure magnetic hit-testing for toolbar drag-and-drop (OS1 `6fc4c25a`):
 * 1. `chat-top` band above an open side-docked chat drawer.
 * 2. 56px open-canvas edge zones (suppressing the edge occupied by a side-docked
 *    chat drawer and lifting the bottom snap zone above a bottom-docked composer).
 * 3. Viewport-clamped `free` float preserving dragged orientation.
 */
export declare function resolveToolbarDrop(ctx: ToolbarDropContext): ToolbarPlacement;
/**
 * Resolve the effective rendered placement given the current chat dock state:
 * - Same-side left/right edge auto-flips to the opposite edge while side-docked
 *   chat is open, returning to the stored edge on close.
 * - `chat-top` parks temporarily on `fallbackEdge` when chat closes or docks bottom.
 */
export declare function resolveEffectiveToolbarPlacement(stored: ToolbarPlacement, chatDock: ChatDockPosition): ToolbarPlacement;
