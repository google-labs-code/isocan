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

import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import {
  automaticCanvasTarget,
  groupAncestors,
  isArea,
  isGroupItem,
  itemKind,
  paperOf,
  sourceOf,
  type CanvasContents,
  type CanvasThumbBlock,
  type CanvasThumbResponse,
  type Item,
} from "@isocan/core";
import { CanvasNotFoundError, type Engine } from "./engine.ts";
import type { Store } from "./store.ts";

const MAX_THUMB_ITEMS = 60;
const MAX_THUMB_IMAGES = 6;
const MAX_THUMB_CACHE = 256;
const SAFE_CANVAS_ID = /^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/;

function round1(value: number): number {
  return Math.round(value * 10) / 10;
}

function itemArea(item: Item): number {
  const w = Number.isFinite(item.width) && item.width > 0 ? item.width : 0;
  const h = Number.isFinite(item.height) && item.height > 0 ? item.height : 0;
  return w * h;
}

function takeLargest(items: readonly Item[], limit: number): Item[] {
  if (items.length <= limit) return [...items];
  const kept: Array<{ item: Item; area: number }> = [];
  let minIdx = 0;
  for (let i = 0; i < items.length; i += 1) {
    const item = items[i]!;
    const area = itemArea(item);
    if (kept.length < limit) {
      kept.push({ item, area });
      if (area < kept[minIdx]!.area) minIdx = kept.length - 1;
    } else if (area > kept[minIdx]!.area) {
      kept[minIdx] = { item, area };
      minIdx = 0;
      for (let j = 1; j < kept.length; j += 1) {
        if (kept[j]!.area < kept[minIdx]!.area) minIdx = j;
      }
    }
  }
  return kept.map((entry) => entry.item);
}

/**
 * Build normalized 16:10 miniature preview blocks from canvas contents.
 * Uses plain min/max loops (no argument spreads), pre-filters oversized
 * canvases before sorting, computes group depth once per kept group, and caps
 * image `blobHash` entries to avoid triggering dozens of blob fetches per card.
 */
export function buildThumbBlocks(canvas: CanvasContents): CanvasThumbBlock[] {
  const items = Object.values(canvas.items);
  if (items.length === 0) return [];

  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  const valid: Item[] = [];
  for (let i = 0; i < items.length; i += 1) {
    const one = items[i]!;
    if (
      !Number.isFinite(one.x) ||
      !Number.isFinite(one.y) ||
      !Number.isFinite(one.width) ||
      !Number.isFinite(one.height)
    ) {
      continue;
    }
    valid.push(one);
    if (one.x < minX) minX = one.x;
    if (one.y < minY) minY = one.y;
    const rx = one.x + one.width;
    const ry = one.y + one.height;
    if (rx > maxX) maxX = rx;
    if (ry > maxY) maxY = ry;
  }
  if (valid.length === 0) return [];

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

  let candidates: Item[];
  if (valid.length > MAX_THUMB_ITEMS * 2) {
    const containers: Item[] = [];
    const leaves: Item[] = [];
    for (let i = 0; i < valid.length; i += 1) {
      const one = valid[i]!;
      if (isArea(one) || isGroupItem(one)) containers.push(one);
      else leaves.push(one);
    }
    candidates = [...takeLargest(containers, MAX_THUMB_ITEMS), ...takeLargest(leaves, MAX_THUMB_ITEMS)];
  } else {
    candidates = [...valid];
  }

  const groupDepth = new Map<string, number>();
  for (let i = 0; i < candidates.length; i += 1) {
    const one = candidates[i]!;
    if (isGroupItem(one)) groupDepth.set(one.id, groupAncestors(canvas, one.id).length);
  }
  candidates.sort(
    (a, b) =>
      Number(isArea(b) || isGroupItem(b)) - Number(isArea(a) || isGroupItem(a)) ||
      (groupDepth.has(a.id) && groupDepth.has(b.id)
        ? groupDepth.get(a.id)! - groupDepth.get(b.id)!
        : 0),
  );
  const ordered = candidates.length > MAX_THUMB_ITEMS ? candidates.slice(0, MAX_THUMB_ITEMS) : candidates;

  const blocks: CanvasThumbBlock[] = [];
  const imageSlots: Array<{ index: number; area: number }> = [];
  for (let i = 0; i < ordered.length; i += 1) {
    const one = ordered[i]!;
    const kind = isArea(one) || isGroupItem(one) ? "area" : itemKind(one);
    const current = one.versions.find((v) => v.id === one.currentVersionId) ?? one.versions[0];
    const isImage =
      automaticCanvasTarget(one.properties.canvas ?? null, sourceOf(one)).kind === "none" &&
      kind === "image" &&
      Boolean(current?.blobHash);
    const widthPct = Math.max(2, one.width * scale);
    const heightPct = Math.max(2.5, one.height * aspect * scale);
    const blobHash = isImage && current ? current.blobHash : null;
    if (blobHash !== null) {
      imageSlots.push({ index: blocks.length, area: widthPct * heightPct });
    }
    blocks.push({
      id: one.id,
      kind,
      leftPct: round1(offX + (one.x - minX) * scale),
      topPct: round1(offY + (one.y - minY) * aspect * scale),
      widthPct: round1(widthPct),
      heightPct: round1(heightPct),
      title: (one.title || "").slice(0, 40),
      blobHash,
      paper: paperOf(one),
    });
  }

  if (imageSlots.length > MAX_THUMB_IMAGES) {
    imageSlots.sort((a, b) => b.area - a.area);
    for (let i = MAX_THUMB_IMAGES; i < imageSlots.length; i += 1) {
      blocks[imageSlots[i]!.index]!.blobHash = null;
    }
  }

  return blocks;
}

