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
import type { CanvasContents, Item } from "./model.js";
import type { Operation } from "./ops.js";
/**
 * **Canvas instructions (`INSTRUCTIONS.md`) — zero-op plain-language guidance.**
 *
 * Modeled on Unison's workspace instructions: one governing Markdown item on
 * the canvas (`role=instructions`, `context=pinned`) so people can tell every
 * agent what matters here (tone, audience, constraints, overnight rules,
 * learned preferences) without piling specialized switches onto the UI.
 *
 * Uses existing `item.add` / `item.edit` / `item.update` operations — visible,
 * versioned, diffable, undoable with `⌘Z`, offline-first, and supports `file=`
 * repo backing for `isocan instructions sync`.
 */
/** Role property value marking the governing canvas instructions item. */
export declare const INSTRUCTIONS_ROLE = "instructions";
/** Default Markdown filename for the canvas instructions blob. */
export declare const INSTRUCTIONS_FILENAME = "INSTRUCTIONS.md";
/** Default card title for the canvas instructions item. */
export declare const INSTRUCTIONS_TITLE = "INSTRUCTIONS.md";
/** Maximum UTF-8 size of a canvas instructions file (32 KiB, matching Unison). */
export declare const INSTRUCTIONS_MAX_BYTES: number;
/** Default inline excerpt cap for summons and context graphs. */
export declare const INSTRUCTIONS_EXCERPT_CHARS = 4000;
/** Refusal code when an agent attempts to mutate or delete canvas instructions directly. */
export declare const INSTRUCTIONS_PEOPLE_ONLY = "instructions-people-only";
/** Item properties that designate the governing canvas instructions item. */
export declare function instructionsProperties(): Record<string, string>;
/** Whether an item is a governing canvas instructions item. */
export declare function isInstructionsItem(item: Pick<Item, "properties">): boolean;
/** Return the governing instructions item for a canvas (most recently updated if multiple). */
export declare function instructionsItem(canvas: CanvasContents): Item | null;
/** Extract ordered level-2 (`## `) headings from Markdown instructions. */
export declare function parseInstructionHeadings(markdown: string): string[];
/** Extract the body of a single `## <name>` section (case-insensitive), or `null` if absent. */
export declare function extractInstructionSection(markdown: string, sectionName: string): string | null;
/** Bounded excerpt and heading index derived from a canvas's `INSTRUCTIONS.md`. */
export interface InstructionsSummary {
    headings: string[];
    excerpt: string;
    truncated: boolean;
    bytes: number;
}
/** Produce a bounded excerpt + heading index suitable for agent prompts and context graphs. */
export declare function instructionsSummary(markdown: string, maxChars?: number): InstructionsSummary;
/** Check UTF-8 byte cap before uploading new canvas instructions. */
export declare function instructionsSizeRefusal(markdown: string): string | null;
/** Optional actor identity hints resolved by the server from the actor registry. */
export interface InstructionsGuardOptions {
    /** Whether the acting actor (or any folded identity) is classified as an agent. */
    isAgent?: boolean;
    /** Display name to include in the refusal message. */
    actorName?: string;
    /** Operation type label to include in the refusal message. */
    opType?: string;
}
/** Whether a canvas state transition creates, modifies, re-roles, deletes, restores, or purges any `INSTRUCTIONS.md` item. */
export declare function instructionsStateChanged(before: CanvasContents, after: CanvasContents): boolean;
/**
 * **People-only guard for canvas instructions (op-level preflight).**
 *
 * Enrolled agents (`canvas.agents[actorId]`), registry-classified agent actors
 * (`opts.isAgent`), and panel extension actors (`ext_…`) cannot directly
 * create, edit, re-role, delete, restore, or purge `INSTRUCTIONS.md` so an
 * agent never silently rewrites its own guardrails. Agents should propose
 * edits with `isocan propose` or reply in a comment instead.
 */
export declare function instructionsEditRefusal(canvas: CanvasContents, actorId: string, op: Operation, opts?: InstructionsGuardOptions): string | null;
/**
 * **People-only guard over resolved state transitions.**
 *
 * Checked in the server engine immediately after `applyOperation` and before
 * appending to the oplog so normalized `group.change` writes, parent-group
 * cascade deletes, materialized design edits, `trash.empty`, and undo/redo
 * inverses can never bypass `INSTRUCTIONS.md` ownership.
 */
export declare function instructionsStateMutationRefusal(before: CanvasContents, after: CanvasContents, actorId: string, opts?: InstructionsGuardOptions): string | null;
