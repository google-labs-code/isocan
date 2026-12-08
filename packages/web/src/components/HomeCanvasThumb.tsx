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

import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import {
  automaticCanvasTarget,
  isArea,
  isGroupItem,
  itemKind,
  sourceOf,
  type CanvasContents,
  type Item,
} from "@isocan/core";
import { blobUrl, getSnapshot } from "../lib/api.ts";
import {
  currentPreviewTheme,
  itemPaperTint,
  normalizePaperTint,
  orderPreviewItems,
  peekCanvasPreview,
  readCanvasPreview,
  subscribePreviewTheme,
} from "../lib/homepreview.ts";

const MAX_CACHE = 60;
const MAX_PERSISTED = 40;
const MAX_IN_FLIGHT = 3;
const THUMB_STORAGE_KEY = "isocan.home.thumbs.v1";

interface StoredBlock {
  id: string;
  kind: string;
  leftPct: number;
  topPct: number;
  widthPct: number;
  heightPct: number;
  title: string;
  blobHash: string | null;
  paper: string | null;
}

interface MiniBlock extends StoredBlock {
  imageUrl: string | null;
}

const thumbCache = new Map<string, readonly MiniBlock[]>();
let hydratedRaw: string | null = null;
let persistTimer: ReturnType<typeof setTimeout> | null = null;
let inFlight = 0;
const waitQueue: Array<() => void> = [];

function round1(value: number): number {
  return Math.round(value * 10) / 10;
}

function hydrateBlock(canvasId: string, raw: StoredBlock): MiniBlock {
  const hash = typeof raw.blobHash === "string" && raw.blobHash.length > 0 ? raw.blobHash : null;
  const paper = normalizePaperTint(raw.paper);
  return {
    id: raw.id,
    kind: raw.kind,
    leftPct: raw.leftPct,
    topPct: raw.topPct,
    widthPct: raw.widthPct,
    heightPct: raw.heightPct,
    title: raw.title,
    blobHash: hash,
    paper,
    imageUrl: hash ? blobUrl(canvasId, hash) : null,
  };
}

function syncFromStorage(): void {
  try {
    const raw = localStorage.getItem(THUMB_STORAGE_KEY);
    if (raw === hydratedRaw) return;
    const prev = hydratedRaw;
    hydratedRaw = raw;
    if (!raw) {
      if (prev !== null) thumbCache.clear();
      return;
    }
    const parsed = JSON.parse(raw) as unknown;
    if (!Array.isArray(parsed)) return;
    for (const entry of parsed) {
      if (!Array.isArray(entry) || entry.length !== 2) continue;
      const [key, list] = entry as [unknown, unknown];
      if (typeof key !== "string" || !Array.isArray(list)) continue;
      const sep = key.indexOf(":");
      if (sep <= 0) continue;
      const canvasId = key.slice(0, sep);
      if (thumbCache.has(key)) continue;
      const valid = list.filter(
        (b): b is StoredBlock =>
          Boolean(b) &&
          typeof (b as StoredBlock).id === "string" &&
          typeof (b as StoredBlock).kind === "string" &&
          typeof (b as StoredBlock).leftPct === "number" &&
          typeof (b as StoredBlock).topPct === "number" &&
          typeof (b as StoredBlock).widthPct === "number" &&
          typeof (b as StoredBlock).heightPct === "number" &&
          typeof (b as StoredBlock).title === "string",
      );
      thumbCache.set(key, valid.map((b) => hydrateBlock(canvasId, b)));
    }
    while (thumbCache.size > MAX_CACHE) {
      const oldest = thumbCache.keys().next().value;
      if (oldest !== undefined) thumbCache.delete(oldest);
    }
  } catch {
    // Ignore corrupt or restricted storage.
  }
}

function persistToStorage(): void {
  try {
    const tail = [...thumbCache.entries()].slice(-MAX_PERSISTED).map(([key, blocks]) => [
      key,
      blocks.map((b): StoredBlock => ({
        id: b.id,
        kind: b.kind,
        leftPct: b.leftPct,
        topPct: b.topPct,
        widthPct: b.widthPct,
        heightPct: b.heightPct,
        title: b.title,
        blobHash: b.blobHash,
        paper: b.paper,
      })),
    ]);
    const serialized = JSON.stringify(tail);
    localStorage.setItem(THUMB_STORAGE_KEY, serialized);
    hydratedRaw = serialized;
  } catch {
    // Ignore storage quota or restriction errors.
  }
}

function schedulePersistToStorage(): void {
  if (persistTimer !== null) return;
  persistTimer = setTimeout(() => {
    persistTimer = null;
    persistToStorage();
  }, 250);
}

