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
import { applyOperation, type Actor, type CanvasContents, type CanvasState, type Item } from "../src/index.ts";
import {
  CANON_KINDS,
  CONTEXT_NOTES_PROP,
  CONTEXT_ROLE_PROP,
  allowedPinRolesFor,
  clearPinPatch,
  formatCanonLine,
  inferPinRole,
  isCanonKind,
  normalizePinRole,
  pinRoleGroup,
  pinRoleLabel,
  pinRoleMeaning,
  planPinRoleUpdate,
  readPinRole,
  resolveMainVersionForKind,
} from "../src/pin-roles.ts";
import { buildContextGraph, renderContextGraph } from "../src/context-graph.ts";
import {
  NOTIFICATION_PEEK_MS,
  VOICE_CONTROL_ACTIONS,
  evaluateVoiceBellAction,
  isClickOnlyBellAction,
  isVoiceControlAction,
  shouldPeekNotification,
} from "../src/voice-choreography.ts";
import {
  UNSHAREABLE_ITEM_KINDS,
  canPublishObjectLink,
  isUnshareableItem,
  resolveStandalonePrototypeTarget,
} from "../src/careful.ts";

const actor: Actor = { id: "usr_acme_ada", name: "Ada" };

function makeItem(
  id: string,
  title: string,
  opts: {
    kind?: string;
    mimeType?: string;
    filename?: string;
    updatedAt?: string;
    properties?: Record<string, string>;
  } = {},
): Item {
  const verId = `${id}_v1`;
  return {
    id,
    title,
    description: "",
    x: 0,
    y: 0,
    width: 640,
    height: 480,
    properties: {
      ...(opts.kind ? { kind: opts.kind } : {}),
      ...(opts.properties ?? {}),
    },
    reactions: {},
    versions: [
      {
        id: verId,
        blobHash: `sha256:${id}`,
        mimeType: opts.mimeType ?? "text/html",
        filename: opts.filename ?? `${id}.html`,
        size: 128,
        createdAt: "2026-12-10T00:00:00.000Z",
        createdBy: actor,
      },
    ],
    currentVersionId: verId,
    createdAt: "2026-12-10T00:00:00.000Z",
    createdBy: actor,
    updatedAt: opts.updatedAt ?? "2026-12-10T00:00:00.000Z",
    updatedBy: actor,
  };
}

