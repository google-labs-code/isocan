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
import type { Canvas, CanvasContents, Item } from "../src/model.ts";
import { buildContextGraph, renderContextGraph } from "../src/context-graph.ts";
import {
  DEFAULT_SHARE_SCOPE,
  OUTPUT_ROLES,
  SEMANTIC_ZOOM_COOLDOWN_MS,
  createSemanticZoomDetentState,
  filterOutputOnlyCanvas,
  normalizeOutputRole,
  planOutputRoleUpdate,
  readOutputRole,
  resolveCanvasOutputs,
  stepSemanticZoomDetent,
} from "../src/output-mode.ts";
import {
  AUTONOMY_CONFIRM_ACTIONS,
  CHIEF_TRIGGER_KINDS,
  GLOBAL_TASK_ROUTES,
  MAX_PREPARED_CANVASES,
  canAddPreparedCanvas,
  evaluateChiefAutonomyAction,
  isWithinQuietHours,
  resolveDeliverableLink,
  selectPreparedShelfCanvases,
  shouldSendImmediatePing,
} from "../src/home-activity.ts";
import {
  ONBOARDING_DEFAULT_CANVASES,
  ONBOARDING_DISCOVERY_MAX_DAYS,
  ONBOARDING_MAX_CANVASES,
  clampOnboardingDiscoveryDays,
  clearWorkingProfile,
  expireWorkingProfileEntry,
  planOnboardingStarterCanvases,
  seedWorkingProfileFromOnboarding,
} from "../src/context-budget.ts";
import { sanitizeSvg } from "../src/svg-sanitize.ts";
import { isAllowedSearchSuggestionHref, sanitizeSearchSuggestionsHtml } from "../src/careful.ts";
import { evaluateVoiceBellControl } from "../src/voice-choreography.ts";
import {
  EMAIL_PREVIEW_DEFAULT_CSP,
  EMAIL_PREVIEW_REMOTE_IMAGES_CSP,
  wrapEmailPreviewHtml,
} from "../../modules/workspace/src/core.ts";
import { IMAGE_MAX_INPUT_BYTES } from "../../modules/image/src/core.ts";

const TEST_ACTOR = { id: "u1", name: "Dion" } as const;

function makeItem(
  id: string,
  title: string,
  mimeType = "text/markdown",
  props: Record<string, string> = {},
  createdAt = "2026-12-12T10:00:00Z",
): Item {
  return {
    id,
    title,
    description: "",
    x: 0,
    y: 0,
    width: 480,
    height: 360,
    createdAt,
    createdBy: TEST_ACTOR,
    updatedAt: createdAt,
    updatedBy: TEST_ACTOR,
    currentVersionId: "ver_1",
    versions: [
      {
        id: "ver_1",
        blobHash: `hash_${id}`,
        mimeType,
        filename: `${id}.bin`,
        size: 100,
        createdAt,
        createdBy: TEST_ACTOR,
      },
    ],
    properties: props,
  };
}

function makeCanvas(items: Item[]): CanvasContents {
  const map: Record<string, Item> = {};
  for (const item of items) map[item.id] = item;
  return { items: map, threads: {}, trash: [] };
}