function readCachedThumb(cacheKey: string, canvasId: string): { exact: boolean; blocks: readonly MiniBlock[] } | null {
  syncFromStorage();
  const exact = thumbCache.get(cacheKey);
  if (exact) return { exact: true, blocks: exact };
  const prefix = `${canvasId}:`;
  let fallback: readonly MiniBlock[] | null = null;
  for (const [key, blocks] of thumbCache.entries()) {
    if (key.startsWith(prefix)) fallback = blocks;
  }
  return fallback ? { exact: false, blocks: fallback } : null;
}

function acquireSlot(): Promise<void> {
  if (inFlight < MAX_IN_FLIGHT) {
    inFlight += 1;
    return Promise.resolve();
  }
  return new Promise((resolve) => {
    waitQueue.push(() => {
      inFlight += 1;
      resolve();
    });
  });
}

function releaseSlot(): void {
  inFlight = Math.max(0, inFlight - 1);
  const next = waitQueue.shift();
  if (next) next();
}

function rememberThumb(key: string, canvasId: string, blocks: readonly MiniBlock[]): void {
  const prefix = `${canvasId}:`;
  for (const existing of [...thumbCache.keys()]) {
    if (existing.startsWith(prefix) && existing !== key) thumbCache.delete(existing);
  }
  if (thumbCache.has(key)) thumbCache.delete(key);
  thumbCache.set(key, blocks);
  while (thumbCache.size > MAX_CACHE) {
    const oldest = thumbCache.keys().next().value;
    if (oldest !== undefined) thumbCache.delete(oldest);
  }
  schedulePersistToStorage();
}

function buildMiniBlocks(canvasId: string, canvas: CanvasContents): readonly MiniBlock[] {
  const items: Item[] = Object.values(canvas.items);
  if (items.length === 0) return [];
  const minX = Math.min(...items.map((one) => one.x));
  const minY = Math.min(...items.map((one) => one.y));
  const maxX = Math.max(...items.map((one) => one.x + one.width));
  const maxY = Math.max(...items.map((one) => one.y + one.height));
  const spanX = Math.max(1, maxX - minX);
  const spanY = Math.max(1, maxY - minY);
  // Fit world bounds into a 16:10 normalized box with gentle padding.
  const padX = 8;
  const padY = 10;
  const availW = 100 - padX * 2;
  const availH = 100 - padY * 2;
  const aspect = 16 / 10;
  const normSpanX = spanX;
  const normSpanY = spanY * aspect;
  const scale = Math.min(availW / normSpanX, availH / normSpanY);
  const drawW = normSpanX * scale;
  const drawH = normSpanY * scale;
  const offX = padX + (availW - drawW) / 2;
  const offY = padY + (availH - drawH) / 2;

  const ordered = orderPreviewItems(canvas, items);

  return ordered.map((one) => {
    const kind = isArea(one) || isGroupItem(one) ? "area" : itemKind(one);
    const current = one.versions.find((v) => v.id === one.currentVersionId) ?? one.versions[0];
    const isImage =
      automaticCanvasTarget(one.properties.canvas ?? null, sourceOf(one)).kind === "none" &&
      kind === "image" &&
      Boolean(current?.blobHash);
    const blobHash = isImage && current ? current.blobHash : null;
    return {
      id: one.id,
      kind,
      leftPct: round1(offX + (one.x - minX) * scale),
      topPct: round1(offY + (one.y - minY) * aspect * scale),
      widthPct: round1(Math.max(2, one.width * scale)),
      heightPct: round1(Math.max(2.5, one.height * aspect * scale)),
      title: (one.title || "").slice(0, 40),
      blobHash,
      paper: itemPaperTint(one),
      imageUrl: blobHash ? blobUrl(canvasId, blobHash) : null,
    };
  });
}

const PLACEHOLDER_GRID = (
  <svg viewBox="0 0 24 24" width="26" height="26" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinejoin="round">
    <rect x="4" y="4" width="6.5" height="6.5" rx="1.2" />
    <rect x="13.5" y="4" width="6.5" height="6.5" rx="1.2" />
    <rect x="4" y="13.5" width="6.5" height="6.5" rx="1.2" />
    <rect x="13.5" y="13.5" width="6.5" height="6.5" rx="1.2" />
  </svg>
);

/**
 * Lazy, viewport-gated miniature preview for Home canvas cards.
 * Empty or not-yet-loaded canvases show a clean OS1 dot-grid placeholder.
 */
