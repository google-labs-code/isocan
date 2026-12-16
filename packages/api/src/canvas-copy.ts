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
  buildCanvasCopyGroupAction,
  buildCanvasCopyLegacyItems,
  CANVAS_PROP,
  canvasCopyBlobs,
  copyCanvasProperties,
  itemCopyBlobRefs,
  MEMORY_PERSONAL,
  MEMORY_PROP,
  memoryOf,
  newCanvasId,
  newGroupId,
  newItemId,
  newVersionId,
  normalizeHomeUrl,
  parseCanvasAddress,
  planCanvasCopyItems,
  sourceOf,
  type Actor,
  type CanvasCopyBlobRef,
  type CanvasSnapshotResponse,
  type GroupAction,
  type Operation,
  type SkippedCopyItem,
  type SkippedCopyReason,
  type SourceClassificationRequest,
  type SourceClassificationResponse,
} from "@isocan/core";
import { classifyAutomaticSource } from "./context-reader.ts";

const BLOB_CONCURRENCY = 4;

/** Progress update emitted while copying a canvas's files and items. */
export interface CopyCanvasProgress {
  phase: "checking" | "reading" | "creating" | "uploading" | "writing";
  done: number;
  total: number;
}

/**
 * Browser-safe transport port for copying a canvas. Both the web app and the
 * Node CLI supply their own transport and SHA-256 digest while sharing one
 * access-checking, blob-verification, and item-remapping algorithm.
 */
export interface CanvasCopyPort {
  snapshot(canvasId: string, signal?: AbortSignal): Promise<CanvasSnapshotResponse>;
  /** Authoritative home URL of the source canvas, used to check same-home linked canvas cards. */
  sourceHome?: (canvasId: string, signal?: AbortSignal) => Promise<string | null>;
  /** Authoritative source classification, matching `ContextReadPort`. */
  classifySource?: (
    request: SourceClassificationRequest,
    signal?: AbortSignal,
  ) => Promise<SourceClassificationResponse>;
  /** Authoritative source snapshot check for linked canvas cards. */
  sourceSnapshot?: (
    request: SourceClassificationRequest,
    signal?: AbortSignal,
  ) => Promise<CanvasSnapshotResponse>;
  downloadBlob(
    canvasId: string,
    blobHash: string,
    signal?: AbortSignal,
  ): Promise<{ bytes: Uint8Array; mimeType?: string }>;
  uploadBlob(
    canvasId: string,
    bytes: Uint8Array,
    mimeType: string,
    filename: string,
    signal?: AbortSignal,
  ): Promise<{ blobHash: string }>;
  /** Hex-encoded SHA-256 of bytes, matching the daemon's content addressing. */
  digest(bytes: Uint8Array, signal?: AbortSignal): Promise<string>;
  createCanvas(
    op: Extract<Operation, { type: "project.create" }>,
    options: { actor: Actor; spaceId?: string | undefined; signal?: AbortSignal | undefined },
  ): Promise<void>;
  submitGroupCopy(
    canvasId: string,
    actor: Actor,
    action: Extract<GroupAction, { kind: "copy" }>,
    originGroupMode: "legacy" | "groups",
    signal?: AbortSignal,
  ): Promise<void>;
  submitLegacyAdd(
    canvasId: string,
    actor: Actor,
    op: Extract<Operation, { type: "item.add" }>,
    group: string,
    signal?: AbortSignal,
  ): Promise<void>;
}

/** Input options for copying a canvas into a new one. */
export interface CopyCanvasRequest {
  sourceCanvasId: string;
  /** New canvas title (required, non-empty after trim). */
  title: string;
  /** Optional description override; defaults to the source canvas's description. */
  description?: string | undefined;
  /** Actor authoring the copied items (and owning the copy unless `ownerActor` is set). */
  actor: Actor;
  /** Optional owning person actor for `project.create` (used when an agent copies on behalf of its person). */
  ownerActor?: Actor | undefined;
  /** Optional destination workspace/space ID to create the copy in. */
  spaceId?: string | undefined;
  /** Optional explicit destination canvas ID (defaults to a fresh `newCanvasId()`). */
  destinationCanvasId?: string | undefined;
  /** Preview what would be copied and skipped without creating a canvas or transferring bytes. */
  dryRun?: boolean | undefined;
  signal?: AbortSignal | undefined;
  onProgress?: ((progress: CopyCanvasProgress) => void) | undefined;
}

