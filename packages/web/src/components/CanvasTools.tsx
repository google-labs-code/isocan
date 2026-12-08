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

import "./touch-controls.css";
import "./canvas-tools.css";
import { selectCreatedItems } from "../lib/groupplacement.ts";
import { railSpan } from "../lib/stage.ts";
import {
  lazy,
  Suspense,
  useCallback,
  useEffect,
  useRef,
  useState,
  type CSSProperties,
  type KeyboardEvent as ReactKeyboardEvent,
  type PointerEvent as ReactPointerEvent,
  type ReactNode,
} from "react";
import {
  deckPath,
  modulePagePath,
  ownsCanvas,
  workbenchPath,
  type Actor,
  type Placement,
} from "@isocan/core";
import { moreItemsFor } from "@isocan/core/object-catalog";
import {
  DEFAULT_TOOLBAR_PLACEMENT,
  flipFreeToolbarOrientation,
  nudgeToolbarEdge,
  parseToolbarPlacement,
  resolveEffectiveToolbarPlacement,
  resolveToolbarDrop,
  toolbarOrientationFor,
  type ChatDockPosition,
  type ToolbarPlacement,
} from "@isocan/core/toolbar-placement";
import { type Tool, useUiStore } from "../stores/uiStore.ts";
import { addFailure, addFiles } from "../lib/upload.ts";
import { placeableArea, revealIfOffscreen } from "../lib/spot.ts";
import { glideToBox } from "../lib/zoomactions.ts";
import { HistoryGlyph } from "./Glyphs.tsx";
// Address search and remote-document import are needed only after Add opens.
const AddPopover = lazy(() => import("./AddPopover.tsx").then((module) => ({ default: module.AddPopover })));
import { hideMenu, showMenu, useChromeHidden } from "../lib/chromemenu.tsx";
import { openContextMenu } from "../lib/contextmenu.ts";
import { useDismissOnOutside } from "../lib/dismiss.ts";
import { screenToWorld } from "../lib/viewport.ts";
import { openReactionBar } from "../lib/reactionbar.ts";
import { setNotice, useCanvasStore } from "../stores/canvasStore.ts";
import { IDENTITY_COLORS, actorColorIn, useActorColors } from "../lib/colors.ts";
import { ToolGlyph, toolHint, useCanvasTools } from "../lib/tools.tsx";
import { postToMain } from "../lib/mainthread.ts";
import { useNavigate } from "react-router-dom";
import { moduleProjectViews } from "../modules.ts";
import { DesignSystemsButton } from "./DesignSystemsButton.tsx";

const TOOLBAR_PLACEMENT_KEY = "isocan.toolbarPlacement.v1";
const DRAG_THRESHOLD_PX = 6;

function readToolbarPlacement(): ToolbarPlacement {
  try {
    const raw = localStorage.getItem(TOOLBAR_PLACEMENT_KEY);
    if (!raw) return DEFAULT_TOOLBAR_PLACEMENT;
    return parseToolbarPlacement(JSON.parse(raw));
  } catch {
    return DEFAULT_TOOLBAR_PLACEMENT;
  }
}

function saveToolbarPlacement(placement: ToolbarPlacement): void {
  try {
    localStorage.setItem(TOOLBAR_PLACEMENT_KEY, JSON.stringify(placement));
  } catch {
    // Ignore storage failures in restricted browsers.
  }
}

function clampFreeCoords(x: number, y: number, w: number, h: number): { x: number; y: number } {
  const margin = 12;
  const maxX = Math.max(margin, window.innerWidth - w - margin);
  const maxY = Math.max(margin, window.innerHeight - h - margin);
  return {
    x: Math.min(Math.max(margin, Math.round(x)), maxX),
    y: Math.min(Math.max(margin, Math.round(y)), maxY),
  };
}

interface ToolDef {
  tool: Tool;
  label: string;
  hint: string;
  more?: string;
  icon: ReactNode;
}

function tipText(hint: string, more?: string): string {
  return more ? `${hint}\n${more}` : hint;
}

const CURSOR = (
  <svg viewBox="0 0 16 16" width="17" height="17" aria-hidden>
    <path
      d="M3 2.5 12.5 8l-4.2 1-2 4z"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.4"
      strokeLinejoin="round"
    />
  </svg>
);

