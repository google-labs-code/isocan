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
  ASSET_ATTACHMENT_CSP,
  SEARCH_SUGGESTIONS_CSP,
  SEARCH_SUGGESTIONS_SANDBOX,
  UNSHAREABLE_ITEM_KINDS,
  attachmentAssetHeaders,
  canAttachChatSearchGrounding,
  classifyWorkspaceReadonlyCommand,
  isAttachmentAssetMime,
  parsePflagTokens,
  sanitizeSearchSuggestionsHtml,
} from "@isocan/core/careful";
import {
  MODELS,
  RETIRED_MODEL_ALIASES,
  VERTEX_IMAGE_LOCATIONS_BY_MODEL,
  vertexImageLocations,
} from "@isocan/core/models";
import { buildContextGraph, renderContextGraph } from "@isocan/core/context-graph";
import {
  SVG_ALLOWED_ELEMENTS,
  SVG_MAX_BYTES,
  sanitizeSvg,
  sanitizeSvgBytes,
  sanitizeSvgCss,
} from "@isocan/core/svg-sanitize";
import {
  IMAGE_DATA_OPS,
  IMAGE_OPS,
  IMAGE_OP_PLACEMENT,
  IMAGE_PNG_OPS,
  MAX_PARTS_PER_EDIT,
  buildImageGenerationConfig,
  checkInfographicNumberFidelity,
  formatImageDataSourcesLine,
  isImageDataOp,
  isImageOp,
  isNb3Model,
  placementForImageOp,
  validateInfographicDataBrief,
} from "../../modules/image/src/core.ts";
import {
  CHAT_ALLOWED_DATA_KEYS,
  DRIVE_IMAGE_RECALL_CANDIDATE_CAP,
  DRIVE_IMAGE_RECALL_TOP_K,
  GMAIL_USER_CONFIRM_SEND_HEADER,
  buildDriveImageSearchQuery,
  canSendGmailDirect,
  parseGmailUrl,
  parseGoogleChatUrl,
  rankDriveImageCandidates,
  sanitizeChatNodeData,
  sanitizeEmailHtml,
  sanitizeMimeHeader,
  stripForbiddenChatProps,
  trimGmailReferences,
} from "../../modules/workspace/src/core.ts";
import {
  MAKE3D_DEADLINE_MS,
  MAKE3D_MAX_CONCURRENT_BUILDS,
  MODEL3D_MAX_INPUTS,
  buildReliefGlb,
  decodeDepthRainbowPixel,
  decodeNormalMapPixel,
  parseGlbHeader,
} from "../../modules/model3d/src/core.ts";
import { resolvePrototypeAdherenceMode } from "../../modules/prototype/src/core.ts";
import { createDefaultModelAdapter } from "../../house-agent/src/runner.ts";
import type { CanvasState } from "../src/model.ts";