describe("OS1 Dec 12 sync — Output Mode, outputRole, share scope, & semantic zoom detent (ADR 0374)", () => {
  it("normalizes output roles and moves primary atomically onto the new item", () => {
    expect(OUTPUT_ROLES).toEqual(["primary", "deliverable", "work"]);
    expect(DEFAULT_SHARE_SCOPE).toBe("outputs_only");
    expect(normalizeOutputRole(" Primary ")).toBe("primary");
    expect(normalizeOutputRole("bogus")).toBeNull();

    const a = makeItem("itm_a", "Old Primary", "text/html", { outputRole: "primary" });
    const b = makeItem("itm_b", "New Primary", "text/html");
    const plan = planOutputRoleUpdate(makeCanvas([a, b]), "itm_b", "primary");

    expect(plan.demotedIds).toEqual(["itm_a"]);
    expect(plan.note).toBe('Primary output moved to "New Primary"');
    expect(plan.ops).toHaveLength(2);
    expect(plan.ops[0]).toMatchObject({ type: "item.update", itemId: "itm_a", patch: { properties: { outputRole: "deliverable" } } });
    expect(plan.ops[1]).toMatchObject({ type: "item.update", itemId: "itm_b", patch: { properties: { outputRole: "primary" } } });

    const clearPlan = planOutputRoleUpdate(makeCanvas([a]), "itm_a", null);
    expect(clearPlan.ops[0]).toMatchObject({ type: "item.update", itemId: "itm_a", patch: { removeProperties: ["outputRole"] } });
  });

  it("resolves explicit primary/deliverables vs cycle-safe provenance sink inference and excludes private/work items", () => {
    const research = makeItem("itm_r", "Research Notes", "text/markdown");
    const proto = makeItem("itm_p", "Final App", "text/html", { "derived-from": "itm_r" });
    const gmail = makeItem("itm_g", "Inbox Thread", "text/markdown", { kind: "gmail" });
    const trace = makeItem("itm_t", "Trace", "text/plain", { role: "agent-trace" });
    const work = makeItem("itm_w", "Scratchpad", "text/markdown", { outputRole: "work" });

    // Untagged canvas -> infers sink `itm_p` as single output while excluding gmail/trace/work.
    const inferred = resolveCanvasOutputs(makeCanvas([research, proto, gmail, trace, work]));
    expect(inferred.inferred).toBe(true);
    expect(inferred.mode).toBe("single");
    expect(inferred.primary?.id).toBe("itm_p");
    expect(inferred.excludedIds).toEqual(["itm_g", "itm_t", "itm_w"]);

    // Cycle-safe fallback: mutual edges never return empty or loop.
    const c1 = makeItem("itm_c1", "Doc A", "text/markdown", { "derived-from": "itm_c2" });
    const c2 = makeItem("itm_c2", "App B", "text/html", { "derived-from": "itm_c1" });
    const cyclic = resolveCanvasOutputs(makeCanvas([c1, c2]));
    expect(cyclic.mode).toBe("grid");
    expect(cyclic.deliverables.map((i) => i.id)).toEqual(["itm_c2", "itm_c1"]); // screen ranks ahead of document

    // Explicit tags override inference.
    const explicit = resolveCanvasOutputs(
      makeCanvas([
        makeItem("itm_1", "Hero", "text/html", { outputRole: "primary" }),
        makeItem("itm_2", "Brief", "text/markdown", { outputRole: "deliverable" }),
        makeItem("itm_3", "Tampered Gmail", "text/markdown", { kind: "gmail", outputRole: "deliverable" }),
      ]),
    );
    expect(explicit.inferred).toBe(false);
    expect(explicit.mode).toBe("single");
    expect(explicit.primary?.id).toBe("itm_1");
    expect(explicit.deliverables.map((i) => i.id)).toEqual(["itm_2"]);
  });

  it("fail-closed filters outputs_only shares, stripping work/private items, internal props, and dangling edges", () => {
    const work = makeItem("itm_w", "Draft", "text/markdown", { outputRole: "work" });
    const gmail = makeItem("itm_g", "Private Mail", "text/markdown", { kind: "gmail", outputRole: "deliverable" });
    const primary = makeItem("itm_p", "Final Deck", "text/html", {
      outputRole: "primary",
      "derived-from": "itm_w,itm_d",
      agentDescription: "internal agent summary",
      "job.status": "done",
      prompt: "secret user prompt",
      titleSource: "user",
    });
    const secondary = makeItem("itm_d", "Poster", "image/png", { outputRole: "deliverable" });

    const filtered = filterOutputOnlyCanvas(makeCanvas([work, gmail, primary, secondary]));
    expect(filtered.retainedIds).toEqual(["itm_d", "itm_p"]);
    expect(filtered.omittedIds).toEqual(["itm_g", "itm_w"]);
    expect(filtered.canvas.items.itm_w).toBeUndefined();
    expect(filtered.canvas.items.itm_g).toBeUndefined();
    expect(filtered.canvas.items.itm_p?.properties).toEqual({
      outputRole: "primary",
      "derived-from": "itm_d",
      titleSource: "user",
    });
    expect(readOutputRole(filtered.canvas.items.itm_p!)).toBe("primary");
  });

  it("runs inverted semantic zoom detent without hijacking normal zoom or Output Mode scroll", () => {
    let state = createSemanticZoomDetentState();
    // Normal zoom-out well above fitAllZoom is never intercepted.
    const above = stepSemanticZoomDetent(state, {
      view: "work",
      currentZoom: 0.9,
      fitAllZoom: 0.4,
      deltaOut: 0.6,
      isZoomGesture: true,
      nowMs: 1000,
    });
    expect(above.intercepted).toBe(false);
    expect(above.transitionTo).toBeNull();

    // At fitAllZoom, zooming out past cue then commit transitions to Output.
    const cue = stepSemanticZoomDetent(above.state, {
      view: "work",
      currentZoom: 0.4,
      fitAllZoom: 0.4,
      deltaOut: 0.5,
      isZoomGesture: true,
      nowMs: 1100,
    });
    expect(cue.intercepted).toBe(true);
    expect(cue.showCue).toBe(true);
    expect(cue.transitionTo).toBeNull();

    const commit = stepSemanticZoomDetent(cue.state, {
      view: "work",
      currentZoom: 0.4,
      fitAllZoom: 0.4,
      deltaOut: 0.6,
      isZoomGesture: true,
      nowMs: 1200,
    });
    expect(commit.transitionTo).toBe("output");
    expect(commit.state.cooldownUntilMs).toBe(1200 + SEMANTIC_ZOOM_COOLDOWN_MS);
    state = commit.state;

    // Inside Output Mode, normal scroll is NEVER intercepted even after cooldown.
    const scroll = stepSemanticZoomDetent(state, {
      view: "output",
      currentZoom: 1,
      fitAllZoom: 0.4,
      deltaOut: -1.5,
      isZoomGesture: false,
      nowMs: 2500,
    });
    expect(scroll.intercepted).toBe(false);
    expect(scroll.transitionTo).toBeNull();

    // Explicit zoom-in gesture dives back into Work.
    const diveBack = stepSemanticZoomDetent(scroll.state, {
      view: "output",
      currentZoom: 1,
      fitAllZoom: 0.4,
      deltaOut: -1.1,
      isZoomGesture: true,
      nowMs: 2600,
    });
    expect(diveBack.intercepted).toBe(true);
    expect(diveBack.transitionTo).toBe("work");
  });

  it("surfaces outputRole, preserves collapsed group canon, and omits raw ink strokes in context-graph (WKL-19)", () => {
    const group = makeItem("itm_grp", "Collapsed Group", "application/json", { kind: "group", collapsed: "true" });
    const pinnedChild = {
      ...makeItem("itm_fig", "Design Ref", "text/html", {
        context: "pinned",
        "context.role": "design_reference",
        outputRole: "primary",
      }),
      containerId: "itm_grp",
    };
    const ink = makeItem("itm_ink", "Stroke 1", "image/svg+xml", { kind: "ink" });

    const graph = buildContextGraph({
      project: {
        id: "prj_1",
        title: "Demo",
        description: "",
        createdAt: "",
        createdBy: TEST_ACTOR,
        updatedAt: "",
        updatedBy: TEST_ACTOR,
        properties: {},
      },
      canvas: makeCanvas([group, pinnedChild, ink]),
    });

    expect(graph.items.some((i) => i.id === "itm_ink")).toBe(false);
    expect(graph.items.find((i) => i.id === "itm_fig")?.outputRole).toBe("primary");
    expect(graph.canon?.some((line) => line.includes("Design Ref"))).toBe(true);
    expect(renderContextGraph(graph)).toContain("[output:primary]");
  });
});