/** What a canvas copy created (or would create on dry-run). */
export interface CopyCanvasResult {
  sourceCanvasId: string;
  canvasId: string;
  title: string;
  groupMode: "groups" | "legacy";
  spaceId: string | null;
  copiedCount: number;
  blobCount: number;
  skipped: SkippedCopyItem[];
  groundCopied: boolean;
  groundSkipped: boolean;
  dryRun: boolean;
}

function isAbortError(error: unknown, signal?: AbortSignal): boolean {
  return Boolean(signal?.aborted) || (error instanceof Error && error.name === "AbortError");
}

function errorText(error: unknown, fallback: string): string {
  return error instanceof Error && error.message ? error.message : fallback;
}

async function runBounded<T>(
  items: readonly T[],
  limit: number,
  signal: AbortSignal | undefined,
  work: (item: T) => Promise<void>,
): Promise<void> {
  if (items.length === 0) return;
  let index = 0;
  const workers = Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (index < items.length) {
      signal?.throwIfAborted();
      const current = items[index++]!;
      await work(current);
    }
  });
  await Promise.all(workers);
}

/**
 * Copy a canvas into a brand-new canvas with the given title, carrying over
 * every accessible live item, group layout, internal reference, and visual
 * background while skipping items the caller cannot access (such as personal
 * memory links, inaccessible same-home linked canvases, or unavailable blobs).
 */
