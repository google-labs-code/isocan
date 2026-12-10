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
  applyOperation,
  buildCanvasCopyGroupAction,
  buildCanvasCopyLegacyItems,
  canvasCopyBlobs,
  copyCanvasProperties,
  defaultCanvasCopyTitle,
  emptyCanvas,
  formatCanvasCopySummary,
  planCanvasCopyItems,
  resolveGroupOperation,
  type Actor,
  type Canvas,
  type CanvasContents,
  type CanvasState,
  type Item,
} from "../src/index.ts";
import { resolveStandalonePrototypeTarget } from "../src/careful.ts";

const actor: Actor = { id: "act_1", name: "Ada" };
const hash = (ch: string) => ch.repeat(64);

function makeItem(overrides: Partial<Item> & { id: string }): Item {
  const versionId = overrides.currentVersionId ?? `ver_${overrides.id}`;
  return {
    title: overrides.title ?? overrides.id,
    description: "",
    properties: {},
    x: 100,
    y: 200,
    width: 320,
    height: 240,
    versions: [
      {
        id: versionId,
        blobHash: hash("a"),
        mimeType: "text/html",
        filename: `${overrides.id}.html`,
        size: 42,
        createdAt: "2026-12-01T00:00:00.000Z",
        createdBy: actor,
      },
    ],
    currentVersionId: versionId,
    createdAt: "2026-12-01T00:00:00.000Z",
    createdBy: actor,
    updatedAt: "2026-12-01T00:00:00.000Z",
    updatedBy: actor,
    ...overrides,
  };
}

function makeProject(overrides: Partial<Canvas> = {}): Canvas {
  return {
    id: "prj_src",
    groupMode: "groups",
    title: "Acme Design",
    description: "Main exploration",
    properties: {},
    createdAt: "2026-12-01T00:00:00.000Z",
    createdBy: actor,
    updatedAt: "2026-12-01T00:00:00.000Z",
    updatedBy: actor,
    ...overrides,
  };
}