describe("OS1 Dec 12 sync — Chief Prepared shelf, link-first delivery, & autonomy (ADR 0373)", () => {
  const mkCanvas = (id: string, shelfState?: string, updatedAt = "2026-12-12T10:00:00Z"): Canvas => ({
    id,
    title: id,
    description: "",
    createdAt: updatedAt,
    createdBy: TEST_ACTOR,
    updatedAt,
    updatedBy: TEST_ACTOR,
    properties: shelfState ? { shelfState } : {},
  });

  it("caps active Prepared canvases at 2 and preserves trigger/route enums", () => {
    expect(MAX_PREPARED_CANVASES).toBe(2);
    expect(CHIEF_TRIGGER_KINDS).toEqual(["morning_brief", "task_completion", "canvas_hygiene"]);
    expect(GLOBAL_TASK_ROUTES).toEqual(["inline_qa", "foreground_canvas", "background_canvas"]);

    const list = [
      mkCanvas("c1", "prepared", "2026-12-12T08:00:00Z"),
      mkCanvas("c2", "prepared", "2026-12-12T10:00:00Z"),
      mkCanvas("c3", "prepared", "2026-12-12T09:00:00Z"),
      mkCanvas("c4", "active", "2026-12-12T11:00:00Z"),
    ];
    expect(selectPreparedShelfCanvases(list).map((c) => c.id)).toEqual(["c2", "c3"]);
    expect(canAddPreparedCanvas(list)).toBe(false);
    expect(canAddPreparedCanvas([mkCanvas("c1", "prepared"), mkCanvas("c4", "active")])).toBe(true);
  });

  it("resolves deliverable links in strict priority order and rejects unsafe schemes", () => {
    expect(
      resolveDeliverableLink({
        canvasUrl: "/c/prj_1",
        siteUrl: "https://sites.example.com/demo",
        workspaceUrl: "https://docs.google.com/document/d/abc",
        outputModeEnabled: true,
      }),
    ).toMatchObject({ kind: "site", primaryUrl: "https://sites.example.com/demo", canvasUrl: "/c/prj_1" });

    expect(
      resolveDeliverableLink({
        canvasUrl: "/c/prj_1",
        siteUrl: "javascript:alert(1)",
        workspaceUrl: "https://docs.google.com/document/d/abc",
        outputModeEnabled: true,
      }),
    ).toMatchObject({ kind: "workspace", primaryUrl: "https://docs.google.com/document/d/abc" });

    expect(
      resolveDeliverableLink({
        canvasUrl: "/c/prj_1",
        focusItemUrl: "/c/prj_1/item/itm_1",
        outputModeEnabled: true,
      }),
    ).toMatchObject({ kind: "output", primaryUrl: "/c/prj_1?view=output" });

    expect(
      resolveDeliverableLink({
        canvasUrl: "/c/prj_1",
        focusItemUrl: "/c/prj_1/item/itm_1",
        outputModeEnabled: false,
      }),
    ).toMatchObject({ kind: "focus", primaryUrl: "/c/prj_1/item/itm_1" });
  });

  it("fails closed on confirmation-gated autonomy actions and enforces calm quiet-hours batching", () => {
    for (const action of AUTONOMY_CONFIRM_ACTIONS) {
      expect(
        evaluateChiefAutonomyAction({ action, autonomous: true, targetId: "t1", actorId: "u1" }),
      ).toEqual({ allowed: false, reason: "confirmation_required" });
    }
    expect(
      evaluateChiefAutonomyAction({
        action: "archive_canvas",
        autonomous: true,
        targetId: "c1",
        actorId: "u1",
        confirmation: { action: "archive_canvas", targetId: "c2", actorId: "u1", confirmedByClick: true },
      }),
    ).toEqual({ allowed: false, reason: "confirmation_mismatch" });
    expect(
      evaluateChiefAutonomyAction({
        action: "archive_canvas",
        autonomous: true,
        targetId: "c1",
        actorId: "u1",
        confirmation: { action: "archive_canvas", targetId: "c1", actorId: "u1", confirmedByClick: true },
      }),
    ).toEqual({ allowed: true });

    expect(isWithinQuietHours({ enabled: true, startHour: 22, endHour: 7 }, 23)).toBe(true);
    expect(isWithinQuietHours({ enabled: true, startHour: 22, endHour: 7 }, 6)).toBe(true);
    expect(isWithinQuietHours({ enabled: true, startHour: 22, endHour: 7 }, 14)).toBe(false);

    expect(shouldSendImmediatePing({ eventKind: "morning_brief" })).toEqual({
      sendNow: false,
      reason: "batched_to_brief",
    });
    expect(
      shouldSendImmediatePing({
        eventKind: "task_completion",
        quietHours: { enabled: true, startHour: 22, endHour: 7 },
        localHour: 23,
      }),
    ).toEqual({ sendNow: false, reason: "deferred_quiet_hours" });
    expect(
      shouldSendImmediatePing({
        eventKind: "agent_question",
        quietHours: { enabled: true, startHour: 22, endHour: 7 },
        localHour: 23,
      }),
    ).toEqual({ sendNow: true, reason: "deliver" });
    expect(
      shouldSendImmediatePing({ eventKind: "task_completion", activeOnCanvas: true }),
    ).toEqual({ sendNow: false, reason: "presence_muted" });
  });
});

