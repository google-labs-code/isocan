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
  SEMANTIC_ACCORDION_MAX_VISIBLE,
  SEMANTIC_CARD_WIDTH,
  SEMANTIC_COLLAPSE_PROP,
  accordionWindowIndices,
  classifySemanticSlot,
  computeCollapsedCardPosition,
  computeExpandedGroupPosition,
  createInitialSemanticCollapse,
  hasBasicVisualSource,
  isSemanticCollapseEligible,
  isSemanticCollapsed,
  memberFingerprint,
  parseSemanticCollapse,
  pickSemanticCover,
  semanticCardSizeHint,
  serializeSemanticCollapse,
} from "../src/semantic-group.ts";
import {
  ARTIFACT_STATE_LIMITS,
  LIVE_IFRAME_INTERSECTION_MARGIN,
  LIVE_IFRAME_MAX_ACTIVE,
  LIVE_IFRAME_MIN_LIFETIME_MS,
  WIDGET_ACTION_CONFIRM_COOLDOWN_MS,
  WIDGET_PAYLOAD_LIMITS,
  classifyIframeBridgeMessage,
  createIframeChannelLifecycle,
  createLiveIframeBudgetState,
  createWidgetActionRateLimiter,
  enterLiveIframeViewport,
  isOrphanedCanvasDrag,
  leaveLiveIframeViewport,
  releaseLiveIframe,
  sanitizePlainJsonObject,
  scaleIframeWheelZoom,
  setLiveIframeFlags,
  shouldKeepEmbedShieldLatched,
  summarizeArtifactState,
  wakeLiveIframe,
} from "../src/live-iframe.ts";
import {
  DRAG_CANCEL_PX,
  DWELL_MS,
  HOLD_OPEN_MS,
  LIVE_RELEASE_TAIL_MS,
  LIVE_ROAMING_SPRING_OMEGA,
  LIVE_SELECTION_DWELL_MS,
  POINTING_NOTE_PREFIX,
  REMOTE_RELAY_DECLINE_REASONS,
  REMOTE_RELAY_OUTCOMES,
  REMOTE_RELAY_REFUSED_ACTIONS,
  SOURCE_HOLD_MS,
  classifyRemoteRelayAction,
  composeTurnScope,
  createDwellTracker,
  formatPointingNote,
  hasOtherModifiers,
  initialTalkKeyState,
  isTalkKeyEvent,
  pickTopRelayDeclineReason,
  reduceTalkKey,
  resolveAgentPanelPresence,
  resolveLiveFloatingMode,
} from "../src/voice-choreography.ts";
import type { CanvasContents, Item } from "../src/model.ts";

function fakeItem(overrides: Partial<Item> & { id: string }): Item {
  return {
    x: 0,
    y: 0,
    width: 300,
    height: 200,
    title: "Acme Item",
    description: "",
    properties: {},
    reactions: {},
    versions: [],
    currentVersionId: "v1",
    updatedAt: "2026-12-07T00:00:00Z",
    ...overrides,
  } as Item;
}

