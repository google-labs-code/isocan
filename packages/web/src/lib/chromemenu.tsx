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

import type React from "react";
import type { MenuAction, MenuAnchor } from "../components/ContextMenu.tsx";
import { canEditNow } from "./capability.ts";
import { openContextMenu } from "./contextmenu.ts";
import { useUiStore } from "../stores/uiStore.ts";
import {
  HIDEABLE,
  REDO_GLYPH,
  UNDO_GLYPH,
  hideableEntry,
  hideChrome,
  queueChromeFlight,
  showChrome,
  useChromeHidden,
  type ChromeFlightRect,
} from "./hideable.ts";
import { openUiDevtools, startUiPiecePicker } from "./uitweaks.ts";

export { useChromeHidden };

const MENU_GAP = 8;

function readRect(el: Element | null): ChromeFlightRect | null {
  if (!el || !el.isConnected) return null;
  const r = el.getBoundingClientRect();
  if (r.width <= 0 && r.height <= 0) return null;
  return { left: r.left, top: r.top, width: r.width, height: r.height };
}

/** Anchor a context menu cleanly above a bottom-docked control, flush with its
 *  right edge (matching `.zoom-menu`), so it stays out of the control's way. */
function anchorAbove(el: Element | null, fallback: { x: number; y: number }): MenuAnchor {
  const r = readRect(el);
  if (r) {
    return { x: r.left + r.width, y: r.top - MENU_GAP, above: true, alignRight: true };
  }
  return { x: fallback.x, y: fallback.y - MENU_GAP, above: true, alignRight: true };
}

function restoreEntry(id: string, name: string, anchor: Element | null): MenuAction {
  const label = `Show ${name.toLowerCase()}`;
  if (id !== "zoom.undo") {
    return { label, run: () => showChrome(id) };
  }
  let undoChip: HTMLSpanElement | null = null;
  let redoChip: HTMLSpanElement | null = null;
  return {
    label,
    icon: (
      <span className="restore-chips" aria-hidden>
        <span className="restore-chip" data-restore-chip="undo" ref={(el) => { undoChip = el; }}>
          {UNDO_GLYPH}
        </span>
        <span className="restore-chip" data-restore-chip="redo" ref={(el) => { redoChip = el; }}>
          {REDO_GLYPH}
        </span>
      </span>
    ),
    run: () => {
      const parts: Record<string, ChromeFlightRect> = {};
      const undoRect = readRect(undoChip);
      const redoRect = readRect(redoChip);
      if (undoRect) parts.undo = undoRect;
      if (redoRect) parts.redo = redoRect;
      if (parts.undo || parts.redo) {
        const containerWidth = readRect(anchor)?.width;
        queueChromeFlight(id, parts, {
          ...(containerWidth !== undefined ? { containerWidth } : {}),
          ...(anchor ? { anchor } : {}),
        });
      }
      showChrome(id);
    },
  };
}

const CHROME_PIECES: readonly { selector: string; id: string; label: string; glass?: boolean }[] = [
  { selector: ".toolbar", id: "toolbar", label: "Top Bar", glass: true },
  { selector: ".tool-rail", id: "rail", label: "Tool Rail", glass: true },
  { selector: ".zoom-controls", id: "zoom", label: "Zoom & Undo", glass: true },
  { selector: ".minimap-dock", id: "minimap", label: "Minimap", glass: true },
  { selector: ".panel-head, .rail-strip, .marks header, .trash-panel header", id: "dock", label: "Chat & Docks", glass: true },
];

/**
 * **Right-click a control → "Hide …"** — door 1 of chrome you can turn off.
 * The moment of irritation is the moment to act, and the menu says how to
 * get the thing back before it goes: *Hide undo and redo — ⌘Z still undoes;
 * Settings brings the buttons back*. The same context-menu component the
 * items use, over the registry entry under the pointer.
 */
/**
 * **Right-click the area → "Show …"** — door 2. The zoom cluster's empty
 * edge, or the rail's gap, is itself the way back for somebody who
 * remembers roughly where the thing was. Offered only when something in
 * that area is hidden; otherwise the right-click is left alone, so an area
 * with nothing to show does not grow a menu that says nothing.
 */
export function showMenu(e: React.MouseEvent, where: string): void {
  const hidden = HIDEABLE.filter(
    (entry) =>
      entry.where === where &&
      useUiStore.getState().hiddenChrome.includes(entry.id) &&
      (entry.id !== "zoom.undo" || canEditNow()),
  );
  if (hidden.length === 0) return;
  e.preventDefault();
  e.stopPropagation();
  const anchor = e.currentTarget instanceof Element ? e.currentTarget : null;
  const at = where === "the zoom cluster"
    ? anchorAbove(anchor, { x: e.clientX, y: e.clientY })
    : { x: e.clientX, y: e.clientY };
  openContextMenu(
    at,
    hidden.map((entry) => restoreEntry(entry.id, entry.name, anchor)),
  );
}

export function hideMenu(e: React.MouseEvent, id: string): void {
  const entry = hideableEntry(id);
  if (!entry) return;
  e.preventDefault();
  e.stopPropagation();
  const devtoolsOn = useUiStore.getState().experiments.includes("ui.devtools");
  const target = e.target instanceof Element ? e.target : null;
  const piece = devtoolsOn ? CHROME_PIECES.find((p) => target?.closest(p.selector)) : undefined;
  const at = id === "zoom.undo"
    ? anchorAbove(target?.closest(".zoom-controls") ?? null, { x: e.clientX, y: e.clientY })
    : { x: e.clientX, y: e.clientY };
  openContextMenu(at, [
    {
      label: `Hide ${entry.name.toLowerCase()} — ${entry.stillReachable}`,
      run: () => hideChrome(id),
    },
    ...(piece
      ? [
          { separator: "" },
          { label: `Tweak ${piece.label}…`, run: () => openUiDevtools(piece.id) },
        ]
      : []),
  ]);
}

/** Context-menu handler for chrome regions that offer `"Tweak <Piece>…"` in UI Devtools. */
export function chromeTweakMenu(e: React.MouseEvent): void {
  if (!useUiStore.getState().experiments.includes("ui.devtools")) return;
  const target = e.target instanceof Element ? e.target : null;
  if (!target || target.closest("input, textarea, select, [contenteditable='true']")) return;
  const piece = CHROME_PIECES.find((p) => target.closest(p.selector));
  if (!piece) return;

  const current = useUiStore.getState().contextMenu;
  if (e.defaultPrevented) {
    if (current && !current.entries.some((row) => "label" in row && row.label.startsWith("Tweak "))) {
      openContextMenu(current.at, [
        ...current.entries,
        { separator: "" },
        { label: `Tweak ${piece.label}…`, run: () => openUiDevtools(piece.id) },
      ]);
    }
    return;
  }

  e.preventDefault();
  e.stopPropagation();
  openContextMenu({ x: e.clientX, y: e.clientY }, [
    { label: `Tweak ${piece.label}…`, run: () => openUiDevtools(piece.id) },
    ...(piece.glass
      ? [{ label: "Tweak Floating Glass…", run: () => openUiDevtools("glass") }]
      : []),
    { separator: "" },
    { label: "Pick any piece to tweak…", run: () => startUiPiecePicker() },
  ]);
}
