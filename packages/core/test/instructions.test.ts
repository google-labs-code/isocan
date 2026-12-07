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

import { describe, expect, it } from "vitest";
import {
  INSTRUCTIONS_MAX_BYTES,
  INSTRUCTIONS_ROLE,
  buildContextGraph,
  contextPieces,
  extractInstructionSection,
  instructionsEditRefusal,
  instructionsItem,
  instructionsProperties,
  instructionsSizeRefusal,
  instructionsStateMutationRefusal,
  instructionsSummary,
  isInstructionsItem,
  parseInstructionHeadings,
  renderContextGraph,
  type CanvasContents,
  type CanvasState,
  type Item,
} from "../src/index.ts";

const person = { id: "usr_person", name: "Acme Owner" };
const agent = { id: "usr_agent", name: "Acme Bot" };

const makeItem = (over: Partial<Item> & { id: string }): Item =>
  ({
    x: 0,
    y: 0,
    width: 300,
    height: 200,
    title: over.id,
    description: "",
    properties: {},
    versions: [{ id: "ver_1", blobHash: "h1", mimeType: "text/markdown", filename: "a.md", size: 10 }],
    currentVersionId: "ver_1",
    createdAt: "2026-01-01T00:00:00.000Z",
    createdBy: person,
    updatedAt: "2026-01-01T00:00:00.000Z",
    updatedBy: person,
    ...over,
  }) as unknown as Item;

const makeCanvas = (items: Item[], withAgent = true): CanvasContents =>
  ({
    items: Object.fromEntries(items.map((i) => [i.id, i])),
    threads: {},
    ...(withAgent ? { agents: { [agent.id]: { actor: agent, enrolledAt: "2026-01-01T00:00:00.000Z" } } } : {}),
  }) as unknown as CanvasContents;