const HAND = (
  <svg viewBox="0 0 16 16" width="17" height="17" aria-hidden fill="none" stroke="currentColor" strokeWidth="1.3" strokeLinejoin="round" strokeLinecap="round">
    <path d="M5 8V4.2a1 1 0 0 1 2 0V7m0 0V3.2a1 1 0 0 1 2 0V7m0 0V4.2a1 1 0 0 1 2 0V8m0-1.3a1 1 0 0 1 2 0V10c0 2.2-1.8 4-4 4H8.6c-1 0-2-.5-2.7-1.3L3 9.4a1 1 0 0 1 1.5-1.3L5.6 9.2" />
  </svg>
);

const COMMENT = (
  <svg viewBox="0 0 16 16" width="17" height="17" aria-hidden fill="none" stroke="currentColor" strokeWidth="1.3" strokeLinejoin="round" strokeLinecap="round">
    <path d="M2.5 4.5a2 2 0 0 1 2-2h7a2 2 0 0 1 2 2v4.2a2 2 0 0 1-2 2H7l-3 2.8v-2.8h-.5a2 2 0 0 1-2-2z" />
    <path d="M8 5.2v3M6.5 6.7h3" />
  </svg>
);

const ZOOM = (
  <svg viewBox="0 0 16 16" width="17" height="17" aria-hidden fill="none" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round">
    <circle cx="7" cy="7" r="4.2" />
    <path d="M10.2 10.2 14 14M7 5.2v3.6M5.2 7h3.6" />
  </svg>
);

const PEN = (
  <svg viewBox="0 0 16 16" width="17" height="17" aria-hidden fill="none" stroke="currentColor" strokeWidth="1.3" strokeLinejoin="round" strokeLinecap="round">
    <path d="M2.2 13.8l.9-2.9 7.4-7.4a1.3 1.3 0 0 1 1.9 0l.7.7a1.3 1.3 0 0 1 0 1.9l-7.4 7.4-2.9.9z" />
    <path d="M9.7 4.3l2.6 2.6" />
  </svg>
);

const TEXT = (
  <svg viewBox="0 0 16 16" width="17" height="17" aria-hidden fill="none" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round">
    <path d="M3.5 4h9" />
    <path d="M8 4v8.5" />
  </svg>
);

const NOTE_DOC = (
  <svg viewBox="0 0 16 16" width="17" height="17" aria-hidden fill="none" stroke="currentColor" strokeWidth="1.3" strokeLinejoin="round">
    <path d="M4 2.5h5l3 3V13a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1V3.5a1 1 0 0 1 1-1z" />
    <path d="M9 2.5V6h3" />
  </svg>
);

const BLOCKS_ICON = (
  <svg viewBox="0 0 16 16" width="17" height="17" aria-hidden fill="none" stroke="currentColor" strokeWidth="1.3" strokeLinejoin="round">
    <rect x="2.5" y="2.5" width="4.5" height="4.5" rx="1" />
    <rect x="9" y="2.5" width="4.5" height="4.5" rx="1" />
    <rect x="2.5" y="9" width="4.5" height="4.5" rx="1" />
    <rect x="9.5" y="9.5" width="4" height="4" rx="1" />
  </svg>
);