export async function copyCanvas(
  port: CanvasCopyPort,
  request: CopyCanvasRequest,
): Promise<CopyCanvasResult> {
  const signal = request.signal;
  signal?.throwIfAborted();

  const title = request.title.trim();
  if (!title) {
    throw new Error("a canvas copy needs a name");
  }

  request.onProgress?.({ phase: "checking", done: 0, total: 1 });
  const source = await port.snapshot(request.sourceCanvasId, signal);
  signal?.throwIfAborted();

  const extraSkipped = new Map<string, { reason: SkippedCopyReason; detail: string }>();

  // Inspect every non-personal item for declared or URL-derived canvas targets
  // (using `automaticCanvasTarget` so spoofing `kind` cannot bypass access checks).
  // Fail closed when the source home cannot be resolved.
  const candidateTargets: Array<{
    itemId: string;
    target: ReturnType<typeof automaticCanvasTarget>;
  }> = [];
  for (const item of Object.values(source.canvas.items)) {
    if (memoryOf(item) === MEMORY_PERSONAL || item.properties?.[MEMORY_PROP] === MEMORY_PERSONAL) continue;
    const target = automaticCanvasTarget(item.properties?.[CANVAS_PROP] ?? null, sourceOf(item));
    if (target.kind === "none") continue;
    if (target.kind === "unavailable") {
      extraSkipped.set(item.id, {
        reason: "inaccessible-linked-canvas",
        detail: target.refused,
      });
      continue;
    }
    candidateTargets.push({ itemId: item.id, target });
  }

  if (candidateTargets.length > 0 && port.classifySource && port.sourceSnapshot && port.sourceHome) {
    const home = await port.sourceHome(request.sourceCanvasId, signal).catch((err) => {
      if (isAbortError(err, signal)) throw err;
      return null;
    });
    signal?.throwIfAborted();
    if (!home) {
      for (const { itemId } of candidateTargets) {
        extraSkipped.set(itemId, {
          reason: "inaccessible-linked-canvas",
          detail: "The source canvas's authoritative home could not be verified.",
        });
      }
    } else {
      const normalizedHome = normalizeHomeUrl(home);
      const linkedAccessCache = new Map<string, { reason: SkippedCopyReason; detail: string } | null>();
      for (const { itemId, target } of candidateTargets) {
        signal?.throwIfAborted();
        if (target.kind !== "canvas") continue;
        const linkedId = target.canvasId;
        const src = target.source;
        // A bookmark pointing to a different home cannot be checked here; keep it as a link card.
        if (src) {
          let parsedOrigin: string | null = null;
          try {
            const parsed = parseCanvasAddress(src);
            parsedOrigin = parsed ? normalizeHomeUrl(parsed.origin) : null;
          } catch {
            parsedOrigin = null;
          }
          if (parsedOrigin && parsedOrigin !== normalizedHome) continue;
        }
        const cacheKey = `${linkedId}|${src ?? ""}`;
        let verdict = linkedAccessCache.get(cacheKey);
        if (verdict === undefined) {
          const access = await classifyAutomaticSource(
            { classifySource: port.classifySource },
            { canvasId: linkedId, home, source: src },
            signal,
          );
          if (access.kind === "ordinary") {
            try {
              await port.sourceSnapshot({ canvasId: linkedId, expectedHome: access.expectedHome }, signal);
              verdict = null;
            } catch (err) {
              if (isAbortError(err, signal)) throw err;
              verdict = {
                reason: "inaccessible-linked-canvas",
                detail: "You do not have access to this linked canvas.",
              };
            }
          } else if (access.kind === "personal") {
            verdict = { reason: "personal-link", detail: access.refused };
          } else {
            verdict = { reason: "inaccessible-linked-canvas", detail: access.refused };
          }
          linkedAccessCache.set(cacheKey, verdict);
        }
        if (verdict) extraSkipped.set(itemId, verdict);
      }
    }
  }

  let plan = planCanvasCopyItems(source.canvas, { extraSkipped });
  const initialBlobs = canvasCopyBlobs(source.project, plan.items);

  if (request.dryRun) {
    const targetGroupMode: "groups" | "legacy" =
      source.project.groupMode === "groups" || plan.items.length === 0 ? "groups" : "legacy";
    const uniqueBlobCount = new Set([
      ...initialBlobs.itemBlobs.map((b) => b.blobHash),
      ...(initialBlobs.groundHash ? [initialBlobs.groundHash] : []),
    ]).size;
    return {
      sourceCanvasId: request.sourceCanvasId,
      canvasId: request.destinationCanvasId ?? newCanvasId(),
      title,
      groupMode: targetGroupMode,
      spaceId: request.spaceId ?? null,
      copiedCount: plan.items.length,
      blobCount: uniqueBlobCount,
      skipped: plan.skipped,
      groundCopied: initialBlobs.groundHash !== null,
      groundSkipped: false,
      dryRun: true,
    };
  }

  // Download and verify every blob BEFORE creating the new canvas, so a fatal
  // read error never leaves an empty orphan canvas behind, and any individual
  // unavailable blob skips only the items that depend on it.
  const downloaded = new Map<string, { bytes: Uint8Array; mimeType: string; filename: string }>();
  const failedBlobs = new Map<string, string>();
  const refsToFetch: CanvasCopyBlobRef[] = [...initialBlobs.itemBlobs];
  const groundHash = initialBlobs.groundHash;
  if (groundHash && !refsToFetch.some((r) => r.blobHash === groundHash)) {
    refsToFetch.push({
      blobHash: groundHash,
      mimeType: "image/png",
      filename: "ground.png",
      fromProperty: true,
    });
  }

  let readDone = 0;
  request.onProgress?.({ phase: "reading", done: 0, total: refsToFetch.length });
  await runBounded(refsToFetch, BLOB_CONCURRENCY, signal, async (ref) => {
    try {
      const fetched = await port.downloadBlob(request.sourceCanvasId, ref.blobHash, signal);
      signal?.throwIfAborted();
      const actualHash = await port.digest(fetched.bytes, signal);
      signal?.throwIfAborted();
      if (actualHash !== ref.blobHash) {
        failedBlobs.set(ref.blobHash, `saved bytes ${ref.blobHash.slice(0, 12)} did not verify`);
      } else {
        downloaded.set(ref.blobHash, {
          bytes: fetched.bytes,
          mimeType: ref.fromProperty && fetched.mimeType ? fetched.mimeType : ref.mimeType,
          filename: ref.filename,
        });
      }
    } catch (err) {
      if (isAbortError(err, signal)) throw err;
      failedBlobs.set(ref.blobHash, errorText(err, "item file is unavailable"));
    } finally {
      readDone += 1;
      request.onProgress?.({ phase: "reading", done: readDone, total: refsToFetch.length });
    }
  });

  // Skip any item whose required bytes could not be read or verified, then
  // recompute the plan so group hierarchy stays valid.
  let droppedAny = false;
  for (const item of plan.items) {
    const missing = itemCopyBlobRefs(item).find((ref) => failedBlobs.has(ref.blobHash));
    if (missing) {
      droppedAny = true;
      extraSkipped.set(item.id, {
        reason: "inaccessible-blob",
        detail: failedBlobs.get(missing.blobHash) ?? "Item file is unavailable.",
      });
    }
  }
  if (droppedAny) {
    plan = planCanvasCopyItems(source.canvas, { extraSkipped });
  }

  const groundSkipped = groundHash !== null && failedBlobs.has(groundHash);
  const groundCopied = groundHash !== null && !groundSkipped;

  const finalBlobs = canvasCopyBlobs(source.project, plan.items);
  const uploadHashes = new Set<string>(finalBlobs.itemBlobs.map((ref) => ref.blobHash));
  if (groundCopied && groundHash) uploadHashes.add(groundHash);
  const blobsToUpload = [...uploadHashes]
    .map((hash) => ({ hash, data: downloaded.get(hash)! }))
    .filter((entry) => Boolean(entry.data));

  const destinationCanvasId = request.destinationCanvasId ?? newCanvasId();
  const targetGroupMode: "groups" | "legacy" =
    source.project.groupMode === "groups" || plan.items.length === 0 ? "groups" : "legacy";
  const description = request.description !== undefined ? request.description : source.project.description;
  const properties = copyCanvasProperties(source.project.properties, { dropGround: groundSkipped });

  signal?.throwIfAborted();
  request.onProgress?.({ phase: "creating", done: 0, total: 1 });
  await port.createCanvas(
    {
      type: "project.create",
      canvasId: destinationCanvasId,
      title,
      groupMode: targetGroupMode,
      ...(description ? { description } : {}),
      ...(Object.keys(properties).length > 0 ? { properties } : {}),
    },
    { actor: request.ownerActor ?? request.actor, spaceId: request.spaceId, signal },
  );
  signal?.throwIfAborted();
  request.onProgress?.({ phase: "creating", done: 1, total: 1 });

  let uploadDone = 0;
  request.onProgress?.({ phase: "uploading", done: 0, total: blobsToUpload.length });
  await runBounded(blobsToUpload, BLOB_CONCURRENCY, signal, async ({ hash, data }) => {
    const uploaded = await port.uploadBlob(
      destinationCanvasId,
      data.bytes,
      data.mimeType,
      data.filename,
      signal,
    );
    if (uploaded.blobHash !== hash) {
      throw new Error("copied blob upload hash disagreed with its bytes");
    }
    uploadDone += 1;
    request.onProgress?.({ phase: "uploading", done: uploadDone, total: blobsToUpload.length });
  });

  signal?.throwIfAborted();
  request.onProgress?.({ phase: "writing", done: 0, total: plan.items.length });
  if (plan.items.length > 0) {
    if (targetGroupMode === "groups") {
      const action = buildCanvasCopyGroupAction(request.sourceCanvasId, plan, destinationCanvasId, {
        newItemId,
        newVersionId,
      });
      if (action) {
        signal?.throwIfAborted();
        await port.submitGroupCopy(destinationCanvasId, request.actor, action, "groups", signal);
        signal?.throwIfAborted();
      }
    } else {
      const group = newGroupId();
      const ops = buildCanvasCopyLegacyItems(plan, { newItemId, newVersionId });
      for (let i = 0; i < ops.length; i++) {
        signal?.throwIfAborted();
        await port.submitLegacyAdd(destinationCanvasId, request.actor, ops[i]!, group, signal);
        signal?.throwIfAborted();
        request.onProgress?.({ phase: "writing", done: i + 1, total: ops.length });
      }
    }
  }
  request.onProgress?.({ phase: "writing", done: plan.items.length, total: plan.items.length });

  return {
    sourceCanvasId: request.sourceCanvasId,
    canvasId: destinationCanvasId,
    title,
    groupMode: targetGroupMode,
    spaceId: request.spaceId ?? null,
    copiedCount: plan.items.length,
    blobCount: blobsToUpload.length,
    skipped: plan.skipped,
    groundCopied,
    groundSkipped,
    dryRun: false,
  };
}
