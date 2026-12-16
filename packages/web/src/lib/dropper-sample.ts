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

import type { Item } from "@isocan/core";
import { itemColorSwatches, normalizeHex } from "@isocan/core/dropper";
import { deltaE } from "@isocan/core/mood";
import { useColorLensStore } from "../stores/colorLensStore.ts";

function rgbToHex(r: number, g: number, b: number): string {
  const part = (n: number) => Math.max(0, Math.min(255, Math.round(n))).toString(16).padStart(2, "0");
  return `#${part(r)}${part(g)}${part(b)}`;
}

function parseCssRgb(raw: string | null | undefined): string | null {
  if (!raw) return null;
  const direct = normalizeHex(raw);
  if (direct) return direct;
  const match = raw.match(
    /rgba?\([ \t]{0,8}(\d{1,3})(?:[ \t]{0,8},[ \t]{0,8}|[ \t]{1,8})(\d{1,3})(?:[ \t]{0,8},[ \t]{0,8}|[ \t]{1,8})(\d{1,3})(?:[ \t]{0,8}[,/][ \t]{0,8}([\d.]+))?[ \t]{0,8}\)/i,
  );
  if (!match) return null;
  const alpha = match[4] !== undefined ? Number(match[4]) : 1;
  if (alpha < 0.15) return null;
  return rgbToHex(Number(match[1]), Number(match[2]), Number(match[3]));
}

function sampleFromImage(img: HTMLImageElement, clientX: number, clientY: number): string | null {
  if (!img.complete || img.naturalWidth === 0 || img.naturalHeight === 0) return null;
  const rect = img.getBoundingClientRect();
  if (rect.width <= 0 || rect.height <= 0) return null;
  const u = (clientX - rect.left) / rect.width;
  const v = (clientY - rect.top) / rect.height;
  if (u < 0 || u > 1 || v < 0 || v > 1) return null;
  const sx = Math.min(img.naturalWidth - 1, Math.max(0, Math.floor(u * img.naturalWidth)));
  const sy = Math.min(img.naturalHeight - 1, Math.max(0, Math.floor(v * img.naturalHeight)));
  try {
    const canvas = document.createElement("canvas");
    canvas.width = 1;
    canvas.height = 1;
    const ctx = canvas.getContext("2d", { willReadFrequently: true });
    if (!ctx) return null;
    ctx.drawImage(img, sx, sy, 1, 1, 0, 0, 1, 1);
    const data = ctx.getImageData(0, 0, 1, 1).data;
    if ((data[3] ?? 0) < 32) return null;
    return rgbToHex(data[0]!, data[1]!, data[2]!);
  } catch {
    return null;
  }
}

function sampleFromCanvasEl(source: HTMLCanvasElement, clientX: number, clientY: number): string | null {
  const rect = source.getBoundingClientRect();
  if (rect.width <= 0 || rect.height <= 0 || source.width <= 0 || source.height <= 0) return null;
  const x = Math.min(source.width - 1, Math.max(0, Math.floor(((clientX - rect.left) / rect.width) * source.width)));
  const y = Math.min(source.height - 1, Math.max(0, Math.floor(((clientY - rect.top) / rect.height) * source.height)));
  try {
    const ctx = source.getContext("2d");
    if (!ctx) return null;
    const data = ctx.getImageData(x, y, 1, 1).data;
    if ((data[3] ?? 0) < 32) return null;
    return rgbToHex(data[0]!, data[1]!, data[2]!);
  } catch {
    return null;
  }
}

