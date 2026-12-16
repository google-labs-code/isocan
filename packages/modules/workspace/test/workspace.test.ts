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

import { afterEach, describe, expect, it } from "vitest";
import { promises as fs } from "node:fs";
import type { AddressInfo } from "node:net";
import os from "node:os";
import path from "node:path";
import {
  CLIENT_FEATURES_HEADER,
  CURRENT_CLIENT_FEATURES,
  askTheDoor,
  bearerHeader,
  newCanvasId,
  type Actor,
  type StoredBadge,
} from "@isocan/core";
import { startDaemon, type Daemon } from "../../../server/src/daemon.ts";
import {
  DRIVE_MAX_BYTES,
  WORKSPACE_IMPORT_ROUTE,
  WORKSPACE_PROPS,
  WORKSPACE_SYNC_ROUTE,
  buildWorkspaceEmbedUrls,
  canonicalDriveFileUrl,
  classifyDriveFile,
  formatDriveFailureReason,
  isWorkspaceItemStale,
  parseWorkspaceUrl,
  refreshStaleWorkspaceItems,
  resolveDriveCandidates,
  resolveWorkspaceFocusMode,
  workspaceModule,
  type WorkspaceImportResponse,
  type WorkspaceSyncResponse,
} from "../src/core.ts";
import type { WorkspaceFetchSeam } from "../src/server.ts";

const cleanup: Array<() => Promise<void>> = [];

afterEach(async () => {
  while (cleanup.length > 0) {
    await cleanup.pop()!();
  }
});

async function mkHome(): Promise<string> {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "isocan-workspace-test-"));
  cleanup.push(() => fs.rm(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }));
  return dir;
}

function daemonBase(d: Daemon): string {
  return `http://127.0.0.1:${(d.app.server.address() as AddressInfo).port}`;
}

async function boot(home: string, opts: Parameters<typeof startDaemon>[0] = {}): Promise<Daemon> {
  const d = await startDaemon({
    home,
    port: 0,
    contentPort: "off",
    gcIntervalMs: 0,
    blobCheckIntervalMs: 0,
    ...opts,
  });
  cleanup.push(() => d.close());
  return d;
}

function authHeaders(badge: StoredBadge): Record<string, string> {
  return {
    ...bearerHeader(badge),
    [CLIENT_FEATURES_HEADER]: CURRENT_CLIENT_FEATURES,
    "Content-Type": "application/json",
  };
}

async function mintEditor(base: string): Promise<{ badge: StoredBadge; actor: Actor }> {
  const knocked = await askTheDoor(base);
  if (!("badge" in knocked)) throw new Error(`door refused: ${knocked.refused.error}`);
  const claimRes = await fetch(`${base}/api/ops`, {
    method: "POST",
    headers: authHeaders(knocked.badge),
    body: JSON.stringify({
      canvasId: null,
      actor: { id: "", name: "Acme Writer" },
      op: { type: "actor.claim", sessionKey: "home:acme-ws", name: "Acme Writer" },
    }),
  });
  expect(claimRes.status).toBe(200);
  const claimed = (await claimRes.json()) as { envelope: { actor: Actor } };
  return { badge: knocked.badge, actor: claimed.envelope.actor };
}

async function createCanvas(base: string, badge: StoredBadge, actor: Actor): Promise<string> {
  const canvasId = newCanvasId();
  const res = await fetch(`${base}/api/ops`, {
    method: "POST",
    headers: authHeaders(badge),
    body: JSON.stringify({
      canvasId: null,
      actor,
      op: { type: "project.create", canvasId, title: "Acme Workspace Canvas" },
    }),
  });
  expect(res.status).toBe(200);
  return canvasId;
}

