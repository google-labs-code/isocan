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

import { useEffect, type RefObject } from "react";
import { isArea, isGroupItem } from "@isocan/core";
import { useCanvasStore } from "../stores/canvasStore.ts";
import { useUiStore } from "../stores/uiStore.ts";
import { useViewportStore } from "../stores/viewportStore.ts";
import { worldToScreen, type Viewport } from "../lib/viewport.ts";

/**
 * Imperative off-screen item virtualization (`content-visibility: hidden`) for
 * large boards (>40 items) and `.camera-moving` class sync on `.canvas-page`.
 * Keeps a 1x-viewport overscan buffer and only re-culls when the camera moves
 * >35% of a viewport or zooms >15%.
 */
export function useViewportVirtualization(worldRef: RefObject<HTMLDivElement | null>): void {
  useEffect(() => {
    const worldEl = worldRef.current;
    if (!worldEl) return;

    let lastTx = Number.NaN;
    let lastTy = Number.NaN;
    let lastScale = Number.NaN;
    let wasCulled = false;

    const cull = (vp: Viewport, force: boolean) => {
      const st = useCanvasStore.getState();
      const map = (st.past?.canvas ?? st.canvas)?.items;
      const count = map ? Object.keys(map).length : 0;
      if (!map || count <= 40) {
        if (wasCulled) {
          wasCulled = false;
          for (const el of worldEl.querySelectorAll<HTMLElement>(":scope > [data-item-id]")) {
            if (el.style.contentVisibility) el.style.contentVisibility = "";
          }
        }
        return;
      }

      const vw = window.innerWidth || 1440;
      const vh = window.innerHeight || 900;
      const s = Math.max(vp.scale, 0.01);
      if (
        !force &&
        Number.isFinite(lastTx) &&
        Math.abs(vp.tx - lastTx) < vw * 0.35 &&
        Math.abs(vp.ty - lastTy) < vh * 0.35 &&
        Math.abs(s - lastScale) / Math.max(lastScale, 0.01) < 0.15
      ) {
        return;
      }
      lastTx = vp.tx;
      lastTy = vp.ty;
      lastScale = s;
      wasCulled = true;

      const overscanX = vw / s;
      const overscanY = vh / s;
      const minX = -vp.tx / s - overscanX;
      const minY = -vp.ty / s - overscanY;
      const maxX = (vw - vp.tx) / s + overscanX;
      const maxY = (vh - vp.ty) / s + overscanY;
      const selected = new Set(useUiStore.getState().selectedItemIds);

      for (const el of worldEl.querySelectorAll<HTMLElement>(":scope > [data-item-id]")) {
        const id = el.dataset.itemId;
        if (!id) continue;
        const item = map[id];
        if (!item || selected.has(id) || isArea(item) || isGroupItem(item)) {
          if (el.style.contentVisibility) el.style.contentVisibility = "";
          continue;
        }
        const off =
          item.x + item.width < minX ||
          item.x > maxX ||
          item.y + item.height < minY ||
          item.y > maxY;
        const want = off ? "hidden" : "";
        if (el.style.contentVisibility !== want) {
          el.style.contentVisibility = want;
        }
      }
    };

    const pageEl = worldEl.closest(".canvas-page");
    let moveIdleTimer: ReturnType<typeof setTimeout> | null = null;
    const markCameraMoving = () => {
      if (!pageEl) return;
      if (!pageEl.classList.contains("camera-moving")) pageEl.classList.add("camera-moving");
      if (moveIdleTimer !== null) clearTimeout(moveIdleTimer);
      moveIdleTimer = setTimeout(() => {
        moveIdleTimer = null;
        pageEl.classList.remove("camera-moving");
      }, 150);
    };

    let itemCullTimer: ReturnType<typeof setTimeout> | null = null;
    cull(useViewportStore.getState().viewport, true);
    const unsubVp = useViewportStore.subscribe((st, prev) => {
      if (st.viewport === prev.viewport) return;
      markCameraMoving();
      cull(st.viewport, false);
    });
    const unsubSel = useUiStore.subscribe((st, prev) => {
      if (st.selectedItemIds === prev.selectedItemIds) return;
      cull(useViewportStore.getState().viewport, true);
    });
    const unsubCanvas = useCanvasStore.subscribe((st, prev) => {
      if ((st.past?.canvas ?? st.canvas)?.items === (prev.past?.canvas ?? prev.canvas)?.items) return;
      if (itemCullTimer !== null) clearTimeout(itemCullTimer);
      itemCullTimer = setTimeout(() => {
        itemCullTimer = null;
        cull(useViewportStore.getState().viewport, true);
      }, 150);
    });
    return () => {
      if (moveIdleTimer !== null) clearTimeout(moveIdleTimer);
      if (itemCullTimer !== null) clearTimeout(itemCullTimer);
      pageEl?.classList.remove("camera-moving");
      unsubVp();
      unsubSel();
      unsubCanvas();
    };
  }, [worldRef]);
}

/**
 * Alignment guides: while an item is in your hand, a line for every edge or
 * center it has settled onto. They run the whole viewport rather than just
 * between the two items — at canvas zooms you are usually aligning something
 * to a neighbour that is off screen, and a line you cannot see is no help.
 */
export function GuideLines() {
  const guides = useUiStore((s) => s.guides);
  const spacing = useUiStore((s) => s.spacing);
  const active = guides.length > 0 || spacing.length > 0;
  const viewport = useViewportStore((s) => (active ? s.viewport : null));
  if (!active || !viewport) return null;
  return (
    <>
      {spacing.flatMap((measure) =>
        measure.gaps.map(([from, to], i) => {
          // A bar with end caps across the gap: the mark that says this
          // distance and the one on the other side are the same.
          const a = worldToScreen(
            viewport,
            measure.axis === "x" ? from : measure.at,
            measure.axis === "x" ? measure.at : from,
          );
          const b = worldToScreen(
            viewport,
            measure.axis === "x" ? to : measure.at,
            measure.axis === "x" ? measure.at : to,
          );
          return (
            <div
              key={`${measure.axis}${i}`}
              className={`spacing spacing-${measure.axis}`}
              style={
                measure.axis === "x"
                  ? { left: a.x, top: a.y, width: Math.max(b.x - a.x, 0) }
                  : { left: a.x, top: a.y, height: Math.max(b.y - a.y, 0) }
              }
            />
          );
        }),
      )}
      {guides.map((guide) =>
        guide.axis === "x" ? (
          <div
            key={`x${guide.at}`}
            className="guide guide-v"
            style={{ left: worldToScreen(viewport, guide.at, 0).x }}
          />
        ) : (
          <div
            key={`y${guide.at}`}
            className="guide guide-h"
            style={{ top: worldToScreen(viewport, 0, guide.at).y }}
          />
        ),
      )}
    </>
  );
}

export function MarqueeRect() {
  const marquee = useUiStore((s) => s.marquee);
  const viewport = useViewportStore((s) => (marquee ? s.viewport : null));
  if (!marquee || !viewport) return null;
  const a = worldToScreen(viewport, marquee.x1, marquee.y1);
  const b = worldToScreen(viewport, marquee.x2, marquee.y2);
  return (
    <div
      className="marquee"
      style={{
        left: Math.min(a.x, b.x),
        top: Math.min(a.y, b.y),
        width: Math.abs(b.x - a.x),
        height: Math.abs(b.y - a.y),
      }}
    />
  );
}