function moreItemIcon(id: string): ReactNode {
  switch (id) {
    case "slides":
      return (
        <svg viewBox="0 0 16 16" width="15" height="15" aria-hidden fill="none" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round" strokeLinejoin="round">
          <rect x="2" y="3" width="12" height="8" rx="1" />
          <path d="M8 11v3M5.5 14l2.5-2 2.5 2" />
        </svg>
      );
    case "plan":
      return (
        <svg viewBox="0 0 16 16" width="15" height="15" aria-hidden fill="none" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round" strokeLinejoin="round">
          <path d="M7.5 4.5h6M7.5 8h6M7.5 11.5h6" />
          <path d="m2.5 4.5 1.2 1.2 2-2.2M2.5 8.2h2.5M2.5 11.7l1.2 1.2 2-2.2" />
        </svg>
      );
    case "memory":
      return (
        <svg viewBox="0 0 16 16" width="15" height="15" aria-hidden fill="none" stroke="currentColor" strokeWidth="1.3" strokeLinejoin="round">
          <rect x="6" y="2.5" width="4" height="3" rx="0.6" />
          <rect x="2" y="10.5" width="4" height="3" rx="0.6" />
          <rect x="10" y="10.5" width="4" height="3" rx="0.6" />
          <path d="M8 5.5v2.5M4 10.5V8h8v2.5" />
        </svg>
      );
    case "terminal":
      return (
        <svg viewBox="0 0 16 16" width="15" height="15" aria-hidden fill="none" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round" strokeLinejoin="round">
          <rect x="2" y="3" width="12" height="10" rx="1.5" />
          <path d="m4.8 6.5 2 1.8-2 1.8M8.5 10.1h2.7" />
        </svg>
      );
    case "session":
      return (
        <svg viewBox="0 0 16 16" width="15" height="15" aria-hidden fill="none" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round" strokeLinejoin="round">
          <circle cx="8" cy="6" r="2.6" />
          <path d="M3.2 13a4.8 4.8 0 0 1 9.6 0" />
        </svg>
      );
    default:
      return (
        <svg viewBox="0 0 16 16" width="15" height="15" aria-hidden fill="none" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round">
          <path d="M5.5 4.5h8M5.5 8h8M5.5 11.5h8M2.8 4.5h.4M2.8 8h.4M2.8 11.5h.4" />
        </svg>
      );
  }
}

const marksGlyph = (filled: boolean) => (
  <svg
    viewBox="0 0 16 16"
    width="17"
    height="17"
    aria-hidden
    fill={filled ? "currentColor" : "none"}
    stroke="currentColor"
    strokeWidth="1.3"
    strokeLinecap="round"
  >
    <circle cx="8" cy="8" r="5.9" />
    <g fill="none" stroke={filled ? "var(--panel)" : "currentColor"}>
      <path d="M5.5 9.4a3 3 0 0 0 5 0" />
      <path d="M6 6.2v.6M10 6.2v.6" />
    </g>
  </svg>
);

const POINTER_TOOLS: ToolDef[] = [
  { tool: "select", label: "Select", hint: "Select — V", icon: CURSOR },
  { tool: "hand", label: "Hand", hint: "Hand — H", more: "or hold Space", icon: HAND },
  { tool: "zoom", label: "Zoom", hint: "Zoom — Z", more: "tap to latch, hold to zoom a region", icon: ZOOM },
];

const AUTHOR_TOOLS: ToolDef[] = [
  {
    tool: "pen",
    label: "Pen",
    hint: "Pen — P",
    more: "draw in your color; ink lands as an item a moment after you lift",
    icon: PEN,
  },
  { tool: "text", label: "Text", hint: "Text — T", more: "click the canvas and type", icon: TEXT },
];

const COMMENT_TOOL: ToolDef = {
  tool: "comment",
  label: "Comment",
  hint: "Comment — C",
  icon: COMMENT,
};

/**
 * OS1-aligned canvas tool rail: defaults vertically to the **left** edge with
 * no visible drag handlebar. Dragging any edge/gap (or dragging a button past
 * 6 px) moves the rail with 4-edge magnetic snap via `@isocan/core/toolbar-placement`;
 * double-clicking resets to left (or flips free orientation).
 */