describe("@isocan/workspace core", () => {
  it("parses Google Docs, Sheets, and Slides URLs and rejects non-workspace URLs", () => {
    const doc = parseWorkspaceUrl("https://docs.google.com/document/d/1AcmeDocId123456/edit");
    expect(doc).toMatchObject({ kind: "docs", docId: "1AcmeDocId123456", mimeType: "text/markdown" });

    const sheet = parseWorkspaceUrl("https://docs.google.com/spreadsheets/u/0/d/1AcmeSheetId98765/edit#gid=0");
    expect(sheet).toMatchObject({ kind: "sheets", docId: "1AcmeSheetId98765", mimeType: "text/csv" });

    const slides = parseWorkspaceUrl("https://docs.google.com/presentation/d/1AcmeDeckId54321/edit");
    expect(slides).toMatchObject({ kind: "slides", docId: "1AcmeDeckId54321", mimeType: "text/html" });

    expect(parseWorkspaceUrl("https://example.com/document/d/12345678")).toBeNull();
    expect(parseWorkspaceUrl("javascript:alert(1)")).toBeNull();
  });
});

describe("@isocan/workspace server routes", () => {
  it("imports a Google Doc via workspaceFetch seam and stacks a new version on sync", async () => {
    const home = await mkHome();
    let revision = 1;
    let nowMs = Date.parse("2026-11-21T10:00:00.000Z");

    const workspaceFetch: WorkspaceFetchSeam = async (parsed) => {
      if (revision === 1) {
        return { title: "Acme Q4 Plan", content: `# Acme Q4 Plan (${parsed.docId})\nInitial draft.\n` };
      }
      return { title: "Acme Q4 Plan", content: `# Acme Q4 Plan (${parsed.docId})\nUpdated revision 2.\n` };
    };

    const daemon = await boot(home, {
      modules: {
        workspace: { workspaceFetch, now: () => nowMs },
      },
    });
    const base = daemonBase(daemon);
    const editor = await mintEditor(base);
    const canvasId = await createCanvas(base, editor.badge, editor.actor);

    const url = "https://docs.google.com/document/d/1AcmePlanDoc99999/edit";
    const impRes = await fetch(`${base}${WORKSPACE_IMPORT_ROUTE}`, {
      method: "POST",
      headers: authHeaders(editor.badge),
      body: JSON.stringify({ canvasId, url, actor: editor.actor }),
    });
    expect(impRes.status).toBe(200);
    const imported = (await impRes.json()) as WorkspaceImportResponse;
    expect(imported.kind).toBe("docs");
    expect(imported.docId).toBe("1AcmePlanDoc99999");
    expect(imported.syncedAt).toBe("2026-11-21T10:00:00.000Z");

    const snap1 = await daemon.engine.getSnapshot(canvasId);
    const item1 = snap1.canvas.items[imported.itemId]!;
    expect(item1.versions).toHaveLength(1);
    expect(item1.properties[WORKSPACE_PROPS.kind]).toBe("docs");
    expect(item1.properties[WORKSPACE_PROPS.docId]).toBe("1AcmePlanDoc99999");
    expect(item1.properties[WORKSPACE_PROPS.url]).toBe(url);
    expect(workspaceModule.contextPieces?.(snap1.canvas)[0]?.size).toContain("Acme Q4 Plan");

    // Advance revision and sync -> stacks version 2 via item.addVersion
    revision = 2;
    nowMs = Date.parse("2026-11-21T11:30:00.000Z");

    const syncRes = await fetch(`${base}${WORKSPACE_SYNC_ROUTE}`, {
      method: "POST",
      headers: authHeaders(editor.badge),
      body: JSON.stringify({ canvasId, itemId: imported.itemId, actor: editor.actor }),
    });
    expect(syncRes.status).toBe(200);
    const synced = (await syncRes.json()) as WorkspaceSyncResponse;
    expect(synced.versionId).not.toBe(imported.versionId);
    expect(synced.syncedAt).toBe("2026-11-21T11:30:00.000Z");

    const snap2 = await daemon.engine.getSnapshot(canvasId);
    const item2 = snap2.canvas.items[imported.itemId]!;
    expect(item2.versions).toHaveLength(2);
    expect(item2.currentVersionId).toBe(synced.versionId);
    expect(item2.properties[WORKSPACE_PROPS.syncedAt]).toBe("2026-11-21T11:30:00.000Z");
  });
});

