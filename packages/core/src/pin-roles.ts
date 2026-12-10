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

import type { CanvasContents, Item } from "./model.ts";
import type { Operation } from "./ops.ts";
import { CONTEXT_PROP, contextMark } from "./contextmark.ts";
import { excludedInAmbient } from "./canvas-group-context.ts";
import { isDesignSystem } from "./design-role.ts";
import { itemKind } from "./kinds.ts";

/** Item property holding the canonical reference role (`CanonKind`). */
export const CONTEXT_ROLE_PROP = "context.role";

/** Optional item property holding author-written guidance for a pinned reference. */
export const CONTEXT_NOTES_PROP = "context.notes";

/** Maximum accepted length for forward-compatible unknown pin role slugs. */
export const MAX_CANON_KIND_LENGTH = 40;

/** All 13 canonical pin roles from OS1 ADR 0366. */
export const CANON_KINDS = [
  "character",
  "object",
  "world",
  "style",
  "palette",
  "typography",
  "layout",
  "design_reference",
  "design_system",
  "constraint",
  "context",
  "main",
  "chosen",
] as const;

export type CanonKind = (typeof CANON_KINDS)[number];

/** Menu grouping for pin roles: reference rules ("follow") vs selection targets ("work"). */
export type PinRoleGroup = "follow" | "work";

const CANON_KIND_SET: ReadonlySet<string> = new Set(CANON_KINDS);

const LEGACY_SYNONYMS: Readonly<Record<string, CanonKind>> = {
  main_draft: "main",
  "main-draft": "main",
  main_version: "main",
  "main-version": "main",
  ui_reference: "design_reference",
  "ui-reference": "design_reference",
  design_ref: "design_reference",
  "design-ref": "design_reference",
  "design-reference": "design_reference",
  site_reference: "design_reference",
  "site-reference": "design_reference",
  reference_site: "design_reference",
  "reference-site": "design_reference",
  "design-system": "design_system",
};

const GENERIC_MEANING = "Canonical reference; take this item into account when building or editing.";

/** True when `kind` is one of the 13 built-in ADR 0366 canonical roles. */
export function isCanonKind(kind: unknown): kind is CanonKind {
  return typeof kind === "string" && CANON_KIND_SET.has(kind);
}

/**
 * Normalize a user- or agent-supplied pin role string (including ADR 0366
 * legacy synonyms like `main_draft` -> `main` and `ui_reference` -> `design_reference`).
 * Returns `null` when empty or invalid.
 */
export function normalizePinRole(
  raw: string | null | undefined,
  opts: { allowUnknown?: boolean } = {},
): CanonKind | string | null {
  if (typeof raw !== "string") return null;
  const cleaned = raw.trim().toLowerCase().replace(/\s+/g, "_");
  if (!cleaned || cleaned.length > MAX_CANON_KIND_LENGTH) return null;
  if (Object.prototype.hasOwnProperty.call(LEGACY_SYNONYMS, cleaned)) {
    return LEGACY_SYNONYMS[cleaned]!;
  }
  if (CANON_KIND_SET.has(cleaned)) return cleaned as CanonKind;
  if (opts.allowUnknown && /^[a-z0-9][a-z0-9_-]*$/.test(cleaned)) {
    return cleaned;
  }
  return null;
}

/** Group a pin role into `"work"` (`main` / `chosen`) or `"follow"` (all other roles). */
export function pinRoleGroup(kind: string): PinRoleGroup {
  return kind === "main" || kind === "chosen" ? "work" : "follow";
}

function isDocumentLikeKind(kind?: string): boolean {
  return kind === "document" || kind === "markdown" || kind === "text";
}

function isPrototypeLikeKind(kind?: string): boolean {
  return kind === "screen" || kind === "interface" || kind === "prototype";
}

function isWebLikeKind(kind?: string): boolean {
  return kind === "site" || kind === "web";
}

