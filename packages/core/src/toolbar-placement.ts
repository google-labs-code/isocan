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

export type ToolbarPlacement =
  | { readonly mode: "edge"; readonly edge: ToolbarEdge }
  | { readonly mode: "chat-top"; readonly fallbackEdge: ToolbarSideEdge }
  | {
      readonly mode: "free";
      readonly xRatio: number;
      readonly yRatio: number;
      readonly orientation: ToolbarOrientation;
    };

export const DEFAULT_TOOLBAR_PLACEMENT: ToolbarPlacement = {
  mode: "edge",
  edge: "left",
};

/** Open-canvas magnetic edge snap zone width in screen pixels. */
export const TOOLBAR_EDGE_SNAP_PX = 56;
/** Height of the chat-top magnetic drop band above an open side-docked chat drawer. */
export const TOOLBAR_CHAT_TOP_BAND_PX = 64;
/** Composer top offset when toolbar stacks in `chat-top` mode (6px → 54px). */
export const TOOLBAR_CHAT_TOP_COMPOSER_OFFSET_PX = 54;

function clampRatio(value: number): number {
  if (!Number.isFinite(value)) return 0.5;
  return Math.min(0.96, Math.max(0.04, value));
}

function isToolbarEdge(v: unknown): v is ToolbarEdge {
  return v === "left" || v === "right" || v === "top" || v === "bottom";
}

function isSideEdge(v: unknown): v is ToolbarSideEdge {
  return v === "left" || v === "right";
}

/**
 * Parse and migrate persisted toolbar placement values, accepting legacy
 * `"left" | "right"` strings and `{ side: "left" | "right" }` objects.
 */
export function parseToolbarPlacement(raw: unknown): ToolbarPlacement {
  if (raw === "left" || raw === "right") {
    return { mode: "edge", edge: raw };
  }
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    return DEFAULT_TOOLBAR_PLACEMENT;
  }
  const rec = raw as Record<string, unknown>;
  if (rec["mode"] === "edge" && isToolbarEdge(rec["edge"])) {
    return { mode: "edge", edge: rec["edge"] };
  }
  if (rec["mode"] === "chat-top") {
    return {
      mode: "chat-top",
      fallbackEdge: isSideEdge(rec["fallbackEdge"]) ? rec["fallbackEdge"] : "left",
    };
  }
  if (rec["mode"] === "free") {
    return {
      mode: "free",
      xRatio: clampRatio(typeof rec["xRatio"] === "number" ? rec["xRatio"] : 0.5),
      yRatio: clampRatio(typeof rec["yRatio"] === "number" ? rec["yRatio"] : 0.5),
      orientation: rec["orientation"] === "horizontal" ? "horizontal" : "vertical",
    };
  }
  if (isSideEdge(rec["side"])) {
    return { mode: "edge", edge: rec["side"] };
  }
  return DEFAULT_TOOLBAR_PLACEMENT;
}

/** Orientation implied by an effective toolbar placement. */
export function toolbarOrientationFor(placement: ToolbarPlacement): ToolbarOrientation {
  if (placement.mode === "free") return placement.orientation;
  if (placement.mode === "chat-top") return "horizontal";
  return placement.edge === "top" || placement.edge === "bottom" ? "horizontal" : "vertical";
}

/** Flip a free-floating toolbar between vertical and horizontal orientations. */
export function flipFreeToolbarOrientation(placement: ToolbarPlacement): ToolbarPlacement {
  if (placement.mode !== "free") return placement;
  return {
    ...placement,
    orientation: placement.orientation === "horizontal" ? "vertical" : "horizontal",
  };
}

/** Keyboard arrow-key move for toolbar edge docking (`ArrowLeft/Right/Up/Down`). */
export function nudgeToolbarEdge(
  key: "ArrowLeft" | "ArrowRight" | "ArrowUp" | "ArrowDown",
): ToolbarPlacement {
  if (key === "ArrowLeft") return { mode: "edge", edge: "left" };
  if (key === "ArrowRight") return { mode: "edge", edge: "right" };
  if (key === "ArrowUp") return { mode: "edge", edge: "top" };
  return { mode: "edge", edge: "bottom" };
}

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
export function resolveToolbarDrop(ctx: ToolbarDropContext): ToolbarPlacement {
  const vw = Math.max(1, ctx.viewportWidth);
  const vh = Math.max(1, ctx.viewportHeight);
  const drawerW = ctx.chatDock === "left" || ctx.chatDock === "right" ? Math.max(0, ctx.chatDrawerWidth ?? 360) : 0;
  const bottomInset = ctx.chatDock === "bottom" ? Math.max(0, ctx.bottomComposerInset ?? 72) : 0;

  // Priority 1: chat-top band directly above an open side-docked chat drawer.
  if ((ctx.chatDock === "left" || ctx.chatDock === "right") && drawerW > 0) {
    const inChatColumn = ctx.chatDock === "left" ? ctx.x <= drawerW : ctx.x >= vw - drawerW;
    if (inChatColumn && ctx.y <= TOOLBAR_CHAT_TOP_BAND_PX) {
      return {
        mode: "chat-top",
        fallbackEdge: ctx.fallbackEdge ?? (ctx.chatDock === "left" ? "right" : "left"),
      };
    }
  }

  // Priority 2: 56px open-canvas edge zones (excluding the occupied side-docked chat edge).
  const openLeft = ctx.chatDock === "left" ? drawerW : 0;
  const openRight = ctx.chatDock === "right" ? vw - drawerW : vw;
  const openBottom = vh - bottomInset;

  if (ctx.chatDock !== "left" && ctx.x - openLeft <= TOOLBAR_EDGE_SNAP_PX) {
    return { mode: "edge", edge: "left" };
  }
  if (ctx.chatDock !== "right" && openRight - ctx.x <= TOOLBAR_EDGE_SNAP_PX) {
    return { mode: "edge", edge: "right" };
  }
  if (ctx.y <= TOOLBAR_EDGE_SNAP_PX) {
    return { mode: "edge", edge: "top" };
  }
  if (openBottom - ctx.y <= TOOLBAR_EDGE_SNAP_PX) {
    return { mode: "edge", edge: "bottom" };
  }

  // Priority 3: free-float drop outside magnetic snap zones.
  return {
    mode: "free",
    xRatio: clampRatio(ctx.x / vw),
    yRatio: clampRatio(ctx.y / vh),
    orientation: ctx.currentOrientation ?? "vertical",
  };
}

/**
 * Resolve the effective rendered placement given the current chat dock state:
 * - Same-side left/right edge auto-flips to the opposite edge while side-docked
 *   chat is open, returning to the stored edge on close.
 * - `chat-top` parks temporarily on `fallbackEdge` when chat closes or docks bottom.
 */
export function resolveEffectiveToolbarPlacement(
  stored: ToolbarPlacement,
  chatDock: ChatDockPosition,
): ToolbarPlacement {
  if (stored.mode === "chat-top") {
    if (chatDock === "left" || chatDock === "right") return stored;
    return { mode: "edge", edge: stored.fallbackEdge };
  }
  if (stored.mode === "edge") {
    if (chatDock === "left" && stored.edge === "left") {
      return { mode: "edge", edge: "right" };
    }
    if (chatDock === "right" && stored.edge === "right") {
      return { mode: "edge", edge: "left" };
    }
  }
  return stored;
}