describe("@isocan/workspace F1 fullscreen, shared privacy gate & Drive ambiguity", () => {
  it("builds strict HTTPS embed/present/open URLs and rejects http or userinfo", () => {
    const slides = buildWorkspaceEmbedUrls(
      "https://docs.google.com/presentation/d/1234567890ab/edit?resourcekey=rk_1#slide=id.g123",
    );
    expect(slides).toEqual({
      kind: "slides",
      docId: "1234567890ab",
      liveEditUrl: "https://docs.google.com/presentation/d/1234567890ab/edit?resourcekey=rk_1&embedded=true&rm=minimal#slide=id.g123",
      presentUrl: "https://docs.google.com/presentation/d/1234567890ab/embed?resourcekey=rk_1#slide=id.g123",
      openUrl: "https://docs.google.com/presentation/d/1234567890ab/edit?resourcekey=rk_1#slide=id.g123",
    });

    const drive = buildWorkspaceEmbedUrls("https://drive.google.com/file/d/abcdef123456/view");
    expect(drive?.liveEditUrl).toBe("https://drive.google.com/file/d/abcdef123456/preview");
    expect(drive?.presentUrl).toBeNull();

    expect(parseWorkspaceUrl("http://docs.google.com/document/d/1234567890ab/edit")).toBeNull();
    expect(parseWorkspaceUrl("https://u:p@docs.google.com/document/d/1234567890ab/edit")).toBeNull();
  });

  it("forces snapshot mode on shared canvases and defaults to live on personal canvases", () => {
    const url = "https://docs.google.com/document/d/1234567890ab/edit";
    expect(resolveWorkspaceFocusMode({ isSharedCanvas: true, workspaceUrl: url, requestedMode: "live" })).toBe(
      "snapshot",
    );
    expect(resolveWorkspaceFocusMode({ isSharedCanvas: false, workspaceUrl: url })).toBe("live");
    expect(resolveWorkspaceFocusMode({ isSharedCanvas: false, workspaceUrl: url, requestedMode: "snapshot" })).toBe(
      "snapshot",
    );
  });

  it("ranks Drive candidates in linear time and reports ambiguity when multiple match", () => {
    const res = resolveDriveCandidates("Q4 roadmap", [
      {
        id: "a",
        title: "Q4 Roadmap Draft",
        kind: "docs",
        url: "https://docs.google.com/document/d/aaaaaaaaaaaa/edit",
        modifiedTime: "2026-12-01T00:00:00Z",
        thumbnailUrl: "https://lh3.googleusercontent.com/thumbA",
      },
      {
        id: "b",
        title: "Q4 Roadmap Final",
        kind: "docs",
        url: "https://docs.google.com/document/d/bbbbbbbbbbbb/edit",
        modifiedTime: "2026-12-04T00:00:00Z",
        thumbnailUrl: "https://evil.example.com/pixel.png",
      },
    ]);
    expect(res.status).toBe("ambiguous");
    expect(res.candidates.map((c) => c.id)).toEqual(["b", "a"]);
    expect(res.candidates[0]?.thumbnailUrl).toBeUndefined();
    expect(res.candidates[1]?.thumbnailUrl).toBe("https://lh3.googleusercontent.com/thumbA");
  });

  it("classifies Drive Picker files, normalizes aliases, enforces 200 MB & shared owner-only media rules (ADR 0364)", () => {
    const doc = classifyDriveFile({
      id: "1AbCdEfGhIjKlMnOp",
      name: "Acme Spec",
      mimeType: "application/vnd.google-apps.document",
      isSharedCanvas: true,
      isCanvasOwner: false,
    });
    expect(doc).toEqual({
      ok: true,
      mode: "workspace",
      kind: "docs",
      mimeType: "application/vnd.google-apps.document",
      canonicalUrl: "https://docs.google.com/document/d/1AbCdEfGhIjKlMnOp/edit",
    });

    // Drive alias normalization + octet-stream extension fallback (.glb / .md).
    expect(
      classifyDriveFile({ id: "2AbCdEfGhIjKlMnOp", name: "photo.jpg", mimeType: "image/pjpeg", sizeBytes: 1024 }),
    ).toMatchObject({ ok: true, mode: "binary-upload", mimeType: "image/jpeg" });

    expect(
      classifyDriveFile({
        id: "3AbCdEfGhIjKlMnOp",
        name: "scene.glb",
        mimeType: "application/octet-stream",
        sizeBytes: 2048,
      }),
    ).toMatchObject({ ok: true, mode: "binary-upload", mimeType: "model/gltf-binary" });

    expect(
      classifyDriveFile({
        id: "4AbCdEfGhIjKlMnOp",
        name: "notes.md",
        mimeType: "application/octet-stream",
        isSharedCanvas: true,
        isCanvasOwner: false,
      }),
    ).toMatchObject({ ok: true, mode: "inline-text", mimeType: "text/markdown" });

    // Non-owner editor picking binary media on shared canvas fails fast before download.
    expect(
      classifyDriveFile({
        id: "5AbCdEfGhIjKlMnOp",
        name: "hero.png",
        mimeType: "image/png",
        sizeBytes: 1024,
        isSharedCanvas: true,
        isCanvasOwner: false,
      }),
    ).toEqual({
      ok: false,
      code: "shared-owner-only",
      reason: formatDriveFailureReason("shared-owner-only"),
    });

    // Exceeds 200 MB cap.
    expect(
      classifyDriveFile({
        id: "6AbCdEfGhIjKlMnOp",
        name: "huge.mp4",
        mimeType: "video/mp4",
        sizeBytes: DRIVE_MAX_BYTES + 1,
      }),
    ).toEqual({
      ok: false,
      code: "over-limit",
      reason: "Over 200 MB",
    });

    // Unsupported octet-stream extension.
    expect(
      classifyDriveFile({
        id: "7AbCdEfGhIjKlMnOp",
        name: "archive.zip",
        mimeType: "application/octet-stream",
      }),
    ).toEqual({
      ok: false,
      code: "unsupported-type",
      reason: "This file type isn't supported",
    });

    expect(canonicalDriveFileUrl("1AbCdEfGhIjKlMnOp")).toBe(
      "https://drive.google.com/file/d/1AbCdEfGhIjKlMnOp/view",
    );
    expect(canonicalDriveFileUrl("short")).toBeNull();
    expect(formatDriveFailureReason("downloads-disabled")).toBe("The owner turned off downloads");
  });

  it("refreshes only stale Workspace items before agent turns (ADR 0364 D11)", async () => {
    const freshItem = {
      id: "itm_fresh",
      properties: {
        [WORKSPACE_PROPS.url]: "https://docs.google.com/document/d/111111111111/edit",
        [WORKSPACE_PROPS.docId]: "111111111111",
        [WORKSPACE_PROPS.syncedAt]: "2026-12-10T10:00:00Z",
      },
    };
    const staleItem = {
      id: "itm_stale",
      properties: {
        [WORKSPACE_PROPS.url]: "https://docs.google.com/document/d/222222222222/edit",
        [WORKSPACE_PROPS.docId]: "222222222222",
        [WORKSPACE_PROPS.syncedAt]: "2026-12-09T10:00:00Z",
      },
    };
    expect(isWorkspaceItemStale(freshItem, "2026-12-10T09:00:00Z")).toBe(false);
    expect(isWorkspaceItemStale(staleItem, "2026-12-10T12:00:00Z")).toBe(true);

    const refreshed: string[] = [];
    const res = await refreshStaleWorkspaceItems([freshItem, staleItem], {
      async getModifiedTime(docId) {
        return docId === "111111111111" ? "2026-12-10T09:00:00Z" : "2026-12-10T12:00:00Z";
      },
      async refreshItem(itemId) {
        refreshed.push(itemId);
      },
    });
    expect(res.refreshedIds).toEqual(["itm_stale"]);
    expect(res.skippedIds).toEqual(["itm_fresh"]);
    expect(res.errors).toEqual([]);
    expect(refreshed).toEqual(["itm_stale"]);
  });
});