describe("OS1 Dec 12 sync — Onboarding Working Profile seed & starter lineup (ADR 0372)", () => {
  it("seeds userRole, communicationPreferences, objectives, and constraints cleanly and preserves them on expire", () => {
    expect(ONBOARDING_DEFAULT_CANVASES).toBe(2);
    expect(ONBOARDING_MAX_CANVASES).toBe(3);
    expect(ONBOARDING_DISCOVERY_MAX_DAYS).toBe(14);
    expect(clampOnboardingDiscoveryDays(90)).toBe(14);
    expect(clampOnboardingDiscoveryDays(0)).toBe(1);

    const seeded = seedWorkingProfileFromOnboarding(
      clearWorkingProfile(),
      {
        userRole: "Staff\u0000 Engineer\n",
        activeObjectives: ["Ship Q3 launch", "ship q3 launch"],
        hardConstraints: ["Zero Postgres"],
        communicationPreferences: ["Concise bullets"],
      },
      "2026-12-12T12:00:00Z",
    );
    expect(seeded.userRole).toBe("Staff Engineer");
    expect(seeded.communicationPreferences).toEqual(["Concise bullets"]);
    expect(seeded.entries).toHaveLength(2);

    const { profile: afterExpire, changed } = expireWorkingProfileEntry(
      seeded,
      seeded.entries[0]!.id,
      "2026-12-12T13:00:00Z",
    );
    expect(changed).toBe(true);
    expect(afterExpire.userRole).toBe("Staff Engineer");
    expect(afterExpire.communicationPreferences).toEqual(["Concise bullets"]);

    expect(planOnboardingStarterCanvases({ isSharedCanvas: true })).toEqual({
      ok: false,
      reason: "shared_canvas_forbidden",
    });
    const two = planOnboardingStarterCanvases({ primaryTitle: "Q3 Launch" });
    expect(two.ok && two.canvases).toHaveLength(2);
    expect(two.ok && two.canvases[1]).toMatchObject({
      role: "asset_studio",
      seededVisualCount: 2,
      seededEmptyFrameCount: 1,
    });
    const three = planOnboardingStarterCanvases({ primaryTitle: "Q3 Launch", secondaryFocus: "Hiring" });
    expect(three.ok && three.canvases).toHaveLength(3);
  });
});