describe("OS1 Dec 11 sync — SVG allowlist sanitizer & attachment headers (ADR 0371)", () => {
  it("keeps vector shapes, text, gradients, and base64 raster images while dropping script/foreignObject/<a>/on*", () => {
    const dirty = [
      '<?xml version="1.0"?>',
      '<!DOCTYPE svg [<!ENTITY xxe "boom">]>',
      '<svg viewBox="0 0 100 100" onload="alert(1)">',
      '  <script>alert(1)</script>',
      '  <foreignObject><body xmlns="http://www.w3.org/1999/xhtml"><script>alert(2)</script></body></foreignObject>',
      '  <a href="javascript:alert(3)"><rect width="10" height="10"/></a>',
      '  <defs><linearGradient id="g1"><stop offset="0%" stop-color="#fff"/></linearGradient></defs>',
      '  <rect x="0" y="0" width="50" height="50" fill="url(#g1)" onclick="evil()"/>',
      '  <image href="data:image/png;base64,iVBORw0KGgo=" width="10" height="10"/>',
      '  <image href="https://evil.example/track.png" width="10" height="10"/>',
      '  <image href="data:image/svg+xml;base64,PHN2Zz48L3N2Zz4=" width="10" height="10"/>',
      '  <text x="5" y="20">Acme</text>',
      "</svg>",
    ].join("\n");

    const clean = sanitizeSvg(dirty);
    expect(clean).not.toBeNull();
    expect(clean).toContain("<svg ");
    expect(clean).toContain('viewBox="0 0 100 100"');
    expect(clean).toContain("<linearGradient ");
    expect(clean).toContain('fill="url(#g1)"');
    expect(clean).toContain('href="data:image/png;base64,iVBORw0KGgo="');
    expect(clean).toContain(">Acme</text>");
    expect(clean).not.toContain("<script");
    expect(clean).not.toContain("foreignObject");
    expect(clean).not.toContain("onload");
    expect(clean).not.toContain("onclick");
    expect(clean).not.toContain("javascript:");
    expect(clean).not.toContain("evil.example");
    expect(clean).not.toContain("image/svg+xml");
    expect(SVG_ALLOWED_ELEMENTS.has("svg")).toBe(true);
    expect(SVG_MAX_BYTES).toBe(24 * 1024 * 1024);
  });

  it("defeats CSS token rejoin, split <style> comments/CDATA, and linear-time adversarial inputs", () => {
    // Rejoin attempt: deleting -moz-binding could rejoin into url(...)
    expect(sanitizeSvgCss("fill: u-moz-bindingrl(https://evil.example/x)")).toBe("");
    expect(sanitizeSvgCss("fill: ur/*x*/l(https://evil.example/x)")).toBe("fill: none");
    expect(sanitizeSvgCss("fill: ur@import x;l(https://evil.example/x)")).toBe("fill: none");
    expect(sanitizeSvgCss("@import url(https://evil.example/a.css); .a { fill: red; }")).toBe(" .a { fill: red; }");
    expect(sanitizeSvgCss("@font-face { font-family: x; src: url(https://evil.example/f.woff); } .a { fill: #000; }")).toBe(
      " .a { fill: #000; }",
    );

    const splitStyle = '<svg><style>body{background:ur<!--x-->l(https://evil.example/p)}</style></svg>';
    const clean = sanitizeSvg(splitStyle);
    expect(clean).not.toBeNull();
    expect(clean).not.toContain("evil.example");

    // Adversarial linear-time budget: repeated DOCTYPE and unclosed url(
    const hostile = `${"<!DOCTYPE svg>".repeat(5_000)}<svg><style>${"url(".repeat(5_000)}</style></svg>`;
    const t0 = performance.now();
    const res = sanitizeSvg(hostile);
    expect(res).not.toBeNull();
    expect(performance.now() - t0).toBeLessThan(1_000);

    const bytes = sanitizeSvgBytes(new TextEncoder().encode('<svg><circle r="5"/></svg>'));
    expect(bytes).not.toBeNull();
    expect(new TextDecoder().decode(bytes!)).toContain("<circle");
  });

  it("builds attachment headers and sandbox CSP strictly for SVG/XML assets", () => {
    expect(isAttachmentAssetMime("image/svg+xml")).toBe(true);
    expect(isAttachmentAssetMime("application/xhtml+xml; charset=utf-8")).toBe(true);
    expect(isAttachmentAssetMime("image/png")).toBe(false);
    expect(isAttachmentAssetMime("text/html")).toBe(false);

    const svgHeaders = attachmentAssetHeaders("image/svg+xml", "abc123");
    expect(svgHeaders).toEqual({
      "content-security-policy": ASSET_ATTACHMENT_CSP,
      "x-content-type-options": "nosniff",
      "content-disposition": 'attachment; filename="abc123.svg"',
    });
    expect(attachmentAssetHeaders("image/png", "abc123")).toBeNull();
  });
});