describe("OS1 Dec 7 sync — Collapsible Semantic Groups (ADR 0361)", () => {
  it("parses, validates, and rejects malformed or prototype-polluting collapse payloads", () => {
    const initial = createInitialSemanticCollapse({
      expandedSize: { width: 900, height: 600 },
      fingerprint: "fnv1a-00001111",
      title: "Acme Moodboard",
      summary: "Hero concepts and typography references.",
      now: 1_700_000_000_000,
    });
    const encoded = serializeSemanticCollapse(initial);
    const parsed = parseSemanticCollapse(encoded);
    expect(parsed).toEqual(initial);
    expect(isSemanticCollapsed({ properties: { [SEMANTIC_COLLAPSE_PROP]: encoded } })).toBe(true);
    expect(parseSemanticCollapse('{"__proto__":{"polluted":true},"collapsed":true}')).toBeNull();
    expect(parseSemanticCollapse('{"collapsed":true,"expandedSize":{"width":0,"height":10}}')).toBeNull();
  });

  it("keeps stacked card piles ineligible and requires non-annotation children", () => {
    const group = fakeItem({
      id: "grp_1",
      properties: { kind: "group" },
      groupLayout: { display: "spread" } as NonNullable<Item["groupLayout"]>,
    });
    const stacked = fakeItem({
      id: "grp_stack",
      properties: { kind: "group" },
      groupLayout: { display: "stack" } as NonNullable<Item["groupLayout"]>,
    });
    const child = fakeItem({ id: "itm_1", containerId: "grp_1", properties: { kind: "image" } });
    const stackChild = fakeItem({ id: "itm_2", containerId: "grp_stack", properties: { kind: "image" } });
    const empty = fakeItem({
      id: "grp_empty",
      properties: { kind: "group" },
      groupLayout: { display: "spread" } as NonNullable<Item["groupLayout"]>,
    });
    const canvas = {
      items: { grp_1: group, grp_stack: stacked, grp_empty: empty, itm_1: child, itm_2: stackChild },
    } as unknown as CanvasContents;

    expect(isSemanticCollapseEligible(canvas, group)).toBe(true);
    expect(isSemanticCollapseEligible(canvas, stacked)).toBe(false);
    expect(isSemanticCollapseEligible(canvas, empty)).toBe(false);
  });

  it("hashes private placeholders strictly by id and classifies content-aware visual slots", () => {
    const privateA = fakeItem({ id: "p1", title: "Secret A", properties: { kind: "pointer" } });
    const privateB = fakeItem({ id: "p1", title: "Secret B", properties: { kind: "pointer" } });
    expect(memberFingerprint([privateA])).toBe(memberFingerprint([privateB]));

    const magicTool = fakeItem({
      id: "t1",
      properties: { kind: "screen", previewUrl: "https://example.com/a.png", "prototype.surfaceMode": "magic_tool" },
    });
    expect(hasBasicVisualSource(magicTool)).toBe(false);
    expect(classifySemanticSlot([magicTool])).toBe("typographic");

    const img = fakeItem({ id: "i1", properties: { kind: "image" } });
    const emptyFrame = fakeItem({ id: "i2", properties: { kind: "image", "frame.status": "empty" } });
    expect(hasBasicVisualSource(emptyFrame)).toBe(false);
    expect(classifySemanticSlot([img, magicTool])).toBe("visual");
    expect(classifySemanticSlot([fakeItem({ id: "a1", properties: { kind: "audio" } })])).toBe("audio");
    expect(
      classifySemanticSlot([
        fakeItem({ id: "s1", properties: { kind: "session" } }),
        fakeItem({ id: "s2", properties: { kind: "terminal" } }),
      ]),
    ).toBe("status");
    expect(semanticCardSizeHint("visual")).toEqual({ width: SEMANTIC_CARD_WIDTH, height: 320 });
  });

  it("picks cover by priority, computes sliding accordion windows, recenters geometry, and locks user summaries", () => {
    const a = fakeItem({ id: "a", properties: { kind: "image" } });
    const b = fakeItem({ id: "b", properties: { kind: "image", pinned: "true" } });
    const c = fakeItem({ id: "c", properties: { kind: "image" } });
    expect(pickSemanticCover({ visualMembers: [a, b, c], coverItemId: "c", suggestedCoverItemId: "a" })).toBe("c");
    expect(pickSemanticCover({ visualMembers: [a, b, c], suggestedCoverItemId: "a" })).toBe("b");
    expect(pickSemanticCover({ visualMembers: [a, c], suggestedCoverItemId: "c" })).toBe("c");
    expect(pickSemanticCover({ visualMembers: [a, c] })).toBe("a");

    expect(SEMANTIC_ACCORDION_MAX_VISIBLE).toBe(5);
    expect(accordionWindowIndices(10, 0)).toEqual([0, 1, 2, 3, 4]);
    expect(accordionWindowIndices(10, 5)).toEqual([3, 4, 5, 6, 7]);
    expect(accordionWindowIndices(10, 9)).toEqual([5, 6, 7, 8, 9]);
    expect(accordionWindowIndices(3, 1)).toEqual([0, 1, 2]);

    const collapsedPos = computeCollapsedCardPosition(
      { x: 100, y: 200 },
      { width: 800, height: 500 },
      { width: 360, height: 320 },
    );
    expect(collapsedPos).toEqual({ x: 320, y: 290 });
    expect(
      computeExpandedGroupPosition(collapsedPos, { width: 360, height: 320 }, { width: 800, height: 500 }),
    ).toEqual({ x: 100, y: 200 });

    const userLocked = createInitialSemanticCollapse({
      expandedSize: { width: 600, height: 400 },
      fingerprint: "fnv1a-1",
      summary: "Owner-written Acme summary",
      summarySource: "user",
      now: 1,
    });
    const recollapsedUser = createInitialSemanticCollapse({
      expandedSize: { width: 600, height: 400 },
      fingerprint: "fnv1a-2",
      previous: userLocked,
      now: 2,
    });
    expect(recollapsedUser.summary).toBe("Owner-written Acme summary");
    expect(recollapsedUser.summarySource).toBe("user");
    expect(recollapsedUser.summaryStatus).toBe("ready");

    const autoCached = createInitialSemanticCollapse({
      expandedSize: { width: 600, height: 400 },
      fingerprint: "fnv1a-abc",
      summary: "Auto summary",
      summarySource: "auto",
      now: 1,
    });
    expect(
      createInitialSemanticCollapse({
        expandedSize: { width: 600, height: 400 },
        fingerprint: "fnv1a-abc",
        previous: autoCached,
        now: 2,
      }).summaryStatus,
    ).toBe("ready");
    expect(
      createInitialSemanticCollapse({
        expandedSize: { width: 600, height: 400 },
        fingerprint: "fnv1a-xyz",
        previous: autoCached,
        now: 3,
      }).summaryStatus,
    ).toBe("pending");
  });
});

