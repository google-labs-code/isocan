// @vitest-environment jsdom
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
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { emptyCanvas, type Actor, type PresenceSession } from "@isocan/core";

let mockEmbedded = false;
const mockOpenPanel = vi.fn();

vi.mock("../src/lib/panels.ts", async () => {
  const actual = await vi.importActual<typeof import("../src/lib/panels.ts")>("../src/lib/panels.ts");
  return {
    ...actual,
    embeddedNow: () => mockEmbedded,
    openPanel: (...args: unknown[]) => mockOpenPanel(...args),
  };
});

vi.mock("../src/lib/api.ts", async () => {
  const actual = await vi.importActual<typeof import("../src/lib/api.ts")>("../src/lib/api.ts");
  return {
    ...actual,
    fetchActorColors: vi.fn().mockResolvedValue({}),
    fetchActorMarks: vi.fn().mockResolvedValue({}),
    fetchActorKinds: vi.fn().mockResolvedValue({}),
    fetchActorNames: vi.fn().mockResolvedValue({}),
    mintPass: vi.fn().mockResolvedValue({
      pass: { id: "pss_test", expiresAt: new Date(Date.now() + 900_000).toISOString() },
      token: "tok_test_placeholder",
    }),
  };
});

vi.mock("../src/lib/bench.ts", () => ({
  useBench: () => ({ rows: [], error: null, canvasId: null }),
  useFollows: () => [false, vi.fn()],
  followsHint: (name: string) => `Have ${name} follow you`,
}));

vi.mock("../src/lib/answerable.ts", () => ({
  useAnswerable: () => new Set<string>(),
  useRcPolicies: () => ({}),
  useRcParked: () => false,
  useRcOwners: () => [],
}));

import {
  agentSlotIndex,
  agentSlotMode,
  agentSlotSeparators,
  facesFor,
  isAgentFace,
  isHouseAgentSession,
  pileOrder,
} from "../src/lib/facepile.ts";
import { useCanvasStore } from "../src/stores/canvasStore.ts";
import { useUiStore } from "../src/stores/uiStore.ts";
import { Presence } from "../src/components/Presence.tsx";
import { AgentInviteMenu } from "../src/components/AgentInviteMenu.tsx";

const ME: Actor = { id: "usr_me", name: "Acme Owner" };
const PEER: Actor = { id: "usr_peer", name: "Alex" };
const BOT: Actor = { id: "agt_scout", name: "Scout" };
const PET: Actor = { id: "agt_pet", name: "Percy" };
const HOUSE: Actor = { id: "agt_house", name: "House" };

function makeSession(overrides: Partial<PresenceSession>): PresenceSession {
  return {
    sessionId: "ses_1",
    actor: BOT,
    kind: "cli",
    harness: "claude-code",
    label: null,
    cursor: null,
    selection: [],
    status: null,
    statusSource: null,
    activity: null,
    onThread: null,
    lastSeen: new Date().toISOString(),
    ...overrides,
  };
}

