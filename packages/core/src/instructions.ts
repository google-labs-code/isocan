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

import type { CanvasContents, Item } from "./model.ts";
import type { Operation } from "./ops.ts";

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
export const INSTRUCTIONS_ROLE = "instructions";
/** Default Markdown filename for the canvas instructions blob. */
export const INSTRUCTIONS_FILENAME = "INSTRUCTIONS.md";
/** Default card title for the canvas instructions item. */
export const INSTRUCTIONS_TITLE = "INSTRUCTIONS.md";
/** Maximum UTF-8 size of a canvas instructions file (32 KiB, matching Unison). */
export const INSTRUCTIONS_MAX_BYTES = 32 * 1024;
/** Default inline excerpt cap for summons and context graphs. */
export const INSTRUCTIONS_EXCERPT_CHARS = 4_000;
/** Refusal code when an agent attempts to mutate or delete canvas instructions directly. */
export const INSTRUCTIONS_PEOPLE_ONLY = "instructions-people-only";

/** Item properties that designate the governing canvas instructions item. */
export function instructionsProperties(): Record<string, string> {
  return { role: INSTRUCTIONS_ROLE, context: "pinned" };
}

/** Whether an item is a governing canvas instructions item. */
export function isInstructionsItem(item: Pick<Item, "properties">): boolean {
  return item.properties?.role === INSTRUCTIONS_ROLE;
}

/** Return the governing instructions item for a canvas (most recently updated if multiple). */
export function instructionsItem(canvas: CanvasContents): Item | null {
  const hits = Object.values(canvas.items).filter(isInstructionsItem);
  if (hits.length === 0) return null;
  hits.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt) || a.id.localeCompare(b.id));
  return hits[0]!;
}

/** Extract ordered level-2 (`## `) headings from Markdown instructions. */
export function parseInstructionHeadings(markdown: string): string[] {
  const headings: string[] = [];
  for (const line of markdown.split(/\r?\n/)) {
    const m = /^##\s+(.+?)\s*#*\s*$/.exec(line);
    if (m && m[1]) headings.push(m[1].trim());
  }
  return headings;
}

/** Extract the body of a single `## <name>` section (case-insensitive), or `null` if absent. */
export function extractInstructionSection(markdown: string, sectionName: string): string | null {
  const target = sectionName.trim().toLowerCase();
  if (!target) return null;
  const lines = markdown.split(/\r?\n/);
  let start = -1;
  let end = lines.length;
  for (let i = 0; i < lines.length; i++) {
    const m = /^##\s+(.+?)\s*#*\s*$/.exec(lines[i]!);
    if (!m) continue;
    if (start === -1) {
      if (m[1]!.trim().toLowerCase() === target) start = i;
    } else {
      end = i;
      break;
    }
  }
  if (start === -1) return null;
  return lines.slice(start, end).join("\n").trim();
}

/** Bounded excerpt and heading index derived from a canvas's `INSTRUCTIONS.md`. */
export interface InstructionsSummary {
  headings: string[];
  excerpt: string;
  truncated: boolean;
  bytes: number;
}

/** Produce a bounded excerpt + heading index suitable for agent prompts and context graphs. */
export function instructionsSummary(
  markdown: string,
  maxChars = INSTRUCTIONS_EXCERPT_CHARS,
): InstructionsSummary {
  const trimmed = markdown.trim();
  const bytes = new TextEncoder().encode(markdown).byteLength;
  const headings = parseInstructionHeadings(trimmed);
  if (trimmed.length <= maxChars) {
    return { headings, excerpt: trimmed, truncated: false, bytes };
  }
  const cut = trimmed.slice(0, maxChars).trimEnd();
  return { headings, excerpt: `${cut}\n…`, truncated: true, bytes };
}

