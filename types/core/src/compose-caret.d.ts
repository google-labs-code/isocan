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
 * **Caret-aware semantic insertion** (OS1 ADR 0382 D10, `c1435629`).
 *
 * Server-safe, DOM-free rules for classifying compose targets, holding the
 * single most recent composer caret without exposing draft text to the context
 * graph, and splicing text at the caret when its local context hash still
 * matches (falling back to append when the document changed).
 */
/** Exhaustive compose target classification per item kind (ADR 0382 D10). */
export declare const COMPOSE_TARGETS: readonly ["markdown", "gmail", "chat", "none"];
/** Union of compose target kinds routed by caret-aware insertion (ADR 0382 D10). */
export type ComposeTarget = (typeof COMPOSE_TARGETS)[number];
/** Maximum age (2 minutes) for a recorded composer caret hint (ADR 0382 D10). */
export declare const COMPOSER_CARET_MAX_AGE_MS = 120000;
/**
 * Classify an item kind into its compose target surface.
 * Only `"document"`/`"markdown"`/`"note"`/`"text"`, `"gmail"`, and `"chat"` are
 * compose targets; `"source"` and all media/canvas kinds are `"none"`.
 */
export declare function composeTargetOf(kind: string | null | undefined): ComposeTarget;
/** Ephemeral caret pointer (never carries raw draft text; ADR 0382 D10). */
export interface ComposerCaretRecord {
    readonly itemId: string;
    readonly kind: string;
    readonly field: string;
    readonly offset: number;
    readonly contextHash: string;
    readonly recordedAt: number;
}
/** IDs-only compose cursor summary emitted into the context graph (zero draft body). */
export interface ComposeFocusHint {
    readonly itemId: string;
    readonly kind: ComposeTarget;
    readonly field: string;
}
/** Deterministic FNV-1a hash of the 32-char window surrounding `offset` in `text`. */
export declare function hashCaretContext(text: string, offset: number): string;
/**
 * Resolve a recent composer caret into an IDs-only {@link ComposeFocusHint}
 * when the caret is within `maxAgeMs`, its target item is visible, and the
 * item's kind is an eligible compose target.
 */
export declare function resolveRecentComposeFocus(opts: {
    readonly caret: ComposerCaretRecord | null | undefined;
    readonly visibleItemIds: ReadonlySet<string>;
    readonly itemKindById: ReadonlyMap<string, string>;
    readonly nowMs?: number;
    readonly maxAgeMs?: number;
}): ComposeFocusHint | null;
/**
 * Insert text at a recorded caret when `contextHash` still matches `doc` at
 * `caret.offset`; otherwise append cleanly without corrupting concurrent edits
 * (OS1 ADR 0382 D10 `insert_at_caret`).
 */
export declare function insertTextAtCaret(doc: string, insertion: string, caret?: {
    readonly offset: number;
    readonly contextHash: string;
} | null): {
    readonly text: string;
    readonly mode: "spliced" | "appended";
};
