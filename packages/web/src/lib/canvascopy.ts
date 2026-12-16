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
  copyCanvas,
  type CanvasCopyPort,
  type CopyCanvasRequest,
  type CopyCanvasResult,
} from "@isocan/api/canvas-copy";
import { getSnapshot, readBlob, sendOp, uploadBlob } from "./api.ts";
import { authoritativeHome, personalApi, sourceSnapshot } from "./personal.ts";

async function digest(bytes: Uint8Array): Promise<string> {
  const hash = await crypto.subtle.digest("SHA-256", new Uint8Array(bytes));
  return [...new Uint8Array(hash)].map((byte) => byte.toString(16).padStart(2, "0")).join("");
}

/** Browser transport adapter for `@isocan/api/canvas-copy`. */
export const webCanvasCopyPort: CanvasCopyPort = {
  snapshot: (canvasId, signal) => getSnapshot(canvasId, signal),
  sourceHome: async (canvasId, signal) => {
    try {
      return await authoritativeHome(canvasId, signal);
    } catch (err) {
      if (signal?.aborted || (err instanceof Error && err.name === "AbortError")) throw err;
      return null;
    }
  },
  classifySource: personalApi.classifySource,
  sourceSnapshot,
  downloadBlob: async (canvasId, blobHash, signal) => {
    const blob = await readBlob(canvasId, blobHash, signal);
    return {
      bytes: new Uint8Array(await blob.arrayBuffer()),
      ...(blob.type ? { mimeType: blob.type } : {}),
    };
  },
  uploadBlob: (canvasId, bytes, mimeType, filename, signal) =>
    uploadBlob(
      canvasId,
      new Blob([new Uint8Array(bytes)], { type: mimeType || "application/octet-stream" }),
      filename,
      signal ? { signal } : {},
    ),
  digest,
  createCanvas: async (op, { actor, spaceId }) => {
    await sendOp(null, actor, op, undefined, undefined, spaceId);
  },
  submitGroupCopy: async (canvasId, actor, action, originGroupMode) => {
    const res = await sendOp(canvasId, actor, { type: "group.change", action }, undefined, originGroupMode);
    if (!res) throw new Error("The home could not be reached to finish copying items.");
  },
  submitLegacyAdd: async (canvasId, actor, op, group) => {
    const res = await sendOp(canvasId, actor, op, group, "legacy");
    if (!res) throw new Error("The home could not be reached to finish copying items.");
  },
};

/** Copy a canvas in the browser using the shared portable workflow. */
export function copyCanvasInBrowser(request: CopyCanvasRequest): Promise<CopyCanvasResult> {
  return copyCanvas(webCanvasCopyPort, request);
}
