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

function opTargetsInstructions(canvas: CanvasContents, op: Operation): boolean {
  switch (op.type) {
    case "item.add":
      return op.properties?.role === INSTRUCTIONS_ROLE;
    case "item.edit":
    case "item.addVersion":
    case "item.setCurrentVersion":
    case "item.pruneVersions":
    case "item.delete": {
      const target = canvas.items[op.itemId];
      return Boolean(target && isInstructionsItem(target));
    }
    case "item.update": {
      const target = canvas.items[op.itemId];
      if (target && isInstructionsItem(target)) return true;
      return op.patch.properties?.role === INSTRUCTIONS_ROLE;
    }
    case "items.delete":
      return op.itemIds.some((id) => {
        const target = canvas.items[id];
        return Boolean(target && isInstructionsItem(target));
      });
    default:
      return false;
  }
}

/**
 * **People-only guard for canvas instructions.**
 *
 * Enrolled agents (`canvas.agents[actorId]`) and panel extension actors
 * (`ext_…`) cannot directly create, edit, re-role, or delete `INSTRUCTIONS.md`
 * so an agent never silently rewrites its own guardrails. Agents should propose
 * edits with `isocan propose` or reply in a comment instead.
 */
export function instructionsEditRefusal(
  canvas: CanvasContents,
  actorId: string,
  op: Operation,
): string | null {
  const enrolled = canvas.agents?.[actorId];
  const isAgent = Boolean(enrolled) || actorId.startsWith("ext_");
  if (!isAgent) return null;
  if (!opTargetsInstructions(canvas, op)) return null;
  const who = enrolled?.actor.name ?? actorId;
  return (
    `Canvas instructions (INSTRUCTIONS.md) are edited by people only — ${who} cannot apply ` +
    `${op.type} to them directly. Propose an edit with \`isocan propose\` or suggest the wording in a comment.`
  );
}