describe("facepile agent invite slot helpers", () => {
  it("recognizes canonical @house sessions by handle or name and ignores rc sessions", () => {
    expect(isHouseAgentSession(makeSession({ actor: { id: "a", name: "Helper" }, handle: "house" }))).toBe(true);
    expect(isHouseAgentSession(makeSession({ actor: { id: "a", name: "Helper" }, handle: "@House" }))).toBe(true);
    expect(isHouseAgentSession(makeSession({ actor: HOUSE }))).toBe(true);
    expect(isHouseAgentSession(makeSession({ actor: HOUSE, kind: "rc" }))).toBe(false);
    expect(isHouseAgentSession(makeSession({ actor: BOT, handle: "scout" }))).toBe(false);
  });

  it("distinguishes agent faces from people and self", () => {
    const faces = facesFor(
      [
        makeSession({ sessionId: "s_peer", actor: PEER, kind: "web", harness: null }),
        makeSession({ sessionId: "s_bot", actor: BOT, kind: "cli", harness: "gemini" }),
      ],
      new Map(),
      ME,
      [],
      (id) => (id === PET.id ? ME : null),
      [PET],
    );
    const byId = new Map(faces.map((f) => [f.actor.id, f]));
    expect(isAgentFace(byId.get(ME.id)!, {})).toBe(false);
    expect(isAgentFace(byId.get(PEER.id)!, {})).toBe(false);
    expect(isAgentFace(byId.get(PEER.id)!, { [PEER.id]: "agent" })).toBe(true);
    expect(isAgentFace(byId.get(BOT.id)!, {})).toBe(true);
    expect(isAgentFace(byId.get(PET.id)!, {})).toBe(true);
  });

  it("switches between labelled + Agent pill and compact + across standalone vs embedded worlds", () => {
    const solo = facesFor([], new Map(), ME);
    expect(agentSlotMode({ faces: solo, sessions: [], kinds: {}, embedded: false })).toEqual({
      kind: "pill",
      houseLive: false,
      activeAgentCount: 0,
      embedded: false,
    });

    // Historical commenter who left (`away`) still shows the labelled pill on standalone site.
    const awayOnly = facesFor([], new Map([[BOT.id, { actor: BOT, count: 1 }]]), ME);
    expect(
      agentSlotMode({ faces: awayOnly, sessions: [], kinds: { [BOT.id]: "agent" }, embedded: false }).kind,
    ).toBe("pill");

    // Inside a host pane (`?embed=1`), stay compact even before @house parks.
    expect(agentSlotMode({ faces: solo, sessions: [], kinds: {}, embedded: true })).toEqual({
      kind: "compact",
      houseLive: false,
      activeAgentCount: 0,
      embedded: true,
    });

    // Live @house session collapses standalone slot to compact.
    const houseSes = makeSession({ sessionId: "s_house", actor: HOUSE, handle: "house" });
    const withHouse = facesFor([houseSes], new Map(), ME);
    expect(agentSlotMode({ faces: withHouse, sessions: [houseSes], kinds: {}, embedded: false })).toEqual({
      kind: "compact",
      houseLive: true,
      activeAgentCount: 1,
      embedded: false,
    });

    // Live, standing-by, or enrolled agents all collapse to compact.
    const withEnrolled = facesFor([], new Map(), ME, [], () => ME, [PET]);
    expect(agentSlotMode({ faces: withEnrolled, sessions: [], kinds: {}, embedded: false })).toEqual({
      kind: "compact",
      houseLive: false,
      activeAgentCount: 1,
      embedded: false,
    });
  });

  it("places the slot before (pets + you) with clean hairlines and no double rules", () => {
    const isMe = (id: string) => id === ME.id;

    // Solo: [+ Agent] | [me]
    const solo = pileOrder(facesFor([], new Map(), ME), isMe);
    expect(agentSlotIndex(solo, isMe)).toBe(0);
    expect(agentSlotSeparators(solo, 0, isMe, {})).toEqual({ before: false, after: true });

    // Human + me: [Alex] | [+ Agent] | [me]
    const withPeer = pileOrder(
      facesFor([makeSession({ sessionId: "s1", actor: PEER, kind: "web", harness: null })], new Map(), ME),
      isMe,
    );
    expect(agentSlotIndex(withPeer, isMe)).toBe(1);
    expect(agentSlotSeparators(withPeer, 1, isMe, {})).toEqual({ before: true, after: true });

    // Human + unowned CLI agent (@house) + me: [Alex] [House] [+] | [me]
    const withHouse = pileOrder(
      facesFor(
        [
          makeSession({ sessionId: "s1", actor: PEER, kind: "web", harness: null }),
          makeSession({ sessionId: "s2", actor: HOUSE, kind: "cli", handle: "house" }),
        ],
        new Map(),
        ME,
      ),
      isMe,
    );
    expect(agentSlotIndex(withHouse, isMe)).toBe(2);
    expect(agentSlotSeparators(withHouse, 2, isMe, {})).toEqual({ before: false, after: true });

    // Pet + me: [+] [Percy(me)] — keeps pet tucked beside you with no extra divider.
    const withPet = pileOrder(
      facesFor([], new Map(), ME, [PET], (id) => (id === PET.id ? ME : null)),
      isMe,
    );
    expect(agentSlotIndex(withPet, isMe)).toBe(0);
    expect(agentSlotSeparators(withPet, 0, isMe, {})).toEqual({ before: false, after: false });

    // Human + other owned agent + pet + me: [Alex] | [Scout] [+] | [Percy(me)]
    const full = pileOrder(
      facesFor(
        [
          makeSession({ sessionId: "s1", actor: PEER, kind: "web", harness: null }),
          makeSession({ sessionId: "s2", actor: BOT, kind: "cli" }),
        ],
        new Map(),
        ME,
        [PET],
        (id) => (id === PET.id ? ME : id === BOT.id ? PEER : null),
      ),
      isMe,
    );
    expect(agentSlotIndex(full, isMe)).toBe(2);
    expect(agentSlotSeparators(full, 2, isMe, {})).toEqual({ before: false, after: true });
  });
});

describe("uiStore top-right popover mutual exclusion", () => {
  beforeEach(() => {
    useUiStore.setState({ identityOpen: false, shareOpen: false, agentInviteOpen: false });
  });

  it("closes sibling popovers whenever agentInviteOpen, identityOpen, or shareOpen opens", () => {
    const ui = useUiStore.getState();
    ui.setIdentityOpen(true);
    expect(useUiStore.getState()).toMatchObject({ identityOpen: true, shareOpen: false, agentInviteOpen: false });

    ui.setAgentInviteOpen(true);
    expect(useUiStore.getState()).toMatchObject({ identityOpen: false, shareOpen: false, agentInviteOpen: true });

    ui.setShareOpen(true);
    expect(useUiStore.getState()).toMatchObject({ identityOpen: false, shareOpen: true, agentInviteOpen: false });

    ui.setAgentInviteOpen(true);
    expect(useUiStore.getState()).toMatchObject({ identityOpen: false, shareOpen: false, agentInviteOpen: true });

    ui.setIdentityOpen(true);
    expect(useUiStore.getState()).toMatchObject({ identityOpen: true, shareOpen: false, agentInviteOpen: false });
  });
});