/** Human-facing role label (`"Main version"`, `"Tone / voice"`, `"Subject / prop"`, etc.). */
export function pinRoleLabel(kind: string, itemKindName?: string): string {
  switch (kind) {
    case "character":
      return "Character";
    case "object":
      return itemKindName === "image" ? "Subject / prop" : "Object";
    case "world":
      return "World / setting";
    case "style":
      return isDocumentLikeKind(itemKindName) ? "Tone / voice" : "Style";
    case "palette":
      return "Color palette";
    case "typography":
      return "Typography";
    case "layout":
      return "Layout";
    case "design_reference":
      return "Design reference";
    case "design_system":
      return "Design system";
    case "constraint":
      return "Rules / constraint";
    case "context":
      return "Context / facts";
    case "main":
      return "Main version";
    case "chosen":
      return "Chosen option";
    default:
      return kind.replace(/[_-]+/g, " ").replace(/^\w/, (c) => c.toUpperCase());
  }
}

/**
 * Exhaustive plain-language meaning sentence for every pin role (ADR 0366 §3).
 * Shared verbatim across UI tooltips, CLI output, and agent `CANON` lines.
 */
export function pinRoleMeaning(kind: string, itemKindName?: string): string {
  switch (kind) {
    case "character":
      return "Keep this identity: face, build, signature colors and markings. Outfit and pose can change unless the notes say otherwise.";
    case "object":
      return "Keep this exact object and its details, from any angle or in any light.";
    case "world":
      return "Keep this place recognizable: landmarks, era and mood.";
    case "style":
      return isDocumentLikeKind(itemKindName)
        ? "Write in this voice."
        : "Borrow the mood, medium and visual feel.";
    case "palette":
      return "Use these colors and their balance.";
    case "typography":
      return "Use these type families, weights and scale.";
    case "layout":
      return "Keep the same sections, components, hierarchy and order; sizes and content can reflow.";
    case "design_reference":
      return "Use this prototype's design system and the layout of its closest matching page.";
    case "design_system":
      return "The tokens and components every build uses.";
    case "constraint":
      return "Must be obeyed.";
    case "context":
      return "Background facts to take into account.";
    case "main":
      return "The primary version of this subject; edits go here by default.";
    case "chosen":
      return "The option picked from a set; build on it.";
    default:
      return GENERIC_MEANING;
  }
}

/** Allowed pin roles for an item kind (ADR 0366 §5). */
export function allowedPinRolesFor(itemKindName: string): readonly CanonKind[] {
  if (isPrototypeLikeKind(itemKindName)) {
    return ["design_reference", "main", "chosen", "context"];
  }
  if (isWebLikeKind(itemKindName)) {
    return ["design_reference", "layout", "chosen", "context"];
  }
  if (itemKindName === "image") {
    return [
      "character",
      "object",
      "world",
      "style",
      "palette",
      "typography",
      "layout",
      "constraint",
      "context",
      "chosen",
    ];
  }
  if (isDocumentLikeKind(itemKindName)) {
    return ["style", "design_system", "constraint", "context", "main", "chosen"];
  }
  return ["context", "constraint", "chosen", "main"];
}

/**
 * Default one-click pin role for an item (ADR 0366 §5): prototypes and sites
 * default to `design_reference` so pinning shares their design system and
 * layout without turning them into the sole edit target.
 */
export function inferPinRole(item: Pick<Item, "properties" | "versions" | "currentVersionId">): CanonKind {
  if (isDesignSystem(item as Item)) return "design_system";
  const kind = itemKind(item as Item);
  if (isPrototypeLikeKind(kind) || isWebLikeKind(kind)) return "design_reference";
  if (kind === "image") return "style";
  return "context";
}

export interface PinRoleInfo {
  readonly role: string;
  readonly group: PinRoleGroup;
  readonly label: string;
  readonly meaning: string;
  readonly notes?: string;
}

/** Read canonical pin role info from an item (returns `null` unless `context === "pinned"`). */
export function readPinRole(item: Item): PinRoleInfo | null {
  if (contextMark(item) !== "pinned") return null;
  const kind = itemKind(item);
  const rawRole = item.properties?.[CONTEXT_ROLE_PROP];
  const role = normalizePinRole(rawRole, { allowUnknown: true }) ?? inferPinRole(item);
  const rawNotes = item.properties?.[CONTEXT_NOTES_PROP]?.trim();
  return {
    role,
    group: pinRoleGroup(role),
    label: pinRoleLabel(role, kind),
    meaning: pinRoleMeaning(role, kind),
    ...(rawNotes ? { notes: rawNotes } : {}),
  };
}