describe("OS1 Dec 7 sync — Live-iframe budget, bridge security & press-latch (ADR 0360 W3 + 59957f94)", () => {
  it("enforces max-6 live iframes, 3s lifetime, 5 pin flags, offscreen-first LRU, and anti-thrash guard", () => {
    expect(LIVE_IFRAME_MAX_ACTIVE).toBe(6);
    expect(LIVE_IFRAME_MIN_LIFETIME_MS).toBe(3_000);
    expect(LIVE_IFRAME_INTERSECTION_MARGIN).toBe("200px");

    let state = createLiveIframeBudgetState(2);
    ({ state } = enterLiveIframeViewport(state, "n1", 0));
    ({ state } = enterLiveIframeViewport(state, "n2", 0));

    // Before 3s min lifetime, neither can be evicted -> n3 stays thumbnail & marked evictedWhileVisible.
    const blocked = enterLiveIframeViewport(state, "n3", 1_000);
    expect(blocked.mounted).toBe(false);
    expect(blocked.state.evictedWhileVisible.n3).toBe(true);
    state = blocked.state;

    // Even after 3s, repeated passive enterViewport on n3 will not thrash until leave+enter or explicit wake.
    expect(enterLiveIframeViewport(state, "n3", 5_000).mounted).toBe(false);

    // Pin n1 (selected), move n2 offscreen -> waking n3 evicts n2 first.
    ({ state } = setLiveIframeFlags(state, "n1", { selected: true }, 5_000));
    state = leaveLiveIframeViewport(state, "n2");
    const woke = wakeLiveIframe(state, "n3", { hovered: true }, 5_000);
    expect(woke.evicted).toEqual(["n2"]);
    expect(woke.state.active).toEqual(["n1", "n3"]);

    state = releaseLiveIframe(woke.state, "n3");
    expect(state.active).toEqual(["n1"]);
  });

  it("enforces lower-bound UTF-8 JSON budgets quickly on giant arrays, DAGs, and prototype keys", () => {
    const hugeArray = new Array<number>(10_000_000);
    const start = performance.now();
    const res = sanitizePlainJsonObject({ data: hugeArray }, WIDGET_PAYLOAD_LIMITS);
    expect(res).toEqual({ ok: false, reason: "too_large" });
    expect(performance.now() - start).toBeLessThan(50);

    // Own __proto__ key from JSON.parse rejected
    const protoPayload = JSON.parse('{"__proto__":{"admin":true}}') as unknown;
    expect(sanitizePlainJsonObject(protoPayload, ARTIFACT_STATE_LIMITS)).toEqual({
      ok: false,
      reason: "forbidden_key",
    });

    // Shared-reference DAG expansion blocked by cumulative byte budget
    const leaf = "x".repeat(500);
    const row = [leaf, leaf, leaf, leaf];
    expect(sanitizePlainJsonObject({ a: row, b: row, c: row }, WIDGET_PAYLOAD_LIMITS)).toEqual({
      ok: false,
      reason: "too_large",
    });

    // Cycle & depth rejection
    const cyclic: Record<string, unknown> = {};
    cyclic.self = cyclic;
    expect(sanitizePlainJsonObject(cyclic, WIDGET_PAYLOAD_LIMITS)).toEqual({ ok: false, reason: "cycle" });
    expect(
      sanitizePlainJsonObject({ a: { b: { c: { d: { e: 1 } } } } }, WIDGET_PAYLOAD_LIMITS),
    ).toEqual({ ok: false, reason: "too_deep" });

    // Valid plain object passes
    const ok = sanitizePlainJsonObject({ tab: "overview", count: 3 }, ARTIFACT_STATE_LIMITS);
    expect(ok.ok).toBe(true);
  });

  it("summarizes artifactState without leaking raw string values or Bidi control chars", () => {
    const summary = summarizeArtifactState({
      tab: "secret user text",
      "bad\u202ekey": [1, 2, 3],
      filters: { a: true, b: false },
      active: true,
    });
    expect(summary).toBe("State: {tab: string, badkey: [3 items], filters: {2 keys}, active: boolean}");
    expect(summary).not.toContain("secret");
    expect(summary).not.toContain("\u202e");
  });

  it("gates iframe bridge messages, single-load channel lifecycle, wheel zoom relay, rate limits & press-latch", () => {
    expect(WIDGET_ACTION_CONFIRM_COOLDOWN_MS).toBe(500);
    expect(
      classifyIframeBridgeMessage("openstitch:widget-action", {
        canEdit: true,
        isSharedCanvas: false,
        isCareful: false,
        userInitiated: true,
      }),
    ).toBe("accept");
    expect(
      classifyIframeBridgeMessage("isocan:widget-action", {
        canEdit: true,
        isSharedCanvas: false,
        isCareful: true,
        userInitiated: true,
      }),
    ).toBe("confirm");
    expect(
      classifyIframeBridgeMessage("widget-action", {
        canEdit: true,
        isSharedCanvas: true,
        userInitiated: true,
      }),
    ).toBe("drop");
    expect(
      classifyIframeBridgeMessage("wheel_zoom", {
        canEdit: false,
        isSharedCanvas: true,
        channelDead: true,
      }),
    ).toBe("drop");

    const ch = createIframeChannelLifecycle();
    expect(ch.onLoad()).toEqual({ dead: false });
    expect(ch.onLoad()).toEqual({ dead: true });
    expect(ch.isDead()).toBe(true);
    ch.resetForNewSrcDoc();
    expect(ch.isDead()).toBe(false);
    ch.onUnload();
    expect(ch.isDead()).toBe(true);

    expect(
      scaleIframeWheelZoom(
        { clientX: 100, clientY: 50, deltaY: -120, ctrlKey: false, metaKey: false },
        { left: 10, top: 20, width: 200, height: 100 },
        { width: 400, height: 200 },
      ),
    ).toBeNull();
    expect(
      scaleIframeWheelZoom(
        { clientX: 100, clientY: 50, deltaY: -120, ctrlKey: true },
        { left: 10, top: 20, width: 200, height: 100 },
        { width: 400, height: 200 },
      ),
    ).toEqual({ clientX: 60, clientY: 45, deltaY: -120, deltaMode: 0 });

    let now = 0;
    const limiter = createWidgetActionRateLimiter({ now: () => now, nodeBurst: 2, canvasLimit: 2 });
    expect(limiter.tryConsume("c1", "n1")).toEqual({ allowed: true });
    expect(limiter.tryConsume("c1", "n1")).toEqual({ allowed: true });
    expect(limiter.tryConsume("c1", "n1")).toMatchObject({ allowed: false, reason: "node_rate_limit" });
    // Separate node still hits canvas limit without spending its own bucket
    expect(limiter.tryConsume("c1", "n2")).toMatchObject({ allowed: false, reason: "canvas_rate_limit" });
    expect(limiter.getDroppedCount()).toBe(2);

    expect(shouldKeepEmbedShieldLatched({ selected: true, pressLatched: true })).toBe(true);
    expect(shouldKeepEmbedShieldLatched({ selected: true, pressLatched: false })).toBe(false);
    expect(isOrphanedCanvasDrag({ canvasVisible: false, buttons: 1 })).toBe(true);
    expect(isOrphanedCanvasDrag({ canvasVisible: true, buttons: 0 })).toBe(true);
    expect(isOrphanedCanvasDrag({ canvasVisible: true, buttons: 1 })).toBe(false);
  });
});

