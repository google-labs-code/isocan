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

import { useLayoutEffect, useRef, useState } from "react";
import { shortcut } from "@isocan/core";
import type { Actor } from "@isocan/core";
import { OfflineError, redo, undo } from "../lib/api.ts";
import { setNotice } from "../stores/canvasStore.ts";
import { useUiStore } from "../stores/uiStore.ts";
import { useViewportStore } from "../stores/viewportStore.ts";
import { useDismissOnOutside } from "../lib/dismiss.ts";
import { zoomBy, zoomTo100, zoomToFit, zoomToSelection } from "../lib/zoomactions.ts";
import { useCanEdit } from "../lib/capability.ts";
import { hideMenu, showMenu, useChromeHidden } from "../lib/chromemenu.tsx";
import {
  REDO_GLYPH,
  UNDO_GLYPH,
  clearChromeFlight,
  computeFlightKeyframes,
  consumeChromeFlight,
  isChromeFlightFresh,
  type PendingChromeFlight,
} from "../lib/hideable.ts";

/**
 * Bottom-right navigation cluster (Stitch-style): undo/redo, then a zoom group
 * whose percentage opens a menu of the jumps — 100%, Fit, Selection — each also
 * a keyboard shortcut. History and navigation only; nothing here mutates the
 * canvas's content (that lives up top now).
 */
/**
 * Undo that could not happen, said out loud (phase 10).
 *
 * These two `catch`es used to be `() => {}` — "nothing to undo" is the
 * ordinary answer and not worth a word — and that swallow was fine until there
 * was a second reason to fail. Offline, the button did nothing and said
 * nothing, which is precisely the shape of failure this phase is about.
 * `OfflineError` is the one refusal here worth a sentence: nothing left on the
 * stack still is not.
 */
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
    // Prevent an accidental fast double-click over the vanishing menu chip from firing undo/redo mid-flight.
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

export function ZoomControls({ canvasId, actor }: { canvasId: string; actor: Actor }) {
  const scale = useViewportStore((s) => s.viewport.scale);
  const hasSelection = useUiStore((s) => s.selectedItemIds.length > 0);
  const canEdit = useCanEdit();
  const undoHidden = useChromeHidden("zoom.undo");
  const [menuOpen, setMenuOpen] = useState(false);
  const menuRef = useDismissOnOutside<HTMLDivElement>(menuOpen, () => setMenuOpen(false));
  const barRef = useRef<HTMLDivElement | null>(null);
  const undoRef = useRef<HTMLButtonElement | null>(null);
  const redoRef = useRef<HTMLButtonElement | null>(null);
  // Held across StrictMode's dev double-invocation of layout effects so the
  // single-use queued flight still replays on the second setup pass.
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

  const rows: { label: string; keys: string; run: () => void; disabled?: boolean }[] = [
    { label: "Zoom in", keys: "⌘ +", run: () => zoomBy(1.25) },
    { label: "Zoom out", keys: "⌘ −", run: () => zoomBy(1 / 1.25) },
    { label: "Zoom to 100%", keys: "⇧ 0", run: zoomTo100 },
    { label: "Zoom to Fit", keys: "⇧ 1", run: zoomToFit },
    { label: "Zoom to Selection", keys: "⇧ 2", run: zoomToSelection, disabled: !hasSelection },
  ];

  return (
    <div
      ref={barRef}
      className="zoom-controls floats"
      onPointerDown={(e) => e.stopPropagation()}
      // Chrome you can turn off, door 2: the cluster's empty left edge offers
      // undo/redo back once they are hidden.
      onContextMenu={(e) => showMenu(e, "the zoom cluster")}
    >
      {/* Undo and redo are writes — a reader keeps the zoom group and loses
          these two (roles phase 1, `HIDDEN_WRITES`). A person may also hide
          them (chrome you can turn off): right-click says how to get them
          back before they go, and ⌘Z keeps working either way. */}
      {canEdit && (
        <>
          {!undoHidden && (
            <button
              className="btn icon"
              ref={undoRef}
              title={`Undo (${shortcut("Z")})`}
              onClick={() => void undo(canvasId, actor).catch(sayWhy)}
              onContextMenu={(e) => hideMenu(e, "zoom.undo")}
            >
              {UNDO_GLYPH}
            </button>
          )}
          {!undoHidden && (
            <button
              className="btn icon"
              ref={redoRef}
              title={`Redo (${shortcut("Z", { shift: true })})`}
              onClick={() => void redo(canvasId, actor).catch(sayWhy)}
              onContextMenu={(e) => hideMenu(e, "zoom.undo")}
            >
              {REDO_GLYPH}
            </button>
          )}
        </>
      )}
      <div className="zoom-group" ref={menuRef}>
        <button className="zoom-step" title="Zoom out" onClick={() => zoomBy(1 / 1.25)}>
          −
        </button>
        <button
          className={`zoom-pct${menuOpen ? " active" : ""}`}
          title="Zoom options"
          onClick={() => setMenuOpen(!menuOpen)}
        >
          {Math.round(scale * 100)}%
        </button>
        <button className="zoom-step" title="Zoom in" onClick={() => zoomBy(1.25)}>
          +
        </button>
        {menuOpen && (
          <div className="zoom-menu">
            {rows.map((r) => (
              <button
                key={r.label}
                className="zoom-menu-row"
                disabled={r.disabled}
                onClick={() => {
                  r.run();
                  setMenuOpen(false);
                }}
              >
                <span>{r.label}</span>
                <span className="zoom-menu-keys">{r.keys}</span>
              </button>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