/** Sample one hex colour at `(clientX, clientY)` on a canvas item. */
function sampleColorFromItemClick(
  item: Item,
  itemElement: HTMLElement,
  clientX: number,
  clientY: number,
): string | null {
  const img = itemElement.querySelector("img");
  if (img) {
    const sampled = sampleFromImage(img, clientX, clientY);
    if (sampled) return sampled;
  }

  const canvasEl = itemElement.querySelector("canvas");
  if (canvasEl) {
    const sampled = sampleFromCanvasEl(canvasEl, clientX, clientY);
    if (sampled) return sampled;
  }

  const swatches = itemColorSwatches(item);
  if (swatches.length > 0) return swatches[0]!.hex;

  const hit = document.elementFromPoint(clientX, clientY);
  if (hit && itemElement.contains(hit)) {
    const cs = getComputedStyle(hit);
    const bg = parseCssRgb(cs.backgroundColor);
    if (bg) return bg;
    const fill = parseCssRgb(cs.fill);
    if (fill) return fill;
    const stroke = parseCssRgb(cs.stroke);
    if (stroke) return stroke;
    const fg = parseCssRgb(cs.color);
    if (fg) return fg;
  }

  const cardStyle = getComputedStyle(itemElement);
  return parseCssRgb(cardStyle.backgroundColor) ?? parseCssRgb(cardStyle.color);
}

/**
 * **Phase 1 — Stroke Dropper:** sample up to 5 perceptually distinct stops along
 * a drag line across an item's image or canvas (falling back to the item's stored swatches).
 */
function sampleColorStripFromItemDrag(
  item: Item,
  itemElement: HTMLElement,
  x1: number,
  y1: number,
  x2: number,
  y2: number,
  stops = 5,
): string[] {
  const out: string[] = [];
  for (let i = 0; i < stops; i++) {
    const t = stops === 1 ? 0 : i / (stops - 1);
    const x = x1 + (x2 - x1) * t;
    const y = y1 + (y2 - y1) * t;
    const hex = sampleColorFromItemClick(item, itemElement, x, y);
    if (!hex) continue;
    if (out.every((existing) => deltaE(existing, hex) >= 5)) {
      out.push(hex);
    }
  }
  if (out.length <= 1) {
    const stored = itemColorSwatches(item).map((s) => s.hex);
    for (const h of stored) {
      if (out.every((existing) => deltaE(existing, h) >= 5)) out.push(h);
      if (out.length >= stops) break;
    }
  }
  return out;
}

/**
 * **Unified Dropper pointer gesture** (click = single colour, `Shift+click` = add
 * stop to chord, drag > 16px across an item = 5-stop chromatic stroke).
 * Accepts an `alreadyReleased` getter populated synchronously on `pointerdown` so a
 * fast click that releases while the chunk is still loading never leaks `window` listeners.
 */
export function beginDropperGesture(
  item: Item,
  itemElement: HTMLElement,
  startX: number,
  startY: number,
  shiftKey: boolean,
  alreadyReleased?: () => boolean,
): void {
  const initial = sampleColorFromItemClick(item, itemElement, startX, startY);
  if (initial) {
    const store = useColorLensStore.getState();
    if (shiftKey) store.addColorStop(initial);
    else store.setColorLens({ hex: initial });
  }

  if (alreadyReleased?.()) return;

  let dragged = false;
  const cleanup = () => {
    window.removeEventListener("pointermove", onMove);
    window.removeEventListener("pointerup", onUp);
    window.removeEventListener("pointercancel", cleanup);
  };

  const onMove = (ev: PointerEvent) => {
    if (ev.buttons === 0) {
      cleanup();
      return;
    }
    if (Math.hypot(ev.clientX - startX, ev.clientY - startY) < 16) return;
    dragged = true;
    const strip = sampleColorStripFromItemDrag(item, itemElement, startX, startY, ev.clientX, ev.clientY);
    if (strip.length > 0) useColorLensStore.getState().setChord(strip);
  };

  const onUp = (ev: PointerEvent) => {
    cleanup();
    if (dragged) {
      const strip = sampleColorStripFromItemDrag(item, itemElement, startX, startY, ev.clientX, ev.clientY);
      if (strip.length > 0) useColorLensStore.getState().setChord(strip);
    }
  };

  window.addEventListener("pointermove", onMove);
  window.addEventListener("pointerup", onUp);
  window.addEventListener("pointercancel", cleanup);
}