export function HomeCanvasThumb({
  canvasId,
  title,
  updatedAt,
  compact = false,
  disabled = false,
}: {
  canvasId: string;
  title: string;
  updatedAt: string;
  compact?: boolean;
  disabled?: boolean;
}) {
  const cacheKey = `${canvasId}:${updatedAt}`;
  const hostRef = useRef<HTMLDivElement>(null);
  const [visible, setVisible] = useState(false);
  const theme = useSyncExternalStore(subscribePreviewTheme, currentPreviewTheme, () => "light" as const);
  const [previewUrl, setPreviewUrl] = useState<string | null>(() =>
    disabled || !updatedAt ? null : peekCanvasPreview(canvasId, updatedAt, theme),
  );
  const [previewChecked, setPreviewChecked] = useState<boolean>(
    () => disabled || !updatedAt || previewUrl !== null || typeof indexedDB === "undefined",
  );
  const [blocks, setBlocks] = useState<readonly MiniBlock[] | null>(
    () => readCachedThumb(cacheKey, canvasId)?.blocks ?? null,
  );

  useEffect(() => {
    if (disabled || !updatedAt) {
      setPreviewUrl(null);
      setPreviewChecked(true);
      return;
    }
    const immediate = peekCanvasPreview(canvasId, updatedAt, theme);
    if (immediate) {
      setPreviewUrl(immediate);
      setPreviewChecked(true);
      return;
    }
    if (typeof indexedDB === "undefined") {
      setPreviewUrl(null);
      setPreviewChecked(true);
      return;
    }
    let alive = true;
    setPreviewUrl(null);
    setPreviewChecked(false);
    void readCanvasPreview(canvasId, updatedAt, theme)
      .then((url) => {
        if (!alive) return;
        setPreviewUrl(url);
        setPreviewChecked(true);
      })
      .catch(() => {
        if (!alive) return;
        setPreviewUrl(null);
        setPreviewChecked(true);
      });
    return () => {
      alive = false;
    };
  }, [canvasId, updatedAt, theme, disabled]);

  const prevCanvasIdRef = useRef(canvasId);
  useEffect(() => {
    const cached = readCachedThumb(cacheKey, canvasId);
    if (cached) {
      setBlocks(cached.blocks);
    } else if (prevCanvasIdRef.current !== canvasId) {
      setBlocks(null);
    }
    prevCanvasIdRef.current = canvasId;
  }, [cacheKey, canvasId]);

  useEffect(() => {
    if (disabled || visible) return;
    if (typeof IntersectionObserver !== "function") return;
    const node = hostRef.current;
    if (!node) return;
    const obs = new IntersectionObserver(
      (entries) => {
        if (entries.some((e) => e.isIntersecting)) {
          setVisible(true);
          obs.disconnect();
        }
      },
      { rootMargin: "160px" },
    );
    obs.observe(node);
    return () => obs.disconnect();
  }, [disabled, visible]);

  useEffect(() => {
    if (disabled || !visible || !updatedAt || !previewChecked || previewUrl !== null) return;
    syncFromStorage();
    if (thumbCache.has(cacheKey)) return;
    let alive = true;
    const ac = new AbortController();
    void acquireSlot().then(async () => {
      try {
        if (!alive || ac.signal.aborted) return;
        const snap = await getSnapshot(canvasId, ac.signal);
        if (!alive || ac.signal.aborted) return;
        const next = buildMiniBlocks(canvasId, snap.canvas);
        rememberThumb(cacheKey, canvasId, next);
        setBlocks(next);
      } catch {
        // Keep graceful dot-grid placeholder on offline or refused canvases.
      } finally {
        releaseSlot();
      }
    });
    return () => {
      alive = false;
      ac.abort();
    };
  }, [disabled, visible, updatedAt, cacheKey, canvasId, previewChecked, previewUrl]);

  const cleanLabel = (title || "Untitled").trim().toUpperCase().slice(0, 12);

  return (
    <div ref={hostRef} className={`home-thumb${compact ? " compact" : ""}`} aria-hidden="true">
      {previewUrl ? (
        <img
          className="home-thumb-preview"
          src={previewUrl}
          alt=""
          onError={() => setPreviewUrl(null)}
        />
      ) : blocks && blocks.length > 0 ? (
        <div className="home-thumb-stage">
          {blocks.map((b) => (
            <span
              key={b.id}
              className={`home-thumb-block kind-${b.kind}${b.paper ? ` paper-${b.paper}` : ""}`}
              style={{
                left: `${b.leftPct}%`,
                top: `${b.topPct}%`,
                width: `${b.widthPct}%`,
                height: `${b.heightPct}%`,
              }}
            >
              {b.imageUrl ? (
                <img src={b.imageUrl} alt="" loading="lazy" />
              ) : !compact && b.widthPct > 18 && b.heightPct > 12 && b.title ? (
                <span className="home-thumb-block-title">{b.title}</span>
              ) : null}
            </span>
          ))}
        </div>
      ) : (
        <div className="home-thumb-empty">
          {PLACEHOLDER_GRID}
          {!compact && <span className="home-thumb-empty-label">{cleanLabel}</span>}
        </div>
      )}
    </div>
  );
}
