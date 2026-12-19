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

import { Suspense, lazy, useEffect, useState } from "react";
import { useCanvasStore } from "../stores/canvasStore.ts";
import { useUiStore } from "../stores/uiStore.ts";
import { RAIL_INSET, railIsOpen, railSpan } from "../lib/stage.ts";
import { MinimapGlyph } from "./Glyphs.tsx";
import { NARROW_MINIMAP_QUERY } from "../lib/minimapfold.ts";

/** Lazy panel chunk so a folded minimap (the default) stays off the entry bundle. */
const MinimapPanel = lazy(() => import("./MinimapPanel.tsx"));

/**
 * Full-canvas preview: item rects, everyone's presence dot, and the current
 * viewport rectangle. Click or drag to move the view.
 *
 * It folds away into its corner for anyone who would rather have the canvas:
 * the map slides down and out, leaving a small handle anchored where it was,
 * and the handle slides it back. The choice is remembered per browser — on a
 * window wide enough for the map. Below 460px it starts folded, and a tap on
 * the handle there opens it for the visit without writing anything.
 */
export function Minimap() {
  const hasCanvas = useCanvasStore((s) => s.canvas !== null);
  const open = useUiStore((s) => s.minimapOpen);
  const panelWidth = useUiStore((s) => s.panelWidth);
  const [placed, setPlaced] = useState(false);
  useEffect(() => {
    const timer = setTimeout(() => setPlaced(true), 0);
    return () => clearTimeout(timer);
  }, []);
  useEffect(() => {
    if (typeof window.matchMedia !== "function") return;
    const narrow = window.matchMedia(NARROW_MINIMAP_QUERY);
    const sync = () => useUiStore.getState().setMinimapNarrow(narrow.matches);
    sync();
    narrow.addEventListener("change", sync);
    return () => narrow.removeEventListener("change", sync);
  }, []);
  const panelOpen = useUiStore(railIsOpen);
  if (!hasCanvas) return null;

  return (
    <div
      className={`minimap-dock${open ? "" : " folded"}${placed ? " placed" : ""}`}
      style={{ left: (panelOpen ? railSpan(panelWidth) : 0) + RAIL_INSET }}
    >
      <button
        className="minimap-handle"
        title="Show the minimap"
        aria-label="Show the minimap"
        aria-expanded={open}
        onClick={() => useUiStore.getState().setMinimapOpen(true)}
      >
        <MinimapGlyph />
      </button>
      {open ? (
        <Suspense fallback={null}>
          <MinimapPanel />
        </Suspense>
      ) : null}
    </div>
  );
}
