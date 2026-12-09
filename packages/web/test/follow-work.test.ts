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

// @vitest-environment jsdom
import { act, createElement as h } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Actor, CanvasContents, Item } from "@isocan/core";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const glideToBox = vi.hoisted(() => vi.fn());
const zoomBy = vi.hoisted(() => vi.fn());
const zoomToFit = vi.hoisted(() => vi.fn());
const zoomTo100 = vi.hoisted(() => vi.fn());
vi.mock("../src/lib/zoomactions.ts", () => ({
  GLIDE_MS: 500,
  glideToBox,
  zoomBy,
  zoomToFit,
  zoomTo100,
}));
const listBadges = vi.hoisted(() =>
  vi.fn(async () => ({ badges: [] as Array<{ actors: Array<{ id: string }> }> })),
);
vi.mock("../src/lib/api.ts", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../src/lib/api.ts")>()),
  listBadges,
}));
vi.mock("../src/lib/answerable.ts", () => ({
  useRcPolicies: () => ({}),
}));

const { ZoomControls } = await import("../src/components/ZoomControls.tsx");
const { FOLLOW_WORK_STORAGE_KEY } = await import("../src/lib/useFollowWork.ts");
const { useCanvasStore } = await import("../src/stores/canvasStore.ts");
const { useUiStore } = await import("../src/stores/uiStore.ts");
const { useViewportStore } = await import("../src/stores/viewportStore.ts");

const actor: Actor = { id: "usr_human", name: "Acme Owner" };
const otherHuman: Actor = { id: "usr_other", name: "Test Peer" };
const agent: Actor = { id: "usr_agent", name: "Acme Agent" };
const otherAgent: Actor = { id: "usr_other_agent", name: "Peer Agent" };
const ownUnenrolledAgent: Actor = { id: "usr_laptop_cli", name: "Laptop CLI" };
const unknownAgent: Actor = { id: "usr_unknown_agent", name: "Unowned Agent" };

function makeItem(id: string, by: Actor, x = 2400, y = 1800): Item {
  return {
    id,
    kind: "document",
    title: `Item ${id}`,
    x,
    y,
    width: 320,
    height: 200,
    createdAt: "2026-12-07T12:00:00.000Z",
    createdBy: by,
    updatedAt: "2026-12-07T12:00:00.000Z",
    updatedBy: by,
    versions: [],
    properties: {},
  } as unknown as Item;
}

let host: HTMLDivElement;
let root: Root;

beforeEach(() => {
  vi.useFakeTimers();
  localStorage.clear();
  glideToBox.mockReset();
  zoomBy.mockReset();
  zoomToFit.mockReset();
  zoomTo100.mockReset();
  listBadges.mockReset().mockResolvedValue({
    badges: [
      { actors: [{ id: actor.id }, { id: ownUnenrolledAgent.id }] },
      { actors: [{ id: otherHuman.id }, { id: unknownAgent.id }] },
    ],
  });
  useViewportStore.setState({ viewport: { tx: 0, ty: 0, scale: 1 } });
  useUiStore.setState({ followSessionId: null, hiddenChrome: ["zoom.undo"], selectedItemIds: [] });
  useCanvasStore.setState({
    canvasId: "prj_acme",
    canvas: {
      id: "prj_acme",
      title: "Acme",
      items: { itm_seed: makeItem("itm_seed", agent, 2200, 1400) },
      agents: {
        [agent.id]: { actor: agent, writtenBy: actor },
        [otherAgent.id]: { actor: otherAgent, writtenBy: otherHuman },
      },
      threads: {},
      trash: [],
    } as unknown as CanvasContents,
    actorJoins: {},
    sessions: [
      {
        sessionId: "ses_agent",
        actor: agent,
        kind: "cli",
        lastSeen: "2026-12-07T12:00:00.000Z",
      } as never,
      {
        sessionId: "ses_other_agent",
        actor: otherAgent,
        kind: "cli",
        lastSeen: "2026-12-07T12:00:00.000Z",
      } as never,
      {
        sessionId: "ses_laptop_cli",
        actor: ownUnenrolledAgent,
        kind: "cli",
        lastSeen: "2026-12-07T12:00:00.000Z",
      } as never,
      {
        sessionId: "ses_unknown_agent",
        actor: unknownAgent,
        kind: "cli",
        lastSeen: "2026-12-07T12:00:00.000Z",
      } as never,
    ],
    capability: "edit",
  });
  host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
});

afterEach(async () => {
  vi.useRealTimers();
  await act(async () => {
    root.unmount();
  });
  host.remove();
});

