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
import type { Actor, CanvasState, Item } from "../src/index.ts";
import {
  MEDIA_ASPECT_RATIOS,
  parsePromptMediaAspect,
  resolveInheritedMediaAspect,
  shouldPreserveFittedMediaBox,
  singleSourceMediaAspect,
  sizeForMediaAspect,
} from "../src/sizing.ts";
import {
  FIGMA_DEFAULT_SIZE,
  FIGMA_EMBED_ALLOW,
  FIGMA_EMBED_SANDBOX,
  FIGMA_FILE_TYPES,
  FIGMA_MAX_LIVE_EMBEDS,
  FIGMA_MIN_LIVE_ZOOM,
  buildFigmaEmbedUrl,
  countFigmaSnapshots,
  detectPastedFigmaUrl,
  formatFigmaSnapshotNotice,
  normalizeFigmaNodeId,
  parseFigmaEmbedMessage,
  parseFigmaUrl,
  resolveStandalonePrototypeTarget,
} from "../src/careful.ts";
import {
  createFollowWorkState,
  pauseFollowWork,
  resumeFollowFromPromptSubmit,
} from "../src/safe-viewport.ts";
import {
  MAX_DISTANT_UNSELECTED_NODES,
  buildContextGraph,
  createContextTurnDeduplicator,
  renderContextGraph,
} from "../src/context-graph.ts";

const actor: Actor = { id: "usr_acme_ada", name: "Ada" };

function makeItem(
  id: string,
  title: string,
  opts: { x?: number; y?: number; width?: number; height?: number; properties?: Record<string, string>; containerId?: string } = {},
): Item {
  return {
    id,
    title,
    description: "",
    x: opts.x ?? 0,
    y: opts.y ?? 0,
    width: opts.width ?? 320,
    height: opts.height ?? 200,
    ...(opts.containerId ? { containerId: opts.containerId } : {}),
    currentVersionId: `ver_${id}`,
    versions: [
      {
        id: `ver_${id}`,
        blobHash: `hash_${id}`,
        mimeType: "text/markdown",
        filename: `${id}.md`,
        size: 16,
        createdAt: "2026-12-10T10:00:00.000Z",
        createdBy: actor,
      },
    ],
    properties: opts.properties ?? {},
    reactions: {},
    createdAt: "2026-12-10T10:00:00.000Z",
    createdBy: actor,
    updatedAt: "2026-12-10T10:00:00.000Z",
    updatedBy: actor,
  };
}

