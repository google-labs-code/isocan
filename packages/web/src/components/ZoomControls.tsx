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

import { useEffect, useLayoutEffect, useRef } from "react";
import { shortcut, type Actor } from "@isocan/core";
import { OfflineError, redo, undo } from "../lib/api.ts";
import { setNotice, useCanvasStore } from "../stores/canvasStore.ts";
import { useViewportStore } from "../stores/viewportStore.ts";
import { zoomBy, zoomTo100, zoomToFit } from "../lib/zoomactions.ts";
import { useCanEdit } from "../lib/capability.ts";
import { hideMenu, showMenu, useChromeHidden } from "../lib/chromemenu.tsx";
import { useFollowWork } from "../lib/useFollowWork.ts";
import {
  REDO_GLYPH,
  UNDO_GLYPH,
  clearChromeFlight,
  computeFlightKeyframes,
  consumeChromeFlight,
  isChromeFlightFresh,
  type PendingChromeFlight,
} from "../lib/hideable.ts";

function sayWhy(err: unknown): void {
  if (err instanceof OfflineError) setNotice(err.message);
}

function runUndoRedoFlight(
  bar: HTMLDivElement | null,
  undoBtn: HTMLButtonElement | null,
  redoBtn: HTMLButtonElement | null,
  flight: PendingChromeFlight,
): { animations: Animation[]; restorePointerEvents: () => void } {
  const noop = () => {};
  if (typeof window !== "undefined" && window.matchMedia?.("(prefers-reduced-motion: reduce)").matches) {
    return { animations: [], restorePointerEvents: noop };
  }
  const animations: Animation[] = [];
  const mutedButtons: { btn: HTMLButtonElement; prev: string }[] = [];

  if (bar && typeof bar.animate === "function" && flight.containerWidth && flight.containerWidth > 0) {
    const toWidth = bar.getBoundingClientRect().width;
    if (toWidth > 0 && Math.abs(toWidth - flight.containerWidth) > 1) {
      animations.push(
        bar.animate(
          [{ width: `${flight.containerWidth}px` }, { width: `${toWidth}px` }],
          { duration: 280, easing: "cubic-bezier(0.22, 1, 0.36, 1)" },
        ),
      );
    }
  }

  const pairs: readonly [HTMLButtonElement | null, string, number][] = [
    [undoBtn, "undo", 0],
    [redoBtn, "redo", 45],
  ];
  for (const [btn, key, delay] of pairs) {
    const from = flight.parts[key];
    if (!btn || !from || typeof btn.animate !== "function") continue;
    const r = btn.getBoundingClientRect();
    const keyframes = computeFlightKeyframes(from, {
      left: r.left,
      top: r.top,
      width: r.width,
      height: r.height,
    });
    if (!keyframes) continue;
    const anim = btn.animate(keyframes, {
      duration: 380,
      delay,
      fill: "backwards",
      easing: "cubic-bezier(0.2, 0.9, 0.28, 1)",
    });
    mutedButtons.push({ btn, prev: btn.style.pointerEvents });
    btn.style.pointerEvents = "none";
    animations.push(anim);
  }
  let restored = false;
  const restorePointerEvents = () => {
    if (restored) return;
    restored = true;
    for (const { btn, prev } of mutedButtons) btn.style.pointerEvents = prev;
  };
  return { animations, restorePointerEvents };
}

const FIT_ICON = (
  <svg viewBox="0 0 16 16" width="16" height="16" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round">
    <path d="M2.5 6V3.5a1 1 0 0 1 1-1H6M10 2.5h2.5a1 1 0 0 1 1 1V6M13.5 10v2.5a1 1 0 0 1-1 1H10M6 13.5H3.5a1 1 0 0 1-1-1V10" />
  </svg>
);

const FOLLOW_WHEEL_ICON = (
  <svg viewBox="0 0 16 16" width="16" height="16" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round">
    <circle cx="8" cy="8" r="5.6" />
    <circle cx="8" cy="8" r="1.4" />
    <path d="M2.9 6.6 6.7 7.6M13.1 6.6 9.3 7.6M8 9.4v4.1" />
  </svg>
);

const PREVIEW_SETTLE_MS = 2500;
const PREVIEW_MIN_INTERVAL_MS = 30_000;
const lastPreviewCaptureAt = new Map<string, number>();
const lastPreviewStamp = new Map<string, string>();

/**
 * OS1-aligned vertical bottom-right rail: Zoom in (`+`), Zoom out (`−`),
 * Fit view (`[ ]`), and Follow the work toggle, plus optional undo/redo icons
 * when restored from the right-click chrome menu (`zoom.undo`).
 */
