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

import type { CanvasContents } from "@isocan/core";
import { loadExperiments } from "../modules.ts";
import { preloadMarkdown } from "./markdown.tsx";
import { useCanvasStore } from "../stores/canvasStore.ts";
import { useUiStore } from "../stores/uiStore.ts";

const latestCommentByAuthor = new WeakMap<CanvasContents["threads"], Map<string, string>>();

/**
 * Memoized per-`threads` check for whether `actorId` commented within the last
 * `windowMs` (15 minutes for StuckCard), avoiding an `Object.values(threads)`
 * scan on every unrelated `canvasStore` update (presence, selection, item moves).
 */
export function actorCommentedRecently(
  threads: CanvasContents["threads"] | undefined,
  actorId: string,
  windowMs = 15 * 60_000,
): boolean {
  if (!threads) return false;
  let index = latestCommentByAuthor.get(threads);
  if (!index) {
    index = new Map();
    for (const thread of Object.values(threads)) {
      for (let i = thread.comments.length - 1; i >= 0; i--) {
        const comment = thread.comments[i]!;
        const prev = index.get(comment.author.id);
        if (prev === undefined || comment.createdAt > prev) index.set(comment.author.id, comment.createdAt);
      }
    }
    latestCommentByAuthor.set(threads, index);
  }
  const latest = index.get(actorId);
  return latest !== undefined && latest >= new Date(Date.now() - windowMs).toISOString();
}

/**
 * After a canvas snapshot lands, warm enabled experiment stubs and (only when
 * the canvas holds markdown/plain-text items or threads) the markdown renderer
 * chunk during browser idle time so neither competes with first paint.
 * Direct module-page routes (`pageSegment !== null`) load full experiments
 * immediately instead of waiting for idle.
 */
export function scheduleArrivalWarmup(pageSegment: string | null): () => void {
  const cancelers: Array<() => void> = [];
  const onIdle = (fn: () => void, timeout: number, fallbackMs: number) => {
    if (typeof window.requestIdleCallback === "function") {
      const handle = window.requestIdleCallback(fn, { timeout });
      cancelers.push(() => window.cancelIdleCallback(handle));
    } else {
      const handle = window.setTimeout(fn, fallbackMs);
      cancelers.push(() => window.clearTimeout(handle));
    }
  };
  if (useUiStore.getState().experiments.length > 0) {
    if (pageSegment) void loadExperiments({ full: true });
    else onIdle(() => void loadExperiments(), 2000, 200);
  }
  const canvas = useCanvasStore.getState().canvas;
  const needsMarkdown =
    canvas !== null &&
    (Object.keys(canvas.threads).length > 0 ||
      Object.values(canvas.items).some((item) => {
        const cur = item.versions.find((v) => v.id === item.currentVersionId) ?? item.versions[0];
        const mime = cur?.mimeType ?? "";
        return mime.startsWith("text/markdown") || mime === "text/plain";
      }));
  if (needsMarkdown) {
    onIdle(() => preloadMarkdown(), 1500, 100);
  }
  return () => {
    for (const cancel of cancelers) cancel();
  };
}