/** Check UTF-8 byte cap before uploading new canvas instructions. */
export function instructionsSizeRefusal(markdown: string): string | null {
  const bytes = new TextEncoder().encode(markdown).byteLength;
  if (bytes <= INSTRUCTIONS_MAX_BYTES) return null;
  return `Canvas instructions are ${bytes.toLocaleString("en-US")} bytes, past the ${INSTRUCTIONS_MAX_BYTES.toLocaleString("en-US")}-byte (32 KiB) limit.`;
}

function isInstructionsRole(props: Record<string, string | null> | undefined): boolean {
  return props?.role === INSTRUCTIONS_ROLE;
}

function hasTrashedInstructions(canvas: CanvasContents, ids?: readonly string[]): boolean {
  const trash = canvas.trash ?? [];
  return trash.some(
    (entry) =>
      isInstructionsItem(entry.item) && (ids === undefined || ids.includes(entry.item.id)),
  );
}

function instructionsFingerprint(item: Item): string {
  return JSON.stringify({
    title: item.title,
    description: item.description,
    properties: item.properties,
    currentVersionId: item.currentVersionId,
    versions: item.versions,
  });
}

function opTargetsInstructions(canvas: CanvasContents, op: Operation): boolean {
  switch (op.type) {
    case "item.add":
      return isInstructionsRole(op.properties);
    case "item.edit": {
      const target = canvas.items[op.itemId];
      if (target && isInstructionsItem(target)) return true;
      return isInstructionsRole(op.patch.properties);
    }
    case "item.addVersion":
    case "item.setCurrentVersion":
    case "item.pruneVersions":
    case "item.delete": {
      const target = canvas.items[op.itemId];
      return Boolean(target && isInstructionsItem(target));
    }
    case "item.removeVersion":
    case "item.restoreVersion": {
      const target = canvas.items[op.itemId];
      if (target && isInstructionsItem(target)) return true;
      return isInstructionsRole(op.patch?.properties);
    }
    case "item.update": {
      const target = canvas.items[op.itemId];
      if (target && isInstructionsItem(target)) return true;
      return isInstructionsRole(op.patch.properties);
    }
    case "items.delete":
      return op.itemIds.some((id) => {
        const target = canvas.items[id];
        return Boolean(target && isInstructionsItem(target));
      });
    case "item.restore":
      return hasTrashedInstructions(canvas, [op.itemId]);
    case "items.restore":
      return hasTrashedInstructions(canvas, op.itemIds);
    case "trash.empty":
      return hasTrashedInstructions(canvas);
    case "group.change": {
      const action = op.action;
      if (action.kind === "content") return opTargetsInstructions(canvas, action.operation);
      if (action.kind === "insert") return opTargetsInstructions(canvas, action.item);
      if (action.kind === "delete") {
        return action.itemIds.some((id) => {
          const target = canvas.items[id];
          return Boolean(target && isInstructionsItem(target));
        });
      }
      if (action.kind === "restore") return hasTrashedInstructions(canvas, action.itemIds);
      if (action.kind === "apply") {
        return action.change.writes.some((w) => {
          if (w.kind === "create") return isInstructionsItem(w.item);
          if (w.kind === "patch") {
            const before = canvas.items[w.itemId];
            return Boolean(
              (w.content !== undefined && before && isInstructionsItem(before)) ||
                isInstructionsRole(w.content?.properties),
            );
          }
          if (w.kind === "patchTrash") {
            return Boolean(
              (w.content !== undefined && hasTrashedInstructions(canvas, [w.itemId])) ||
                isInstructionsRole(w.content?.properties),
            );
          }
          if (w.kind === "trash") {
            const before = canvas.items[w.itemId];
            return Boolean(before && isInstructionsItem(before));
          }
          if (w.kind === "restore") return hasTrashedInstructions(canvas, [w.itemId]);
          return false;
        });
      }
      return false;
    }
    default:
      return false;
  }
}

/** Optional actor identity hints resolved by the server from the actor registry. */
export interface InstructionsGuardOptions {
  /** Whether the acting actor (or any folded identity) is classified as an agent. */
  isAgent?: boolean;
  /** Display name to include in the refusal message. */
  actorName?: string;
  /** Operation type label to include in the refusal message. */
  opType?: string;
}