describe("OS1 Dec 11 sync — Nano Banana 3 manifest, op placement, & infographics (ADR 0371)", () => {
  it("defaults MODELS.image to NB3 with global-only Vertex routing and updated retired aliases", () => {
    expect(MODELS.image.id).toBe("gemini-nano-banana-3");
    expect(MODELS.image.fallbacks).toEqual(["gemini-3.1-flash-image", "gemini-3-pro-image"]);
    expect(RETIRED_MODEL_ALIASES["gemini-2.5-flash-image"]).toBe("gemini-nano-banana-3");
    expect(VERTEX_IMAGE_LOCATIONS_BY_MODEL["gemini-nano-banana-3"]).toEqual(["global"]);
    expect(vertexImageLocations("gemini-nano-banana-3")).toEqual(["global"]);
    expect(vertexImageLocations("gemini-3-pro-image")).toEqual(["global", "us-central1"]);
  });

  it("classifies every ImageOp as new/version/stack and enforces NB3 request guardrails", () => {
    for (const op of IMAGE_OPS) {
      expect(isImageOp(op)).toBe(true);
      expect(["new", "version", "stack"]).toContain(IMAGE_OP_PLACEMENT[op]);
    }
    expect(placementForImageOp("reframe", true)).toBe("version");
    expect(placementForImageOp("layers", true)).toBe("stack");
    expect(placementForImageOp(undefined, true)).toBe("version");
    expect(placementForImageOp(undefined, false)).toBe("new");
    expect(isImageDataOp("depth")).toBe(true);
    expect(isImageDataOp("restyle")).toBe(false);
    expect(IMAGE_DATA_OPS).toContain("svg");
    expect(IMAGE_PNG_OPS).toContain("cut_out");
    expect(MAX_PARTS_PER_EDIT).toBe(5);
    expect(isNb3Model("gemini-nano-banana-3")).toBe(true);

    // NB3 drops sampling/maxOutputTokens and enforces PNG on transparent/map ops
    const nb3Cfg = buildImageGenerationConfig({
      model: "gemini-nano-banana-3",
      op: "cut_out",
      background: "transparent",
      sampling: { temperature: 0.7, topP: 0.9, maxOutputTokens: 1024 },
    });
    expect(nb3Cfg.ok).toBe(true);
    if (nb3Cfg.ok) {
      expect(nb3Cfg.generationConfig).not.toHaveProperty("temperature");
      expect(nb3Cfg.generationConfig).not.toHaveProperty("topP");
      expect(nb3Cfg.generationConfig).not.toHaveProperty("maxOutputTokens");
      expect((nb3Cfg.generationConfig.imageConfig as any).imageOutputOptions).toEqual({ mimeType: "image/png" });
    }

    // Transparent + JPEG is rejected
    const bad = buildImageGenerationConfig({
      model: "gemini-nano-banana-3",
      background: "transparent",
      mimeType: "image/jpeg",
    });
    expect(bad.ok).toBe(false);

    // SVG & upscale map to uppercase Vertex tasks and infographics default to 2K
    const svgCfg = buildImageGenerationConfig({ model: "gemini-nano-banana-3", op: "svg" });
    expect(svgCfg.ok && (svgCfg.generationConfig.imageConfig as any).task).toBe("SVG_LAYERING");
    const infoCfg = buildImageGenerationConfig({ model: "gemini-nano-banana-3", hasDataBrief: true });
    expect(infoCfg.ok && (infoCfg.generationConfig.imageConfig as any).imageSize).toBe("2K");
  });

  it("validates infographic data briefs, checks numeric read-back fidelity, and renders one graph line", () => {
    const parsed = validateInfographicDataBrief({
      title: "Acme Q4 Growth",
      figures: ["Revenue $4.2M", "Retention 94%"],
      sources: ["Q4 Sheet", "Board Deck"],
      chartType: "bar",
    });
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;

    const summary = formatImageDataSourcesLine(parsed.brief);
    expect(summary).toContain("Acme Q4 Growth");
    expect(summary).toContain("Q4 Sheet");

    expect(checkInfographicNumberFidelity(parsed.brief, "Revenue reached $4.2M with 94% retention")).toEqual({
      ok: true,
      missing: [],
    });
    expect(checkInfographicNumberFidelity(parsed.brief, "Revenue reached $4.2M with 81% retention")).toEqual({
      ok: false,
      missing: ["94%"],
    });

    const snapshot: Pick<CanvasState, "canvas" | "project"> = {
      project: {
        id: "prj_acme",
        title: "Acme Canvas",
        description: "",
        properties: {},
        createdAt: "2026-12-11T00:00:00Z",
        updatedAt: "2026-12-11T00:00:00Z",
        createdBy: { id: "usr_a", name: "Alice" },
        updatedBy: { id: "usr_a", name: "Alice" },
      },
      canvas: {
        items: {
          itm_inf: {
            id: "itm_inf",
            title: "Acme Growth Chart",
            description: "",
            x: 0,
            y: 0,
            width: 800,
            height: 600,
            currentVersionId: "ver_1",
            versions: [
              {
                id: "ver_1",
                blobHash: "a".repeat(64),
                mimeType: "image/png",
                filename: "chart.png",
                size: 100,
                createdAt: "2026-12-11T00:00:00Z",
                createdBy: { id: "usr_a", name: "Alice" },
              },
            ],
            properties: {
              kind: "image",
              "image.dataSources": summary,
            },
            createdAt: "2026-12-11T00:00:00Z",
            updatedAt: "2026-12-11T00:00:00Z",
            createdBy: { id: "usr_a", name: "Alice" },
            updatedBy: { id: "usr_a", name: "Alice" },
          },
        },
        threads: {},
        trash: [],
      },
    };
    const graph = buildContextGraph(snapshot);
    const rendered = renderContextGraph(graph);
    expect(rendered).toContain(`[data: ${summary}]`);
  });
});