export function ZoomControls({ canvasId, actor }: { canvasId: string; actor: Actor }) {
  const scale = useViewportStore((s) => s.viewport.scale);
  const updatedAt = useCanvasStore((s) => (s.canvasId === canvasId ? (s.record?.updatedAt ?? null) : null));
  const canEdit = useCanEdit();
  const undoHidden = useChromeHidden("zoom.undo");
  const follow = useFollowWork(canvasId, actor);

  // Lazily capture a composite Home card preview during idle time (throttled
  // to at most once every 30s per canvas, or on tab hide) so active local or
  // remote edits and panning stay uninterrupted and homepreview.ts stays out
  // of the entry chunk.
  useEffect(() => {
    if (!updatedAt) return;
    const stampKey = () =>
      `${updatedAt}:${document.documentElement.dataset.theme === "dark" ? "dark" : "light"}`;
    if (lastPreviewStamp.get(canvasId) === stampKey()) return;
    let cancelled = false;
    let idleId: number | null = null;
    const ric = (globalThis as { requestIdleCallback?: (cb: () => void, opts?: { timeout: number }) => number })
      .requestIdleCallback;
    const cic = (globalThis as { cancelIdleCallback?: (id: number) => void }).cancelIdleCallback;

    const runCapture = () => {
      if (cancelled) return;
      const stamp = stampKey();
      if (lastPreviewStamp.get(canvasId) === stamp) return;
      const snap = useCanvasStore.getState();
      if (snap.canvasId !== canvasId || !snap.canvas) return;
      const canvasSnapshot = snap.canvas;
      lastPreviewCaptureAt.set(canvasId, Date.now());
      lastPreviewStamp.set(canvasId, stamp);
      void import("../lib/homepreview.ts")
        .then((mod) => (cancelled ? false : mod.captureCanvasPreview(canvasId, updatedAt, canvasSnapshot)))
        .catch(() => {});
    };

    const prevAt = lastPreviewCaptureAt.get(canvasId);
    const delay =
      prevAt === undefined
        ? PREVIEW_SETTLE_MS
        : Math.max(PREVIEW_SETTLE_MS, PREVIEW_MIN_INTERVAL_MS - (Date.now() - prevAt));
    const timer = setTimeout(() => {
      if (cancelled) return;
      if (typeof ric === "function") {
        idleId = ric(runCapture, { timeout: 4000 });
      } else {
        runCapture();
      }
    }, delay);

    const onVisibility = () => {
      if (document.visibilityState === "hidden") runCapture();
    };
    document.addEventListener("visibilitychange", onVisibility);

    return () => {
      cancelled = true;
      clearTimeout(timer);
      if (idleId !== null && typeof cic === "function") cic(idleId);
      document.removeEventListener("visibilitychange", onVisibility);
    };
  }, [canvasId, updatedAt]);
  const barRef = useRef<HTMLDivElement | null>(null);
  const undoRef = useRef<HTMLButtonElement | null>(null);
  const redoRef = useRef<HTMLButtonElement | null>(null);
  const activeFlightRef = useRef<PendingChromeFlight | null>(null);

  useLayoutEffect(() => {
    if (!canEdit || undoHidden) {
      activeFlightRef.current = null;
      if (!canEdit) clearChromeFlight("zoom.undo");
      return;
    }
    if (activeFlightRef.current && !isChromeFlightFresh(activeFlightRef.current)) {
      activeFlightRef.current = null;
    }
    const flight = activeFlightRef.current ?? consumeChromeFlight("zoom.undo", barRef.current);
    if (!flight) return;
    activeFlightRef.current = flight;
    const { animations, restorePointerEvents } = runUndoRedoFlight(
      barRef.current,
      undoRef.current,
      redoRef.current,
      flight,
    );
    let cancelled = false;
    const finish = () => {
      restorePointerEvents();
      if (!cancelled && activeFlightRef.current === flight) activeFlightRef.current = null;
    };
    if (animations.length === 0) {
      finish();
      return;
    }
    void Promise.all(
      animations.map((a) => (a.finished ? a.finished.catch(() => {}) : Promise.resolve())),
    ).then(finish);
    return () => {
      cancelled = true;
      restorePointerEvents();
      for (const a of animations) a.cancel();
    };
  }, [canEdit, undoHidden]);

  const pct = Math.round(scale * 100);

  return (
    <div
      ref={barRef}
      className="zoom-controls floats"
      onPointerDown={(e) => e.stopPropagation()}
      onContextMenu={(e) => showMenu(e, "the zoom cluster")}
    >
      {canEdit && (
        <>
          {!undoHidden && (
            <button
              className="btn icon"
              ref={undoRef}
              data-tip={`Undo (${shortcut("Z")})`}
              aria-label={`Undo (${shortcut("Z")})`}
              onClick={() => void undo(canvasId, actor).catch(sayWhy)}
              onContextMenu={(e) => hideMenu(e, "zoom.undo")}
            >
              {UNDO_GLYPH}
            </button>
          )}
          {!undoHidden && (
            <>
              <button
                className="btn icon"
                ref={redoRef}
                data-tip={`Redo (${shortcut("Z", { shift: true })})`}
                aria-label={`Redo (${shortcut("Z", { shift: true })})`}
                onClick={() => void redo(canvasId, actor).catch(sayWhy)}
                onContextMenu={(e) => hideMenu(e, "zoom.undo")}
              >
                {REDO_GLYPH}
              </button>
              <div className="zoom-sep" />
            </>
          )}
        </>
      )}
      <button
        type="button"
        className="zoom-btn"
        data-tip={`Zoom in (${pct}%)`}
        aria-label="Zoom in"
        onClick={() => zoomBy(1.25)}
      >
        +
      </button>
      <button
        type="button"
        className="zoom-btn"
        data-tip={`Zoom out (${pct}%)`}
        aria-label="Zoom out"
        onClick={() => zoomBy(1 / 1.25)}
      >
        −
      </button>
      <button
        type="button"
        className="zoom-btn"
        data-tip="Fit view"
        aria-label="Fit view"
        onClick={() => zoomToFit()}
        onDoubleClick={() => zoomTo100()}
      >
        {FIT_ICON}
      </button>
      <div className="zoom-sep" />
      <button
        type="button"
        className={`zoom-btn zoom-follow${follow.enabled ? " active" : ""}`}
        data-tip="Follow the work: the camera moves to show new work as the agent builds it"
        aria-label="Follow the work"
        aria-pressed={follow.enabled}
        onClick={follow.toggle}
      >
        {FOLLOW_WHEEL_ICON}
      </button>
    </div>
  );
}