describe("canvas-copy helpers", () => {
  it("builds default copy titles", () => {
    expect(defaultCanvasCopyTitle("Acme Launch")).toBe("Copy of Acme Launch");
    expect(defaultCanvasCopyTitle("  ")).toBe("Copy of Untitled");
  });

  it("copies visual canvas properties while stripping archived and sprint bindings", () => {
    const props = copyCanvasProperties({
      theme: "meadow",
      themeAnchor: "window",
      ground: hash("f"),
      cursor: "star",
      deckTransition: "fade",
      shelved: "2026-11-01T00:00:00.000Z",
      sprintOf: "prj_board",
      custom: "keep",
    });
    expect(props).toEqual({
      theme: "meadow",
      themeAnchor: "window",
      ground: hash("f"),
      cursor: "star",
      deckTransition: "fade",
      custom: "keep",
    });

    const withoutGround = copyCanvasProperties(
      { ground: hash("f"), cursor: "star", themeAnchor: "window", custom: "keep" },
      { dropGround: true },
    );
    expect(withoutGround).toEqual({ custom: "keep" });
  });

  it("skips personal memory links and repairs containerId when a group is skipped", () => {
    const outerGroup = makeItem({
      id: "itm_outer",
      title: "Outer",
      properties: { kind: "group" },
      x: 0,
      y: 0,
      width: 900,
      height: 700,
      groupLayout: { titleHeight: 56, inset: 24 },
    });
    const skippedGroup = makeItem({
      id: "itm_inner",
      title: "Inner",
      containerId: "itm_outer",
      properties: { kind: "group" },
      x: 40,
      y: 100,
      width: 500,
      height: 400,
      groupLayout: { titleHeight: 56, inset: 24 },
    });
    const child = makeItem({
      id: "itm_child",
      title: "Screen",
      containerId: "itm_inner",
      x: 80,
      y: 180,
      width: 300,
      height: 200,
    });
    const personal = makeItem({
      id: "itm_personal",
      title: "Ada's canvas",
      properties: { kind: "canvas", canvas: "prj_personal", source: "https://example.test/p/prj_personal", memory: "personal" },
      x: 1000,
      y: 0,
    });

    const canvas: CanvasContents = {
      ...emptyCanvas(),
      items: {
        itm_outer: outerGroup,
        itm_inner: skippedGroup,
        itm_child: child,
        itm_personal: personal,
      },
    };

    const extraSkipped = new Map([
      ["itm_inner", { reason: "inaccessible-blob" as const, detail: "Blob missing" }],
    ]);
    const plan = planCanvasCopyItems(canvas, { extraSkipped });

    expect(plan.items.map((i) => i.id)).toEqual(["itm_outer", "itm_child"]);
    expect(plan.items.find((i) => i.id === "itm_child")?.containerId).toBe("itm_outer");
    expect(plan.skipped).toHaveLength(2);
    expect(plan.skipped.map((s) => s.reason).sort()).toEqual(["inaccessible-blob", "personal-link"]);
  });

  it("deduplicates source, visual, named faces, property blobs, and custom ground", () => {
    const item = makeItem({
      id: "itm_1",
      properties: { poster: hash("d") },
      versions: [
        {
          id: "ver_1",
          blobHash: hash("a"),
          mimeType: "text/markdown",
          filename: "doc.md",
          size: 10,
          visual: { blobHash: hash("b"), mimeType: "text/html", filename: "doc.html", size: 20 },
          faces: {
            wireframe: { blobHash: hash("c"), mimeType: "text/html", filename: "wire.html", size: 15 },
            "hi-fi": { blobHash: hash("b"), mimeType: "text/html", filename: "hifi.html", size: 20 },
          },
          createdAt: "2026-12-01T00:00:00.000Z",
          createdBy: actor,
        },
      ],
      currentVersionId: "ver_1",
    });

    const { itemBlobs, groundHash } = canvasCopyBlobs(
      makeProject({ properties: { ground: hash("e") } }),
      [item],
    );
    expect(itemBlobs.map((b) => b.blobHash).sort()).toEqual([hash("a"), hash("b"), hash("c"), hash("d")]);
    expect(groundHash).toBe(hash("e"));
  });

  it("builds a group copy action that lands at exact coordinates and remaps internal references", () => {
    const group = makeItem({
      id: "itm_grp",
      title: "Flow",
      properties: { kind: "group" },
      x: 120,
      y: 80,
      width: 820,
      height: 520,
      groupLayout: { titleHeight: 56, inset: 24, display: "spread" },
    });
    const screenA = makeItem({
      id: "itm_a",
      title: "Home",
      containerId: "itm_grp",
      properties: { file: "src/home.html", visualFile: "dist/home.html", credentialRef: "secret_1", slide: "true" },
      x: 160,
      y: 170,
      width: 300,
      height: 200,
    });
    const screenB = makeItem({
      id: "itm_b",
      title: "Home v2",
      containerId: "itm_grp",
      properties: { parent: "itm_a", "edge:next": "itm_a", "edgeLabel:next": "back" },
      x: 520,
      y: 170,
      width: 300,
      height: 200,
    });
    const note = makeItem({
      id: "itm_note",
      title: "Notes",
      properties: { noteFor: "itm_a", kind: "text" },
      x: -200,
      y: 400,
      width: 240,
      height: 120,
    });

    const sourceCanvas: CanvasContents = {
      ...emptyCanvas(),
      items: { itm_grp: group, itm_a: screenA, itm_b: screenB, itm_note: note },
    };

    const plan = planCanvasCopyItems(sourceCanvas);
    let itemSeq = 0;
    let verSeq = 0;
    const action = buildCanvasCopyGroupAction("prj_src", plan, "prj_dst", {
      newItemId: () => `itm_copy_${++itemSeq}`,
      newVersionId: () => `ver_copy_${++verSeq}`,
    });
    expect(action).not.toBeNull();

    const initial: CanvasState = applyOperation(null, {
      id: "op_create",
      canvasId: null,
      actor,
      ts: "2026-12-10T00:00:00.000Z",
      op: { type: "project.create", canvasId: "prj_dst", title: "Copy of Acme", groupMode: "groups" },
    })!;

    const resolved = resolveGroupOperation(
      initial,
      { type: "group.change", action: action! },
      { actor, ts: "2026-12-10T00:00:01.000Z", opId: "op_copy" },
    );
    const next = applyOperation(initial, {
      id: "op_copy",
      canvasId: "prj_dst",
      actor,
      ts: "2026-12-10T00:00:01.000Z",
      op: resolved,
    })!;

    const copied = Object.values(next.canvas.items);
    expect(copied).toHaveLength(4);

    const copiedGroup = copied.find((i) => i.title === "Flow")!;
    const copiedA = copied.find((i) => i.title === "Home")!;
    const copiedB = copied.find((i) => i.title === "Home v2")!;
    const copiedNote = copied.find((i) => i.title === "Notes")!;

    // Exact world coordinates preserved.
    expect({ x: copiedGroup.x, y: copiedGroup.y }).toEqual({ x: 120, y: 80 });
    expect({ x: copiedA.x, y: copiedA.y }).toEqual({ x: 160, y: 170 });
    expect({ x: copiedB.x, y: copiedB.y }).toEqual({ x: 520, y: 170 });
    expect({ x: copiedNote.x, y: copiedNote.y }).toEqual({ x: -200, y: 400 });

    // Group hierarchy & layout preserved.
    expect(copiedA.containerId).toBe(copiedGroup.id);
    expect(copiedB.containerId).toBe(copiedGroup.id);
    expect(copiedGroup.groupLayout).toEqual(group.groupLayout);

    // Non-transferable properties stripped, internal refs remapped.
    expect(copiedA.properties.file).toBeUndefined();
    expect(copiedA.properties.visualFile).toBeUndefined();
    expect(copiedA.properties.credentialRef).toBeUndefined();
    expect(copiedA.properties.slide).toBe("true");
    expect(copiedB.properties.parent).toBe(copiedA.id);
    expect(copiedB.properties["edge:next"]).toBe(copiedA.id);
    expect(copiedB.properties["edgeLabel:next"]).toBe("back");
    expect(copiedNote.properties.noteFor).toBe(copiedA.id);
  });

  it("builds legacy item.add ops in area-first order with exact positions and remapped refs", () => {
    const area = makeItem({
      id: "itm_area",
      title: "Sheet",
      properties: { kind: "area", tint: "blue" },
      x: 50,
      y: 50,
      width: 800,
      height: 600,
    });
    const screen = makeItem({
      id: "itm_screen",
      title: "Hero",
      properties: { file: "hero.html" },
      x: 100,
      y: 120,
    });
    const variant = makeItem({
      id: "itm_var",
      title: "Hero Alt",
      properties: { parent: "itm_screen" },
      x: 460,
      y: 120,
    });
    const plan = planCanvasCopyItems({
      ...emptyCanvas(),
      items: { itm_var: variant, itm_screen: screen, itm_area: area },
    });

    let i = 0;
    let v = 0;
    const ops = buildCanvasCopyLegacyItems(plan, {
      newItemId: () => `itm_l_${++i}`,
      newVersionId: () => `ver_l_${++v}`,
    });

    expect(ops.map((o) => o.title)).toEqual(["Sheet", "Hero", "Hero Alt"]);
    let state: CanvasState = applyOperation(null, {
      id: "op_1",
      canvasId: null,
      actor,
      ts: "2026-12-10T00:00:00.000Z",
      op: { type: "project.create", canvasId: "prj_legacy", title: "Legacy Copy", groupMode: "legacy" },
    })!;
    for (const [idx, op] of ops.entries()) {
      state = applyOperation(state, {
        id: `op_add_${idx}`,
        canvasId: "prj_legacy",
        actor,
        ts: "2026-12-10T00:00:01.000Z",
        op,
      })!;
    }
    const hero = Object.values(state.canvas.items).find((item) => item.title === "Hero")!;
    const alt = Object.values(state.canvas.items).find((item) => item.title === "Hero Alt")!;
    expect({ x: hero.x, y: hero.y }).toEqual({ x: 100, y: 120 });
    expect(hero.properties.file).toBeUndefined();
    expect(alt.properties.parent).toBe(hero.id);
  });

  it("formats copy summaries cleanly", () => {
    expect(formatCanvasCopySummary({ title: "Copy of Acme", copiedCount: 5, skipped: [] }))
      .toBe("Copied “Copy of Acme” (5 items)");
    expect(
      formatCanvasCopySummary({
        title: "Copy of Acme",
        copiedCount: 1,
        skipped: [{ itemId: "itm_1", title: "Private", reason: "personal-link", detail: "private" }],
        groundSkipped: true,
      }),
    ).toBe("Copied “Copy of Acme” (1 item) — 1 skipped — custom background unavailable");
  });

  it("rejects backslash and encoded protocol-relative bypasses in resolveStandalonePrototypeTarget", () => {
    const evilBackslash = makeItem({ id: "itm_s1", properties: { kind: "site", "site.url": "/\\evil.com" } });
    const evilEncoded = makeItem({ id: "itm_s2", properties: { kind: "site", "site.url": "/%2fevil.com" } });
    const safeRelative = makeItem({ id: "itm_s3", properties: { kind: "site", "site.url": "/site/demo_1" } });
    expect(resolveStandalonePrototypeTarget(evilBackslash)).toBeNull();
    expect(resolveStandalonePrototypeTarget(evilEncoded)).toBeNull();
    expect(resolveStandalonePrototypeTarget(safeRelative)).toEqual({ kind: "live-embed", url: "/site/demo_1" });
  });
});