describe("OS1 Dec 11 sync — Grounding, Suggestions CSP, & Careful Mode pflag vetting (ADR 0371 & Rel 0381)", () => {
  it("permits chat google_search on Gemini 3.8+/4 outside Careful Mode and blocks it inside Careful Mode", async () => {
    expect(canAttachChatSearchGrounding({ modelId: "gemini-4-neon", enabled: true })).toBe(true);
    expect(canAttachChatSearchGrounding({ modelId: "gemini-3.8-flash", enabled: true })).toBe(true);
    expect(canAttachChatSearchGrounding({ modelId: "gemini-4-neon", enabled: true, carefulMode: true })).toBe(false);
    expect(canAttachChatSearchGrounding({ modelId: "gemini-4-neon", enabled: false })).toBe(false);
    expect(canAttachChatSearchGrounding({ modelId: "gemini-nano-banana-3", enabled: true })).toBe(false);

    // Verify HouseModelAdapter wires google_search ONLY outside Careful Mode
    const seenBodies: Array<Record<string, unknown>> = [];
    const origFetch = globalThis.fetch;
    globalThis.fetch = (async (_url: unknown, init?: RequestInit) => {
      seenBodies.push(JSON.parse(String(init?.body ?? "{}")) as Record<string, unknown>);
      return new Response(
        JSON.stringify({ candidates: [{ content: { parts: [{ text: JSON.stringify({ reply: "ok" }) }] } }] }),
        { status: 200, headers: { "content-type": "application/json" } },
      );
    }) as typeof fetch;

    try {
      const adapter = createDefaultModelAdapter({ GEMINI_API_KEY: "test-key" });
      const emptyGraph = buildContextGraph({
        project: {
          id: "prj_1",
          title: "Test",
          description: "",
          properties: {},
          createdAt: "2026-12-11T00:00:00Z",
          updatedAt: "2026-12-11T00:00:00Z",
          createdBy: { id: "usr_a", name: "Alice" },
          updatedBy: { id: "usr_a", name: "Alice" },
        },
        canvas: { items: {}, threads: {}, trash: [] },
      });
      await adapter.generate({
        prompt: "hi",
        graph: emptyGraph,
        model: { role: "chat", id: "gemini-4-neon", provider: "gemini", fallbacks: [], implemented: true, source: "default" },
        searchGrounding: true,
        carefulMode: false,
      });
      await adapter.generate({
        prompt: "hi",
        graph: emptyGraph,
        model: { role: "chat", id: "gemini-4-neon", provider: "gemini", fallbacks: [], implemented: true, source: "default" },
        searchGrounding: true,
        carefulMode: true,
      });
      expect(seenBodies[0]).toHaveProperty("tools", [{ google_search: {} }]);
      expect(seenBodies[1]).not.toHaveProperty("tools");
    } finally {
      globalThis.fetch = origFetch;
    }
  });

  it("pins Search suggestions CSP to gstatic and strips active HTML", () => {
    expect(SEARCH_SUGGESTIONS_SANDBOX).toBe("allow-popups allow-popups-to-escape-sandbox");
    expect(SEARCH_SUGGESTIONS_CSP).toContain("https://www.gstatic.com");
    expect(SEARCH_SUGGESTIONS_CSP).not.toMatch(/img-src[^;]*\bhttps:(?:\s|;|$)/);
    const cleaned = sanitizeSearchSuggestionsHtml(
      '<div onclick="x()"><script>evil()</script><a href="https://google.com/search?q=1">Go</a><a href="javascript:alert(1)">Bad</a></div>',
    );
    expect(cleaned).not.toContain("<script");
    expect(cleaned).not.toContain("onclick");
    expect(cleaned).not.toContain("javascript:");
    expect(cleaned).toContain('href="https://google.com/search?q=1"');
  });

  it("parses pflag short clusters and vets read-only Workspace CLIs + mfs search under Careful Mode", () => {
    const parsed = parsePflagTokens(["-ho/tmp/out.md", "--limit=10"], [
      { long: "--help", short: "h", takesValue: false },
      { long: "--output", short: "o", takesValue: true },
      { long: "--limit", short: "n", takesValue: true },
    ]);
    expect(parsed.ok).toBe(true);
    if (parsed.ok) {
      expect(parsed.lastValues["--help"]).toBe(true);
      expect(parsed.lastValues["--output"]).toBe("/tmp/out.md");
      expect(parsed.lastValues["--limit"]).toBe("10");
    }

    // Malformed single-dash long flag fails parsing -> routes to approval
    expect(
      classifyWorkspaceReadonlyCommand("gmail search -mark-read"),
    ).toBe("approve");
    expect(
      classifyWorkspaceReadonlyCommand("gdrive list --limit 20 --sort-by-date"),
    ).toBe("allow");
    expect(
      classifyWorkspaceReadonlyCommand("mfs search 'canvas architecture' --limit 5"),
    ).toBe("allow");
    expect(
      classifyWorkspaceReadonlyCommand("mfs write foo"),
    ).toBe("approve");
    // Attached short-cluster output path to protected target is hard blocked
    expect(
      classifyWorkspaceReadonlyCommand("gdrive export -o/etc/passwd", { workspaceDir: "/work/repo" }),
    ).toBe("block");
    expect(
      classifyWorkspaceReadonlyCommand("gdrive export -o=.env.local", { workspaceDir: "/work/repo" }),
    ).toBe("block");
    expect(
      classifyWorkspaceReadonlyCommand("gdrive export -o/tmp/doc.md", { workspaceDir: "/work/repo" }),
    ).toBe("allow");
    // Last-value-wins on required flag values
    expect(
      classifyWorkspaceReadonlyCommand("gmail get --content-format TEXT --content-format MIXED", {
        requiredFlagValues: { "--content-format": "TEXT" },
      }),
    ).toBe("approve");
    expect(
      classifyWorkspaceReadonlyCommand("gmail get --content-format TEXT", {
        requiredFlagValues: { "--content-format": "TEXT" },
      }),
    ).toBe("allow");
    // Denied side-effect & bypass flags always route to approval
    expect(classifyWorkspaceReadonlyCommand("gmail search --mark-read")).toBe("approve");
    expect(classifyWorkspaceReadonlyCommand("gdrive list --ignore-sharing-checks")).toBe("approve");
    expect(classifyWorkspaceReadonlyCommand("gmail list --target_user other@example.com")).toBe("approve");
  });
});

