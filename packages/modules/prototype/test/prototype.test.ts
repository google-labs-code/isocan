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
  itemKind,
  newCanvasId,
  type Actor,
  type StoredBadge,
} from "@isocan/core";
import { CREDENTIAL_REF_PROP } from "@isocan/core/keys";
import { modelFor } from "@isocan/core/models";
import { startDaemon, type Daemon } from "../../../server/src/daemon.ts";
import {
  PROTOTYPE_BUILD_ROUTE,
  PROTOTYPE_DEVICE_PRESETS,
  PROTOTYPE_PROPS,
  PROTOTYPE_TOOLBAR_SLOTS,
  buildPrototypeOverflowMenu,
  isExplicitBuildSpec,
  markAsBuildSpecProps,
  prototypeModule,
  resolveImplicitSpecTarget,
  resolveStandalonePrototypeTarget,
  shouldShowVideoBuildPrototype,
  unmarkBuildSpecProps,
  validateSelfContainedHtml,
  type PrototypeBuildResponse,
} from "../src/core.ts";

const cleanup: Array<() => Promise<void>> = [];

afterEach(async () => {
  while (cleanup.length > 0) {
    await cleanup.pop()!();
  }
});

async function mkHome(): Promise<string> {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "isocan-prototype-test-"));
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
      actor: { id: "", name: "Acme Builder" },
      op: { type: "actor.claim", sessionKey: "home:acme-proto", name: "Acme Builder" },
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
      op: { type: "project.create", canvasId, title: "Acme Prototype Canvas" },
    }),
  });
  expect(res.status).toBe(200);
  return canvasId;
}

describe("@isocan/prototype core", () => {
  it("validates self-contained HTML and rejects external untrusted scripts", () => {
    const fenced = validateSelfContainedHtml("```html\n<main><h1>Acme</h1></main>\n```");
    expect(fenced.ok).toBe(true);
    if (fenced.ok) expect(fenced.html).toContain("<!doctype html>");

    const bad = validateSelfContainedHtml('<html><body><script src="https://evil.example/x.js"></script></body></html>');
    expect(bad.ok).toBe(false);

    expect(validateSelfContainedHtml("just plain text without tags").ok).toBe(false);
  });
});

