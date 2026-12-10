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
/**
 * **Pin = canonical reference** (OS1 ADR 0366).
 *
 * Pure, DOM-free role vocabulary, plain-language meanings, one-main-per-type
 * move semantics, and `design_reference` rules for prototypes and sites.
 * Stored purely as item properties (`context = "pinned"`, `context.role`,
 * optional `context.notes`) with **zero new ops** and zero Adherence UI.
 */
import type { CanvasContents, Item } from "./model.js";
import type { Operation } from "./ops.js";
/** Item property holding the canonical reference role (`CanonKind`). */
export declare const CONTEXT_ROLE_PROP = "context.role";
/** Optional item property holding author-written guidance for a pinned reference. */
export declare const CONTEXT_NOTES_PROP = "context.notes";
/** Maximum accepted length for forward-compatible unknown pin role slugs. */
export declare const MAX_CANON_KIND_LENGTH = 40;
/** All 13 canonical pin roles from OS1 ADR 0366. */
export declare const CANON_KINDS: readonly ["character", "object", "world", "style", "palette", "typography", "layout", "design_reference", "design_system", "constraint", "context", "main", "chosen"];
export type CanonKind = (typeof CANON_KINDS)[number];
/** Menu grouping for pin roles: reference rules ("follow") vs selection targets ("work"). */
export type PinRoleGroup = "follow" | "work";
/** True when `kind` is one of the 13 built-in ADR 0366 canonical roles. */
export declare function isCanonKind(kind: unknown): kind is CanonKind;
/**
 * Normalize a user- or agent-supplied pin role string (including ADR 0366
 * legacy synonyms like `main_draft` -> `main` and `ui_reference` -> `design_reference`).
 * Returns `null` when empty or invalid.
 */
export declare function normalizePinRole(raw: string | null | undefined, opts?: {
    allowUnknown?: boolean;
}): CanonKind | string | null;
/** Group a pin role into `"work"` (`main` / `chosen`) or `"follow"` (all other roles). */
export declare function pinRoleGroup(kind: string): PinRoleGroup;
/** Human-facing role label (`"Main version"`, `"Tone / voice"`, `"Subject / prop"`, etc.). */
export declare function pinRoleLabel(kind: string, itemKindName?: string): string;
/**
 * Exhaustive plain-language meaning sentence for every pin role (ADR 0366 §3).
 * Shared verbatim across UI tooltips, CLI output, and agent `CANON` lines.
 */
export declare function pinRoleMeaning(kind: string, itemKindName?: string): string;
/** Allowed pin roles for an item kind (ADR 0366 §5). */
export declare function allowedPinRolesFor(itemKindName: string): readonly CanonKind[];
/**
 * Default one-click pin role for an item (ADR 0366 §5): prototypes and sites
 * default to `design_reference` so pinning shares their design system and
 * layout without turning them into the sole edit target.
 */
export declare function inferPinRole(item: Pick<Item, "properties" | "versions" | "currentVersionId">): CanonKind;
export interface PinRoleInfo {
    readonly role: string;
    readonly group: PinRoleGroup;
    readonly label: string;
    readonly meaning: string;
    readonly notes?: string;
}
/** Read canonical pin role info from an item (returns `null` unless `context === "pinned"`). */
export declare function readPinRole(item: Item): PinRoleInfo | null;
/** Properties patch that clears pin mark, role, and notes cleanly via `removeProperties`. */
export declare function clearPinPatch(): {
    removeProperties: string[];
};
/** Format a single canonical reference line for agent context graphs & prompts. */
export declare function formatCanonLine(item: Item): string | null;
export interface PinRoleUpdatePlan {
    readonly ops: Operation[];
    readonly role: CanonKind | string;
    readonly unpinnedIds: string[];
    readonly replaced: boolean;
    readonly note?: string;
}
/**
 * Plan the `item.update` op(s) to pin `itemId` with a canonical role (zero new ops).
 *
 * Enforces ADR 0366 §4 one-main-per-type move semantics: pinning an item as
 * `"main"` clears any other active `"main"` pin of the same item kind on the
 * canvas in the same op list and returns a model/user-visible move note.
 */
export declare function planPinRoleUpdate(canvas: CanvasContents, itemId: string, rawRole: string, opts?: {
    notes?: string;
}): PinRoleUpdatePlan;
/**
 * Resolve the active `"main"` version for a given item kind on a canvas,
 * handling legacy canvases that contain multiple active `"main"` pins by
 * selecting the most recently updated item instead of failing (ADR 0366 §4).
 */
export declare function resolveMainVersionForKind(canvas: CanvasContents, kind: string): {
    item: Item | null;
    ambiguousCount: number;
    note?: string;
};