describe("OS1 Dec 11 sync — Zero-cache Chat, private Gmail, & Drive image recall (ADRs 0370 & 0371)", () => {
  it("marks gmail and admin unshareable and enforces zero-cache Chat node contracts", () => {
    expect(UNSHAREABLE_ITEM_KINDS.has("gmail")).toBe(true);
    expect(UNSHAREABLE_ITEM_KINDS.has("admin")).toBe(true);
    expect(CHAT_ALLOWED_DATA_KEYS.has("spaceId")).toBe(true);

    expect(
      sanitizeChatNodeData({
        spaceId: "AAAABBBB1234",
        threadName: "spaces/AAAABBBB1234/threads/thr_1",
        displayTitle: "Acme Launch Room",
      }),
    ).toEqual({
      ok: true,
      data: {
        spaceId: "AAAABBBB1234",
        threadName: "spaces/AAAABBBB1234/threads/thr_1",
        displayTitle: "Acme Launch Room",
      },
    });
    expect(
      sanitizeChatNodeData({
        spaceId: "AAAABBBB1234",
        displayTitle: "Room",
        messages: [{ text: "secret" }],
      }).ok,
    ).toBe(false);

    expect(
      stripForbiddenChatProps({
        kind: "chat",
        "chat.spaceId": "AAAABBBB1234",
        "chat.messages": "secret",
        "chat.senderEmail": "a@example.com",
      }),
    ).toEqual({
      kind: "chat",
      "chat.spaceId": "AAAABBBB1234",
    });

    expect(parseGoogleChatUrl("https://chat.google.com/room/AAAA1234/thr_99")).toEqual({
      spaceId: "AAAA1234",
      threadId: "thr_99",
      canonicalUrl: "https://chat.google.com/room/AAAA1234/thr_99",
    });
  });

  it("sanitizes Gmail headers/HTML in linear time and restricts direct send to confirmed humans", () => {
    expect(GMAIL_USER_CONFIRM_SEND_HEADER).toBe("x-isocan-user-confirm-send");
    expect(sanitizeMimeHeader("Acme Release Digest")).toBe("Acme Release Digest");
    expect(sanitizeMimeHeader("Subject\r\nBcc: evil@example.com")).toBeNull();
    expect(sanitizeMimeHeader("Subject\nX-Injected: 1")).toBeNull();

    const manyRefs = Array.from({ length: 25 }, (_, i) => `<msg-${i}@example.com>`).join(" ");
    const trimmedRefs = trimGmailReferences(manyRefs);
    expect(trimmedRefs.split(" ").length).toBe(20);
    expect(trimmedRefs).toContain("<msg-24@example.com>");
    expect(trimmedRefs).not.toContain("<msg-0@example.com>");

    const cleanHtml = sanitizeEmailHtml(
      '<p onclick="evil()">Hi <a href="https://example.com">link</a><a href="javascript:alert(1)">bad</a></p><script>x()</script>',
    );
    expect(cleanHtml).not.toContain("<script");
    expect(cleanHtml).not.toContain("onclick");
    expect(cleanHtml).not.toContain("javascript:");
    expect(cleanHtml).toContain('href="https://example.com"');

    expect(parseGmailUrl("https://mail.google.com/mail/u/0/#inbox/FMfcgzQXK123456")).toEqual({
      threadId: "FMfcgzQXK123456",
      canonicalUrl: "https://mail.google.com/mail/u/0/#all/FMfcgzQXK123456",
    });

    expect(canSendGmailDirect({ actorKind: "agent", confirmHeader: "true" })).toBe(false);
    expect(canSendGmailDirect({ actorKind: "person", confirmHeader: "false" })).toBe(false);
    expect(canSendGmailDirect({ actorKind: "person", confirmHeader: "true" })).toBe(true);
  });

  it("builds bounded Drive image recall queries and returns top 4 owned-copy candidates", () => {
    expect(DRIVE_IMAGE_RECALL_CANDIDATE_CAP).toBe(50);
    expect(DRIVE_IMAGE_RECALL_TOP_K).toBe(4);
    const q = buildDriveImageSearchQuery({
      keywords: ["Acme's hero", "mockup"],
      afterIso: "2026-12-01T00:00:00Z",
    });
    expect(q).toContain("mimeType contains 'image/'");
    expect(q).toContain("Acme\\'s hero");
    expect(q).toContain("modifiedTime >= '2026-12-01T00:00:00.000Z'");

    const candidates = Array.from({ length: 60 }, (_, i) => ({
      id: `drv_${i}`,
      name: `img-${i}.png`,
      mimeType: "image/png",
    }));
    const ranked = rankDriveImageCandidates(candidates, { drv_7: 0.98, drv_3: 0.91, drv_55: 1.0 });
    expect(ranked).toHaveLength(4);
    // Candidate 55 is past the 50-item cap so drv_7 wins
    expect(ranked[0]).toMatchObject({ id: "drv_7", score: 0.98, placementPolicy: "owned-copy" });
    expect(ranked[1]).toMatchObject({ id: "drv_3", score: 0.91, placementPolicy: "owned-copy" });
  });
});

