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

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";
import {
  canvasThumbRoute,
  grantRoute,
  grantsRoute,
  newCanvasId,
  type CanvasContents,
  type CanvasThumbResponse,
  type GrantsResponse,
  type Item,
} from "@isocan/core";
import { startDaemon, type Daemon } from "../src/daemon.ts";
import { buildThumbBlocks } from "../src/thumb-routes.ts";
import { mintTestBadge } from "./badge.ts";

const priya = { id: "usr_priya", name: "Priya" };

function makeImageItem(id: string, x: number, y: number, width: number, height: number, hash: string): Item {
  return {
    id,
    title: id,
    description: "",
    x,
    y,
    width,
    height,
    properties: {},
    currentVersionId: "ver_1",
    versions: [
      {
        id: "ver_1",
        filename: `${id}.png`,
        mimeType: "image/png",
        blobHash: hash,
        size: 100,
        createdAt: "2026-12-08T00:00:00.000Z",
        createdBy: priya,
      },
    ],
    createdAt: "2026-12-08T00:00:00.000Z",
    createdBy: priya,
    updatedAt: "2026-12-08T00:00:00.000Z",
    updatedBy: priya,
  };
}

function makeDocItem(id: string, x: number, y: number, width: number, height: number): Item {
  return {
    id,
    title: id,
    description: "",
    x,
    y,
    width,
    height,
    properties: {},
    currentVersionId: "ver_1",
    versions: [
      {
        id: "ver_1",
        filename: `${id}.md`,
        mimeType: "text/markdown",
        blobHash: "abc123",
        size: 10,
        createdAt: "2026-12-08T00:00:00.000Z",
        createdBy: priya,
      },
    ],
    createdAt: "2026-12-08T00:00:00.000Z",
    createdBy: priya,
    updatedAt: "2026-12-08T00:00:00.000Z",
    updatedBy: priya,
  };
}

describe("buildThumbBlocks", () => {
  it("caps image blobHashes to the 6 largest image tiles while keeping all image blocks", () => {
    const items: Record<string, Item> = {};
    for (let i = 1; i <= 10; i += 1) {
      const size = i * 40;
      items[`img_${i}`] = makeImageItem(`img_${i}`, i * 100, 0, size, size, `hash_${i}`);
    }
    const blocks = buildThumbBlocks({ items, threads: {}, trash: [], agents: {} });
    expect(blocks).toHaveLength(10);
    const withBlob = blocks.filter((b) => b.blobHash !== null).map((b) => b.id).sort();
    expect(withBlob).toEqual(["img_10", "img_5", "img_6", "img_7", "img_8", "img_9"]);
  });

  it("handles 5,000 items without full-array spreads and caps output to 60 blocks", () => {
    const items: Record<string, Item> = {};
    for (let i = 0; i < 5_000; i += 1) {
      items[`itm_${i}`] = makeDocItem(`itm_${i}`, (i % 100) * 50, Math.floor(i / 100) * 50, 40 + (i % 20), 30);
    }
    const canvas: CanvasContents = { items, threads: {}, trash: [], agents: {} };
    const start = performance.now();
    const blocks = buildThumbBlocks(canvas);
    const elapsed = performance.now() - start;
    expect(blocks).toHaveLength(60);
    expect(elapsed).toBeLessThan(200);
  });

  it("includes normalized paper tints and truncates long titles to 40 characters", () => {
    const note = {
      ...makeDocItem("note_1", 0, 0, 240, 160),
      title: "A".repeat(60),
      properties: { paper: "yellow" },
    };
    const plain = {
      ...makeDocItem("plain_1", 300, 0, 240, 160),
      properties: { paper: "not-a-paper" },
    };
    const blocks = buildThumbBlocks({
      items: { note_1: note, plain_1: plain },
      threads: {},
      trash: [],
      agents: {},
    });
    const byId = new Map(blocks.map((b) => [b.id, b]));
    expect(byId.get("note_1")?.paper).toBe("yellow");
    expect(byId.get("note_1")?.title).toHaveLength(40);
    expect(byId.get("plain_1")?.paper).toBeNull();
  });
});

