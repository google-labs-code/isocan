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

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { SVG_MAX_USE_EXPANDED_NODES, sanitizeSvg } from "../src/svg-sanitize.ts";
import {
  isAllowedSearchSuggestionImgSrc,
  sanitizeSearchSuggestionsHtml,
  scrubSharedGroupSummaries,
  stripResidualCanvasContextTags,
} from "../src/careful.ts";
import { parseOpenNodeSpecFromString } from "../src/open-node-spec.ts";
import {
  AUTO_HABIT_MIN_SESSIONS,
  COACHING_INTENSITIES,
  MEMORY_FACETS,
  classifyPreferenceTrustTier,
  formatWorkingAgreementPrompt,
  normalizeMemoryFacet,
  shouldSaveImplicitPreference,
} from "../src/context-budget.ts";
import {
  evaluateWhisperMode,
  isNonFatalVoiceRecallStatus,
} from "../src/voice-choreography.ts";
import {
  COMPOSE_TARGETS,
  COMPOSER_CARET_MAX_AGE_MS,
  composeTargetOf,
  hashCaretContext,
  insertTextAtCaret,
  resolveRecentComposeFocus,
} from "../src/compose-caret.ts";
import {
  SOURCE_ORIGINS,
  isSourceOriginPrivate,
  parsePaxPathLinear,
  parsePublicGithubRepoUrl,
  redactSourceForShare,
  stripUntrustedTagsLinear,
} from "../src/source-node.ts";
import {
  GLOBAL_ATLAS_TOKEN_BUDGET,
  buildGlobalAtlas,
  filterActiveRunningCanvases,
} from "../src/home-activity.ts";
import { buildContextGraph, renderContextGraph } from "../src/context-graph.ts";
import {
  CHAT_SPACE_KINDS,
  WORKSPACE_EMBED_CANONICAL_SIZES,
  canSendChatDirect,
  hasRemoteEmailImages,
  planWorkspaceUrlPaste,
  sanitizeChatNodeData,
  sanitizeEmailHtml,
  stripResourceKeyFromUrl,
} from "../../modules/workspace/src/core.ts";
import {
  CLOUDTOP_OFFLINE_GRACE_MS,
  LIVE_VIEW_FAILURE_THRESHOLD,
  LIVE_VIEW_SILENCE_MS,
  STALE_SESSION_CARD_IDLE_MS,
  isStaleSessionCard,
  stepLiveViewStatus,
} from "../../modules/workbench/src/core.ts";
import { MODEL3D_MODES, resolveModel3dMode } from "../../modules/model3d/src/core.ts";
import { checkPrototypeNotProcedural3dMesh } from "../../modules/prototype/src/core.ts";

const repoRoot = fileURLToPath(new URL("../../..", import.meta.url));

