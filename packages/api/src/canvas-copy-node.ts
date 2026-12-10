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

import { createHash } from "node:crypto";
import { newOpId } from "@isocan/core";
import type { Ctx } from "./ctx.ts";
import { automaticSourceClient, contextHome } from "./context-summary.ts";
import { copyCanvas, type CanvasCopyPort, type CopyCanvasRequest, type CopyCanvasResult } from "./canvas-copy.ts";

/** Node transport adapter for `copyCanvas`, sharing the browser's portable workflow. */
export function nodeCanvasCopyPort(ctx: Ctx, options: { clientId?: string } = {}): CanvasCopyPort {
  return {
    snapshot: (canvasId, signal) => ctx.client.snapshot(canvasId, signal),
    sourceHome: async (canvasId, signal) => {
      try {
        return await contextHome(ctx, canvasId);
      } catch (err) {
        if (signal?.aborted || (err instanceof Error && err.name === "AbortError")) throw err;
        return null;
      }
    },
    classifySource: (request, signal) => ctx.client.classifySource(request, signal),
    sourceSnapshot: (source, signal) =>
      automaticSourceClient(ctx, source.expectedHome, signal).snapshot(source.canvasId, signal),
    downloadBlob: async (canvasId, blobHash, signal) => ({
      bytes: await ctx.client.downloadBlob(canvasId, blobHash, signal),
    }),
    uploadBlob: (canvasId, bytes, mimeType, filename) =>
      ctx.client.uploadBlob(canvasId, Buffer.from(bytes), mimeType, filename),
    digest: async (bytes) => createHash("sha256").update(bytes).digest("hex"),
    createCanvas: async (op, { actor, spaceId }) => {
      await ctx.client.sendOp(
        null,
        actor,
        op,
        options.clientId,
        undefined,
        undefined,
        undefined,
        spaceId,
        newOpId(),
      );
    },
    submitGroupCopy: async (canvasId, actor, action, originGroupMode) => {
      await ctx.client.changeGroup(canvasId, actor, action, newOpId(), originGroupMode);
    },
    submitLegacyAdd: async (canvasId, actor, op, group) => {
      await ctx.client.sendOp(canvasId, actor, op, options.clientId, undefined, group, "legacy");
    },
  };
}

/** Copy a canvas using a Node `Ctx` (CLI and `@isocan/api` callers). */
export function copyCanvasWithCtx(
  ctx: Ctx,
  request: Omit<CopyCanvasRequest, "actor"> & { actor?: CopyCanvasRequest["actor"] },
): Promise<CopyCanvasResult> {
  return copyCanvas(nodeCanvasCopyPort(ctx), {
    ...request,
    actor: request.actor ?? ctx.actor,
  });
}