describe("OpenStitch Dec 10 Wave 2 — Media aspect inheritance & fitted-box guard (ADR 0367)", () => {
  it("resolves aspect with strict arg > prompt > single visual source > default precedence", () => {
    expect(MEDIA_ASPECT_RATIOS).toContain("21:9");
    expect(parsePromptMediaAspect("Cinematic portrait poster for mobile")).toBe("9:16");
    expect(parsePromptMediaAspect("Hero banner in 21:9 format")).toBe("21:9");
    expect(parsePromptMediaAspect("Plain ceramic mug")).toBeNull();

    // Arg wins over prompt and source
    expect(
      resolveInheritedMediaAspect({
        aspectRatio: "4:3",
        prompt: "vertical 9:16 photo",
        sources: [{ id: "itm_1", kind: "image", width: 1280, height: 720 }],
      }),
    ).toEqual({ aspectRatio: "4:3", source: "arg" });

    // Prompt wins over source
    expect(
      resolveInheritedMediaAspect({
        prompt: "Make a widescreen variant",
        sources: [{ id: "itm_1", kind: "image", width: 500, height: 900 }],
      }),
    ).toEqual({ aspectRatio: "16:9", source: "prompt" });

    // Single unique visual source wins (ignoring non-visual docs and duplicate ids)
    expect(
      resolveInheritedMediaAspect({
        prompt: "Restyle in pastel",
        sources: [
          { id: "itm_doc", kind: "document", width: 640, height: 800 },
          { id: "itm_img", kind: "image", naturalWidth: 1920, naturalHeight: 1080 },
          { id: "itm_img", kind: "image", naturalWidth: 1920, naturalHeight: 1080 },
        ],
      }),
    ).toEqual({ aspectRatio: "16:9", source: "source" });

    // 2+ distinct visual sources fall back to default
    expect(
      resolveInheritedMediaAspect({
        prompt: "Blend these two",
        sources: [
          { id: "itm_a", kind: "image", width: 1280, height: 720 },
          { id: "itm_b", kind: "image", width: 720, height: 1280 },
        ],
        defaultAspect: "1:1",
      }),
    ).toEqual({ aspectRatio: "1:1", source: "default" });

    // Drawings evaluate live box ahead of stale natural metadata
    expect(
      singleSourceMediaAspect([
        { id: "itm_draw", kind: "drawing", width: 900, height: 500, naturalWidth: 400, naturalHeight: 800 },
      ]),
    ).toBe("16:9");

    // Unmatched extra raw URL refuses single-source inheritance
    expect(
      singleSourceMediaAspect(
        [{ id: "itm_a", kind: "image", width: 1280, height: 720 }],
        { hasUnmatchedExtraSourceUrl: true },
      ),
    ).toBeNull();
  });

  it("keeps area-sized placeholders within 2% of nominal aspect ratios and guards fitted boxes", () => {
    for (const [label, expected] of [
      ["4:3", 4 / 3],
      ["3:4", 3 / 4],
      ["21:9", 21 / 9],
      ["9:16", 9 / 16],
      ["16:9", 16 / 9],
    ] as const) {
      const box = sizeForMediaAspect("image", label);
      const actual = box.width / box.height;
      expect(Math.abs(actual - expected) / expected).toBeLessThan(0.02);
    }

    // Stale 640x640 background patch must not clobber a 16:9 nativeFit box on the same version
    expect(
      shouldPreserveFittedMediaBox(
        { width: 1280, height: 720, versionId: "v1", nativeFit: true },
        { width: 640, height: 640, versionId: "v1" },
      ),
    ).toBe(true);
    // Proportional resize, version change, or explicit userResized are allowed
    expect(
      shouldPreserveFittedMediaBox(
        { width: 1280, height: 720, versionId: "v1", nativeFit: true },
        { width: 640, height: 360, versionId: "v1" },
      ),
    ).toBe(false);
    expect(
      shouldPreserveFittedMediaBox(
        { width: 1280, height: 720, versionId: "v1", nativeFit: true },
        { width: 640, height: 640, versionId: "v2" },
      ),
    ).toBe(false);
    expect(
      shouldPreserveFittedMediaBox(
        { width: 1280, height: 720, versionId: "v1", nativeFit: true },
        { width: 640, height: 640, versionId: "v1", userResized: true },
      ),
    ).toBe(false);
  });
});