function instructionsRefusalMessage(who: string, opType: string): string {
  return (
    `Canvas instructions (INSTRUCTIONS.md) are edited by people only — ${who} cannot apply ` +
    `${opType} to them directly. Propose an edit with \`isocan propose\` or suggest the wording in a comment.`
  );
}

/** Whether a canvas state transition creates, modifies, re-roles, deletes, restores, or purges any `INSTRUCTIONS.md` item. */
export function instructionsStateChanged(before: CanvasContents, after: CanvasContents): boolean {
  if (before.items === after.items && before.trash === after.trash) return false;
  const liveIds = new Set<string>();
  for (const item of Object.values(before.items)) {
    if (isInstructionsItem(item)) liveIds.add(item.id);
  }
  for (const item of Object.values(after.items)) {
    if (isInstructionsItem(item)) liveIds.add(item.id);
  }
  for (const id of liveIds) {
    const a = before.items[id];
    const b = after.items[id];
    if (!a || !b) return true;
    if (isInstructionsItem(a) !== isInstructionsItem(b)) return true;
    if (instructionsFingerprint(a) !== instructionsFingerprint(b)) return true;
  }

  const trashBefore = new Map<string, Item>();
  for (const entry of before.trash ?? []) {
    if (isInstructionsItem(entry.item)) trashBefore.set(entry.item.id, entry.item);
  }
  const trashAfter = new Map<string, Item>();
  for (const entry of after.trash ?? []) {
    if (isInstructionsItem(entry.item)) trashAfter.set(entry.item.id, entry.item);
  }
  if (trashBefore.size !== trashAfter.size) return true;
  for (const [id, item] of trashBefore) {
    const next = trashAfter.get(id);
    if (!next || instructionsFingerprint(item) !== instructionsFingerprint(next)) return true;
  }
  return false;
}

/**
 * **People-only guard for canvas instructions (op-level preflight).**
 *
 * Enrolled agents (`canvas.agents[actorId]`), registry-classified agent actors
 * (`opts.isAgent`), and panel extension actors (`ext_…`) cannot directly
 * create, edit, re-role, delete, restore, or purge `INSTRUCTIONS.md` so an
 * agent never silently rewrites its own guardrails. Agents should propose
 * edits with `isocan propose` or reply in a comment instead.
 */
export function instructionsEditRefusal(
  canvas: CanvasContents,
  actorId: string,
  op: Operation,
  opts?: InstructionsGuardOptions,
): string | null {
  const enrolled = canvas.agents?.[actorId];
  const isAgent = Boolean(opts?.isAgent) || Boolean(enrolled) || actorId.startsWith("ext_");
  if (!isAgent) return null;
  if (!opTargetsInstructions(canvas, op)) return null;
  const who = opts?.actorName ?? enrolled?.actor.name ?? actorId;
  return instructionsRefusalMessage(who, opts?.opType ?? op.type);
}

/**
 * **People-only guard over resolved state transitions.**
 *
 * Checked in the server engine immediately after `applyOperation` and before
 * appending to the oplog so normalized `group.change` writes, parent-group
 * cascade deletes, materialized design edits, `trash.empty`, and undo/redo
 * inverses can never bypass `INSTRUCTIONS.md` ownership.
 */
export function instructionsStateMutationRefusal(
  before: CanvasContents,
  after: CanvasContents,
  actorId: string,
  opts?: InstructionsGuardOptions,
): string | null {
  if (!instructionsStateChanged(before, after)) return null;
  const enrolled = before.agents?.[actorId] ?? after.agents?.[actorId];
  const isAgent = Boolean(opts?.isAgent) || Boolean(enrolled) || actorId.startsWith("ext_");
  if (!isAgent) return null;
  const who = opts?.actorName ?? enrolled?.actor.name ?? actorId;
  return instructionsRefusalMessage(who, opts?.opType ?? "mutation");
}