describe("Open Stitch Dec 14 sync (OS1 367814eb..9d01e61e)", () => {
  describe("Stage 2 sanitizer & boundary hardening", () => {
    it("rejects wide-subtree SVG <use> cloning bombs past SVG_MAX_USE_EXPANDED_NODES", () => {
      expect(SVG_MAX_USE_EXPANDED_NODES).toBe(200_000);
      const rects = Array.from({ length: 1_500 }, () => `<rect width="1" height="1"/>`).join("");
      const uses = Array.from({ length: 150 }, () => `<use href="#wide"/>`).join("");
      const svg = `<svg><defs><g id="wide">${rects}</g></defs>${uses}</svg>`;
      expect(sanitizeSvg(svg)).toBeNull();
    });

    it("hardens Search suggestions with static geometry SVG G-logo, gstatic img src, and abrupt HTML5 comments", () => {
      expect(isAllowedSearchSuggestionImgSrc("https://www.gstatic.com/images/branding/g.png")).toBe(true);
      expect(isAllowedSearchSuggestionImgSrc("data:image/png;base64,iVBORw0KGgo=")).toBe(true);
      expect(isAllowedSearchSuggestionImgSrc("https://evil.example/pixel.png")).toBe(false);
      expect(isAllowedSearchSuggestionImgSrc("https://www.google.com/pixel.png")).toBe(false);
      expect(isAllowedSearchSuggestionImgSrc("data:image/svg+xml;base64,PHN2Zz4=")).toBe(false);

      const chip = sanitizeSearchSuggestionsHtml(
        `<a href="https://www.google.com/search?q=test"><svg viewBox="0 0 24 24" onclick="alert(1)"><path d="M1 1h10" fill="#4285F4"/><foreignObject><script>alert(1)</script></foreignObject><use href="#x"/></svg><img src="https://evil.example/x.png"/></a><!--><script>alert(2)</script>`,
      );
      expect(chip).toContain("<svg");
      expect(chip).toContain("<path");
      expect(chip).not.toContain("onclick");
      expect(chip).not.toContain("foreignobject");
      expect(chip).not.toContain("<use");
      expect(chip).not.toContain("alert(2)");
      expect(chip).toContain('src=""');
    });

    it("strips nested/smuggled canvas context tags in linear time without quadratic rescan", () => {
      const nested =
        `Hello <os1_<os1_canvas_context>canvas_context>secret</os1_canvas_context> <isocan_canvas_context>leak</isocan_canvas_context> world`;
      const cleaned = stripResidualCanvasContextTags(nested);
      expect(cleaned).not.toContain("os1_canvas_context");
      expect(cleaned).not.toContain("isocan_canvas_context");
      expect(cleaned).not.toContain("leak");
      expect(cleaned).toContain("Hello");
      expect(cleaned).toContain("world");
    });

    it("recursively scrubs shared group summaries without looping on cycles", () => {
      const child: Record<string, unknown> = { id: "g2", title: "Sub", summary: "private note", senderEmail: "a@b.com" };
      const root: Record<string, unknown> = { id: "g1", title: "Top", collapsedSummary: "secret", children: [child] };
      child.parent = root;
      const clean = scrubSharedGroupSummaries(root);
      expect(clean.title).toBe("Top");
      expect("collapsedSummary" in clean).toBe(false);
      const cleanChild = (clean.children as Record<string, unknown>[])[0]!;
      expect(cleanChild.title).toBe("Sub");
      expect("summary" in cleanChild).toBe(false);
      expect("senderEmail" in cleanChild).toBe(false);
    });

    it("gates OpenNodeSpec whole-JSON text parsing behind allowText before JSON.parse", () => {
      const json = JSON.stringify({
        $schema: "openstitch.node.v1",
        nodes: [{ kind: "markdown", title: "Note", content: "hi" }],
      });
      expect(parseOpenNodeSpecFromString(json).ok).toBe(false);
      const allowed = parseOpenNodeSpecFromString(json, { allowText: true });
      expect(allowed.ok).toBe(true);
    });

    it("hardens Gmail abrupt comments, detects remote images, strips DM/group Chat titles, and enforces Chat stage-first send gate", () => {
      const html = `<!--><script>alert(1)</script><p>Hello</p><img src="https://tracker.example/p.gif">`;
      const clean = sanitizeEmailHtml(html);
      expect(clean).not.toContain("script");
      expect(clean).toContain("<p>Hello</p>");
      expect(hasRemoteEmailImages(html)).toBe(true);
      expect(hasRemoteEmailImages(`<p>Local</p><img src="cid:img1">`)).toBe(false);

      expect(CHAT_SPACE_KINDS).toEqual(["space", "dm", "group_chat"]);
      const dm = sanitizeChatNodeData({ spaceId: "AAAA1234", spaceKind: "dm", displayTitle: "Alice & Bob" });
      expect(dm.ok).toBe(true);
      if (dm.ok) {
        expect(dm.data.displayTitle).toBeUndefined();
        expect(dm.data.spaceKind).toBe("dm");
      }
      const badThread = sanitizeChatNodeData({
        spaceId: "AAAA1234",
        displayTitle: "Eng",
        threadName: "spaces/OTHER999/threads/t1",
      });
      expect(badThread.ok).toBe(false);

      expect(canSendChatDirect({ actorKind: "agent", confirmHeader: "true" })).toBe(false);
      expect(canSendChatDirect({ actorKind: "person", confirmHeader: "false" })).toBe(false);
      expect(canSendChatDirect({ actorKind: "person", confirmHeader: "true" })).toBe(true);
    });
  });

  describe("Living Personalization & Live Voice parity (ADRs 0377 & 0378)", () => {
    it("evolves MEMORY_FACETS to the 6-facet Living User Model with legacy normalization", () => {
      expect(MEMORY_FACETS).toHaveLength(6);
      expect(MEMORY_FACETS).toContain("goals_and_active_bets");
      expect(MEMORY_FACETS).toContain("skills_and_growth_edges");
      expect(normalizeMemoryFacet("workflow_and_modality_patterns")).toBe("quality_and_taste_bar");
      expect(normalizeMemoryFacet("collaboration_intuition")).toBe("social_and_communication");
      expect(normalizeMemoryFacet("unknown")).toBeUndefined();
    });

    it("enforces two-tier consent, filters voice chatter, and renders <working_agreement>", () => {
      expect(AUTO_HABIT_MIN_SESSIONS).toBe(3);
      expect(COACHING_INTENSITIES).toEqual(["off", "gentle", "candid"]);
      expect(classifyPreferenceTrustTier({ category: "style_habit", sessionCount: 2 })).toBe("pending_confirmation");
      expect(classifyPreferenceTrustTier({ category: "style_habit", sessionCount: 3 })).toBe("auto_habit");
      expect(classifyPreferenceTrustTier({ category: "goal", sessionCount: 10 })).toBe("pending_confirmation");
      expect(classifyPreferenceTrustTier({ category: "goal", sessionCount: 1, confirmedByUser: true })).toBe("confirmed");

      expect(shouldSaveImplicitPreference("No worries")).toBe(false);
      expect(shouldSaveImplicitPreference("Please use it")).toBe(false);
      expect(shouldSaveImplicitPreference("Always keep status summaries under three bullets")).toBe(true);

      const prompt = formatWorkingAgreementPrompt({
        userRole: "Staff engineer",
        coachingIntensity: "gentle",
        rules: [
          { when: "reviewing a spec", then: "push back on missing failure modes", trustTier: "confirmed" },
          { when: "drafting notes", then: "use bullets", trustTier: "pending_confirmation" },
        ],
      });
      expect(prompt).toContain("<working_agreement>");
      expect(prompt).toContain("push back on missing failure modes");
      expect(prompt).not.toContain("use bullets");
    });

    it("treats 400/403/404 recall responses as non-fatal and enables Private Whisper Mode on shared canvases", () => {
      expect(isNonFatalVoiceRecallStatus(400)).toBe(true);
      expect(isNonFatalVoiceRecallStatus(403)).toBe(true);
      expect(isNonFatalVoiceRecallStatus(404)).toBe(true);
      expect(isNonFatalVoiceRecallStatus(500)).toBe(false);

      expect(evaluateWhisperMode({ liveActive: true, isSharedCanvas: true })).toEqual({
        keepConnected: true,
        whisperMode: true,
        broadcastToCollaborators: false,
        writeCanvasReceipts: false,
      });
      expect(evaluateWhisperMode({ liveActive: true, isSharedCanvas: false }).whisperMode).toBe(false);
    });
  });

  describe("Caret insertion, Workspace smart-paste, & source-node rules (ADRs 0381 & 0382)", () => {
    it("classifies compose targets, splices matching context hashes, and emits IDs-only COMPOSE CURSOR", () => {
      expect(COMPOSE_TARGETS).toEqual(["markdown", "gmail", "chat", "none"]);
      expect(COMPOSER_CARET_MAX_AGE_MS).toBe(120_000);
      expect(composeTargetOf("document")).toBe("markdown");
      expect(composeTargetOf("gmail")).toBe("gmail");
      expect(composeTargetOf("chat")).toBe("chat");
      expect(composeTargetOf("source")).toBe("none");

      const doc = "Hello world";
      const hash = hashCaretContext(doc, 6);
      expect(insertTextAtCaret(doc, "bright ", { offset: 6, contextHash: hash })).toEqual({
        text: "Hello bright world",
        mode: "spliced",
      });
      expect(insertTextAtCaret("Changed text", "append", { offset: 6, contextHash: hash })).toEqual({
        text: "Changed text\nappend",
        mode: "appended",
      });

      const now = 1_700_000_000_000;
      const focus = resolveRecentComposeFocus({
        caret: { itemId: "n1", kind: "document", field: "body", offset: 3, contextHash: hash, recordedAt: now - 5_000 },
        visibleItemIds: new Set(["n1"]),
        itemKindById: new Map([["n1", "document"]]),
        nowMs: now,
      });
      expect(focus).toEqual({ itemId: "n1", kind: "markdown", field: "body" });

      const graph = buildContextGraph(
        {
          project: { id: "c1", title: "Demo", createdAt: "2026-12-14T00:00:00Z", updatedAt: "2026-12-14T00:00:00Z", properties: {} },
          canvas: {
            items: {
              n1: {
                id: "n1",
                title: "Brief",
                x: 0,
                y: 0,
                width: 400,
                height: 300,
                currentVersionId: "v1",
                versions: [{ id: "v1", blobHash: "h1", mimeType: "text/markdown", filename: "brief.md", size: 10, createdAt: "2026-12-14T00:00:00Z", createdBy: { id: "u1", name: "Dion" } }],
                properties: {},
                createdAt: "2026-12-14T00:00:00Z",
                updatedAt: "2026-12-14T00:00:00Z",
                createdBy: { id: "u1", name: "Dion" },
              },
            },
            threads: {},
            trash: [],
          },
        } as unknown as Parameters<typeof buildContextGraph>[0],
        {
          composeCaret: { itemId: "n1", kind: "document", field: "body", offset: 0, contextHash: hash, recordedAt: now - 1_000 },
          nowMs: now,
        },
      );
      expect(renderContextGraph(graph)).toContain("COMPOSE CURSOR: n1 (markdown · body)");
    });

    it("plans Google Workspace smart paste with dedupe focus, plain-text escape, and resourcekey stripping", () => {
      const url = "https://docs.google.com/document/d/1AbCdEfGhIjKlMnOpQrStUvWxYz/edit?resourcekey=0-secret&usp=sharing";
      expect(stripResourceKeyFromUrl(url)).not.toContain("resourcekey");

      const embed = planWorkspaceUrlPaste({ rawText: url });
      expect(embed.action).toBe("embed");
      if (embed.action === "embed") {
        expect(embed.width).toBe(WORKSPACE_EMBED_CANONICAL_SIZES.docs.width);
        expect(embed.pasteAsTextUrl).not.toContain("resourcekey");
      }

      const dedupe = planWorkspaceUrlPaste({
        rawText: url,
        existingItems: [{ id: "it-doc", docId: "1AbCdEfGhIjKlMnOpQrStUvWxYz" }],
      });
      expect(dedupe).toEqual({ action: "focus_existing", itemId: "it-doc", notice: "Already on the canvas" });

      const escaped = planWorkspaceUrlPaste({ rawText: url, plainTextEscape: true });
      expect(escaped.action).toBe("plain_text");
      if (escaped.action === "plain_text") {
        expect(escaped.text).not.toContain("resourcekey");
      }
    });

    it("validates public GitHub sources, excludes private sources on share, and parses PAX headers linearly", () => {
      expect(SOURCE_ORIGINS).toContain("github_public");
      expect(isSourceOriginPrivate("local_repo")).toBe(true);
      expect(isSourceOriginPrivate("github_public")).toBe(false);

      const parsed = parsePublicGithubRepoUrl("https://github.com/google-labs-code/isocan/tree/main");
      expect(parsed).toEqual({
        owner: "google-labs-code",
        repo: "isocan",
        ref: "main",
        canonicalUrl: "https://github.com/google-labs-code/isocan/tree/main",
      });
      expect(parsePublicGithubRepoUrl("https://user:pass@github.com/a/b")).toBeNull();

      expect(redactSourceForShare({ origin: "local_repo", label: "isocan", localPath: "/home/u/code" })).toBeNull();
      const pub = redactSourceForShare({
        origin: "github_public",
        label: "isocan",
        canonicalUrl: "https://github.com/google-labs-code/isocan",
        localPath: "/should/be/dropped",
      });
      expect(pub).toEqual({
        origin: "github_public",
        label: "google-labs-code/isocan",
        owner: "google-labs-code",
        repo: "isocan",
        canonicalUrl: "https://github.com/google-labs-code/isocan",
      });

      expect(parsePaxPathLinear("20 path=src/index.ts\n")).toBe("src/index.ts");
      const stripped = stripUntrustedTagsLinear(
        `ok <repo<repo_blob>_blob>injected</repo_blob> tail`,
        "repo_blob",
      );
      expect(stripped).not.toContain("<repo_blob>");
      expect(stripped).not.toContain("</repo_blob>");
    });
  });

  describe("Global Atlas, workbench liveness, 3D mode routing, & PromptPill R1 guard", () => {
    it("packs Global Atlas within 1,500 tokens ranking active workspace first and filters running canvases", () => {
      expect(GLOBAL_ATLAS_TOKEN_BUDGET).toBe(1_500);
      const atlas = buildGlobalAtlas({
        activeSpaceId: "sp-a",
        activeCanvasId: "c-active",
        canvases: [
          { id: "c-other", title: "Other", spaceId: "sp-b", updatedAt: "2026-12-14T10:00:00Z" },
          { id: "c-shared", title: "Shared", spaceId: "sp-a", updatedAt: "2026-12-14T11:00:00Z", shared: true },
          { id: "c-active", title: "Active", spaceId: "sp-a", updatedAt: "2026-12-14T08:00:00Z", running: true, needsYouCount: 1 },
          { id: "c-sib", title: "Sibling", spaceId: "sp-a", updatedAt: "2026-12-14T09:00:00Z" },
        ],
      });
      expect(atlas.tokensEstimate).toBeLessThanOrEqual(GLOBAL_ATLAS_TOKEN_BUDGET);
      expect(atlas.includedCanvasIds).toEqual(["c-active", "c-sib", "c-other"]);
      expect(atlas.text).toContain("running, needs-you:1");
      expect(filterActiveRunningCanvases([{ id: "a", running: true }, { id: "b", running: false }]).map((c) => c.id)).toEqual(["a"]);
    });

    it("enforces ADR 0383 stale session card exclusion and liveViewPaused state transitions", () => {
      expect(STALE_SESSION_CARD_IDLE_MS).toBe(86_400_000);
      expect(CLOUDTOP_OFFLINE_GRACE_MS).toBe(7_000);
      expect(LIVE_VIEW_FAILURE_THRESHOLD).toBe(2);
      expect(LIVE_VIEW_SILENCE_MS).toBe(20_000);

      const now = Date.parse("2026-12-14T12:00:00Z");
      expect(isStaleSessionCard({ status: "idle", updatedAt: "2026-12-12T00:00:00Z", nowMs: now })).toBe(true);
      expect(isStaleSessionCard({ status: "idle", updatedAt: undefined, nowMs: now })).toBe(true);
      expect(isStaleSessionCard({ status: "running", updatedAt: "2026-12-01T00:00:00Z", nowMs: now })).toBe(false);

      let state = { consecutiveErrors: 0, lastFrameAt: 1_000, liveViewPaused: false };
      state = stepLiveViewStatus(state, { kind: "error", nowMs: 2_000, relayOriginMismatch: true });
      expect(state.liveViewPaused).toBe(false);
      state = stepLiveViewStatus(state, { kind: "error", nowMs: 3_000 });
      expect(state.liveViewPaused).toBe(false);
      state = stepLiveViewStatus(state, { kind: "error", nowMs: 4_000 });
      expect(state.liveViewPaused).toBe(true);
      state = stepLiveViewStatus(state, { kind: "frame", nowMs: 5_000 });
      expect(state.liveViewPaused).toBe(false);
      state = stepLiveViewStatus(state, { kind: "tick", nowMs: 25_000, turnActive: true });
      expect(state.liveViewPaused).toBe(true);
    });

    it("routes model3d modes and rejects standalone procedural 3D GLB requests in prototype", () => {
      expect(MODEL3D_MODES).toEqual(["relief", "diorama", "full"]);
      expect(resolveModel3dMode("relief")).toEqual({ mode: "relief", driver: "make3d" });
      expect(resolveModel3dMode("diorama")).toEqual({ mode: "diorama", driver: "make3d" });
      expect(resolveModel3dMode("full")).toEqual({ mode: "full", driver: "server" });
      expect(resolveModel3dMode(undefined)).toEqual({ mode: "full", driver: "server" });

      expect(checkPrototypeNotProcedural3dMesh("Generate a 3D model GLB of a ceramic mug").ok).toBe(false);
      expect(checkPrototypeNotProcedural3dMesh("Build an interactive Three.js 3D viewer website").ok).toBe(true);
    });

    it("keeps PromptPill free of Cloudtop offline/gcert auth strips (ADR 0383 R1)", () => {
      const promptPillSrc = fs.readFileSync(
        path.join(repoRoot, "packages/web/src/components/shell/PromptPill.tsx"),
        "utf8",
      );
      expect(promptPillSrc).not.toContain("cloudtop-offline-notice");
      expect(promptPillSrc).not.toContain("cloudtop-offline-chip");
      expect(promptPillSrc).not.toContain("cloudtop-gcert-expiring-chip");
      expect(promptPillSrc).not.toContain("shell-auth-pill");
    });
  });
});