/** Properties patch that clears pin mark, role, and notes cleanly via `removeProperties`. */
export function clearPinPatch(): { removeProperties: string[] } {
  return { removeProperties: [CONTEXT_PROP, CONTEXT_ROLE_PROP, CONTEXT_NOTES_PROP] };
}

/** Format a single canonical reference line for agent context graphs & prompts. */
export function formatCanonLine(item: Item): string | null {
  const info = readPinRole(item);
  if (!info) return null;
  const notes = info.notes ? ` Notes: ${info.notes}` : "";
  return `[CANON ${info.label}] "${item.title}" (${item.id}): ${info.meaning}${notes}`;
}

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
export function planPinRoleUpdate(
  canvas: CanvasContents,
  itemId: string,
  rawRole: string,
  opts: { notes?: string } = {},
): PinRoleUpdatePlan {
  const target = canvas.items[itemId];
  if (!target) {
    throw new Error(`Item "${itemId}" does not exist on this canvas.`);
  }
  const role = normalizePinRole(rawRole, { allowUnknown: true });
  if (!role) {
    throw new Error(`Invalid pin role "${rawRole}".`);
  }

  const targetKind = itemKind(target);
  const ops: Operation[] = [];
  const unpinnedIds: string[] = [];

  if (role === "main") {
    for (const other of Object.values(canvas.items)) {
      if (other.id === target.id) continue;
      if (contextMark(other) !== "pinned") continue;
      if (excludedInAmbient(canvas, other)) continue;
      if (itemKind(other) !== targetKind) continue;
      const otherRole = normalizePinRole(other.properties?.[CONTEXT_ROLE_PROP], { allowUnknown: true });
      if (otherRole !== "main") continue;
      unpinnedIds.push(other.id);
      ops.push({
        type: "item.update",
        itemId: other.id,
        patch: clearPinPatch(),
      });
    }
  }

  const properties: Record<string, string> = {
    [CONTEXT_PROP]: "pinned",
    [CONTEXT_ROLE_PROP]: role,
  };
  const trimmedNotes = opts.notes?.trim();
  const removeProperties: string[] = [];
  if (trimmedNotes) {
    properties[CONTEXT_NOTES_PROP] = trimmedNotes;
  } else if (opts.notes !== undefined && target.properties?.[CONTEXT_NOTES_PROP] !== undefined) {
    removeProperties.push(CONTEXT_NOTES_PROP);
  }

  ops.push({
    type: "item.update",
    itemId: target.id,
    patch: {
      properties,
      ...(removeProperties.length > 0 ? { removeProperties } : {}),
    },
  });

  const replaced = unpinnedIds.length > 0;
  return {
    ops,
    role,
    unpinnedIds,
    replaced,
    ...(replaced ? { note: `Main version moved to "${target.title}"` } : {}),
  };
}

/**
 * Resolve the active `"main"` version for a given item kind on a canvas,
 * handling legacy canvases that contain multiple active `"main"` pins by
 * selecting the most recently updated item instead of failing (ADR 0366 §4).
 */
export function resolveMainVersionForKind(
  canvas: CanvasContents,
  kind: string,
): { item: Item | null; ambiguousCount: number; note?: string } {
  const candidates = Object.values(canvas.items)
    .filter((item) => {
      if (contextMark(item) !== "pinned") return false;
      if (excludedInAmbient(canvas, item)) return false;
      if (itemKind(item) !== kind) return false;
      return normalizePinRole(item.properties?.[CONTEXT_ROLE_PROP], { allowUnknown: true }) === "main";
    })
    .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt) || a.id.localeCompare(b.id));

  if (candidates.length === 0) {
    return { item: null, ambiguousCount: 0 };
  }
  const chosen = candidates[0]!;
  if (candidates.length === 1) {
    return { item: chosen, ambiguousCount: 1 };
  }
  return {
    item: chosen,
    ambiguousCount: candidates.length,
    note: `Multiple legacy Main version pins found for ${kind}; selected most recent "${chosen.title}" (${chosen.id}).`,
  };
}
