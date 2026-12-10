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
import { type Actor, type CanvasSnapshotResponse, type GroupAction, type Operation, type SkippedCopyItem, type SourceClassificationRequest, type SourceClassificationResponse } from "../../core/src/index.js";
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
    classifySource?: (request: SourceClassificationRequest, signal?: AbortSignal) => Promise<SourceClassificationResponse>;
    /** Authoritative source snapshot check for linked canvas cards. */
    sourceSnapshot?: (request: SourceClassificationRequest, signal?: AbortSignal) => Promise<CanvasSnapshotResponse>;
    downloadBlob(canvasId: string, blobHash: string, signal?: AbortSignal): Promise<{
        bytes: Uint8Array;
        mimeType?: string;
    }>;
    uploadBlob(canvasId: string, bytes: Uint8Array, mimeType: string, filename: string, signal?: AbortSignal): Promise<{
        blobHash: string;
    }>;
    /** Hex-encoded SHA-256 of bytes, matching the daemon's content addressing. */
    digest(bytes: Uint8Array, signal?: AbortSignal): Promise<string>;
    createCanvas(op: Extract<Operation, {
        type: "project.create";
    }>, options: {
        actor: Actor;
        spaceId?: string | undefined;
        signal?: AbortSignal | undefined;
    }): Promise<void>;
    submitGroupCopy(canvasId: string, actor: Actor, action: Extract<GroupAction, {
        kind: "copy";
    }>, originGroupMode: "legacy" | "groups", signal?: AbortSignal): Promise<void>;
    submitLegacyAdd(canvasId: string, actor: Actor, op: Extract<Operation, {
        type: "item.add";
    }>, group: string, signal?: AbortSignal): Promise<void>;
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
/**
 * Copy a canvas into a brand-new canvas with the given title, carrying over
 * every accessible live item, group layout, internal reference, and visual
 * background while skipping items the caller cannot access (such as personal
 * memory links, inaccessible same-home linked canvases, or unavailable blobs).
 */
export declare function copyCanvas(port: CanvasCopyPort, request: CopyCanvasRequest): Promise<CopyCanvasResult>;
