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

import {
  automaticCanvasTarget,
  groupAncestors,
  isArea,
  isGroupItem,
  itemKind,
  sourceOf,
  type CanvasContents,
  type Item,
} from "@isocan/core";
import { blobUrl } from "./api.ts";
import { peekHtmlSnapshot, warmHtmlSnapshot } from "./htmlsnapshot.ts";

const DB_NAME = "isocan.home.previews.v1";
const STORE_NAME = "previews";
const MAX_ENTRIES = 20;
const MAX_MEMORY_ENTRIES = 60;
const MAX_ITEMS = 60;
const MAX_HTML_WARM = 12;
const CANVAS_W = 640;
const CANVAS_H = 400;
const IMAGE_LOAD_TIMEOUT_MS = 2500;

type PreviewTheme = "light" | "dark";

interface StoredPreview {
  canvasId: string;
  updatedAt: string;
  theme: PreviewTheme;
  capturedAt: number;
  blob: Blob;
}

const memoryPreviews = new Map<string, string>();
const activeReads = new Map<string, Promise<string | null>>();
const activeCaptures = new Map<string, Promise<boolean>>();
const themeListeners = new Set<() => void>();
let themeObserver: MutationObserver | null = null;
let dbPromise: Promise<IDBDatabase | null> | null = null;

function previewKey(canvasId: string, updatedAt: string, theme: PreviewTheme): string {
  return `${canvasId}:${updatedAt}:${theme}`;
}

/** Current resolved app theme (`"light"` or `"dark"`). */
export function currentPreviewTheme(): PreviewTheme {
  if (typeof document === "undefined") return "light";
  return document.documentElement.dataset.theme === "dark" ? "dark" : "light";
}

/** Subscribe to resolved `data-theme` flips on `<html>` via one shared observer. */
export function subscribePreviewTheme(listener: () => void): () => void {
  themeListeners.add(listener);
  if (!themeObserver && typeof document !== "undefined" && typeof MutationObserver === "function") {
    themeObserver = new MutationObserver(() => {
      for (const fn of themeListeners) fn();
    });
    themeObserver.observe(document.documentElement, {
      attributes: true,
      attributeFilter: ["data-theme"],
    });
  }
  return () => {
    themeListeners.delete(listener);
    if (themeListeners.size === 0 && themeObserver) {
      themeObserver.disconnect();
      themeObserver = null;
    }
  };
}

function openPreviewDb(): Promise<IDBDatabase | null> {
  if (typeof indexedDB === "undefined") return Promise.resolve(null);
  if (dbPromise) return dbPromise;
  dbPromise = new Promise<IDBDatabase | null>((resolve) => {
    try {
      const req = indexedDB.open(DB_NAME, 1);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(STORE_NAME)) {
          db.createObjectStore(STORE_NAME, { keyPath: "canvasId" });
        }
      };
      req.onsuccess = () => {
        const db = req.result;
        db.onversionchange = () => {
          db.close();
          dbPromise = null;
        };
        resolve(db);
      };
      req.onerror = () => {
        dbPromise = null;
        resolve(null);
      };
    } catch {
      dbPromise = null;
      resolve(null);
    }
  });
  return dbPromise;
}

function idbGet(db: IDBDatabase, canvasId: string): Promise<StoredPreview | null> {
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(STORE_NAME, "readonly");
      const req = tx.objectStore(STORE_NAME).get(canvasId);
      req.onsuccess = () => resolve((req.result as StoredPreview | undefined) ?? null);
      req.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

function idbPutWithLru(db: IDBDatabase, record: StoredPreview): Promise<void> {
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(STORE_NAME, "readwrite");
      const store = tx.objectStore(STORE_NAME);
      store.put(record);
      const allReq = store.getAll();
      allReq.onsuccess = () => {
        const rows = (allReq.result as StoredPreview[] | undefined) ?? [];
        if (rows.length > MAX_ENTRIES) {
          rows.sort((a, b) => a.capturedAt - b.capturedAt);
          for (const victim of rows.slice(0, rows.length - MAX_ENTRIES)) {
            store.delete(victim.canvasId);
          }
        }
      };
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
      tx.onabort = () => resolve();
    } catch {
      resolve();
    }
  });
}