describe("canvas instructions (INSTRUCTIONS.md)", () => {
  it("parses ## headings and extracts sections case-insensitively", () => {
    const md = [
      "# Acme Canvas",
      "Intro line.",
      "## Goals",
      "Ship fast.",
      "## Visual Style ##",
      "High contrast.",
      "### Subheading",
      "Still inside visual style.",
      "## Constraints",
      "No purple gradients.",
    ].join("\n");

    expect(parseInstructionHeadings(md)).toEqual(["Goals", "Visual Style", "Constraints"]);
    expect(extractInstructionSection(md, "visual style")).toBe(
      "## Visual Style ##\nHigh contrast.\n### Subheading\nStill inside visual style.",
    );
    expect(extractInstructionSection(md, "Missing")).toBeNull();
  });

  it("enforces the 32 KiB UTF-8 byte cap and truncates long excerpts", () => {
    const ok = "a".repeat(INSTRUCTIONS_MAX_BYTES);
    expect(instructionsSizeRefusal(ok)).toBeNull();
    const multiByte = "é".repeat(INSTRUCTIONS_MAX_BYTES / 2 + 1);
    expect(instructionsSizeRefusal(multiByte)).toContain("32 KiB");

    const summary = instructionsSummary(`## Rules\n${"x".repeat(500)}`, 50);
    expect(summary.truncated).toBe(true);
    expect(summary.excerpt.endsWith("…")).toBe(true);
    expect(summary.headings).toEqual(["Rules"]);
  });

  it("picks the most recently updated role=instructions item", () => {
    const older = makeItem({
      id: "itm_old",
      properties: instructionsProperties(),
      updatedAt: "2026-01-01T00:00:00.000Z",
    });
    const newer = makeItem({
      id: "itm_new",
      properties: instructionsProperties(),
      updatedAt: "2026-02-01T00:00:00.000Z",
    });
    expect(isInstructionsItem(newer)).toBe(true);
    expect(instructionsItem(makeCanvas([older, newer]))?.id).toBe("itm_new");
    expect(instructionsItem(makeCanvas([]))).toBeNull();
  });

  it("blocks enrolled agents and ext_ actors from mutating INSTRUCTIONS.md while allowing people", () => {
    const inst = makeItem({ id: "itm_inst", title: "INSTRUCTIONS.md", properties: instructionsProperties() });
    const note = makeItem({ id: "itm_note", title: "Note" });
    const canvas = makeCanvas([inst, note]);

    const addInst = { type: "item.add", itemId: "itm_x", title: "INSTRUCTIONS.md", width: 100, height: 100, placement: { x: 0, y: 0 }, properties: { role: INSTRUCTIONS_ROLE }, version: { id: "v1", blobHash: "h", mimeType: "text/markdown", filename: "INSTRUCTIONS.md", size: 1 } } as any;
    const editInst = { type: "item.edit", itemId: "itm_inst", expectedVersionId: "ver_1", patch: {}, version: { id: "v2", blobHash: "h", mimeType: "text/markdown", filename: "INSTRUCTIONS.md", size: 1 } } as any;
    const reroleNote = { type: "item.update", itemId: "itm_note", patch: { properties: { role: INSTRUCTIONS_ROLE } } } as any;
    const delBatch = { type: "items.delete", itemIds: ["itm_note", "itm_inst"] } as any;
    const editNote = { type: "item.update", itemId: "itm_note", patch: { title: "Updated" } } as any;

    expect(instructionsEditRefusal(canvas, agent.id, addInst)).toContain("people only");
    expect(instructionsEditRefusal(canvas, agent.id, editInst)).toContain("isocan propose");
    expect(instructionsEditRefusal(canvas, agent.id, reroleNote)).toContain("people only");
    expect(instructionsEditRefusal(canvas, agent.id, delBatch)).toContain("people only");
    expect(instructionsEditRefusal(canvas, "ext_panel", editInst)).toContain("people only");

    expect(instructionsEditRefusal(canvas, agent.id, editNote)).toBeNull();
    expect(instructionsEditRefusal(canvas, person.id, addInst)).toBeNull();
    expect(instructionsEditRefusal(canvas, person.id, editInst)).toBeNull();
    expect(instructionsEditRefusal(canvas, person.id, delBatch)).toBeNull();

    // Regression: item.edit role hijack, trash ops, group.change content, and registry-classified agents.
    const editHijack = {
      type: "item.edit",
      itemId: "itm_note",
      expectedVersionId: "ver_1",
      patch: { properties: { role: INSTRUCTIONS_ROLE } },
      version: { id: "v2", blobHash: "h", mimeType: "text/markdown", filename: "a.md", size: 1 },
    } as any;
    expect(instructionsEditRefusal(canvas, agent.id, editHijack)).toContain("people only");
    expect(
      instructionsEditRefusal(canvas, agent.id, {
        type: "group.change",
        action: { kind: "content", operation: editHijack },
      } as any),
    ).toContain("people only");
    const withTrash = {
      ...canvas,
      trash: [{ item: inst, deletedAt: "2026-01-02T00:00:00.000Z", deletedBy: person }],
    } as unknown as CanvasContents;
    expect(instructionsEditRefusal(withTrash, agent.id, { type: "item.restore", itemId: "itm_inst" } as any)).toContain("people only");
    expect(instructionsEditRefusal(withTrash, agent.id, { type: "trash.empty" } as any)).toContain("people only");
    expect(instructionsEditRefusal(canvas, "usr_unlisted_bot", editInst, { isAgent: true })).toContain("people only");

    // State-transition guard catches cascade deletes (e.g. deleting parent group).
    const afterCascade = makeCanvas([note]);
    expect(instructionsStateMutationRefusal(canvas, afterCascade, "usr_unlisted_bot", { isAgent: true })).toContain("people only");
    expect(instructionsStateMutationRefusal(canvas, afterCascade, person.id)).toBeNull();
  });

  it("surfaces Instructions in contextPieces only when present and renders in ContextGraph", () => {
    expect(contextPieces(makeCanvas([])).find((p) => p.name === "Instructions")).toBeUndefined();
    const inst = makeItem({ id: "itm_inst", title: "INSTRUCTIONS.md", properties: instructionsProperties() });
    const canvas = makeCanvas([inst]);
    const piece = contextPieces(canvas).find((p) => p.name === "Instructions");
    expect(piece?.present).toBe(true);
    expect(piece?.size).toBe("v1");

    const state = {
      project: { id: "prj_test", title: "Acme Test" },
      canvas,
    } as unknown as CanvasState;
    const graph = buildContextGraph(state, {
      mode: "full",
      instructionsText: "## Tone\nDirect and warm.",
    });
    expect(graph.instructions?.itemId).toBe("itm_inst");
    expect(graph.instructions?.headings).toEqual(["Tone"]);
    expect(renderContextGraph(graph)).toContain("## Canvas Instructions");
    expect(renderContextGraph(graph)).toContain("Direct and warm.");
  });
});