describe("GET /api/projects/:id/thumb", () => {
  let home: string;
  let daemon: Daemon | null = null;

  beforeEach(async () => {
    home = await fs.mkdtemp(path.join(os.tmpdir(), "isocan-thumb-"));
  });

  afterEach(async () => {
    if (daemon) {
      await daemon.close();
      daemon = null;
    }
    await fs.rm(home, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  });

  const baseOf = (d: Daemon): string => {
    const address = d.app.server.address();
    return `http://127.0.0.1:${typeof address === "object" && address ? address.port : 0}`;
  };

  it("serves cold canvas thumbnails without hydrating engine runtimes, refuses strangers, and 404s missing canvases", async () => {
    daemon = await startDaemon({ port: 0, home, birthHome: null, servesWorld: true });
    let base = baseOf(daemon);
    const owner = await mintTestBadge(base);
    await owner.speakAs(priya);
    const canvasId = newCanvasId();
    const created = await fetch(`${base}/api/ops`, {
      method: "POST",
      headers: { "Content-Type": "application/json", ...owner.headers },
      body: JSON.stringify({
        canvasId: null,
        actor: priya,
        op: { type: "project.create", canvasId, title: "Acme Thumb" },
      }),
    });
    expect(created.status).toBe(200);
    const added = await fetch(`${base}/api/ops`, {
      method: "POST",
      headers: { "Content-Type": "application/json", ...owner.headers },
      body: JSON.stringify({
        canvasId,
        actor: priya,
        op: {
          type: "item.add",
          itemId: "itm_card",
          title: "Hero",
          width: 320,
          height: 200,
          placement: { x: 100, y: 120 },
          version: {
            id: "ver_1",
            filename: "hero.md",
            mimeType: "text/markdown",
            blobHash: "deadbeef",
            size: 12,
          },
        },
      }),
    });
    expect(added.status).toBe(200);

    // Revoke the default link grant so strangers are refused at the door.
    const grantsRes = (await (await fetch(`${base}${grantsRoute(canvasId)}`, { headers: owner.headers })).json()) as GrantsResponse;
    const linkGrant = grantsRes.grants.find((g) => g.subject === "link");
    if (linkGrant) {
      const revoked = await fetch(`${base}${grantRoute(canvasId, linkGrant.id)}`, {
        method: "DELETE",
        headers: owner.headers,
      });
      expect(revoked.status).toBe(200);
    }

    // Restart so the canvas starts completely cold (not in engine.canvases).
    await daemon.close();
    daemon = await startDaemon({ port: 0, home, birthHome: null, servesWorld: true });
    base = baseOf(daemon);
    expect(daemon.engine.peekCanvas(canvasId)).toBeNull();

    const stranger = await mintTestBadge(base);
    const denied = await fetch(`${base}${canvasThumbRoute(canvasId)}`, { headers: stranger.headers });
    expect(denied.status).toBe(403);
    expect(daemon.engine.peekCanvas(canvasId)).toBeNull();

    const ok = await fetch(`${base}${canvasThumbRoute(canvasId)}`, { headers: owner.headers });
    expect(ok.status).toBe(200);
    expect(ok.headers.get("cache-control")).toBe("private, no-cache");
    const payload = (await ok.json()) as CanvasThumbResponse;
    expect(payload.lastSeq).toBeGreaterThanOrEqual(2);
    expect(payload.blocks).toHaveLength(1);
    expect(payload.blocks[0]?.id).toBe("itm_card");
    expect(payload.blocks[0]?.title).toBe("Hero");
    // Crucially, serving the thumbnail never hydrated the canvas runtime into memory.
    expect(daemon.engine.peekCanvas(canvasId)).toBeNull();

    // A second cold-canvas request reuses the LRU cache via `tipSeq` without re-reading the snapshot, and honors ETag.
    const etag = ok.headers.get("etag");
    expect(etag).toBe(`W/"thumb-${payload.lastSeq}"`);
    const readSpy = vi.spyOn(daemon.store, "readCanvasSnapshot");
    const repeat = await fetch(`${base}${canvasThumbRoute(canvasId)}`, { headers: owner.headers });
    expect(repeat.status).toBe(200);
    expect(readSpy).not.toHaveBeenCalled();
    const notMod = await fetch(`${base}${canvasThumbRoute(canvasId)}`, {
      headers: { ...owner.headers, "if-none-match": etag! },
    });
    expect(notMod.status).toBe(304);
    expect(readSpy).not.toHaveBeenCalled();

    const missing = await fetch(`${base}${canvasThumbRoute("prj_missing")}`, { headers: owner.headers });
    expect(missing.status).toBe(404);

    const traversal = await fetch(`${base}${canvasThumbRoute("../outside")}`, { headers: owner.headers });
    expect(traversal.status).toBe(404);
    expect(await daemon.store.readCanvasSnapshot("../outside")).toBeNull();
  });
});