describe("ADR 0366: Pin = canonical reference", () => {
  it("exposes all 13 canonical roles with exhaustive meanings, labels, groups, and legacy synonyms", () => {
    expect(CANON_KINDS).toHaveLength(13);
    for (const kind of CANON_KINDS) {
      expect(isCanonKind(kind)).toBe(true);
      expect(pinRoleLabel(kind).length).toBeGreaterThan(0);
      expect(pinRoleMeaning(kind).length).toBeGreaterThan(0);
    }

    expect(pinRoleLabel("main", "screen")).toBe("Main version");
    expect(pinRoleLabel("main", "document")).toBe("Main version");
    expect(pinRoleLabel("style", "document")).toBe("Tone / voice");
    expect(pinRoleLabel("style", "image")).toBe("Style");
    expect(pinRoleLabel("object", "image")).toBe("Subject / prop");
    expect(pinRoleMeaning("style", "document")).toBe("Write in this voice.");
    expect(pinRoleMeaning("unknown_future_role")).toContain("Canonical reference");

    expect(pinRoleGroup("main")).toBe("work");
    expect(pinRoleGroup("chosen")).toBe("work");
    expect(pinRoleGroup("design_reference")).toBe("follow");
    expect(pinRoleGroup("layout")).toBe("follow");

    expect(normalizePinRole("main_draft")).toBe("main");
    expect(normalizePinRole("ui_reference")).toBe("design_reference");
    expect(normalizePinRole("site-reference")).toBe("design_reference");
    expect(normalizePinRole("future_role", { allowUnknown: true })).toBe("future_role");
    expect(normalizePinRole("x".repeat(41), { allowUnknown: true })).toBeNull();
  });

  it("assigns design_reference default on prototypes/sites and omits main on images", () => {
    expect(allowedPinRolesFor("screen")).toEqual(["design_reference", "main", "chosen", "context"]);
    expect(allowedPinRolesFor("site")).toEqual(["design_reference", "layout", "chosen", "context"]);
    expect(allowedPinRolesFor("image")).not.toContain("main");
    expect(allowedPinRolesFor("image")).not.toContain("design_reference");

    const screen = makeItem("itm_proto", "Acme Checkout", { kind: "screen" });
    const site = makeItem("itm_site", "Acme Marketing", { kind: "site" });
    const img = makeItem("itm_img", "Acme Hero", { kind: "image", mimeType: "image/png", filename: "hero.png" });
    expect(inferPinRole(screen)).toBe("design_reference");
    expect(inferPinRole(site)).toBe("design_reference");
    expect(inferPinRole(img)).toBe("style");
  });

  it("enforces one-main-per-type move semantics, resolves legacy multi-main canvases, and renders CANON in ContextGraph", () => {
    const protoA = makeItem("itm_a", "Acme v1", {
      kind: "screen",
      updatedAt: "2026-12-10T01:00:00.000Z",
      properties: { context: "pinned", [CONTEXT_ROLE_PROP]: "main" },
    });
    const protoB = makeItem("itm_b", "Acme v2", {
      kind: "screen",
      updatedAt: "2026-12-10T02:00:00.000Z",
    });
    const docMain = makeItem("itm_doc", "Acme Brief", {
      kind: "document",
      mimeType: "text/markdown",
      filename: "brief.md",
      properties: { context: "pinned", [CONTEXT_ROLE_PROP]: "main" },
    });
    let canvas: CanvasContents = {
      items: { [protoA.id]: protoA, [protoB.id]: protoB, [docMain.id]: docMain },
      threads: {},
      trash: [],
    };

    const plan = planPinRoleUpdate(canvas, protoB.id, "main", { notes: "Use for checkout polish" });
    expect(plan.replaced).toBe(true);
    expect(plan.unpinnedIds).toEqual(["itm_a"]);
    expect(plan.note).toBe('Main version moved to "Acme v2"');
    expect(plan.ops).toHaveLength(2);

    let state: CanvasState = {
      project: {
        id: "prj_acme",
        title: "Acme",
        description: "",
        properties: {},
        createdAt: "2026-12-10T00:00:00.000Z",
        createdBy: actor,
        updatedAt: "2026-12-10T00:00:00.000Z",
        updatedBy: actor,
      },
      canvas,
    };
    for (let i = 0; i < plan.ops.length; i++) {
      state = applyOperation(state, {
        id: `op_${i}`,
        canvasId: "prj_acme",
        actor,
        ts: "2026-12-10T03:00:00.000Z",
        op: plan.ops[i]!,
      })!;
    }
    canvas = state.canvas;

    // Prior screen main was unpinned; document main of a different kind stays intact.
    expect(readPinRole(canvas.items.itm_a!)).toBeNull();
    expect(readPinRole(canvas.items.itm_b!)).toMatchObject({
      role: "main",
      label: "Main version",
      notes: "Use for checkout polish",
    });
    expect(readPinRole(canvas.items.itm_doc!)?.role).toBe("main");
    expect(formatCanonLine(canvas.items.itm_b!)).toContain("[CANON Main version]");
    expect(formatCanonLine(canvas.items.itm_b!)).toContain("Use for checkout polish");

    // ContextGraph carries pin metadata and renders ## Canonical References.
    const graph = buildContextGraph({
      project: { id: "prj_acme", title: "Acme" } as never,
      canvas,
    });
    expect(graph.items.find((i) => i.id === "itm_b")?.pin?.role).toBe("main");
    const rendered = renderContextGraph(graph);
    expect(rendered).toContain("## Canonical References");
    expect(rendered).toContain('[CANON Main version] "Acme v2"');

    // Legacy two-main canvas resolves to most recently updated without throwing.
    const legacyCanvas: CanvasContents = {
      items: {
        itm_old: makeItem("itm_old", "Old Main", {
          kind: "screen",
          updatedAt: "2026-12-09T01:00:00.000Z",
          properties: { context: "pinned", [CONTEXT_ROLE_PROP]: "main" },
        }),
        itm_new: makeItem("itm_new", "New Main", {
          kind: "screen",
          updatedAt: "2026-12-10T05:00:00.000Z",
          properties: { context: "pinned", [CONTEXT_ROLE_PROP]: "main" },
        }),
      },
      threads: {},
      trash: [],
    };
    const resolved = resolveMainVersionForKind(legacyCanvas, "screen");
    expect(resolved.item?.id).toBe("itm_new");
    expect(resolved.ambiguousCount).toBe(2);
    expect(resolved.note).toContain("New Main");

    expect(clearPinPatch().removeProperties).toEqual(["context", CONTEXT_ROLE_PROP, CONTEXT_NOTES_PROP]);
  });
});

