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
import type { GroupAction } from "./canvas-group-types.js";
import type { Canvas, CanvasContents, Item } from "./model.js";
import type { Operation } from "./ops.js";
/** Why an item on the source canvas was left out of a canvas copy. */
export type SkippedCopyReason = "personal-link" | "inaccessible-linked-canvas" | "inaccessible-blob" | "missing-version";
/** One item left out of a canvas copy, with a plain-language reason. */
export interface SkippedCopyItem {
    itemId: string;
    title: string;
    reason: SkippedCopyReason;
    detail: string;
}
/** One content-addressed blob a canvas copy needs to carry over. */
export interface CanvasCopyBlobRef {
    blobHash: string;
    mimeType: string;
    filename: string;
    /** True when the hash came from a property rather than a version face. */
    fromProperty?: boolean;
}
/** The surviving items, root ids, and skipped items for a whole-canvas copy. */
export interface CanvasCopyPlan {
    items: Item[];
    rootIds: string[];
    skipped: SkippedCopyItem[];
}
/** Suggested default name when copying a canvas. */
export declare function defaultCanvasCopyTitle(sourceTitle: string): string;
/**
 * Copy canvas-level properties (background theme, custom ground, cursor,
 * deck transition, UI tweaks, custom properties), stripping instance-only
 * state that should never transfer to a fresh copy.
 */
export declare function copyCanvasProperties(properties: Record<string, string> | undefined, options?: {
    dropGround?: boolean;
}): Record<string, string>;
/**
 * Choose which live items can be copied and keep group membership valid when
 * any item (such as a personal memory link or an unreadable blob) is skipped.
 */
export declare function planCanvasCopyItems(canvas: CanvasContents, options?: {
    extraSkipped?: ReadonlyMap<string, {
        reason: SkippedCopyReason;
        detail: string;
    }>;
}): CanvasCopyPlan;
/**
 * Every blob hash an individual item needs: its current version's source face,
 * visual face, named fidelity faces, and any sha256 referenced by its properties.
 */
export declare function itemCopyBlobRefs(item: Item): CanvasCopyBlobRef[];
/**
 * Every deduplicated blob hash a canvas copy needs across its surviving items
 * and its custom background image (`ground`), if any.
 */
export declare function canvasCopyBlobs(project: Pick<Canvas, "properties">, items: readonly Item[]): {
    itemBlobs: CanvasCopyBlobRef[];
    groundHash: string | null;
};
/**
 * Build one atomic `group.change` copy action that reproduces every surviving
 * item and group at its exact original world coordinates.
 */
export declare function buildCanvasCopyGroupAction(sourceCanvasId: string, plan: CanvasCopyPlan, destinationCanvasId: string, options: {
    newItemId: () => string;
    newVersionId: () => string;
}): Extract<GroupAction, {
    kind: "copy";
}> | null;
/**
 * Build ordered `item.add` operations for copying a legacy (non-group) canvas,
 * preserving exact positions, areas, and internal references.
 */
export declare function buildCanvasCopyLegacyItems(plan: CanvasCopyPlan, options: {
    newItemId: () => string;
    newVersionId: () => string;
}): Array<Extract<Operation, {
    type: "item.add";
}>>;
/** Shared human-readable summary for both web notices and CLI output. */
export declare function formatCanvasCopySummary(summary: {
    title: string;
    copiedCount: number;
    skipped: readonly SkippedCopyItem[];
    groundSkipped?: boolean;
}): string;