function rememberMemory(key: string, url: string): void {
  const prev = memoryPreviews.get(key);
  if (prev && prev !== url) {
    try {
      URL.revokeObjectURL(prev);
    } catch {
      // Ignore revoke errors on non-object URLs.
    }
  }
  memoryPreviews.delete(key);
  memoryPreviews.set(key, url);
  while (memoryPreviews.size > MAX_MEMORY_ENTRIES) {
    const oldest = memoryPreviews.keys().next().value;
    if (oldest === undefined) break;
    const evicted = memoryPreviews.get(oldest);
    memoryPreviews.delete(oldest);
    if (evicted) {
      try {
        URL.revokeObjectURL(evicted);
      } catch {
        // Ignore revoke errors.
      }
    }
  }
}

/** Return an in-memory object URL if a fresh visited-canvas preview already matches `updatedAt` and theme. */
export function peekCanvasPreview(
  canvasId: string,
  updatedAt: string,
  theme: PreviewTheme = currentPreviewTheme(),
): string | null {
  return memoryPreviews.get(previewKey(canvasId, updatedAt, theme)) ?? null;
}

/** Look up a persisted visited-canvas composite preview image (object URL) matching `updatedAt` and theme. */
export async function readCanvasPreview(
  canvasId: string,
  updatedAt: string,
  theme: PreviewTheme = currentPreviewTheme(),
): Promise<string | null> {
  if (!updatedAt) return null;
  const key = previewKey(canvasId, updatedAt, theme);
  const cached = memoryPreviews.get(key);
  if (cached) return cached;
  const pending = activeReads.get(key);
  if (pending) return pending;
  const task = (async (): Promise<string | null> => {
    try {
      const db = await openPreviewDb();
      if (!db) return null;
      const row = await idbGet(db, canvasId);
      if (!row || row.updatedAt !== updatedAt || row.theme !== theme || !(row.blob instanceof Blob)) {
        return null;
      }
      const existing = memoryPreviews.get(key);
      if (existing) return existing;
      const url = URL.createObjectURL(row.blob);
      rememberMemory(key, url);
      return url;
    } finally {
      activeReads.delete(key);
    }
  })();
  activeReads.set(key, task);
  return task;
}

function cssToken(styles: CSSStyleDeclaration, name: string, fallback: string): string {
  const value = styles.getPropertyValue(name).trim();
  return value || fallback;
}

function loadImage(src: string): Promise<HTMLImageElement | null> {
  return new Promise((resolve) => {
    const img = new Image();
    img.decoding = "async";
    let settled = false;
    const done = (result: HTMLImageElement | null) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve(result);
    };
    const timer = setTimeout(() => done(null), IMAGE_LOAD_TIMEOUT_MS);
    img.onload = () => done(img.naturalWidth > 0 && img.naturalHeight > 0 ? img : null);
    img.onerror = () => done(null);
    img.src = src;
  });
}

function drawRoundedRect(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number,
): void {
  const rad = Math.min(r, w / 2, h / 2);
  ctx.beginPath();
  ctx.moveTo(x + rad, y);
  ctx.arcTo(x + w, y, x + w, y + h, rad);
  ctx.arcTo(x + w, y + h, x, y + h, rad);
  ctx.arcTo(x, y + h, x, y, rad);
  ctx.arcTo(x, y, x + w, y, rad);
  ctx.closePath();
}

const VALID_PAPERS = new Set(["yellow", "pink", "blue", "green", "grey"]);

/** Validate a stored paper tint name (`yellow`..`grey`), or `null`. */
export function normalizePaperTint(raw: unknown): string | null {
  return typeof raw === "string" && VALID_PAPERS.has(raw) ? raw : null;
}

/** Normalized paper tint name on an item (`yellow`..`grey`), or `null`. */
export function itemPaperTint(item: Item): string | null {
  return normalizePaperTint(item.properties?.paper);
}

/** Order canvas items back-to-front for miniature previews (containers & outer groups first, capped at 60). */
export function orderPreviewItems(canvas: CanvasContents, items: readonly Item[]): Item[] {
  const groupDepth = new Map<string, number>();
  for (const one of items) {
    if (isGroupItem(one)) groupDepth.set(one.id, groupAncestors(canvas, one.id).length);
  }
  return [...items]
    .sort(
      (a, b) =>
        Number(isArea(b) || isGroupItem(b)) - Number(isArea(a) || isGroupItem(a)) ||
        (groupDepth.has(a.id) && groupDepth.has(b.id)
          ? groupDepth.get(a.id)! - groupDepth.get(b.id)!
          : 0),
    )
    .slice(0, MAX_ITEMS);
}