describe("@isocan/prototype server route", () => {
  it("builds quick/standard sandboxed HTML screens with modelFor('chat') and delegates app tier cleanly", async () => {
    const home = await mkHome();
    const FAKE_KEY = "acme-proto-secret-key-42";
    const expectedModel = modelFor("chat").id;
    let fetchCalls = 0;

    const fakeFetch: typeof fetch = async (input) => {
      fetchCalls++;
      expect(String(input)).toContain(`/models/${encodeURIComponent(expectedModel)}:generateContent`);
      return new Response(
        JSON.stringify({
          candidates: [
            {
              content: {
                parts: [
                  {
                    text: "```html\n<!doctype html><html><body><main><h1>Acme Timer</h1><button>Start</button></main></body></html>\n```",
                  },
                ],
              },
            },
          ],
        }),
        { status: 200, headers: { "content-type": "application/json" } },
      );
    };

    const daemon = await boot(home, {
      modules: {
        prototype: { key: () => FAKE_KEY, fetch: fakeFetch },
      },
    });
    const base = daemonBase(daemon);
    const editor = await mintEditor(base);
    const canvasId = await createCanvas(base, editor.badge, editor.actor);

    // 1. quick tier -> builds screen item
    const quickRes = await fetch(`${base}${PROTOTYPE_BUILD_ROUTE}`, {
      method: "POST",
      headers: authHeaders(editor.badge),
      body: JSON.stringify({
        canvasId,
        prompt: "Minimalist Acme Pomodoro timer",
        tier: "quick",
        title: "Acme Timer",
        actor: editor.actor,
      }),
    });
    expect(quickRes.status).toBe(200);
    const quick = (await quickRes.json()) as PrototypeBuildResponse;
    expect(quick.delegated).toBe(false);
    if (quick.delegated) throw new Error("expected built response");
    expect(quick.tier).toBe("quick");
    expect(quick.model).toBe(expectedModel);
    expect(quick.credentialRef).toBe("env:gemini");

    const snap1 = await daemon.engine.getSnapshot(canvasId);
    const item = snap1.canvas.items[quick.itemId]!;
    expect(itemKind(item)).toBe("screen");
    expect(item.properties[PROTOTYPE_PROPS.tier]).toBe("quick");
    expect(item.properties[PROTOTYPE_PROPS.prompt]).toBe("Minimalist Acme Pomodoro timer");
    expect(item.properties[CREDENTIAL_REF_PROP]).toBe("env:gemini");
    expect(prototypeModule.contextPieces?.(snap1.canvas)[0]?.size).toContain("Acme Timer");

    // 2. Rebuild existing item -> stacks version 2
    const rebuildRes = await fetch(`${base}${PROTOTYPE_BUILD_ROUTE}`, {
      method: "POST",
      headers: authHeaders(editor.badge),
      body: JSON.stringify({
        canvasId,
        itemId: quick.itemId,
        prompt: "Minimalist Acme Pomodoro timer with presets",
        tier: "standard",
        actor: editor.actor,
      }),
    });
    expect(rebuildRes.status).toBe(200);
    const snap2 = await daemon.engine.getSnapshot(canvasId);
    expect(snap2.canvas.items[quick.itemId]!.versions).toHaveLength(2);
    expect(snap2.canvas.items[quick.itemId]!.properties[PROTOTYPE_PROPS.tier]).toBe("standard");

    // 3. app tier -> delegates without calling Gemini
    const beforeAppCalls = fetchCalls;
    const appRes = await fetch(`${base}${PROTOTYPE_BUILD_ROUTE}`, {
      method: "POST",
      headers: authHeaders(editor.badge),
      body: JSON.stringify({
        canvasId,
        prompt: "Full-stack Acme CRM app",
        tier: "app",
        actor: editor.actor,
      }),
    });
    expect(appRes.status).toBe(200);
    const app = (await appRes.json()) as PrototypeBuildResponse;
    expect(app).toEqual({
      delegated: true,
      tier: "app",
      route: "/api/m/workbench/start",
      hint: "App-tier prototypes run as a workbench agent session",
    });
    expect(fetchCalls).toBe(beforeAppCalls);
  });

  it("splits HTTP 429 rate limits and runs at most one bounded repair turn on invalid HTML (ADR 0325)", async () => {
    const home = await mkHome();
    let call = 0;
    const fakeFetch: typeof fetch = async () => {
      call++;
      if (call === 1) {
        // First request: 429 rate limit
        return new Response(JSON.stringify({ error: { message: "Quota exceeded" } }), { status: 429 });
      }
      if (call === 2) {
        // Second request, attempt 1: invalid HTML (no tags)
        return new Response(
          JSON.stringify({ candidates: [{ content: { parts: [{ text: "not html at all" }] } }] }),
          { status: 200 },
        );
      }
      // Second request, bounded repair turn: valid HTML
      return new Response(
        JSON.stringify({
          candidates: [{ content: { parts: [{ text: "<!doctype html><html><body><main>Repaired Acme</main></body></html>" }] } }],
        }),
        { status: 200 },
      );
    };

    const daemon = await boot(home, {
      modules: { prototype: { key: () => "acme-key-429", fetch: fakeFetch } },
    });
    const base = daemonBase(daemon);
    const editor = await mintEditor(base);
    const canvasId = await createCanvas(base, editor.badge, editor.actor);

    const rateRes = await fetch(`${base}${PROTOTYPE_BUILD_ROUTE}`, {
      method: "POST",
      headers: authHeaders(editor.badge),
      body: JSON.stringify({ canvasId, prompt: "Acme widget", actor: editor.actor }),
    });
    expect(rateRes.status).toBe(429);
    const rateBody = (await rateRes.json()) as { code: string; failureKind: string; retryable: boolean };
    expect(rateBody.code).toBe("prototype-rate-limited");
    expect(rateBody.failureKind).toBe("rate_limited");
    expect(rateBody.retryable).toBe(true);

    const repairRes = await fetch(`${base}${PROTOTYPE_BUILD_ROUTE}`, {
      method: "POST",
      headers: authHeaders(editor.badge),
      body: JSON.stringify({ canvasId, prompt: "Acme widget", actor: editor.actor }),
    });
    expect(repairRes.status).toBe(200);
    const repairedBody = (await repairRes.json()) as { repaired?: boolean; delegated: false };
    expect(repairedBody.repaired).toBe(true);
    expect(call).toBe(3);
  });

  it("refuses in-place single-file overwrite on multi-file workstation prototypes before spending a model call (ADR 0330 D6)", async () => {
    const { prototypeOverwriteRefusal, validateSiteBundlePath, validateSiteBundleManifest } = await import("../src/core.ts");
    expect(
      prototypeOverwriteRefusal({
        id: "itm_app1",
        title: "Acme App",
        properties: { "prototype.multiFile": "true", "prototype.sourceHost": "acme-host", "prototype.sourcePath": "/tmp/acme\u0007app" },
      }),
    ).toMatchObject({
      code: "prototype-multifile-locked",
      sourceHost: "acme-host",
      sourcePath: "/tmp/acme app",
    });

    expect(validateSiteBundlePath("index.html").ok).toBe(true);
    expect(validateSiteBundlePath("assets/__chunk.js").ok).toBe(true);
    expect(validateSiteBundlePath("__site.json").ok).toBe(false);
    expect(validateSiteBundlePath(".env").ok).toBe(false);
    expect(validateSiteBundlePath("a?b=1.js").ok).toBe(false);
    expect(validateSiteBundlePath("../escape.html").ok).toBe(false);
    expect(validateSiteBundleManifest([{ path: "index.html", size: 120 }, { path: "app.js", size: 200 }]).ok).toBe(true);
    expect(validateSiteBundleManifest([{ path: "app.js", size: 200 }]).ok).toBe(false);
    expect(validateSiteBundleManifest([{ path: "index.html", size: 10 }, { path: "INDEX.HTML", size: 10 }]).ok).toBe(false);
  });

  it("enforces explicit build-spec identity, R5 no-silent-overwrite, and video provenance gate (ADR 0352)", () => {
    const plainDoc = { id: "doc1", title: "App Architecture Notes", properties: {} };
    const heuristicSpec = { id: "doc2", title: "UI Spec", properties: { [PROTOTYPE_PROPS.docKind]: "spec" } };
    const explicitSpec = { id: "doc3", title: "Checkout Spec", properties: markAsBuildSpecProps() };
    const workspaceDoc = {
      id: "gdoc1",
      title: "go/nks",
      properties: { ...markAsBuildSpecProps(), "workspace.url": "https://docs.google.com/document/d/1234567890ab/edit" },
    };

    expect(isExplicitBuildSpec(plainDoc)).toBe(false);
    expect(isExplicitBuildSpec(heuristicSpec)).toBe(false);
    expect(isExplicitBuildSpec(explicitSpec)).toBe(true);
    expect(isExplicitBuildSpec(workspaceDoc)).toBe(false);
    expect(isExplicitBuildSpec({ title: "Checkout Spec", properties: unmarkBuildSpecProps() })).toBe(false);

    const items = { doc1: plainDoc, doc2: heuristicSpec, doc3: explicitSpec, gdoc1: workspaceDoc };
    // Never implicitly overwrites unselected docs or Workspace embeds.
    expect(resolveImplicitSpecTarget({ prompt: "Write a notes doc", items })).toBeNull();
    expect(resolveImplicitSpecTarget({ prompt: "Update notes", selectedItemIds: ["gdoc1"], items })).toBeNull();
    // Selected explicit spec updates in place unless user asks for a new doc.
    expect(resolveImplicitSpecTarget({ prompt: "Refine checkout flow", selectedItemIds: ["doc3"], items })).toBe("doc3");
    expect(resolveImplicitSpecTarget({ prompt: "Create a new doc for checkout", selectedItemIds: ["doc3"], items })).toBeNull();

    // Video Build prototype button gated to non-shared + capture provenance.
    expect(shouldShowVideoBuildPrototype({ properties: {} })).toBe(false);
    expect(shouldShowVideoBuildPrototype({ properties: { "video.omniLiveCapture": "true" } })).toBe(true);
    expect(
      shouldShowVideoBuildPrototype({ properties: { "video.omniLiveCapture": "true" } }, { isSharedCanvas: true }),
    ).toBe(false);
    expect(shouldShowVideoBuildPrototype({ properties: {} }, { hasCaptureProvenanceEdge: true })).toBe(true);
  });

  it("exposes ADR 0365 15-slot toolbar, single Device dropdown presets, and gated Overflow menu", () => {
    expect(PROTOTYPE_TOOLBAR_SLOTS).toHaveLength(15);
    expect(PROTOTYPE_TOOLBAR_SLOTS).toContain("device");
    expect(PROTOTYPE_TOOLBAR_SLOTS).toContain("pin");
    expect(PROTOTYPE_TOOLBAR_SLOTS).toContain("overflow");
    expect(PROTOTYPE_DEVICE_PRESETS.map((p) => `${p.id}:${p.width}x${p.height}`)).toEqual([
      "desktop:1280x800",
      "tablet:820x1180",
      "mobile:390x844",
    ]);

    // Default: experimentalPrototypeLiveControls is off -> omits "Share with controls".
    const defaultOverflow = buildPrototypeOverflowMenu({
      hasTerminal: true,
      hasSourcePath: true,
      hasHtmlSource: true,
      hasLiveControls: true,
      canExpandIntoObjects: true,
    });
    expect(defaultOverflow.map((e) => e.id)).toEqual([
      "show-terminal",
      "copy-source-path",
      "show-html",
      "expand-into-objects",
    ]);

    // With experiment enabled -> includes "Share with controls".
    const expOverflow = buildPrototypeOverflowMenu({
      hasHtmlSource: true,
      hasLiveControls: true,
      experimentalPrototypeLiveControls: true,
    });
    expect(expOverflow.map((e) => e.id)).toEqual(["show-html", "share-with-controls"]);

    // Shared canvas hides local workstation overflow entries.
    const sharedOverflow = buildPrototypeOverflowMenu({
      hasTerminal: true,
      hasSourcePath: true,
      hasHtmlSource: true,
      canExpandIntoObjects: true,
      isSharedCanvas: true,
    });
    expect(sharedOverflow.map((e) => e.id)).toEqual(["show-html"]);

    // Standalone target resolution re-exported cleanly for prototypes.
    expect(
      resolveStandalonePrototypeTarget({
        id: "itm_p1",
        properties: { "prototype.siteId": "site_acme1" },
        versions: [],
        currentVersionId: "",
      }),
    ).toEqual({ kind: "prototype-site", url: "/site/site_acme1" });
  });

  it("enforces workspace confinement and symlink safety in readConfinedHtmlFile (ADR 0367 Wave 3)", async () => {
    const { mkdtempSync, symlinkSync, writeFileSync, rmSync } = await import("node:fs");
    const { tmpdir } = await import("node:os");
    const path = await import("node:path");
    const { readConfinedHtmlFile } = await import("../src/cli.ts");

    const root = mkdtempSync(path.join(tmpdir(), "isocan-proto-root-"));
    const outside = mkdtempSync(path.join(tmpdir(), "isocan-proto-out-"));
    try {
      const okPath = path.join(root, "acme-card.html");
      writeFileSync(okPath, "<!doctype html><html><body><main>Acme</main></body></html>", "utf8");
      const ok = readConfinedHtmlFile("acme-card.html", root);
      expect(ok.ok).toBe(true);
      if (ok.ok) {
        expect(ok.title).toBe("acme card");
        expect(ok.html).toContain("<main>Acme</main>");
      }

      const txtPath = path.join(root, "notes.txt");
      writeFileSync(txtPath, "<html><body>Nope</body></html>", "utf8");
      expect(readConfinedHtmlFile("notes.txt", root).ok).toBe(false);

      const outsideHtml = path.join(outside, "leak.html");
      writeFileSync(outsideHtml, "<html><body>Leak</body></html>", "utf8");
      expect(readConfinedHtmlFile(outsideHtml, root).ok).toBe(false);

      const linkPath = path.join(root, "escape.html");
      symlinkSync(outsideHtml, linkPath);
      expect(readConfinedHtmlFile("escape.html", root).ok).toBe(false);
    } finally {
      rmSync(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
      rmSync(outside, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
    }
  });
});
