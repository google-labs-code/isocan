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
export const COMPOSE_TARGETS = ["markdown", "gmail", "chat", "none"] as const;
/** Union of compose target kinds routed by caret-aware insertion (ADR 0382 D10). */
export type ComposeTarget = (typeof COMPOSE_TARGETS)[number];

/** Maximum age (2 minutes) for a recorded composer caret hint (ADR 0382 D10). */
export const COMPOSER_CARET_MAX_AGE_MS = 120_000;

/**
 * Classify an item kind into its compose target surface.
 * Only `"document"`/`"markdown"`/`"note"`/`"text"`, `"gmail"`, and `"chat"` are
 * compose targets; `"source"` and all media/canvas kinds are `"none"`.
 */
export function composeTargetOf(kind: string | null | undefined): ComposeTarget {
  const normalized = (kind ?? "").trim().toLowerCase();
  if (
    normalized === "document" ||
    normalized === "markdown" ||
    normalized === "note" ||
    normalized === "text" ||
    normalized === "notebook"
  ) {
    return "markdown";
  }
  if (normalized === "gmail" || normalized === "email") return "gmail";
  if (normalized === "chat") return "chat";
  return "none";
}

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
export function hashCaretContext(text: string, offset: number): string {
  const clamped = Math.max(0, Math.min(text.length, Math.floor(offset)));
  const before = text.slice(Math.max(0, clamped - 16), clamped);
  const after = text.slice(clamped, Math.min(text.length, clamped + 16));
  const sample = `${before}\u0000${after}`;
  let h = 0x811c9dc5;
  for (let i = 0; i < sample.length; i++) {
    h ^= sample.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h.toString(16).padStart(8, "0");
}

/**
 * Resolve a recent composer caret into an IDs-only {@link ComposeFocusHint}
 * when the caret is within `maxAgeMs`, its target item is visible, and the
 * item's kind is an eligible compose target.
 */
export function resolveRecentComposeFocus(opts: {
  readonly caret: ComposerCaretRecord | null | undefined;
  readonly visibleItemIds: ReadonlySet<string>;
  readonly itemKindById: ReadonlyMap<string, string>;
  readonly nowMs?: number;
  readonly maxAgeMs?: number;
}): ComposeFocusHint | null {
  const { caret } = opts;
  if (!caret) return null;
  const now = opts.nowMs ?? Date.now();
  const maxAge = opts.maxAgeMs ?? COMPOSER_CARET_MAX_AGE_MS;
  if (!Number.isFinite(caret.recordedAt) || now - caret.recordedAt > maxAge || caret.recordedAt > now + 5_000) {
    return null;
  }
  if (!opts.visibleItemIds.has(caret.itemId)) return null;
  const actualKind = opts.itemKindById.get(caret.itemId) ?? caret.kind;
  const target = composeTargetOf(actualKind);
  if (target === "none") return null;
  const field = caret.field.trim() || "body";
  return { itemId: caret.itemId, kind: target, field };
}

/**
 * Insert text at a recorded caret when `contextHash` still matches `doc` at
 * `caret.offset`; otherwise append cleanly without corrupting concurrent edits
 * (OS1 ADR 0382 D10 `insert_at_caret`).
 */
export function insertTextAtCaret(
  doc: string,
  insertion: string,
  caret?: { readonly offset: number; readonly contextHash: string } | null,
): { readonly text: string; readonly mode: "spliced" | "appended" } {
  if (!insertion) return { text: doc, mode: "appended" };
  if (
    caret &&
    Number.isInteger(caret.offset) &&
    caret.offset >= 0 &&
    caret.offset <= doc.length &&
    hashCaretContext(doc, caret.offset) === caret.contextHash
  ) {
    return {
      text: `${doc.slice(0, caret.offset)}${insertion}${doc.slice(caret.offset)}`,
      mode: "spliced",
    };
  }
  if (!doc) return { text: insertion, mode: "appended" };
  const sep = doc.endsWith("\n") || insertion.startsWith("\n") ? "" : "\n";
  return { text: `${doc}${sep}${insertion}`, mode: "appended" };
}