/**
 * Composite a lightweight 640×400 raster preview of a visited canvas using
 * already-cached/warmed HTML screen snapshots (`htmlsnapshot.ts`), same-origin
 * image blobs, and styled miniature blocks, then save it in IndexedDB (LRU 20).
 */
export async function captureCanvasPreview(
  canvasId: string,
  updatedAt: string,
  canvas: CanvasContents,
): Promise<boolean> {
  if (!updatedAt || typeof document === "undefined" || typeof indexedDB === "undefined") return false;
  const items = Object.values(canvas.items);
  if (items.length === 0) return false;
  const theme = currentPreviewTheme();
  const dedupeKey = previewKey(canvasId, updatedAt, theme);
  if (peekCanvasPreview(canvasId, updatedAt, theme)) return true;
  const existing = activeCaptures.get(dedupeKey);
  if (existing) return existing;

  const task = (async (): Promise<boolean> => {
    try {
      const db = await openPreviewDb();
      if (!db) return false;
      const stored = await idbGet(db, canvasId);
      if (stored && stored.updatedAt === updatedAt && stored.theme === theme && stored.blob instanceof Blob) {
        if (!memoryPreviews.has(dedupeKey)) {
          rememberMemory(dedupeKey, URL.createObjectURL(stored.blob));
        }
        return true;
      }

      const el = document.createElement("canvas");
      el.width = CANVAS_W;
      el.height = CANVAS_H;
      const ctx = el.getContext("2d");
      if (!ctx) return false;

      const styles = getComputedStyle(document.documentElement);
      const ground = cssToken(styles, "--ground", theme === "dark" ? "#0e0f12" : "#fbfbf9");
      const dot = cssToken(styles, "--dot", theme === "dark" ? "#2b2f36" : "#c9ccc4");
      const card = cssToken(styles, "--card", theme === "dark" ? "#1b1e23" : "#ffffff");
      const line = cssToken(styles, "--line", theme === "dark" ? "#2c313a" : "#e2e3dd");
      const lineSoft = cssToken(styles, "--line-soft", theme === "dark" ? "#23272e" : "#eff0ea");
      const chip = cssToken(styles, "--chip", theme === "dark" ? "#262a31" : "#f0f1ec");

      ctx.fillStyle = ground;
      ctx.fillRect(0, 0, CANVAS_W, CANVAS_H);
      ctx.fillStyle = dot;
      for (let y = 14; y < CANVAS_H; y += 22) {
        for (let x = 14; x < CANVAS_W; x += 22) {
          ctx.fillRect(x, y, 1.5, 1.5);
        }
      }

      const minX = Math.min(...items.map((one) => one.x));
      const minY = Math.min(...items.map((one) => one.y));
      const maxX = Math.max(...items.map((one) => one.x + one.width));
      const maxY = Math.max(...items.map((one) => one.y + one.height));
      const padX = CANVAS_W * 0.08;
      const padY = CANVAS_H * 0.1;
      const availW = CANVAS_W - padX * 2;
      const availH = CANVAS_H - padY * 2;
      const scale = Math.min(availW / Math.max(1, maxX - minX), availH / Math.max(1, maxY - minY));
      const offX = padX + (availW - (maxX - minX) * scale) / 2;
      const offY = padY + (availH - (maxY - minY) * scale) / 2;

      const ordered = orderPreviewItems(canvas, items);

      // Resolve raster sources for images & HTML screens (warming at most MAX_HTML_WARM screens).
      let warmed = 0;
      const sourceEntries = await Promise.all(
        ordered.map(async (one): Promise<readonly [string, HTMLImageElement | null]> => {
          const isContainer = isArea(one) || isGroupItem(one);
          if (isContainer) return [one.id, null];
          const w = one.width * scale;
          const h = one.height * scale;
          if (w < 14 || h < 10) return [one.id, null];
          const kind = itemKind(one);
          const current = one.versions.find((v) => v.id === one.currentVersionId) ?? one.versions[0];
          const hash = current?.blobHash;
          if (!hash) return [one.id, null];
          const isPlain = automaticCanvasTarget(one.properties.canvas ?? null, sourceOf(one)).kind === "none";
          if (!isPlain) return [one.id, null];
          if (kind === "image") {
            return [one.id, await loadImage(blobUrl(canvasId, hash))];
          }
          if (kind === "screen") {
            let snapUrl = peekHtmlSnapshot(hash);
            if (!snapUrl && warmed < MAX_HTML_WARM) {
              warmed += 1;
              snapUrl = await warmHtmlSnapshot(canvasId, hash, one.width, one.height);
            }
            return [one.id, snapUrl ? await loadImage(snapUrl) : null];
          }
          return [one.id, null];
        }),
      );
      const imageById = new Map<string, HTMLImageElement | null>(sourceEntries);

      for (const one of ordered) {
        const x = offX + (one.x - minX) * scale;
        const y = offY + (one.y - minY) * scale;
        const w = Math.max(6, one.width * scale);
        const h = Math.max(5, one.height * scale);
        const container = isArea(one) || isGroupItem(one);
        const paper = itemPaperTint(one);
        const fill = container
          ? chip
          : paper
            ? cssToken(styles, `--paper-${paper}`, card)
            : card;
        const stroke = paper ? cssToken(styles, `--paper-${paper}-edge`, line) : line;

        ctx.save();
        drawRoundedRect(ctx, x, y, w, h, Math.min(5, Math.max(2, Math.min(w, h) * 0.12)));
        ctx.fillStyle = fill;
        ctx.fill();

        const img = imageById.get(one.id) ?? null;
        if (img) {
          ctx.save();
          ctx.clip();
          const imgRatio = img.naturalWidth / img.naturalHeight;
          const boxRatio = w / h;
          let dw = w;
          let dh = h;
          let dx = x;
          let dy = y;
          if (imgRatio > boxRatio) {
            dw = h * imgRatio;
            dx = x + (w - dw) / 2;
          } else {
            dh = w / imgRatio;
            dy = y;
          }
          ctx.drawImage(img, dx, dy, dw, dh);
          ctx.restore();
        } else if (!container && w >= 18 && h >= 14) {
          const kind = itemKind(one);
          ctx.save();
          ctx.clip();
          if (kind === "screen" || kind === "site") {
            const barH = Math.max(4, Math.min(10, h * 0.16));
            ctx.fillStyle = chip;
            ctx.fillRect(x, y, w, barH);
            ctx.fillStyle = lineSoft;
            const bodyY = y + barH + Math.max(3, h * 0.1);
            ctx.fillRect(x + w * 0.1, bodyY, w * 0.55, Math.max(2, h * 0.08));
            if (h >= 24) {
              ctx.fillRect(x + w * 0.1, bodyY + Math.max(5, h * 0.18), w * 0.8, Math.max(4, h * 0.28));
            }
          } else {
            const pad = Math.max(3, w * 0.1);
            const lh = Math.max(2, Math.min(4, h * 0.1));
            ctx.fillStyle = paper ? stroke : lineSoft;
            ctx.fillRect(x + pad, y + pad, Math.max(4, (w - pad * 2) * 0.65), lh);
            if (h >= 20) {
              ctx.fillRect(x + pad, y + pad + lh * 2.2, Math.max(4, (w - pad * 2) * 0.9), lh);
            }
            if (h >= 30) {
              ctx.fillRect(x + pad, y + pad + lh * 4.4, Math.max(4, (w - pad * 2) * 0.5), lh);
            }
          }
          ctx.restore();
        }

        ctx.strokeStyle = stroke;
        ctx.lineWidth = 1;
        if (container) ctx.setLineDash([4, 3]);
        ctx.stroke();
        ctx.restore();
      }

      const encode = (mime: string, quality?: number): Promise<Blob | null> =>
        new Promise((resolve) => {
          try {
            el.toBlob((blob) => resolve(blob), mime, quality);
          } catch {
            resolve(null);
          }
        });
      const blob = (await encode("image/webp", 0.78)) ?? (await encode("image/png"));
      if (!blob) return false;
      const capturedAt = Date.now();
      await idbPutWithLru(db, { canvasId, updatedAt, theme, capturedAt, blob });
      const url = URL.createObjectURL(blob);
      rememberMemory(dedupeKey, url);
      return true;
    } catch {
      return false;
    } finally {
      activeCaptures.delete(dedupeKey);
    }
  })();

  activeCaptures.set(dedupeKey, task);
  return task;
}