describe("OpenStitch Dec 10 Wave 2 — Live-embed-first Figma URL & sandbox safety (ADR 0368)", () => {
  it("enforces strict HTTPS Figma URL parsing, node-id normalization, and embed URL building", () => {
    expect(FIGMA_FILE_TYPES).toEqual(["design", "board", "slides", "proto"]);
    expect(FIGMA_MIN_LIVE_ZOOM).toBe(0.45);
    expect(FIGMA_MAX_LIVE_EMBEDS).toBe(3);
    expect(FIGMA_DEFAULT_SIZE).toEqual({ width: 960, height: 540 });
    expect(FIGMA_EMBED_ALLOW).toBe("fullscreen");
    expect(FIGMA_EMBED_SANDBOX).not.toContain("allow-modals");
    expect(FIGMA_EMBED_SANDBOX).not.toContain("allow-top-navigation");

    expect(normalizeFigmaNodeId("2710:1792")).toBe("2710-1792");
    expect(normalizeFigmaNodeId("2710-1792")).toBe("2710-1792");
    expect(normalizeFigmaNodeId("2710%3A1792")).toBeNull();
    expect(normalizeFigmaNodeId("")).toBeNull();

    const parsed = parseFigmaUrl(
      "https://www.figma.com/file/AbCdEfGhIj12345/Acme-Design?node-id=12:34&t=secret&mode=dev#hash",
    );
    expect(parsed).toEqual({
      fileType: "design",
      fileKey: "AbCdEfGhIj12345",
      nodeId: "12-34",
      slug: "Acme-Design",
      canonicalUrl: "https://www.figma.com/design/AbCdEfGhIj12345?node-id=12-34",
    });

    const embed = buildFigmaEmbedUrl(parsed!, { theme: "dark" });
    expect(embed).toBe(
      "https://embed.figma.com/design/AbCdEfGhIj12345?embed-host=isocan&footer=false&page-selector=false&node-id=12-34&theme=dark",
    );

    // Rejects non-HTTPS, userinfo, ports, duplicate node-id, traversal, and non-Figma hosts
    expect(parseFigmaUrl("http://www.figma.com/design/AbCdEfGhIj12345")).toBeNull();
    expect(parseFigmaUrl("https://user@www.figma.com/design/AbCdEfGhIj12345")).toBeNull();
    expect(parseFigmaUrl("https://www.figma.com:8443/design/AbCdEfGhIj12345")).toBeNull();
    expect(parseFigmaUrl("https://www.figma.com/design/AbCdEfGhIj12345?node-id=1-2&node-id=3-4")).toBeNull();
    expect(parseFigmaUrl("https://www.figma.com/design/AbCdEfGhIj12345/%2e%2e/x")).toBeNull();
    expect(parseFigmaUrl("https://evil.example/design/AbCdEfGhIj12345")).toBeNull();

    // Clipboard paste detection
    expect(detectPastedFigmaUrl("https://figma.com/board/BoardKey123456/Flow")?.fileType).toBe("board");
    expect(
      detectPastedFigmaUrl("", '<a href="https://www.figma.com/slides/SlideKey123456?node-id=1:2&amp;t=abc">Deck</a>')
        ?.nodeId,
    ).toBe("1-2");
    // Single-pass entity decoding: do not double-unescape `&amp;quot;` into `"`.
    expect(
      detectPastedFigmaUrl("", '<a href="https://www.figma.com/slides/SlideKey123456/Deck&amp;quot;A">Deck</a>')?.slug,
    ).toBe("Deck&quot;A");
    expect(
      detectPastedFigmaUrl(
        "",
        '<a href="https://figma.com/design/AbCdEfGhIj12345">1</a><a href="https://figma.com/design/ZyXwVuTsRq98765">2</a>',
      ),
    ).toBeNull();
    expect(
      detectPastedFigmaUrl("", '<div><a href="https://figma.com/design/AbCdEfGhIj12345">1</a></div>'),
    ).toBeNull();
  });

  it("gates Figma postMessage events, snapshot Share notices, and standalone tab targets", () => {
    const win = {};
    expect(parseFigmaEmbedMessage({ origin: "https://www.figma.com", data: "INITIAL_LOAD", source: win }, win)).toBe(
      "INITIAL_LOAD",
    );
    expect(
      parseFigmaEmbedMessage({ origin: "https://embed.figma.com", data: "LOGIN_SCREEN_SHOWN", source: win }, win),
    ).toBe("LOGIN_SCREEN_SHOWN");
    expect(parseFigmaEmbedMessage({ origin: "https://evil.example", data: "INITIAL_LOAD", source: win }, win)).toBeNull();
    expect(parseFigmaEmbedMessage({ origin: "https://www.figma.com", data: "INITIAL_LOAD", source: {} }, win)).toBeNull();

    const items = {
      a: makeItem("a", "Figma Frame", {
        properties: {
          kind: "figma",
          "figma.url": "https://www.figma.com/design/AbCdEfGhIj12345?node-id=1:2",
          "figma.snapshotUrl": "/api/blobs/snap1.png",
        },
      }),
      b: makeItem("b", "Blob-only Figma", {
        properties: {
          kind: "figma",
          "figma.url": "https://www.figma.com/design/AbCdEfGhIj12345",
          "figma.snapshotUrl": "blob:https://isocan.io/temp",
        },
      }),
    };
    expect(countFigmaSnapshots(items)).toBe(1);
    expect(formatFigmaSnapshotNotice(1)).toBe("This canvas contains 1 Figma snapshot");
    expect(formatFigmaSnapshotNotice(3)).toBe("This canvas contains 3 Figma snapshots");
    expect(formatFigmaSnapshotNotice(0)).toBeNull();

    expect(resolveStandalonePrototypeTarget(items.a, { isSharedCanvas: true })).toEqual({
      kind: "live-embed",
      url: "https://www.figma.com/design/AbCdEfGhIj12345?node-id=1-2",
    });
  });
});