describe("OS1 Dec 7 sync — Walkie-Talkie state machine, Live presence & relay taxonomy (ADRs 0359, 0350, 0351)", () => {
  it("handles Option/Alt tap-to-latch, hold-to-talk, dirty Option+drag bypass, and Live mode", () => {
    expect({ HOLD_OPEN_MS, DWELL_MS, DRAG_CANCEL_PX, LIVE_RELEASE_TAIL_MS, SOURCE_HOLD_MS }).toEqual({
      HOLD_OPEN_MS: 200,
      DWELL_MS: 400,
      DRAG_CANCEL_PX: 4,
      LIVE_RELEASE_TAIL_MS: 250,
      SOURCE_HOLD_MS: 350,
    });
    expect(isTalkKeyEvent({ key: "Alt" })).toBe(true);
    expect(isTalkKeyEvent({ key: " " })).toBe(false);
    expect(hasOtherModifiers({ shiftKey: true })).toBe(true);

    // Dirty Alt+pointerDown never opens a hold or latches (preserves Option+drag Make Room / resize).
    let r = reduceTalkKey(initialTalkKeyState(), {
      type: "altDown",
      now: 0,
      mode: "dictation",
      editable: false,
      modalOpen: false,
      otherModifiers: false,
      repeat: false,
    });
    expect(r.state.phase).toBe("armed");
    r = reduceTalkKey(r.state, { type: "pointerDown" });
    expect(r.state.dirty).toBe(true);
    r = reduceTalkKey(r.state, { type: "holdElapsed", now: 250 });
    expect(r.state.phase).toBe("armed");
    r = reduceTalkKey(r.state, { type: "altUp", now: 300 });
    expect(r.state.phase).toBe("idle");

    // Clean dictation tap -> latched -> Escape cancels.
    r = reduceTalkKey(initialTalkKeyState(), {
      type: "altDown",
      now: 0,
      mode: "dictation",
      editable: false,
      modalOpen: false,
      otherModifiers: false,
      repeat: false,
    });
    r = reduceTalkKey(r.state, { type: "altUp", now: 100 });
    expect(r.state.phase).toBe("latched");
    expect(r.effects).toContainEqual({ type: "openMic", kind: "latched" });
    r = reduceTalkKey(r.state, { type: "escape" });
    expect(r.state.phase).toBe("idle");
    expect(r.effects).toContainEqual({ type: "cancelMic" });

    // Clean Live tap toggles mute; hold begins & ends live talk.
    r = reduceTalkKey(initialTalkKeyState(), {
      type: "altDown",
      now: 0,
      mode: "live",
      editable: false,
      modalOpen: false,
      otherModifiers: false,
      repeat: false,
    });
    const tapped = reduceTalkKey(r.state, { type: "altUp", now: 80 });
    expect(tapped.effects).toContainEqual({ type: "toggleLiveMute" });

    const held = reduceTalkKey(r.state, { type: "holdElapsed", now: 200 });
    expect(held.state.phase).toBe("held");
    expect(held.effects).toContainEqual({ type: "beginLiveTalk" });
    const released = reduceTalkKey(held.state, { type: "altUp", now: 800 });
    expect(released.effects).toContainEqual({ type: "endLiveTalk", discard: false });
  });

  it("tracks hover dwell pointing order and formats bounded pointing notes", () => {
    const tracker = createDwellTracker({ dwellMs: 400 });
    tracker.start("itm_a", 0);
    expect(tracker.move("itm_b", 100)).toBeNull();
    expect(tracker.tick(450)).toBeNull();
    expect(tracker.tick(500)).toBe("itm_b");
    expect(composeTurnScope({ pointedIds: tracker.ids(), selectionIds: ["itm_b", "itm_c"] })).toEqual([
      "itm_a",
      "itm_b",
      "itm_c",
    ]);
    const note = formatPointingNote(
      [
        { id: "itm_a", title: 'Hero "v1"' },
        { id: "itm_b", title: "Pricing" },
        { id: "itm_c", title: "Footer" },
      ],
      ["itm_a", "itm_b", "itm_c"],
      2,
    );
    expect(note).toBe(`${POINTING_NOTE_PREFIX} "Hero 'v1'" (item itm_a), "Pricing" (item itm_b) and 1 more]`);
  });

  it("resolves Live-coupled single-instance presence and remote relay outcome taxonomy", () => {
    expect(LIVE_SELECTION_DWELL_MS).toBe(1_000);
    expect(LIVE_ROAMING_SPRING_OMEGA).toBe(9);
    expect(resolveLiveFloatingMode("panel", "avatar")).toBe("avatar");
    expect(resolveLiveFloatingMode("roaming", "avatar")).toBe("roaming");

    expect(resolveAgentPanelPresence({ liveActive: false, panelHidden: true, hasUrgentDecision: false })).toEqual({
      avatarOnCanvas: false,
      showParkedTile: true,
      suppressPassiveCards: true,
      anchorDecisionToAvatar: false,
    });
    expect(resolveAgentPanelPresence({ liveActive: true, liveTuckedInPanel: true, panelHidden: true, hasUrgentDecision: true })).toEqual({
      avatarOnCanvas: false,
      showParkedTile: true,
      suppressPassiveCards: false,
      anchorDecisionToAvatar: false,
    });
    expect(resolveAgentPanelPresence({ liveActive: true, panelHidden: true })).toEqual({
      avatarOnCanvas: true,
      showParkedTile: false,
      suppressPassiveCards: true,
      anchorDecisionToAvatar: true,
    });

    expect(REMOTE_RELAY_REFUSED_ACTIONS).toEqual(["connect", "resume"]);
    expect(REMOTE_RELAY_OUTCOMES).toContain("outcome_unknown");
    expect(REMOTE_RELAY_DECLINE_REASONS).toContain("paused_mutating");
    expect(classifyRemoteRelayAction({ action: "connect", isSharedCanvas: false })).toEqual({
      allow: false,
      outcome: "needs_tap",
    });
    expect(classifyRemoteRelayAction({ action: "status", isSharedCanvas: true })).toEqual({
      allow: false,
      outcome: "shared_canvas",
    });
    expect(classifyRemoteRelayAction({ action: "status", isSharedCanvas: false })).toEqual({
      allow: true,
      mutating: false,
    });
    expect(pickTopRelayDeclineReason(["idle", "rate_limited", "lock_busy"])).toBe("rate_limited");
  });
});