describe("ADR 0362 R3/R4: NotificationBell peek & voice parity guards", () => {
  it("defines all 15 voice control actions and keeps safety/draft approvals strictly click-only", () => {
    expect(NOTIFICATION_PEEK_MS).toBe(5_000);
    expect(VOICE_CONTROL_ACTIONS).toHaveLength(15);
    expect(isVoiceControlAction("bell_act")).toBe(true);
    expect(isVoiceControlAction("unknown_op")).toBe(false);

    expect(isClickOnlyBellAction("permission:run")).toBe(true);
    expect(isClickOnlyBellAction("careful-draft:1")).toBe(true);
    expect(isClickOnlyBellAction("draft-approval:itm_1")).toBe(true);
    expect(isClickOnlyBellAction("voice-undo:1")).toBe(false);

    expect(evaluateVoiceBellAction({ id: "draft-approval:itm_1", voiceSafe: true })).toEqual({
      allowed: false,
      reason: "click_only",
    });
    expect(evaluateVoiceBellAction({ id: "note_1", voiceSafe: false })).toEqual({
      allowed: false,
      reason: "not_voice_safe",
    });
    expect(evaluateVoiceBellAction({ id: "note_1", voiceSafe: true })).toEqual({ allowed: true });

    expect(shouldPeekNotification({ kind: "needs-you" })).toBe(true);
    expect(shouldPeekNotification({ kind: "auth" })).toBe(true);
    expect(shouldPeekNotification({ kind: "task-complete" })).toBe(false);
    expect(shouldPeekNotification({ kind: "info" })).toBe(false);
  });
});

describe("Release 0369: Standalone open-in-new-tab & solo object share gating", () => {
  it("excludes private/unshareable kinds and allows solo editable object links without overloading isOwner", () => {
    expect(UNSHAREABLE_ITEM_KINDS.has("session")).toBe(true);
    expect(UNSHAREABLE_ITEM_KINDS.has("terminal")).toBe(true);
    expect(UNSHAREABLE_ITEM_KINDS.has("memory")).toBe(true);

    const screen = makeItem("itm_screen", "Acme App", {
      kind: "screen",
      properties: { "prototype.tier": "standard" },
    });
    const session = makeItem("itm_sess", "Agent Session", { kind: "session" });
    const emptyFrame = makeItem("itm_empty", "Empty Image", {
      kind: "image",
      properties: { "frame.status": "empty" },
    });
    const failedJob = makeItem("itm_fail", "Failed Video", {
      kind: "video",
      properties: { "job.status": "failed" },
    });

    expect(isUnshareableItem(screen)).toBe(false);
    expect(isUnshareableItem(session)).toBe(true);
    expect(isUnshareableItem(emptyFrame)).toBe(true);
    expect(isUnshareableItem(failedJob)).toBe(true);

    // Solo editable canvas allows publishing even when isOwner is false.
    expect(
      canPublishObjectLink({ canEdit: true, isSharedCanvas: false, isOwner: false, item: screen }),
    ).toBe(true);
    // Shared canvas requires owner.
    expect(
      canPublishObjectLink({ canEdit: true, isSharedCanvas: true, isOwner: false, item: screen }),
    ).toBe(false);
    expect(
      canPublishObjectLink({ canEdit: true, isSharedCanvas: true, isOwner: true, item: screen }),
    ).toBe(true);
    // Private kinds are never shareable.
    expect(
      canPublishObjectLink({ canEdit: true, isSharedCanvas: false, isOwner: true, item: session }),
    ).toBe(false);
  });

  it("restricts Open in new tab strictly to ready standalone prototypes and safe live embeds", () => {
    const doc = makeItem("itm_doc", "Acme Notes", {
      kind: "document",
      mimeType: "text/markdown",
      filename: "notes.md",
    });
    expect(resolveStandalonePrototypeTarget(doc, { canvasId: "prj_acme" })).toBeNull();

    const readyProto = makeItem("itm_p1", "Acme Checkout", {
      kind: "screen",
      properties: { "prototype.tier": "quick" },
    });
    expect(resolveStandalonePrototypeTarget(readyProto, { canvasId: "prj_acme" })).toEqual({
      kind: "prototype-html",
      url: "/api/canvases/prj_acme/blobs/sha256%3Aitm_p1",
    });

    const buildingProto = makeItem("itm_p2", "Building", {
      kind: "screen",
      properties: { "prototype.tier": "quick", "job.status": "building" },
    });
    expect(resolveStandalonePrototypeTarget(buildingProto, { canvasId: "prj_acme" })).toBeNull();

    const publicSite = makeItem("itm_s1", "Acme Live", {
      kind: "site",
      properties: { "site.url": "https://acme.example/app" },
    });
    expect(resolveStandalonePrototypeTarget(publicSite)).toEqual({
      kind: "live-embed",
      url: "https://acme.example/app",
    });

    const localSite = makeItem("itm_s2", "Local Dev", {
      kind: "site",
      properties: { "site.url": "http://localhost:5173" },
    });
    expect(resolveStandalonePrototypeTarget(localSite, { isSharedCanvas: false })?.kind).toBe("live-embed");
    expect(resolveStandalonePrototypeTarget(localSite, { isSharedCanvas: true })).toBeNull();

    const jsUrlSite = makeItem("itm_s3", "Bad URL", {
      kind: "site",
      properties: { "site.url": "javascript:alert(1)" },
    });
    expect(resolveStandalonePrototypeTarget(jsUrlSite)).toBeNull();
  });
});
