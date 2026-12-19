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

import "./minimap-panel.css";
import { memo, useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { CanvasContents, Item } from "@isocan/core";
import { itemKind, kindFamily, spotlit } from "@isocan/core";
import { useCanvasStore } from "../stores/canvasStore.ts";
import { ItemPeek } from "./ItemThumb.tsx";
import { useUiStore } from "../stores/uiStore.ts";
import { useViewportStore } from "../stores/viewportStore.ts";
import { itemsBounds, screenToWorld, type Box } from "../lib/viewport.ts";
import { actorColorIn, useActorColors } from "../lib/colors.ts";
import { quietFor, sessionLocus } from "../lib/presence.ts";

const MAP_W = 168;
const MAP_H = 108;
const PAD = 8;

const MinimapItems = memo(function MinimapItems({
  items,
  worldMinX,
  worldMinY,
  scale,
  lit,
  peekItemId,
  onPeek,
  onLeave,
}: {
  items: readonly Item[];
  worldMinX: number;
  worldMinY: number;
  scale: number;
  lit: boolean;
  peekItemId: string | null;
  onPeek: (peek: { itemId: string; x: number; top: number }) => void;
  onLeave: () => void;
}) {
  return (
    <>
      {items.map((item) => (
        <rect
          key={item.id}
          className={`minimap-item${peekItemId === item.id ? " peeked" : ""}${lit && spotlit(item) ? " spot" : ""}`}
          data-family={kindFamily(itemKind(item))}
          x={PAD + (item.x - worldMinX) * scale}
          y={PAD + (item.y - worldMinY) * scale}
          width={Math.max(item.width * scale, 2)}
          height={Math.max(item.height * scale, 2)}
          rx={1}
          onPointerEnter={(e) => {
            const box = (e.currentTarget.ownerSVGElement ?? e.currentTarget).getBoundingClientRect();
            const node = e.currentTarget.getBoundingClientRect();
            onPeek({
              itemId: item.id,
              x: node.left + node.width / 2,
              top: box.top,
            });
            useUiStore.getState().setPeeked(item.id);
          }}
          onPointerLeave={() => {
            onLeave();
            useUiStore.getState().setPeeked(null);
          }}
        />
      ))}
    </>
  );
});

const MinimapDots = memo(function MinimapDots({
  canvas,
  worldMinX,
  worldMinY,
  scale,
}: {
  canvas: CanvasContents;
  worldMinX: number;
  worldMinY: number;
  scale: number;
}) {
  const colors = useActorColors();
  const sessions = useCanvasStore((s) => s.sessions);
  const followSessionId = useUiStore((s) => s.followSessionId);

  const standing = sessions.flatMap((session) => {
    const locus = sessionLocus(session, canvas);
    return locus ? [{ session, locus }] : [];
  });

  return (
    <>
      {standing.map(({ session, locus }) => (
        <circle
          key={session.sessionId}
          className={`minimap-dot${session.activity ? " working" : ""}${
            quietFor(session) ? " quiet" : ""
          }${session.sessionId === followSessionId ? " followed" : ""}`}
          cx={PAD + (locus.x - worldMinX) * scale}
          cy={PAD + (locus.y - worldMinY) * scale}
          r={3}
          fill={actorColorIn(colors, session.actor.id)}
          strokeWidth={1.2}
        >
          <title>{session.label ?? session.actor.name}</title>
        </circle>
      ))}
    </>
  );
});

function boxContains(outer: Box, inner: Box): boolean {
  return (
    inner.minX >= outer.minX &&
    inner.minY >= outer.minY &&
    inner.maxX <= outer.maxX &&
    inner.maxY <= outer.maxY
  );
}

function boxEquals(a: Box, b: Box): boolean {
  return (
    Object.is(a.minX, b.minX) &&
    Object.is(a.minY, b.minY) &&
    Object.is(a.maxX, b.maxX) &&
    Object.is(a.maxY, b.maxY)
  );
}

function viewportBox(vp: { tx: number; ty: number; scale: number }): Box {
  const tl = screenToWorld(vp, 0, 0);
  const br = screenToWorld(vp, window.innerWidth, window.innerHeight);
  return { minX: tl.x, minY: tl.y, maxX: br.x, maxY: br.y };
}

/** Lazy minimap SVG panel, mounted only when the minimap is unfolded. */
export default function MinimapPanel() {
  const [lit, setLit] = useState(false);
  const canvasId = useCanvasStore((s) => s.canvasId);
  const [peek, setPeek] = useState<{ itemId: string; x: number; top: number } | null>(null);
  const canvas = useCanvasStore((s) => s.canvas);
  const itemList = useMemo(() => (canvas ? Object.values(canvas.items) : []), [canvas]);
  const itemBox = useMemo(() => (canvas ? itemsBounds(canvas) : null), [canvas]);
  const [vpBounds, setVpBounds] = useState<Box>(() => viewportBox(useViewportStore.getState().viewport));
  const vpRectRef = useRef<SVGRectElement | null>(null);

  const world: Box = useMemo(() => {
    const base: Box = itemBox
      ? {
          minX: Math.min(itemBox.minX, vpBounds.minX),
          minY: Math.min(itemBox.minY, vpBounds.minY),
          maxX: Math.max(itemBox.maxX, vpBounds.maxX),
          maxY: Math.max(itemBox.maxY, vpBounds.maxY),
        }
      : vpBounds;
    return base;
  }, [itemBox, vpBounds]);

  const scale = Math.min(
    (MAP_W - PAD * 2) / Math.max(world.maxX - world.minX, 1),
    (MAP_H - PAD * 2) / Math.max(world.maxY - world.minY, 1),
  );

  const worldRef = useRef(world);
  worldRef.current = world;
  const scaleRef = useRef(scale);
  scaleRef.current = scale;
  const itemBoxRef = useRef(itemBox);
  itemBoxRef.current = itemBox;

  useEffect(() => {
    const syncRect = (vp = useViewportStore.getState().viewport) => {
      const vb = viewportBox(vp);
      const curItemBox = itemBoxRef.current;
      const curWorld = worldRef.current;
      if (!curItemBox || !boxContains(curWorld, vb) || !boxContains(curItemBox, curWorld)) {
        setVpBounds((prev) => (boxEquals(prev, vb) ? prev : vb));
      }
      const rectEl = vpRectRef.current;
      if (!rectEl) return;
      const s = scaleRef.current;
      const w = worldRef.current;
      rectEl.setAttribute("x", String(PAD + (vb.minX - w.minX) * s));
      rectEl.setAttribute("y", String(PAD + (vb.minY - w.minY) * s));
      rectEl.setAttribute("width", String((vb.maxX - vb.minX) * s));
      rectEl.setAttribute("height", String((vb.maxY - vb.minY) * s));
    };
    syncRect();
    return useViewportStore.subscribe((st, prev) => {
      if (st.viewport === prev.viewport) return;
      syncRect(st.viewport);
    });
  }, [world, scale]);

  const clearPeek = useCallback(() => setPeek(null), []);

  if (!canvas) return null;

  function centerViewAt(e: React.PointerEvent<SVGSVGElement>) {
    const rect = e.currentTarget.getBoundingClientRect();
    const wx = (e.clientX - rect.left - PAD) / scaleRef.current + worldRef.current.minX;
    const wy = (e.clientY - rect.top - PAD) / scaleRef.current + worldRef.current.minY;
    const ui = useUiStore.getState();
    const vp = ui.viewport;
    ui.setViewport({
      ...vp,
      tx: window.innerWidth / 2 - wx * vp.scale,
      ty: window.innerHeight / 2 - wy * vp.scale,
    });
  }

  function onPointerDown(e: React.PointerEvent<SVGSVGElement>) {
    e.currentTarget.setPointerCapture(e.pointerId);
    centerViewAt(e);
  }
  function onPointerMove(e: React.PointerEvent<SVGSVGElement>) {
    if (e.buttons & 1) centerViewAt(e);
  }

  return (
    <>
      <div className="minimap-panel">
        <button
          className="minimap-fold"
          title="Hide the minimap"
          aria-label="Hide the minimap"
          onClick={() => useUiStore.getState().setMinimapOpen(false)}
        >
          ⌄
        </button>
        <svg
          className={`minimap${lit ? " lit" : ""}`}
          width={MAP_W}
          height={MAP_H}
          onPointerDown={onPointerDown}
          onPointerMove={onPointerMove}
          onPointerEnter={() => setLit(true)}
          onPointerLeave={() => {
            setLit(false);
            setPeek(null);
          }}
        >
          <MinimapItems
            items={itemList}
            worldMinX={world.minX}
            worldMinY={world.minY}
            scale={scale}
            lit={lit}
            peekItemId={peek?.itemId ?? null}
            onPeek={setPeek}
            onLeave={clearPeek}
          />
          <MinimapDots
            canvas={canvas}
            worldMinX={world.minX}
            worldMinY={world.minY}
            scale={scale}
          />
          <rect
            ref={vpRectRef}
            x={PAD + (vpBounds.minX - world.minX) * scale}
            y={PAD + (vpBounds.minY - world.minY) * scale}
            width={(vpBounds.maxX - vpBounds.minX) * scale}
            height={(vpBounds.maxY - vpBounds.minY) * scale}
            className="minimap-viewport"
            fill="none"
            strokeWidth={1.5}
            rx={2}
          />
        </svg>
      </div>
      {peek && canvasId && (
        <ItemPeek
          canvasId={canvasId}
          itemId={peek.itemId}
          style={{
            left: Math.min(Math.max(peek.x, 130), window.innerWidth - 130),
            top: peek.top - 12,
            transform: "translate(-50%, -100%)",
          }}
        />
      )}
    </>
  );
}
