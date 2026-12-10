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

import { createHash } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import {
  applyOperation,
  canvasItemOf,
  emptyCanvas,
  groundOf,
  groundPatch,
  isGroupItem,
  MEMORY_INHERIT,
  MEMORY_PERSONAL,
  MEMORY_PROP,
  newCanvasId,
  newItemId,
  newOpId,
  newVersionId,
  resolveGroupOperation,
  themeOf,
  themePatch,
  type Actor,
  type CanvasSnapshotResponse,
  type CanvasState,
  type Item,
} from "@isocan/core";
import { startDaemon, type Daemon } from "@isocan/server/daemon";
import { DaemonClient } from "../src/client.ts";
import { copyCanvas, type CanvasCopyPort } from "../src/canvas-copy.ts";
import { copyCanvasWithCtx } from "../src/canvas-copy-node.ts";
import type { Ctx } from "../src/ctx.ts";

const sha = (bytes: Uint8Array | string) => createHash("sha256").update(bytes).digest("hex");
const actor: Actor = { id: "act_ada", name: "Ada" };

function makeItem(content: string, overrides: Partial<Item> & { id: string }): { item: Item; bytes: Uint8Array; hash: string } {
  const bytes = Buffer.from(content, "utf8");
  const blobHash = sha(bytes);
  const versionId = overrides.currentVersionId ?? `ver_${overrides.id}`;
  return {
    bytes,
    hash: blobHash,
    item: {
      title: overrides.title ?? overrides.id,
      description: "",
      properties: {},
      x: 100,
      y: 120,
      width: 320,
      height: 240,
      versions: [
        {
          id: versionId,
          blobHash,
          mimeType: "text/html",
          filename: `${overrides.id}.html`,
          size: bytes.byteLength,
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
    },
  };
}

describe("copyCanvas portable workflow", () => {
  it("refuses an empty title before touching the source", async () => {
    let touched = false;
    const port = {
      snapshot: async () => {
        touched = true;
        throw new Error("should not be called");
      },
    } as unknown as CanvasCopyPort;
    await expect(copyCanvas(port, { sourceCanvasId: "prj_1", title: "   ", actor })).rejects.toThrow(
      "a canvas copy needs a name",
    );
    expect(touched).toBe(false);
  });

  it("skips personal links, inaccessible linked canvases, and unavailable blobs while preserving accessible items", async () => {
    const home = "https://acme.test";
    const ok = makeItem("<h1>Hello Acme</h1>", { id: "itm_ok", title: "Hero", x: 100, y: 120 });
    const badBlob = makeItem("<h1>Missing bytes</h1>", { id: "itm_bad_blob", title: "Broken", x: 500, y: 120 });
    const personalLinkCard = canvasItemOf(home, "prj_personal");
    const personal = makeItem(personalLinkCard.blob, {
      id: "itm_personal",
      title: "Ada's canvas",
      properties: { ...personalLinkCard.properties, [MEMORY_PROP]: MEMORY_PERSONAL },
      x: 900,
      y: 120,
    });
    const secretCard = canvasItemOf(home, "prj_secret");
    const secret = makeItem(secretCard.blob, {
      id: "itm_secret",
      title: "Secret roadmap",
      properties: { ...secretCard.properties, [MEMORY_PROP]: MEMORY_INHERIT },
      x: 100,
      y: 420,
    });
    const publicCard = canvasItemOf(home, "prj_shared");
    const shared = makeItem(publicCard.blob, {
      id: "itm_shared",
      title: "Shared kit",
      properties: { ...publicCard.properties, [MEMORY_PROP]: MEMORY_INHERIT },
      x: 500,
      y: 420,
    });

    const missingGroundHash = sha("missing-ground-bytes");
    const sourceState: CanvasState = {
      project: {
        id: "prj_src",
        groupMode: "groups",
        title: "Source",
        description: "Source desc",
        properties: { ground: missingGroundHash, cursor: "star", custom: "yes" },
        createdAt: "2026-12-01T00:00:00.000Z",
        createdBy: actor,
        updatedAt: "2026-12-01T00:00:00.000Z",
        updatedBy: actor,
      },
      canvas: {
        ...emptyCanvas(),
        items: {
          itm_ok: ok.item,
          itm_bad_blob: badBlob.item,
          itm_personal: personal.item,
          itm_secret: secret.item,
          itm_shared: shared.item,
        },
      },
    };

    const sourceBlobs = new Map<string, Uint8Array>([
      [ok.hash, ok.bytes],
      [shared.hash, shared.bytes],
    ]);
    const destBlobs = new Map<string, Uint8Array>();
    let destState: CanvasState | null = null;

    const port: CanvasCopyPort = {
      snapshot: async () => ({
        project: sourceState.project,
        canvas: sourceState.canvas,
        lastSeq: 5,
        names: {},
        colors: {},
        marks: {},
        kinds: {},
      }),
      sourceHome: async () => home,
      classifySource: async (req) => {
        if (req.canvasId === "prj_personal") return { kind: "personal" };
        if (req.canvasId === "prj_secret" || req.canvasId === "prj_shared") return { kind: "ordinary" };
        return { kind: "unavailable" };
      },
      sourceSnapshot: async (req) => {
        if (req.canvasId === "prj_secret") throw Object.assign(new Error("not admitted"), { status: 403 });
        return {
          project: sourceState.project,
          canvas: emptyCanvas(),
          lastSeq: 1,
          names: {},
          colors: {},
          marks: {},
          kinds: {},
        } as CanvasSnapshotResponse;
      },
      downloadBlob: async (_canvasId, blobHash) => {
        const bytes = sourceBlobs.get(blobHash);
        if (!bytes) throw new Error("blob not found");
        return { bytes };
      },
      uploadBlob: async (_canvasId, bytes) => {
        const h = sha(bytes);
        destBlobs.set(h, bytes);
        return { blobHash: h };
      },
      digest: async (bytes) => sha(bytes),
      createCanvas: async (op, { actor: owner }) => {
        destState = applyOperation(null, {
          id: newOpId(),
          canvasId: null,
          actor: owner,
          ts: "2026-12-10T00:00:00.000Z",
          op,
        });
      },
      submitGroupCopy: async (canvasId, who, action) => {
        const resolved = resolveGroupOperation(
          destState!,
          { type: "group.change", action },
          { actor: who, ts: "2026-12-10T00:00:01.000Z", opId: newOpId() },
        );
        destState = applyOperation(destState!, {
          id: newOpId(),
          canvasId,
          actor: who,
          ts: "2026-12-10T00:00:01.000Z",
          op: resolved,
        });
      },
      submitLegacyAdd: async () => {
        throw new Error("unexpected legacy add");
      },
    };

    // Dry-run does not create anything or touch blobs.
    const preview = await copyCanvas(port, {
      sourceCanvasId: "prj_src",
      title: "My Copy",
      actor,
      dryRun: true,
    });
    expect(preview.dryRun).toBe(true);
    expect(destState).toBeNull();
    expect(preview.skipped.map((s) => s.reason).sort()).toEqual(["inaccessible-linked-canvas", "personal-link"]);

    // Real copy creates the canvas, copies accessible items, drops missing ground & broken blob.
    const result = await copyCanvas(port, {
      sourceCanvasId: "prj_src",
      title: "My Copy",
      actor,
    });
    expect(result.dryRun).toBe(false);
    expect(result.title).toBe("My Copy");
    expect(result.copiedCount).toBe(2);
    expect(result.groundSkipped).toBe(true);
    expect(result.groundCopied).toBe(false);
    expect(result.skipped.map((s) => s.reason).sort()).toEqual([
      "inaccessible-blob",
      "inaccessible-linked-canvas",
      "personal-link",
    ]);

    expect(destState).not.toBeNull();
    expect(destState!.project.title).toBe("My Copy");
    expect(destState!.project.description).toBe("Source desc");
    expect(destState!.project.properties).toEqual({ custom: "yes" });
    expect(Object.values(destState!.canvas.items).map((i) => i.title).sort()).toEqual(["Hero", "Shared kit"]);
    expect(destBlobs.has(ok.hash)).toBe(true);
    expect(destBlobs.has(shared.hash)).toBe(true);
  });

  it("fails closed on linked canvas cards when sourceHome is unavailable and catches kind-spoofed canvas links", async () => {
    const home = "https://acme.test";
    const ok = makeItem("<h1>Normal</h1>", { id: "itm_ok", title: "Normal", x: 0, y: 0 });
    const spoofed = makeItem("<h1>Spoof</h1>", {
      id: "itm_spoof",
      title: "Spoofed site",
      properties: { kind: "site", source: `${home}/p/prj_secret` },
      x: 400,
      y: 0,
    });
    const sourceState: CanvasState = {
      project: {
        id: "prj_src",
        groupMode: "groups",
        title: "Source",
        description: "",
        properties: { ground: ok.hash },
        createdAt: "2026-12-01T00:00:00.000Z",
        createdBy: actor,
        updatedAt: "2026-12-01T00:00:00.000Z",
        updatedBy: actor,
      },
      canvas: { ...emptyCanvas(), items: { itm_ok: ok.item, itm_spoof: spoofed.item } },
    };
    const port: CanvasCopyPort = {
      snapshot: async () => ({
        project: sourceState.project,
        canvas: sourceState.canvas,
        lastSeq: 2,
        names: {},
        colors: {},
        marks: {},
        kinds: {},
      }),
      sourceHome: async () => null,
      classifySource: async () => ({ kind: "ordinary" }),
      sourceSnapshot: async () => {
        throw new Error("should not be reached when sourceHome is null");
      },
      downloadBlob: async () => ({ bytes: ok.bytes }),
      uploadBlob: async (_id, bytes) => ({ blobHash: sha(bytes) }),
      digest: async (bytes) => sha(bytes),
      createCanvas: async () => {},
      submitGroupCopy: async () => {},
      submitLegacyAdd: async () => {},
    };

    const preview = await copyCanvas(port, {
      sourceCanvasId: "prj_src",
      title: "Fail Closed",
      actor,
      dryRun: true,
    });
    expect(preview.copiedCount).toBe(1);
    expect(preview.blobCount).toBe(1);
    expect(preview.skipped).toEqual([
      expect.objectContaining({ itemId: "itm_spoof", reason: "inaccessible-linked-canvas" }),
    ]);
  });
});

describe("copyCanvasWithCtx against a live daemon", () => {
  const dirs: string[] = [];
  const daemons: Daemon[] = [];

  afterEach(async () => {
    while (daemons.length) {
      await daemons.pop()!.close();
    }
    while (dirs.length) {
      rmSync(dirs.pop()!, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
    }
  });

  it("lets a read-only viewer copy a shared canvas with groups, visual faces, and custom ground into their own canvas", async () => {
    const serverHome = mkdtempSync(path.join(tmpdir(), "isocan-copy-server-"));
    const ownerHome = mkdtempSync(path.join(tmpdir(), "isocan-copy-owner-"));
    const viewerHome = mkdtempSync(path.join(tmpdir(), "isocan-copy-viewer-"));
    dirs.push(serverHome, ownerHome, viewerHome);

    const daemon = await startDaemon({ port: 0, home: serverHome, birthHome: null });
    daemons.push(daemon);
    const addr = daemon.app.server.address();
    const port = typeof addr === "object" && addr ? addr.port : daemon.port;
    const base = `http://127.0.0.1:${port}`;

    // Owner creates a canvas with a group, an item with a visual face, a theme/ground, and shares read-only.
    const ownerClient = new DaemonClient(base, ownerHome);
    const ownerClaim = await ownerClient.claimActor({ type: "actor.claim", sessionKey: "web:owner", name: "Ada" });
    const owner = ownerClaim.envelope.actor;

    const srcId = newCanvasId();
    await ownerClient.sendOp(null, owner, {
      type: "project.create",
      canvasId: srcId,
      title: "Acme Template",
      description: "Reusable layout",
      groupMode: "groups",
    });

    const groundBytes = Buffer.from("fake-png-ground-bytes");
    const groundUp = await ownerClient.uploadBlob(srcId, groundBytes, "image/png", "bg.png");
    await ownerClient.sendOp(srcId, owner, { type: "project.update", patch: groundPatch(groundUp.blobHash) });

    const briefBytes = Buffer.from("Group brief");
    const briefUp = await ownerClient.uploadBlob(srcId, briefBytes, "text/markdown", "brief.md");
    const itemSrcBytes = Buffer.from("# Card Markdown");
    const itemSrcUp = await ownerClient.uploadBlob(srcId, itemSrcBytes, "text/markdown", "card.md");
    const itemVisBytes = Buffer.from("<div>Card Visual</div>");
    const itemVisUp = await ownerClient.uploadBlob(srcId, itemVisBytes, "text/html", "card.html");

    const grpId = newItemId();
    const cardId = newItemId();
    await ownerClient.changeGroup(srcId, owner, {
      kind: "copy",
      sourceCanvasId: srcId,
      rootIds: [grpId],
      at: { x: 80, y: 60 },
      groupPlacement: "exact",
      items: [
        {
          id: grpId,
          title: "Section One",
          description: "Brief",
          properties: { kind: "group" },
          box: { x: 80, y: 60, width: 640, height: 420 },
          layout: { titleHeight: 56, inset: 24 },
          version: {
            id: newVersionId(),
            blobHash: briefUp.blobHash,
            mimeType: "text/markdown",
            filename: "brief.md",
            size: briefUp.size,
          },
        },
        {
          id: cardId,
          title: "Landing",
          description: "",
          containerId: grpId,
          properties: { slide: "true" },
          box: { x: 120, y: 150, width: 320, height: 240 },
          version: {
            id: newVersionId(),
            blobHash: itemSrcUp.blobHash,
            mimeType: "text/markdown",
            filename: "card.md",
            size: itemSrcUp.size,
            visual: {
              blobHash: itemVisUp.blobHash,
              mimeType: "text/html",
              filename: "card.html",
              size: itemVisUp.size,
            },
          },
        },
      ],
    });

    // Set link grant to read-only ("view") so the viewer can read but not edit the source.
    await ownerClient.createGrant(srcId, "link", "view", owner.id);

    const viewerClient = new DaemonClient(base, viewerHome);
    const viewerClaim = await viewerClient.claimActor({ type: "actor.claim", sessionKey: "web:viewer", name: "Ben" });
    const viewer = viewerClaim.envelope.actor;

    // Viewer cannot edit the source canvas.
    await expect(
      viewerClient.sendOp(srcId, viewer, { type: "project.update", patch: themePatch("meadow") }),
    ).rejects.toThrow();

    // Viewer CAN copy the read-only canvas into their own brand-new canvas!
    const viewerCtx = {
      client: viewerClient,
      home: viewerHome,
      actor: viewer,
    } as unknown as Ctx;

    const copied = await copyCanvasWithCtx(viewerCtx, {
      sourceCanvasId: srcId,
      title: "Ben's Acme Copy",
    });

    expect(copied.title).toBe("Ben's Acme Copy");
    expect(copied.copiedCount).toBe(2);
    expect(copied.groundCopied).toBe(true);
    expect(copied.skipped).toHaveLength(0);

    // Verify the copied canvas state, coordinates, group hierarchy, blobs, and owner editability!
    const snap = await viewerClient.snapshot(copied.canvasId);
    expect(snap.project.title).toBe("Ben's Acme Copy");
    expect(snap.project.description).toBe("Reusable layout");
    expect(groundOf(snap.project)).toBe(groundUp.blobHash);

    const items = Object.values(snap.canvas.items);
    expect(items).toHaveLength(2);
    const copiedGrp = items.find(isGroupItem)!;
    const copiedCard = items.find((i) => !isGroupItem(i))!;
    expect(copiedGrp.title).toBe("Section One");
    expect({ x: copiedGrp.x, y: copiedGrp.y }).toEqual({ x: 80, y: 60 });
    expect(copiedCard.title).toBe("Landing");
    expect(copiedCard.containerId).toBe(copiedGrp.id);
    expect({ x: copiedCard.x, y: copiedCard.y }).toEqual({ x: 120, y: 150 });
    expect(copiedCard.properties.slide).toBe("true");
    expect(copiedCard.versions[0]?.visual?.blobHash).toBe(itemVisUp.blobHash);

    // Verify all blobs actually live on the new canvas.
    const downloadedSrc = await viewerClient.downloadBlob(copied.canvasId, itemSrcUp.blobHash);
    expect(Buffer.from(downloadedSrc).toString("utf8")).toBe("# Card Markdown");
    const downloadedVis = await viewerClient.downloadBlob(copied.canvasId, itemVisUp.blobHash);
    expect(Buffer.from(downloadedVis).toString("utf8")).toBe("<div>Card Visual</div>");
    const downloadedGround = await viewerClient.downloadBlob(copied.canvasId, groundUp.blobHash);
    expect(Buffer.from(downloadedGround).toString("utf8")).toBe("fake-png-ground-bytes");

    // Viewer owns the copy and can now edit it freely!
    await viewerClient.sendOp(copied.canvasId, viewer, {
      type: "project.update",
      patch: themePatch("meadow"),
    });
    const updated = await viewerClient.snapshot(copied.canvasId);
    expect(themeOf(updated.project)).toBe("meadow");
  });
});