describe("OS1 Dec 12 sync — Weekly Audit security hardening (WKL-06/15/16/29/30)", () => {
  it("rejects cyclic and billion-laughs <use> SVG bombs while preserving normal <use> (WKL-29)", () => {
    const okSvg = `<svg><defs><circle id="c" r="4"/></defs><use href="#c"/><use href="#c"/></svg>`;
    expect(sanitizeSvg(okSvg)).toContain('<use href="#c">');

    const cycleSvg = `<svg><defs><g id="a"><use href="#b"/></g><g id="b"><use href="#a"/></g></defs><use href="#a"/></svg>`;
    expect(sanitizeSvg(cycleSvg)).toBeNull();

    // 10 levels x 2 fan-out = 1024+ expansions (> SVG_MAX_USE_EXPANSIONS = 256)
    const levels: string[] = [`<circle id="u0" r="1"/>`];
    for (let i = 1; i <= 10; i++) {
      levels.push(`<g id="u${i}"><use href="#u${i - 1}"/><use href="#u${i - 1}"/></g>`);
    }
    const bombSvg = `<svg><defs>${levels.join("")}</defs><use href="#u10"/></svg>`;
    expect(sanitizeSvg(bombSvg)).toBeNull();
  });

  it("restricts search suggestion hrefs to Google Search / Vertex grounding hosts (WKL-30)", () => {
    expect(isAllowedSearchSuggestionHref("https://www.google.com/search?q=isocan")).toBe(true);
    expect(isAllowedSearchSuggestionHref("https://vertexaisearch.cloud.google.com/grounding-api-redirect/abc")).toBe(true);
    expect(isAllowedSearchSuggestionHref("https://evil.example/phish")).toBe(false);
    expect(isAllowedSearchSuggestionHref("https://user:pass@www.google.com/")).toBe(false);

    const cleaned = sanitizeSearchSuggestionsHtml(
      `<a href="https://www.google.com/search?q=ok">Ok</a><a href="https://evil.example/phish">Bad</a>`,
    );
    expect(cleaned).toContain('href="https://www.google.com/search?q=ok"');
    expect(cleaned).not.toContain("evil.example");
  });

  it("blocks voice bell_dismiss on approval/careful-draft Bell items while allowing routine dismiss (WKL-06)", () => {
    expect(evaluateVoiceBellControl("bell_dismiss", { id: "permission:run-1", voiceSafe: true })).toEqual({
      allowed: false,
      reason: "click_only",
    });
    expect(evaluateVoiceBellControl("bell_dismiss", { id: "careful-draft:d1", voiceSafe: true })).toEqual({
      allowed: false,
      reason: "click_only",
    });
    expect(evaluateVoiceBellControl("bell_dismiss", { id: "info:saved", voiceSafe: false })).toEqual({
      allowed: true,
    });
    expect(evaluateVoiceBellControl("bell_act", { id: "info:saved", voiceSafe: false })).toEqual({
      allowed: false,
      reason: "not_voice_safe",
    });
  });

  it("wraps email HTML previews with unconditional no-referrer and default-deny img-src data: CSP (WKL-15/40)", () => {
    const wrapped = wrapEmailPreviewHtml(`<html><body><img src="https://tracker.example/p.gif"><p>Hi</p></body></html>`);
    expect(wrapped).toContain(`<meta name="referrer" content="no-referrer">`);
    expect(wrapped).toContain(EMAIL_PREVIEW_DEFAULT_CSP);
    expect(wrapped).not.toContain("img-src data: https:");

    const optIn = wrapEmailPreviewHtml(`<p>Hi</p>`, { allowRemoteImages: true });
    expect(optIn).toContain(EMAIL_PREVIEW_REMOTE_IMAGES_CSP);
  });

  it("exports bounded image input byte cap (WKL-16)", () => {
    expect(IMAGE_MAX_INPUT_BYTES).toBe(25 * 1024 * 1024);
  });
});