/**
 * Register `GET /api/projects/:id/thumb`, serving cached miniature preview
 * blocks from either an already-warm runtime or `store.readCanvasSnapshot`
 * without hydrating the canvas into `engine`'s in-memory runtime map.
 */
export function registerThumbRoutes(app: FastifyInstance, engine: Engine, store: Store): void {
  const cache = new Map<string, CanvasThumbResponse>();

  const remember = (id: string, entry: CanvasThumbResponse) => {
    if (cache.has(id)) cache.delete(id);
    cache.set(id, entry);
    while (cache.size > MAX_THUMB_CACHE) {
      const oldest = cache.keys().next().value;
      if (oldest !== undefined) cache.delete(oldest);
    }
  };

  const replyCached = (req: FastifyRequest, reply: FastifyReply, id: string, entry: CanvasThumbResponse) => {
    remember(id, entry);
    const etag = `W/"thumb-${entry.lastSeq}"`;
    reply.header("Cache-Control", "private, no-cache");
    reply.header("ETag", etag);
    if (req.headers["if-none-match"] === etag) return reply.status(304).send();
    return entry;
  };

  app.get("/api/projects/:id/thumb", async (req, reply) => {
    const { id } = req.params as { id: string };
    if (!SAFE_CANVAS_ID.test(id) || id.includes("..")) {
      throw new CanvasNotFoundError(id);
    }
    const cached = cache.get(id);
    const warm = engine.peekCanvas(id);
    if (cached && warm && cached.lastSeq === warm.lastSeq) {
      return replyCached(req, reply, id, cached);
    }
    if (cached && !warm) {
      // Check the cheap tip seq before downloading and parsing a cold snapshot.
      const tip = await store.tipSeq(id);
      if (tip === null) {
        cache.delete(id);
        throw new CanvasNotFoundError(id);
      }
      if (tip === cached.lastSeq) {
        return replyCached(req, reply, id, cached);
      }
    }
    const source = warm ?? (await store.readCanvasSnapshot(id));
    if (!source) {
      cache.delete(id);
      throw new CanvasNotFoundError(id);
    }
    if (cached && cached.lastSeq === source.lastSeq) {
      return replyCached(req, reply, id, cached);
    }
    const response: CanvasThumbResponse = {
      lastSeq: source.lastSeq,
      blocks: buildThumbBlocks(source.canvas),
    };
    return replyCached(req, reply, id, response);
  });
}