describe("OS1 Dec 11 sync — Model3D Relief GLB writer & Prototype frame-first adherence (ADR 0371)", () => {
  it("decodes NB3 depth/normal maps and writes a self-contained GLB validated by parseGlbHeader", () => {
    expect(MODEL3D_MAX_INPUTS).toBe(6);
    expect(MAKE3D_DEADLINE_MS).toBe(120_000);
    expect(MAKE3D_MAX_CONCURRENT_BUILDS).toBe(2);

    expect(decodeDepthRainbowPixel(0, 0, 0)).toBeCloseTo(0, 3);
    expect(decodeDepthRainbowPixel(255, 255, 255)).toBeCloseTo(1, 3);
    const mid = decodeDepthRainbowPixel(0, 255, 255);
    expect(mid).toBeGreaterThan(0.4);
    expect(mid).toBeLessThan(0.6);

    const up = decodeNormalMapPixel(127.5, 127.5, 255);
    expect(up.nz).toBeCloseTo(1, 2);

    const pngStub = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
    const glb = buildReliefGlb({
      width: 4,
      height: 3,
      heights: [0, 0.2, 0.5, 0.2, 0.1, 0.8, 1.0, 0.4, 0, 0.3, 0.2, 0],
      pngTexture: pngStub,
    });
    const parsed = parseGlbHeader(glb);
    expect(parsed.valid).toBe(true);
    expect(parsed.meshCount).toBe(1);
    expect(parsed.nodeCount).toBe(1);
    expect(parsed.hasExternalRefs).toBe(false);
    expect(() => buildReliefGlb({ width: Number.NaN, height: 3, heights: [0, 0, 0, 0, 0, 0] })).toThrow(
      /dimensions must be between/,
    );
    expect(() => buildReliefGlb({ width: 3, height: Number.POSITIVE_INFINITY, heights: [0, 0, 0, 0, 0, 0] })).toThrow(
      /dimensions must be between/,
    );
    // Accessor min/max match quantized Float32Array positions (prevents glTF 2.0 ACCESSOR_MAX_MISMATCH).
    const f32Glb = buildReliefGlb({
      width: 2,
      height: 2,
      heights: [0, 0.2, 0.3, 1],
      depthScale: 0.3,
    });
    const view = new DataView(f32Glb.buffer, f32Glb.byteOffset, f32Glb.byteLength);
    const jsonLen = view.getUint32(12, true);
    const gltf = JSON.parse(new TextDecoder().decode(f32Glb.subarray(20, 20 + jsonLen))) as {
      accessors: Array<{ min?: number[]; max?: number[] }>;
    };
    const posAccessor = gltf.accessors[0]!;
    expect(posAccessor.min).toEqual([Math.fround(-0.5), Math.fround(-0.5), Math.fround(0)]);
    expect(posAccessor.max).toEqual([Math.fround(0.5), Math.fround(0.5), Math.fround(0.3)]);
    expect(posAccessor.max?.[2]).not.toBe(0.3);
  });

  it("infers faithful prototype adherence from frame-first image input notes", () => {
    expect(resolvePrototypeAdherenceMode([])).toBe("standard");
    expect(resolvePrototypeAdherenceMode([{ kind: "image", note: "inspiration only" }])).toBe("standard");
    expect(resolvePrototypeAdherenceMode([{ kind: "image", note: "Please match this screen closely" }])).toBe(
      "faithful",
    );
    expect(resolvePrototypeAdherenceMode([{ kind: "document", note: "match this screen" }])).toBe("standard");
  });
});
