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
  glideToBox,
  zoomBy,
  zoomToFit,
  zoomTo100,
}));

const { ZoomControls } = await import("../src/components/ZoomControls.tsx");
const { FOLLOW_WORK_STORAGE_KEY } = await import("../src/lib/useFollowWork.ts");
const { useCanvasStore } = await import("../src/stores/canvasStore.ts");
const { useUiStore } = await import("../src/stores/uiStore.ts");
const { useViewportStore } = await import("../src/stores/viewportStore.ts");

const actor: Actor = { id: "usr_human", name: "Acme Owner" };
const agent: Actor = { id: "usr_agent", name: "Acme Agent" };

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
  useViewportStore.setState({ viewport: { tx: 0, ty: 0, scale: 1 } });
  useUiStore.setState({ followSessionId: null, hiddenChrome: ["zoom.undo"] });
  useCanvasStore.setState({
    canvasId: "prj_acme",
    canvas: {
      id: "prj_acme",
      title: "Acme",
      items: { itm_seed: makeItem("itm_seed", agent, 2200, 1400) },
      threads: {},
      trash: [],
    } as unknown as CanvasContents,
    sessions: [
      {
        sessionId: "ses_agent",
        actor: agent,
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

    // Live off-screen agent item triggers glideToBox.
    act(() => {
      const cur = useCanvasStore.getState().canvas!;
      useCanvasStore.setState({
        canvas: { ...cur, items: { ...cur.items, itm_bot1: makeItem("itm_bot1", agent, 2600, 1900) } },
      });
    });
    vi.advanceTimersByTime(200);
    expect(glideToBox).toHaveBeenCalledTimes(1);
    expect(glideToBox).toHaveBeenCalledWith({ minX: 2600, minY: 1900, maxX: 2920, maxY: 2100 });

    // Advance past self-glide window, then simulate manual pan -> pauses for 8s.
    vi.advanceTimersByTime(600);
    act(() => {
      useViewportStore.setState({ viewport: { tx: -100, ty: -50, scale: 1 } });
    });
    act(() => {
      const cur = useCanvasStore.getState().canvas!;
      useCanvasStore.setState({
        canvas: { ...cur, items: { ...cur.items, itm_bot2: makeItem("itm_bot2", agent, 3600, 2200) } },
      });
    });
    vi.advanceTimersByTime(500);
    expect(glideToBox).toHaveBeenCalledTimes(1);

    vi.advanceTimersByTime(8_000);
    expect(glideToBox).toHaveBeenCalledTimes(2);
  });
});