describe("Presence slot and AgentInviteMenu rendering", () => {
  let host: HTMLDivElement;
  let root: Root;

  beforeEach(() => {
    (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
    mockEmbedded = false;
    mockOpenPanel.mockReset();
    host = document.createElement("div");
    document.body.appendChild(host);
    root = createRoot(host);
    useCanvasStore.setState({
      canvasId: "cnv_test",
      canvas: emptyCanvas(),
      sessions: [],
      actorJoins: {},
      capability: "own",
    });
    useUiStore.setState({ identityOpen: false, shareOpen: false, agentInviteOpen: false });
  });

  afterEach(() => {
    act(() => root.unmount());
    host.remove();
  });

  it("renders labelled + Agent pill on standalone empty canvas and hides it for read-only viewers", () => {
    act(() => root.render(createElement(Presence, { actor: ME })));
    const btn = host.querySelector<HTMLButtonElement>(".face-agent-add");
    expect(btn).not.toBeNull();
    expect(btn?.dataset.agentSlot).toBe("pill");
    expect(btn?.textContent).toContain("Agent");

    act(() => {
      btn!.click();
    });
    expect(useUiStore.getState().agentInviteOpen).toBe(true);

    act(() => {
      useCanvasStore.setState({ capability: "read" });
    });
    expect(host.querySelector(".face-agent-add")).toBeNull();
  });

  it("renders compact + disc in embedded host pane (?embed=1) even with zero extra agents", () => {
    mockEmbedded = true;
    act(() => root.render(createElement(Presence, { actor: ME })));
    const btn = host.querySelector<HTMLButtonElement>(".face-agent-add");
    expect(btn).not.toBeNull();
    expect(btn?.dataset.agentSlot).toBe("compact");
    expect(btn?.dataset.embedded).toBe("true");
    expect(btn?.textContent?.trim()).toBe("+");
  });

  it("shows honest empty state on standalone site and switches into Bring your own agent and Cloud dialogs", () => {
    const onClose = vi.fn();
    act(() => root.render(createElement(AgentInviteMenu, { actor: ME, canvasId: "cnv_test", onClose })));
    expect(host.textContent).toContain("No agents on this canvas yet");
    expect(host.textContent).toContain("Bring your own agent…");
    expect(host.textContent).toContain("Run an agent in the cloud…");
    expect(host.textContent).toContain("Your bench…");

    const byoa = [...host.querySelectorAll("button")].find((b) =>
      b.textContent?.includes("Bring your own agent…"),
    );
    expect(byoa).toBeDefined();
    act(() => byoa!.click());
    expect(host.querySelector(".terminal-menu")).not.toBeNull();
    expect(host.textContent).toContain("Bring your own agent");

    act(() => root.unmount());
    root = createRoot(host);
    act(() => root.render(createElement(AgentInviteMenu, { actor: ME, canvasId: "cnv_test", onClose })));
    const cloud = [...host.querySelectorAll("button")].find((b) =>
      b.textContent?.includes("Run an agent in the cloud…"),
    );
    expect(cloud).toBeDefined();
    act(() => cloud!.click());
    expect(host.querySelector(".terminal-menu")).not.toBeNull();
  });

  it("distinguishes embedded host pane (no @house yet) from live @house session, opens agents panel, and closes on Escape", () => {
    mockEmbedded = true;
    const onClose = vi.fn();
    act(() => root.render(createElement(AgentInviteMenu, { actor: ME, canvasId: "cnv_test", onClose })));
    expect(host.querySelector('[data-house-state="host"]')).not.toBeNull();
    expect(host.textContent).toContain("Host pane connected");

    act(() => {
      useCanvasStore.setState({
        sessions: [
          makeSession({ sessionId: "s_house", actor: HOUSE, handle: "house", harness: "host-relay" }),
          makeSession({ sessionId: "s_bot", actor: BOT, harness: "opus" }),
        ],
      });
    });
    expect(host.querySelector('[data-house-state="live"]')).not.toBeNull();
    expect(host.textContent).toContain("@house is ready");
    expect(host.textContent).toContain("Connected via your host pane · host-relay");
    // @house is not duplicated in the regular rows list; Scout is shown once.
    const rows = host.querySelectorAll(".agent-invite-row");
    expect(rows.length).toBe(1);
    expect(rows[0]?.textContent).toContain("Scout");

    const dialog = host.querySelector<HTMLElement>(".agent-invite-menu")!;
    act(() => {
      dialog.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
    });
    expect(onClose).toHaveBeenCalledTimes(1);

    const openTray = host.querySelector<HTMLButtonElement>(".agent-invite-tray-btn")!;
    act(() => openTray.click());
    expect(mockOpenPanel).toHaveBeenCalledWith("cnv_test", "agents");
    expect(onClose).toHaveBeenCalledTimes(2);
  });
});