describe("ZoomControls vertical OS1 rail & Follow the work", () => {
  it("renders +, −, Fit view, and Follow the work (active by default) with left data-tip labels", async () => {
    await act(async () => {
      root.render(h(ZoomControls, { canvasId: "prj_acme", actor }));
    });
    const plus = host.querySelector<HTMLButtonElement>('button[aria-label="Zoom in"]')!;
    const minus = host.querySelector<HTMLButtonElement>('button[aria-label="Zoom out"]')!;
    const fit = host.querySelector<HTMLButtonElement>('button[aria-label="Fit view"]')!;
    const follow = host.querySelector<HTMLButtonElement>('button[aria-label="Follow the work"]')!;
    expect(fit.dataset.tip).toBe("Fit view");
    expect(follow.dataset.tip).toContain("Follow the work: the camera moves to show new work");
    expect(follow.getAttribute("aria-pressed")).toBe("true");

    plus.click();
    minus.click();
    fit.click();
    expect(zoomBy).toHaveBeenNthCalledWith(1, 1.25);
    expect(zoomBy).toHaveBeenNthCalledWith(2, 1 / 1.25);
    expect(zoomToFit).toHaveBeenCalledTimes(1);

    await act(async () => {
      follow.click();
    });
    expect(follow.getAttribute("aria-pressed")).toBe("false");
    expect(localStorage.getItem(FOLLOW_WORK_STORAGE_KEY)).toBe("0");
  });

  it("glides to live agent insertions, ignores seed/human items, and pauses 8s on manual pan", async () => {
    await act(async () => {
      root.render(h(ZoomControls, { canvasId: "prj_acme", actor }));
    });
    vi.advanceTimersByTime(300);
    expect(glideToBox).not.toHaveBeenCalled();

    // Human-authored item never moves the camera.
    act(() => {
      const cur = useCanvasStore.getState().canvas!;
      useCanvasStore.setState({
        canvas: { ...cur, items: { ...cur.items, itm_human: makeItem("itm_human", actor, 3000, 2000) } },
      });
    });
    vi.advanceTimersByTime(300);
    expect(glideToBox).not.toHaveBeenCalled();

    // Other people's agents and unknown-owner agents never move your camera (ADR 0321).
    act(() => {
      const cur = useCanvasStore.getState().canvas!;
      useCanvasStore.setState({
        canvas: {
          ...cur,
          items: {
            ...cur.items,
            itm_peer_bot: makeItem("itm_peer_bot", otherAgent, 3200, 2100),
            itm_unknown_bot: makeItem("itm_unknown_bot", unknownAgent, 3400, 2200),
          },
        },
      });
    });
    vi.advanceTimersByTime(300);
    expect(glideToBox).not.toHaveBeenCalled();

    // Live off-screen item from the viewer's own agent triggers glideToBox.
    act(() => {
      const cur = useCanvasStore.getState().canvas!;
      useCanvasStore.setState({
        canvas: { ...cur, items: { ...cur.items, itm_bot1: makeItem("itm_bot1", agent, 2600, 1900) } },
      });
    });
    vi.advanceTimersByTime(200);
    expect(glideToBox).toHaveBeenCalledTimes(1);
    expect(glideToBox).toHaveBeenCalledWith({ minX: 2600, minY: 1900, maxX: 2920, maxY: 2100 });

    // Resize, Fit view, and programmatic viewport changes do NOT pause following.
    const stage = document.createElement("div");
    stage.className = "canvas-viewport";
    host.appendChild(stage);
    act(() => {
      window.dispatchEvent(new Event("resize"));
      useViewportStore.setState({ viewport: { tx: -100, ty: -50, scale: 1 } });
      host.querySelector<HTMLButtonElement>('button[aria-label="Fit view"]')!.click();
    });
    act(() => {
      const cur = useCanvasStore.getState().canvas!;
      useCanvasStore.setState({
        canvas: { ...cur, items: { ...cur.items, itm_bot_after_fit: makeItem("itm_bot_after_fit", agent, 3100, 2000) } },
      });
    });
    vi.advanceTimersByTime(200);
    expect(glideToBox).toHaveBeenCalledTimes(2);

    // Wheel on the stage pauses following for 8s.
    act(() => {
      stage.dispatchEvent(new WheelEvent("wheel", { bubbles: true, deltaY: 40 }));
    });
    act(() => {
      const cur = useCanvasStore.getState().canvas!;
      useCanvasStore.setState({
        canvas: { ...cur, items: { ...cur.items, itm_bot2: makeItem("itm_bot2", agent, 3600, 2200) } },
      });
    });
    vi.advanceTimersByTime(500);
    expect(glideToBox).toHaveBeenCalledTimes(2);

    vi.advanceTimersByTime(8_000);
    expect(glideToBox).toHaveBeenCalledTimes(3);
  });

  it("pauses 8s on stage pointer interaction, canvas keystrokes outside inputs, and selection changes", async () => {
    await act(async () => {
      root.render(h(ZoomControls, { canvasId: "prj_acme", actor }));
    });
    const stage = document.createElement("div");
    stage.className = "canvas-viewport";
    document.body.appendChild(stage);
    const input = document.createElement("input");
    document.body.appendChild(input);
    try {
      const addAgentItem = (id: string, x: number) => {
        act(() => {
          const cur = useCanvasStore.getState().canvas!;
          useCanvasStore.setState({
            canvas: { ...cur, items: { ...cur.items, [id]: makeItem(id, agent, x, 1900) } },
          });
        });
      };

      // Typing inside an input does NOT pause follow.
      act(() => {
        input.dispatchEvent(new KeyboardEvent("keydown", { key: "a", bubbles: true }));
      });
      addAgentItem("itm_after_input", 2600);
      vi.advanceTimersByTime(200);
      expect(glideToBox).toHaveBeenCalledTimes(1);

      // Pressing Enter on Fit view does NOT pause follow.
      const fitBtn = host.querySelector<HTMLButtonElement>('button[aria-label="Fit view"]')!;
      act(() => {
        fitBtn.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
      });
      addAgentItem("itm_after_fit_key", 2900);
      vi.advanceTimersByTime(200);
      expect(glideToBox).toHaveBeenCalledTimes(2);

      // Stage pointerdown pauses for 8s.
      act(() => {
        stage.dispatchEvent(new Event("pointerdown", { bubbles: true }));
        window.dispatchEvent(new Event("pointerup", { bubbles: true }));
      });
      addAgentItem("itm_after_drag", 3200);
      vi.advanceTimersByTime(500);
      expect(glideToBox).toHaveBeenCalledTimes(2);
      vi.advanceTimersByTime(8_000);
      expect(glideToBox).toHaveBeenCalledTimes(3);

      // Canvas keystroke outside inputs pauses for 8s.
      act(() => {
        stage.dispatchEvent(new KeyboardEvent("keydown", { key: "v", bubbles: true }));
      });
      addAgentItem("itm_after_key", 3500);
      vi.advanceTimersByTime(500);
      expect(glideToBox).toHaveBeenCalledTimes(3);
      vi.advanceTimersByTime(8_000);
      expect(glideToBox).toHaveBeenCalledTimes(4);

      // Selection change pauses for 8s.
      act(() => {
        useUiStore.setState({ selectedItemIds: ["itm_seed"] });
      });
      addAgentItem("itm_after_select", 3800);
      vi.advanceTimersByTime(500);
      expect(glideToBox).toHaveBeenCalledTimes(4);
      vi.advanceTimersByTime(8_000);
      expect(glideToBox).toHaveBeenCalledTimes(5);
    } finally {
      stage.remove();
      input.remove();
    }
  });

  it("follows an un-enrolled CLI agent claimed on the viewer's own surface badge, not another account's badge", async () => {
    await act(async () => {
      root.render(h(ZoomControls, { canvasId: "prj_acme", actor }));
      await Promise.resolve();
      await Promise.resolve();
    });
    expect(listBadges).toHaveBeenCalledTimes(1);

    // Agent on another account's badge never moves the camera.
    act(() => {
      const cur = useCanvasStore.getState().canvas!;
      useCanvasStore.setState({
        canvas: { ...cur, items: { ...cur.items, itm_stranger: makeItem("itm_stranger", unknownAgent, 2900, 1800) } },
      });
    });
    vi.advanceTimersByTime(300);
    expect(glideToBox).not.toHaveBeenCalled();

    // Un-enrolled CLI agent sharing a badge with the viewer DOES trigger glideToBox.
    act(() => {
      const cur = useCanvasStore.getState().canvas!;
      useCanvasStore.setState({
        canvas: { ...cur, items: { ...cur.items, itm_cli: makeItem("itm_cli", ownUnenrolledAgent, 2700, 1700) } },
      });
    });
    vi.advanceTimersByTime(200);
    expect(glideToBox).toHaveBeenCalledTimes(1);
    expect(glideToBox).toHaveBeenCalledWith({ minX: 2700, minY: 1700, maxX: 3020, maxY: 1900 });
  });

  it("applies a 30s cooldown when listBadges fails so rapid presence updates do not storm retries", async () => {
    listBadges.mockReset().mockRejectedValue(new Error("ambiguous home"));
    await act(async () => {
      root.render(h(ZoomControls, { canvasId: "prj_acme", actor }));
      await Promise.resolve();
      await Promise.resolve();
    });
    expect(listBadges).toHaveBeenCalledTimes(1);

    // Repeated store emissions inside the 30s cooldown window trigger zero additional GETs.
    for (let i = 0; i < 5; i++) {
      act(() => {
        useCanvasStore.setState({ sessions: [...useCanvasStore.getState().sessions] });
      });
      await act(async () => {
        await Promise.resolve();
      });
    }
    expect(listBadges).toHaveBeenCalledTimes(1);

    // After 30s cooldown passes, the next emission retries once.
    vi.advanceTimersByTime(30_000);
    act(() => {
      useCanvasStore.setState({ sessions: [...useCanvasStore.getState().sessions] });
    });
    await act(async () => {
      await Promise.resolve();
    });
    expect(listBadges).toHaveBeenCalledTimes(2);
  });
});