export function CanvasTools({ canvasId, actor }: { canvasId: string; actor: Actor }) {
  const [more, setMore] = useState(false);
  const [blocksOpen, setBlocksOpen] = useState(false);
  const [penFlyoutOpen, setPenFlyoutOpen] = useState(false);
  const penTriggerRef = useRef<HTMLButtonElement>(null);
  const penOpenedByKeyboardRef = useRef(false);
  const penOpenTimerRef = useRef<number | null>(null);
  const penCloseTimerRef = useRef<number | null>(null);
  const clearPenTimers = useCallback(() => {
    if (penOpenTimerRef.current !== null) {
      window.clearTimeout(penOpenTimerRef.current);
      penOpenTimerRef.current = null;
    }
    if (penCloseTimerRef.current !== null) {
      window.clearTimeout(penCloseTimerRef.current);
      penCloseTimerRef.current = null;
    }
  }, []);
  const closePenFlyout = useCallback(
    (restoreFocus = false) => {
      clearPenTimers();
      setPenFlyoutOpen(false);
      const shouldFocus = restoreFocus && penOpenedByKeyboardRef.current;
      penOpenedByKeyboardRef.current = false;
      if (shouldFocus) penTriggerRef.current?.focus();
    },
    [clearPenTimers],
  );
  const blocksRef = useDismissOnOutside<HTMLDivElement>(blocksOpen, () => setBlocksOpen(false));
  // Outside click dismisses PenFlyout without stealing focus back to the trigger (OS1 `a0970f8d`).
  const penSlotRef = useDismissOnOutside<HTMLDivElement>(penFlyoutOpen, () => closePenFlyout(false));
  const navigate = useNavigate();
  const project = useCanvasStore((s) => s.record);
  const contents = useCanvasStore((s) => s.canvas);
  useUiStore((s) => s.modulesGeneration);
  const projectViews = project && contents ? moduleProjectViews(project, contents) : [];
  const colors = useActorColors();
  const activeTool = useUiStore((s) => s.activeTool);
  const adding = useUiStore((s) => s.adding);
  const setActiveTool = useUiStore((s) => s.setActiveTool);
  const inkColor = useUiStore((s) => s.inkColor);
  const marksOpen = useUiStore((s) => s.marksOpen);
  const tools = useCanvasTools(canvasId);
  const historyOpen = useUiStore((s) => s.historyOpen);
  const onHistory = useUiStore((s) => s.setHistoryOpen);
  const setContextPanelOpen = useUiStore((s) => s.setContextPanelOpen);
  const leftDockOpen = useUiStore(
    (s) =>
      s.mainPanelOpen ||
      s.filesPanelOpen ||
      s.agentsPanelOpen ||
      s.contextPanelOpen ||
      s.personasPanelOpen ||
      s.extensionPanelOpen,
  );
  const chatDrawerSpan = railSpan(useUiStore((s) => s.panelWidth));
  const chatAt = useUiStore((s) => s.chatAt);
  const zoomToolHidden = useChromeHidden("rail.zoom");
  const designHidden = useChromeHidden("rail.design");
  const reactionsHidden = useChromeHidden("rail.reactions");
  const historyHidden = useChromeHidden("rail.history");
  const visiblePointerTools = zoomToolHidden
    ? POINTER_TOOLS.filter((t) => t.tool !== "zoom")
    : POINTER_TOOLS;
  const hasSecondaryControls = !designHidden || !reactionsHidden || !historyHidden || projectViews.length > 0;
  const hasMarks = useCanvasStore((s) => {
    const items = s.canvas?.items;
    return items
      ? Object.values(items).some((item) => Object.keys(item.reactions ?? {}).length > 0)
      : false;
  });
  const shared = project ? !ownsCanvas(project, actor.id) : false;
  const catalogMore = moreItemsFor({ shared });

  const fileInput = useRef<HTMLInputElement>(null);
  useEffect(() => {
    if (adding !== "file") return;
    fileInput.current?.click();
    useUiStore.getState().setAdding(null);
  }, [adding]);
  useEffect(() => {
    if (activeTool !== "pen" && penFlyoutOpen) closePenFlyout(false);
  }, [activeTool, penFlyoutOpen, closePenFlyout]);
  useEffect(() => clearPenTimers, [clearPenTimers]);
  // Capture-phase Escape dismisses PenFlyout in one keypress while keeping activeTool === "pen" (OS1 ADR 0359 D7).
  useEffect(() => {
    if (!penFlyoutOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      e.preventDefault();
      e.stopPropagation();
      const inside = Boolean(penSlotRef.current?.contains(document.activeElement));
      clearPenTimers();
      setPenFlyoutOpen(false);
      const shouldFocus = penOpenedByKeyboardRef.current || inside;
      penOpenedByKeyboardRef.current = false;
      if (shouldFocus) penTriggerRef.current?.focus();
    };
    document.addEventListener("keydown", onKeyDown, true);
    return () => document.removeEventListener("keydown", onKeyDown, true);
  }, [penFlyoutOpen, penSlotRef, clearPenTimers]);
  const mine = actorColorIn(colors, actor.id);
  const ink = inkColor ?? mine;

  function createPlacement(): Placement {
    const { selectedItemIds, viewport } = useUiStore.getState();
    return selectedItemIds.length === 1
      ? { anchorItemId: selectedItemIds[0]! }
      : screenToWorld(viewport, window.innerWidth / 2, window.innerHeight / 2);
  }

  async function addFilesAndReveal(files: File[], fallbackMessage: string): Promise<void> {
    if (files.length === 0) return;
    // Not chosen: createPlacement computes a viewport-center or selection-anchor spot so the daemon may tidy it clear.
    const ids = await addFiles(canvasId, actor, files, createPlacement()).catch((err: unknown) => {
      const { landed, notice } = addFailure(err, files.length, fallbackMessage);
      setNotice(notice);
      return landed;
    });
    if (ids.length > 0 && selectCreatedItems(canvasId, ids)) {
      const canvas = useCanvasStore.getState().canvas;
      const landed = canvas ? ids.map((id) => canvas.items[id]).filter(Boolean) : [];
      revealIfOffscreen(
        useUiStore.getState().viewport,
        landed as Parameters<typeof revealIfOffscreen>[1],
        placeableArea(),
        glideToBox,
      );
    }
  }

  async function onPick(e: React.ChangeEvent<HTMLInputElement>) {
    const files = Array.from(e.target.files ?? []);
    e.target.value = "";
    await addFilesAndReveal(files, "That file could not be added.");
  }

  function runMoreEntry(id: string): void {
    setBlocksOpen(false);
    if (id === "slides") {
      navigate(deckPath(canvasId));
    } else if (id === "plan") {
      const file = new File(["# Plan\n\n- [ ] \n"], "plan.md", { type: "text/markdown" });
      void addFilesAndReveal([file], "Could not add plan note.");
    } else if (id === "memory") {
      setContextPanelOpen(true);
    } else if (id === "session" || id === "terminal") {
      navigate(workbenchPath(canvasId));
    } else if (id === "log") {
      onHistory(true);
    }
  }

  const railRef = useRef<HTMLDivElement>(null);
  const [storedPlacement, setStoredPlacement] = useState<ToolbarPlacement>(() => readToolbarPlacement());
  const [dragCoords, setDragCoords] = useState<{ x: number; y: number } | null>(null);
  const justDraggedRef = useRef(false);
  const dragCleanupRef = useRef<(() => void) | null>(null);

  useEffect(() => () => {
    dragCleanupRef.current?.();
  }, []);

  const chatDock: ChatDockPosition = leftDockOpen
    ? chatAt === "bottom"
      ? "bottom"
      : "left"
    : "closed";
  const effective = resolveEffectiveToolbarPlacement(storedPlacement, chatDock);
  const orientation = toolbarOrientationFor(effective);
  const edgeAttr =
    effective.mode === "edge"
      ? effective.edge
      : effective.mode === "chat-top"
        ? "top"
        : effective.xRatio > 0.55
          ? "right"
          : "left";

  const onRailPointerDown = useCallback(
    (e: ReactPointerEvent<HTMLDivElement>) => {
      if (e.button !== 0) return;
      const targetEl = e.target as HTMLElement | null;
      if (targetEl?.closest(".ink-well, .tool-more-popover, .add-popover, input, textarea")) return;
      const rail = railRef.current;
      if (!rail) return;

      const pointerId = e.pointerId;
      const rect = rail.getBoundingClientRect();
      const startX = e.clientX;
      const startY = e.clientY;
      const originX = rect.left;
      const originY = rect.top;
      let dragging = false;
      let captured = false;
      let lastClientX = startX;
      let lastClientY = startY;

      const releaseCapture = () => {
        if (!captured) return;
        captured = false;
        try {
          if (rail.hasPointerCapture?.(pointerId)) rail.releasePointerCapture(pointerId);
        } catch {
          // Ignore synthetic or already-released pointers.
        }
      };

      const onMove = (ev: PointerEvent) => {
        if (ev.pointerId !== pointerId) return;
        const dx = ev.clientX - startX;
        const dy = ev.clientY - startY;
        if (!dragging) {
          if (Math.hypot(dx, dy) < DRAG_THRESHOLD_PX) return;
          dragging = true;
          justDraggedRef.current = true;
          closePenFlyout(false);
          try {
            rail.setPointerCapture?.(pointerId);
            captured = true;
          } catch {
            // Synthetic events in tests may not own a pointer.
          }
        }
        ev.preventDefault();
        lastClientX = ev.clientX;
        lastClientY = ev.clientY;
        setDragCoords(clampFreeCoords(originX + dx, originY + dy, rect.width, rect.height));
      };

      const finish = (ev?: PointerEvent, cancelled = false) => {
        if (ev && ev.pointerId !== pointerId) return;
        dragCleanupRef.current = null;
        window.removeEventListener("pointermove", onMove);
        window.removeEventListener("pointerup", onUp);
        window.removeEventListener("pointercancel", onCancel);
        releaseCapture();
        if (!dragging) return;
        setDragCoords(null);
        if (!cancelled) {
          const next = resolveToolbarDrop({
            x: lastClientX,
            y: lastClientY,
            viewportWidth: window.innerWidth,
            viewportHeight: window.innerHeight,
            chatDock,
            chatDrawerWidth: chatDrawerSpan,
            currentOrientation: orientation,
            fallbackEdge: storedPlacement.mode === "chat-top" ? storedPlacement.fallbackEdge : "left",
          });
          setStoredPlacement(next);
          saveToolbarPlacement(next);
        }
        requestAnimationFrame(() => {
          justDraggedRef.current = false;
        });
      };
      const onUp = (ev: PointerEvent) => finish(ev, false);
      const onCancel = (ev: PointerEvent) => finish(ev, true);

      dragCleanupRef.current?.();
      dragCleanupRef.current = () => {
        dragCleanupRef.current = null;
        window.removeEventListener("pointermove", onMove);
        window.removeEventListener("pointerup", onUp);
        window.removeEventListener("pointercancel", onCancel);
        releaseCapture();
      };
      window.addEventListener("pointermove", onMove);
      window.addEventListener("pointerup", onUp);
      window.addEventListener("pointercancel", onCancel);
    },
    [chatDock, chatDrawerSpan, closePenFlyout, orientation, storedPlacement],
  );

  const onRailDoubleClick = useCallback(
    (e: React.MouseEvent<HTMLDivElement>) => {
      if ((e.target as HTMLElement | null)?.closest("button")) return;
      const next =
        storedPlacement.mode === "free"
          ? flipFreeToolbarOrientation(storedPlacement)
          : DEFAULT_TOOLBAR_PLACEMENT;
      setStoredPlacement(next);
      saveToolbarPlacement(next);
    },
    [storedPlacement],
  );

  const onRailKeyDown = useCallback((e: ReactKeyboardEvent<HTMLDivElement>) => {
    if (!e.altKey) return;
    if (
      e.key === "ArrowLeft" ||
      e.key === "ArrowRight" ||
      e.key === "ArrowUp" ||
      e.key === "ArrowDown"
    ) {
      e.preventDefault();
      const next = nudgeToolbarEdge(e.key);
      setStoredPlacement(next);
      saveToolbarPlacement(next);
    }
  }, []);

  const railStyle: CSSProperties | undefined = dragCoords
    ? { position: "fixed", left: dragCoords.x, top: dragCoords.y, right: "auto", bottom: "auto", margin: 0 }
    : effective.mode === "free"
      ? {
          position: "fixed",
          left: `${Math.round(effective.xRatio * 100)}%`,
          top: `${Math.round(effective.yRatio * 100)}%`,
          right: "auto",
          bottom: "auto",
          margin: 0,
          transform: "translate(-50%, -50%)",
        }
      : undefined;

  const renderTool = (t: ToolDef) => {
    const isPen = t.tool === "pen";
    const penOpen = isPen && penFlyoutOpen;
    return (
      <div
        key={t.tool}
        ref={isPen ? penSlotRef : undefined}
        className="tool-slot"
        data-tool={t.tool}
        onPointerEnter={
          isPen
            ? () => {
                if (penCloseTimerRef.current !== null) {
                  window.clearTimeout(penCloseTimerRef.current);
                  penCloseTimerRef.current = null;
                }
                if (penFlyoutOpen || penOpenTimerRef.current !== null) return;
                penOpenTimerRef.current = window.setTimeout(() => {
                  penOpenTimerRef.current = null;
                  penOpenedByKeyboardRef.current = false;
                  setBlocksOpen(false);
                  setPenFlyoutOpen(true);
                }, 300);
              }
            : undefined
        }
        onPointerLeave={
          isPen
            ? () => {
                if (penOpenTimerRef.current !== null) {
                  window.clearTimeout(penOpenTimerRef.current);
                  penOpenTimerRef.current = null;
                }
                if (!penFlyoutOpen) return;
                penCloseTimerRef.current = window.setTimeout(() => {
                  penCloseTimerRef.current = null;
                  closePenFlyout(false);
                }, 180);
              }
            : undefined
        }
      >
        <button
          ref={isPen ? penTriggerRef : undefined}
          className={`tool-btn${activeTool === t.tool ? " active" : ""}`}
          data-tip={penOpen ? undefined : tipText(t.hint, t.more)}
          aria-label={t.label}
          aria-pressed={activeTool === t.tool}
          aria-haspopup={isPen ? "true" : undefined}
          aria-expanded={isPen ? penOpen : undefined}
          onClick={(e) => {
            if (!isPen) {
              setActiveTool(t.tool);
              return;
            }
            clearPenTimers();
            setBlocksOpen(false);
            const keyboardOpen = e.detail === 0;
            if (activeTool !== "pen") {
              setActiveTool("pen");
              penOpenedByKeyboardRef.current = keyboardOpen;
              setPenFlyoutOpen(true);
            } else if (penFlyoutOpen) {
              closePenFlyout(keyboardOpen);
            } else {
              penOpenedByKeyboardRef.current = keyboardOpen;
              setPenFlyoutOpen(true);
            }
          }}
          onContextMenu={
            t.tool === "text"
              ? (e) => {
                  e.preventDefault();
                  e.stopPropagation();
                  const at = { x: e.clientX, y: e.clientY };
                  void import("../lib/textmenu.ts").then((m) => openContextMenu(at, m.textToolMenu()));
                }
              : t.tool === "zoom"
                ? (e) => hideMenu(e, "rail.zoom")
                : undefined
          }
        >
          {t.icon}
          {isPen && <span className="ink-chip" style={{ background: ink }} />}
        </button>
        {penOpen && (
          <div className="ink-well" role="group" aria-label="Ink color">
            <button
              className={`ink-swatch mine${inkColor === null ? " active" : ""}`}
              style={{ background: mine }}
              title={`Your color — ${actor.name}`}
              aria-label={`Your color, ${actor.name}`}
              aria-pressed={inkColor === null}
              onClick={() => {
                useUiStore.getState().setInkColor(null);
                setActiveTool("pen");
                closePenFlyout(true);
              }}
            />
            <div className="ink-sep" />
            {IDENTITY_COLORS.filter((c) => c.value !== mine).map((c) => (
              <button
                key={c.value}
                className={`ink-swatch${inkColor === c.value ? " active" : ""}`}
                style={{ background: c.value }}
                title={c.name}
                aria-label={c.name}
                aria-pressed={inkColor === c.value}
                onClick={() => {
                  useUiStore.getState().setInkColor(c.value);
                  setActiveTool("pen");
                  closePenFlyout(true);
                }}
              />
            ))}
          </div>
        )}
      </div>
    );
  };

  return (
    <div
      ref={railRef}
      className={`tool-rail floats${more ? " tools-expanded" : ""}${dragCoords ? " is-dragging" : ""}`}
      data-edge={edgeAttr}
      data-orientation={orientation}
      style={railStyle}
      role="toolbar"
      aria-label="Canvas tools"
      aria-orientation={orientation}
      onPointerDown={onRailPointerDown}
      onClickCapture={(e) => {
        if (justDraggedRef.current) {
          e.preventDefault();
          e.stopPropagation();
          justDraggedRef.current = false;
        }
      }}
      onDoubleClick={onRailDoubleClick}
      onKeyDown={onRailKeyDown}
      onContextMenu={(e) => showMenu(e, "the rail")}
    >
      {/* One door for everything brought onto the canvas that was not drawn here. */}
      {adding && adding !== "file" ? (
        <Suspense fallback={null}>
          <AddPopover canvasId={canvasId} actor={actor} onFiles={() => fileInput.current?.click()} />
        </Suspense>
      ) : (
        <div className="add-door">
          <button
            className="tool-btn"
            data-tip="Add to the canvas — files, a site, a Google Doc, or a canvas"
            aria-label="Add"
            aria-pressed={false}
            onClick={() => useUiStore.getState().setAdding("any")}
          >
            <svg width="17" height="17" viewBox="0 0 18 18" aria-hidden="true">
              <path d="M9 3.5v11M3.5 9h11" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" />
            </svg>
          </button>
        </div>
      )}
      <div className="tool-sep" />
      {visiblePointerTools.map(renderTool)}
      <div className="tool-sep" />
      {AUTHOR_TOOLS.map(renderTool)}
      <button
        className="tool-btn"
        data-tip="New note — blank Markdown card"
        aria-label="New note"
        onClick={() => {
          const file = new File(["# Untitled\n\n"], "Untitled.md", { type: "text/markdown" });
          void addFilesAndReveal([file], "Could not add note.");
        }}
      >
        {NOTE_DOC}
      </button>
      {renderTool(COMMENT_TOOL)}
      <div className="tool-slot" ref={blocksRef}>
        <button
          className={`tool-btn${blocksOpen ? " active" : ""}`}
          data-tip={blocksOpen ? undefined : "More — Presentation, Plan, Memory, Terminal"}
          aria-label="More blocks"
          aria-haspopup="menu"
          aria-expanded={blocksOpen}
          onClick={() => {
            closePenFlyout(false);
            setBlocksOpen((prev) => !prev);
          }}
        >
          {BLOCKS_ICON}
        </button>
        {blocksOpen && (
          <div className="tool-more-popover" role="menu" aria-label="More canvas blocks">
            {catalogMore.map((entry) => (
              <button
                key={entry.id}
                type="button"
                role="menuitem"
                className="tool-more-item"
                onClick={() => runMoreEntry(entry.id)}
              >
                <span className="tool-more-icon">{moreItemIcon(entry.id)}</span>
                <span>{entry.label}</span>
              </button>
            ))}
          </div>
        )}
      </div>
      <button
        className="tool-btn tool-more"
        data-tip="More tools"
        aria-label="More tools"
        aria-expanded={more}
        onClick={() => setMore(!more)}
      >
        ⋯
      </button>
      {hasSecondaryControls && <div className="tool-sep" />}
      {!designHidden && (
        <DesignSystemsButton
          canvasId={canvasId}
          actor={actor}
          compact
          onContextMenu={(e) => hideMenu(e, "rail.design")}
        />
      )}
      {!reactionsHidden && (
        <button
          className={`tool-btn${marksOpen ? " active" : ""}`}
          data-tip={hasMarks ? "Reactions — the canvas by its marks" : "Reactions — nothing marked yet"}
          aria-label="Reactions"
          aria-pressed={marksOpen}
          onClick={() => openReactionBar(canvasId, !marksOpen)}
          onContextMenu={(e) => hideMenu(e, "rail.reactions")}
        >
          {marksGlyph(hasMarks)}
        </button>
      )}
      {!historyHidden && (
        <button
          className={`tool-btn${historyOpen ? " active" : ""}`}
          data-tip="History — the canvas as it was"
          aria-label="History"
          aria-pressed={historyOpen}
          onClick={() => onHistory(!historyOpen)}
          onContextMenu={(e) => hideMenu(e, "rail.history")}
        >
          <HistoryGlyph size={17} />
        </button>
      )}
      {projectViews.map((view) => (
        <button
          key={view.segment}
          className="tool-btn"
          data-tip={view.label}
          aria-label={view.label}
          onClick={() => navigate(modulePagePath(canvasId, view.segment))}
        >
          <span aria-hidden>{view.glyph}</span>
        </button>
      ))}
      {tools.length > 0 && <div className="tool-sep" />}
      {tools.map((t) => (
        <button
          key={t.itemId}
          className="tool-btn tool-ext"
          data-tip={toolHint(t)}
          aria-label={t.tool ? t.tool.label : `${t.title} — unavailable`}
          disabled={!t.tool}
          onClick={() => {
            if (!t.tool) return;
            void postToMain(canvasId, actor, t.tool.does, useUiStore.getState().selectedItemIds).catch(() => {
              setNotice("That could not be asked for just now.");
            });
          }}
        >
          {t.tool ? <ToolGlyph icon={t.tool.icon} /> : <span aria-hidden>·</span>}
          <span className="tool-ext-label">{t.tool ? t.tool.label : t.title}</span>
        </button>
      ))}
      <input
        ref={fileInput}
        type="file"
        multiple
        hidden
        onChange={onPick}
        accept=".md,.markdown,.txt,.html,.htm,image/*,video/*"
      />
    </div>
  );
}