describe("OpenStitch Dec 10 Wave 2 — Follow-work submit resume & focused/deduped context (ADR 0367)", () => {
  it("clears typing-only Follow-the-work pauses on prompt submit without overriding pan or selection pauses", () => {
    const idle = createFollowWorkState();
    const typingPaused = pauseFollowWork(idle, 1_000, 8_000, "typing");
    expect(typingPaused.pauseReason).toBe("typing");
    const resumed = resumeFollowFromPromptSubmit(typingPaused);
    expect(resumed.pausedUntil).toBeNull();
    expect(resumed.pauseReason).toBeNull();

    // Pan pause is NOT cleared by prompt submit, and typing while pan-paused does not downgrade pan
    const panPaused = pauseFollowWork(idle, 1_000, 8_000, "pan");
    const typingWhilePanned = pauseFollowWork(panPaused, 2_000, 8_000, "typing");
    expect(typingWhilePanned.pauseReason).toBe("pan");
    const stillPanned = resumeFollowFromPromptSubmit(typingWhilePanned);
    expect(stillPanned.pausedUntil).toBe(10_000);
    expect(stillPanned.pauseReason).toBe("pan");
  });

  it("focuses context graph on selection + 1-hop neighbors and caps distant items at 60", () => {
    const items: Record<string, Item> = {};
    items["itm_sel"] = makeItem("itm_sel", "Selected Card", {
      properties: { agentDescription: "Selected hero card." },
    });
    items["itm_hop"] = makeItem("itm_hop", "Derived Card", {
      properties: { "derived-from": "itm_sel", agentDescription: "One-hop neighbor." },
    });
    for (let i = 0; i < MAX_DISTANT_UNSELECTED_NODES + 5; i++) {
      items[`itm_d_${i}`] = makeItem(`itm_d_${i}`, `Distant ${i}`, { x: i * 400 });
    }
    const snap: Pick<CanvasState, "project" | "canvas"> = {
      project: {
        id: "prj_acme",
        title: "Acme Board",
        description: "",
        properties: {},
        createdAt: "2026-12-10T10:00:00.000Z",
        updatedAt: "2026-12-10T10:00:00.000Z",
        createdBy: actor,
        updatedBy: actor,
      },
      canvas: { items, threads: {}, agents: {} } as CanvasState["canvas"],
    };

    const graph = buildContextGraph(snap, { selection: ["itm_sel"], mode: "full" });
    const rendered = renderContextGraph(graph);
    expect(rendered).toContain("Selected hero card.");
    expect(rendered).toContain("One-hop neighbor.");
    expect(rendered).toContain("## Distant Items (compact)");
    expect(rendered).toContain("(+5 more distant items)");
  });

  it("deduplicates unchanged context blocks across consecutive turns only after commit", () => {
    const dedup = createContextTurnDeduplicator(2);
    const first = dedup.prepare("sess_1", "prj_acme", "CONTEXT A");
    expect(first.omitted).toBe(false);

    // Uncommitted turn does NOT deduplicate a retry
    const retryBeforeCommit = dedup.prepare("sess_1", "prj_acme", "CONTEXT A");
    expect(retryBeforeCommit.omitted).toBe(false);

    // After commit, identical context is omitted; changed context is sent again
    dedup.commit("sess_1", "prj_acme", first.digest);
    const second = dedup.prepare("sess_1", "prj_acme", "CONTEXT A");
    expect(second.omitted).toBe(true);
    expect(second.text).toContain(first.digest);

    const changed = dedup.prepare("sess_1", "prj_acme", "CONTEXT B");
    expect(changed.omitted).toBe(false);
    expect(changed.text).toBe("CONTEXT B");
  });
});
