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
import { StrictMode, act, createElement as h } from "react";
import { createRoot, type Root } from "react-dom/client";
import { ContextMenu, placeMenu } from "../src/components/ContextMenu.tsx";
import { ZoomControls } from "../src/components/ZoomControls.tsx";
import {
  REDO_GLYPH,
  UNDO_GLYPH,
  clearChromeFlight,
  computeFlightKeyframes,
  consumeChromeFlight,
  hideChrome,
  isChromeFlightFresh,
  queueChromeFlight,
} from "../src/lib/hideable.ts";
import { useCanvasStore } from "../src/stores/canvasStore.ts";
import { useUiStore } from "../src/stores/uiStore.ts";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const actor = { id: "usr_acme", name: "Acme" };

function rect(left: number, top: number, width: number, height: number): DOMRect {
  return {
    left,
    top,
    width,
    height,
    right: left + width,
    bottom: top + height,
    x: left,
    y: top,
    toJSON: () => ({}),
  } as DOMRect;
}

interface DeferredAnimation {
  anim: Animation & { cancel: ReturnType<typeof vi.fn> };
  resolve: () => void;
  reject: (err?: unknown) => void;
}

function deferredAnimation(): DeferredAnimation {
  let resolve!: () => void;
  let reject!: (err?: unknown) => void;
  const finished = new Promise<void>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  const anim = {
    cancel: vi.fn(),
    finished,
  } as unknown as Animation & { cancel: ReturnType<typeof vi.fn> };
  return { anim, resolve, reject };
}

function fakeAnimation() {
  const anim = {
    cancel: vi.fn(),
    finished: Promise.resolve(),
  };
  return anim as unknown as Animation & { cancel: ReturnType<typeof vi.fn> };
}

function Harness({ dual = false }: { dual?: boolean }) {
  const menu = useUiStore((s) => s.contextMenu);
  return h(
    "div",
    null,
    dual
      ? h("div", { "data-shell": "desktop-hidden" }, h(ZoomControls, { canvasId: "prj_acme", actor }))
      : null,
    h("div", { "data-shell": "visible" }, h(ZoomControls, { canvasId: "prj_acme", actor })),
    menu
      ? h(ContextMenu, {
          at: menu.at,
          entries: menu.entries,
          onClose: () => useUiStore.getState().setContextMenu(null),
        })
      : null,
  );
}

describe("placeMenu", () => {
  it("keeps default pointer menus inside the viewport with an 8px margin", () => {
    expect(placeMenu({ x: 100, y: 120 }, { width: 200, height: 80 }, { width: 1280, height: 720 })).toEqual({
      left: 100,
      top: 120,
    });
    expect(placeMenu({ x: 1200, y: 700 }, { width: 200, height: 80 }, { width: 1280, height: 720 })).toEqual({
      left: 1072,
      top: 632,
    });
  });

  it("places above + right-aligned menus cleanly above their control and flush right", () => {
    // `.zoom-controls` at right=1264, top=664 → anchor at x=1264, y=656 (8px gap).
    const pos = placeMenu(
      { x: 1264, y: 656, above: true, alignRight: true },
      { width: 230, height: 42 },
      { width: 1280, height: 720 },
    );
    expect(pos).toEqual({ left: 1034, top: 614 });
    expect(pos.top + 42).toBe(656);
    expect(pos.left + 230).toBe(1264);
  });

  it("clamps above + right-aligned menus into the viewport on tiny screens", () => {
    expect(
      placeMenu(
        { x: 150, y: 30, above: true, alignRight: true },
        { width: 230, height: 42 },
        { width: 320, height: 240 },
      ),
    ).toEqual({ left: 8, top: 8 });
  });
});

describe("chrome restore flight helpers", () => {
  afterEach(() => clearChromeFlight("zoom.undo"));

  it("consumes a queued flight once and drops stale entries past the TTL", () => {
    queueChromeFlight("zoom.undo", { undo: rect(10, 20, 22, 22) }, { containerWidth: 124, now: 1000 });
    expect(consumeChromeFlight("zoom.undo", null, 1200)?.containerWidth).toBe(124);
    expect(consumeChromeFlight("zoom.undo", null, 1200)).toBeNull();

    queueChromeFlight("zoom.undo", { undo: rect(10, 20, 22, 22) }, { containerWidth: 124, now: 1000 });
    expect(isChromeFlightFresh({ id: "zoom.undo", parts: {}, at: 1000 }, 2000)).toBe(true);
    expect(isChromeFlightFresh({ id: "zoom.undo", parts: {}, at: 1000 }, 2001)).toBe(false);
    expect(consumeChromeFlight("zoom.undo", null, 2500)).toBeNull();
  });

  it("leaves an anchored flight queued when a different mounted bar checks first", () => {
    const hiddenBar = document.createElement("div");
    const phoneBar = document.createElement("div");
    queueChromeFlight("zoom.undo", { undo: rect(10, 20, 22, 22) }, { containerWidth: 124, anchor: phoneBar, now: 1000 });
    expect(consumeChromeFlight("zoom.undo", hiddenBar, 1050)).toBeNull();
    expect(consumeChromeFlight("zoom.undo", null, 1050)).toBeNull();
    expect(consumeChromeFlight("zoom.undo", phoneBar, 1050)?.anchor).toBe(phoneBar);
    expect(consumeChromeFlight("zoom.undo", phoneBar, 1050)).toBeNull();
  });

  it("clears any pending flight when the control is hidden again", () => {
    queueChromeFlight("zoom.undo", { undo: rect(10, 20, 22, 22) }, { containerWidth: 124, now: 1000 });
    hideChrome("zoom.undo");
    expect(consumeChromeFlight("zoom.undo", null, 1050)).toBeNull();
  });

  it("computes FLIP keyframes from preview chip to resting button slot and rejects zero rects", () => {
    expect(computeFlightKeyframes(rect(0, 0, 0, 0), rect(100, 100, 28, 30))).toBeNull();
    const frames = computeFlightKeyframes(rect(1058, 622, 22, 22), rect(1077, 669, 28, 30));
    expect(frames).toHaveLength(3);
    expect(frames![0]!.transform).toContain("translate(-22px, -51px)");
    expect(frames![2]!.transform).toBe("translate(0px, 0px) scale(1)");
  });
});

describe("Show undo and redo context menu & fly-in", () => {
  let host: HTMLDivElement;
  let root: Root;
  const origInnerWidth = window.innerWidth;
  const origInnerHeight = window.innerHeight;
  const origMatchMedia = window.matchMedia;
  const origAnimate = HTMLElement.prototype.animate;

  function mockVisibleRects() {
    return vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(function (this: HTMLElement) {
      if (this.closest('[data-shell="desktop-hidden"]')) return rect(0, 0, 0, 0);
      if (this.classList.contains("zoom-controls")) {
        const expanded = this.querySelectorAll("button.btn.icon").length === 2;
        return expanded ? rect(1070, 664, 194, 40) : rect(1140, 664, 124, 40);
      }
      if (this.classList.contains("context-menu")) return rect(0, 0, 230, 42);
      if (this.dataset.restoreChip === "undo") return rect(1048, 624, 22, 22);
      if (this.dataset.restoreChip === "redo") return rect(1074, 624, 22, 22);
      if (this.tagName === "BUTTON" && this.textContent === UNDO_GLYPH) return rect(1077, 669, 28, 30);
      if (this.tagName === "BUTTON" && this.textContent === REDO_GLYPH) return rect(1110, 669, 28, 30);
      return rect(0, 0, 0, 0);
    });
  }

  beforeEach(() => {
    host = document.createElement("div");
    document.body.appendChild(host);
    Object.defineProperty(window, "innerWidth", { value: 1280, configurable: true });
    Object.defineProperty(window, "innerHeight", { value: 720, configurable: true });
    window.matchMedia = vi.fn().mockReturnValue({ matches: false }) as typeof window.matchMedia;
    useCanvasStore.setState({ capability: "edit" } as never);
    useUiStore.setState({ contextMenu: null, hiddenChrome: ["zoom.undo"] });
    clearChromeFlight("zoom.undo");
  });

  afterEach(() => {
    act(() => root?.unmount());
    host.remove();
    Object.defineProperty(window, "innerWidth", { value: origInnerWidth, configurable: true });
    Object.defineProperty(window, "innerHeight", { value: origInnerHeight, configurable: true });
    window.matchMedia = origMatchMedia;
    HTMLElement.prototype.animate = origAnimate;
    vi.restoreAllMocks();
    useUiStore.setState({ contextMenu: null, hiddenChrome: [] });
    clearChromeFlight("zoom.undo");
  });

  it("opens above .zoom-controls with undo/redo icon chips, disables pointer-events mid-flight, and restores on finish", async () => {
    const calls: { el: Element; keyframes: Keyframe[]; opts: KeyframeAnimationOptions; d: DeferredAnimation }[] = [];
    HTMLElement.prototype.animate = function (
      this: HTMLElement,
      keyframes: Keyframe[] | PropertyIndexedKeyframes | null,
      options?: number | KeyframeAnimationOptions,
    ) {
      const d = deferredAnimation();
      calls.push({
        el: this,
        keyframes: Array.isArray(keyframes) ? keyframes : [],
        opts: typeof options === "object" && options ? options : {},
        d,
      });
      return d.anim;
    };

    mockVisibleRects();
    root = createRoot(host);
    act(() => root.render(h(StrictMode, null, h(Harness))));

    const bar = host.querySelector<HTMLDivElement>(".zoom-controls")!;
    act(() => {
      bar.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true, clientX: 1200, clientY: 684 }));
    });

    const menu = host.querySelector<HTMLDivElement>(".context-menu")!;
    expect(menu).toBeTruthy();
    expect(menu.style.left).toBe("1034px");
    expect(menu.style.top).toBe("614px");

    const chips = [...menu.querySelectorAll<HTMLSpanElement>(".restore-chip")];
    expect(chips.map((c) => c.textContent)).toEqual([UNDO_GLYPH, REDO_GLYPH]);
    expect(menu.querySelector(".restore-chips")?.getAttribute("aria-hidden")).toBe("true");
    expect(menu.textContent).toContain("Show undo and redo");

    const item = menu.querySelector<HTMLButtonElement>(".context-item")!;
    act(() => item.click());

    expect(useUiStore.getState().hiddenChrome).not.toContain("zoom.undo");
    expect(host.querySelector(".context-menu")).toBeNull();
    const buttons = [...host.querySelectorAll<HTMLButtonElement>(".zoom-controls button.btn.icon")];
    expect(buttons.map((b) => b.textContent)).toEqual([UNDO_GLYPH, REDO_GLYPH]);

    expect(calls).toHaveLength(3);
    expect(calls[0]!.el).toBe(bar);
    expect(calls[0]!.keyframes).toEqual([{ width: "124px" }, { width: "194px" }]);

    // Undo chip center (1059, 635) → button center (1091, 684) => dx=-32, dy=-49.
    expect(calls[1]!.el).toBe(buttons[0]);
    expect(calls[1]!.keyframes[0]!.transform).toContain("translate(-32px, -49px)");
    expect(calls[1]!.keyframes[2]!.transform).toBe("translate(0px, 0px) scale(1)");
    expect(calls[1]!.opts.delay).toBe(0);
    expect(calls[1]!.opts.fill).toBe("backwards");

    // Redo chip center (1085, 635) → button center (1124, 684) => dx=-39, dy=-49.
    expect(calls[2]!.el).toBe(buttons[1]);
    expect(calls[2]!.keyframes[0]!.transform).toContain("translate(-39px, -49px)");
    expect(calls[2]!.keyframes[2]!.transform).toBe("translate(0px, 0px) scale(1)");
    expect(calls[2]!.opts.delay).toBe(45);
    expect(calls[2]!.opts.fill).toBe("backwards");

    // Flying buttons ignore clicks while moving so a double-click cannot fire undo/redo.
    expect(buttons[0]!.style.pointerEvents).toBe("none");
    expect(buttons[1]!.style.pointerEvents).toBe("none");

    await act(async () => {
      for (const c of calls) c.d.resolve();
      await Promise.resolve();
    });
    expect(buttons[0]!.style.pointerEvents).toBe("");
    expect(buttons[1]!.style.pointerEvents).toBe("");
  });

  it("animates the visible phone bar when a hidden desktop ZoomControls is mounted first", () => {
    const animatedEls: Element[] = [];
    HTMLElement.prototype.animate = function (this: HTMLElement) {
      animatedEls.push(this);
      return fakeAnimation();
    };
    mockVisibleRects();

    root = createRoot(host);
    act(() => root.render(h(Harness, { dual: true })));

    const visibleBar = host.querySelector<HTMLDivElement>('[data-shell="visible"] .zoom-controls')!;
    act(() => {
      visibleBar.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true, clientX: 1200, clientY: 684 }));
    });
    act(() => host.querySelector<HTMLButtonElement>(".context-item")!.click());

    const visibleButtons = [...visibleBar.querySelectorAll<HTMLButtonElement>("button.btn.icon")];
    expect(animatedEls).toEqual([visibleBar, visibleButtons[0], visibleButtons[1]]);
  });

  it("cancels all animations and restores pointer-events when hidden mid-flight, then flies cleanly on next Show", () => {
    const rounds: DeferredAnimation[] = [];
    HTMLElement.prototype.animate = function () {
      const d = deferredAnimation();
      rounds.push(d);
      return d.anim;
    };
    mockVisibleRects();

    root = createRoot(host);
    act(() => root.render(h(Harness)));
    const bar = host.querySelector<HTMLDivElement>(".zoom-controls")!;

    act(() => {
      bar.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true, clientX: 1200, clientY: 684 }));
    });
    act(() => host.querySelector<HTMLButtonElement>(".context-item")!.click());
    expect(rounds).toHaveLength(3);
    const firstButtons = [...bar.querySelectorAll<HTMLButtonElement>("button.btn.icon")];
    expect(firstButtons[0]!.style.pointerEvents).toBe("none");

    // Hide mid-flight before promises settle.
    act(() => hideChrome("zoom.undo"));
    for (const d of rounds) expect(d.anim.cancel).toHaveBeenCalledTimes(1);
    expect(firstButtons[0]!.style.pointerEvents).toBe("");
    expect(firstButtons[1]!.style.pointerEvents).toBe("");

    // Show again → fresh 3 animations.
    act(() => {
      bar.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true, clientX: 1200, clientY: 684 }));
    });
    act(() => host.querySelector<HTMLButtonElement>(".context-item")!.click());
    expect(rounds).toHaveLength(6);
    for (const d of rounds.slice(3)) expect(d.anim.cancel).not.toHaveBeenCalled();
  });

  it("handles rejected animation.finished promises cleanly and restores pointer-events", async () => {
    const created: DeferredAnimation[] = [];
    HTMLElement.prototype.animate = function () {
      const d = deferredAnimation();
      created.push(d);
      return d.anim;
    };
    mockVisibleRects();

    root = createRoot(host);
    act(() => root.render(h(Harness)));
    const bar = host.querySelector<HTMLDivElement>(".zoom-controls")!;
    act(() => {
      bar.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true, clientX: 1200, clientY: 684 }));
    });
    act(() => host.querySelector<HTMLButtonElement>(".context-item")!.click());
    const buttons = [...bar.querySelectorAll<HTMLButtonElement>("button.btn.icon")];
    expect(buttons[0]!.style.pointerEvents).toBe("none");

    await act(async () => {
      for (const d of created) d.reject(new DOMException("aborted", "AbortError"));
      await Promise.resolve();
    });
    expect(buttons[0]!.style.pointerEvents).toBe("");
    expect(buttons[1]!.style.pointerEvents).toBe("");
  });

  it("restores cleanly without throwing when Element.prototype.animate is absent", () => {
    HTMLElement.prototype.animate = undefined as unknown as typeof HTMLElement.prototype.animate;
    mockVisibleRects();

    root = createRoot(host);
    act(() => root.render(h(Harness)));
    const bar = host.querySelector<HTMLDivElement>(".zoom-controls")!;
    act(() => {
      bar.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true, clientX: 1200, clientY: 684 }));
    });
    act(() => host.querySelector<HTMLButtonElement>(".context-item")!.click());

    const buttons = [...bar.querySelectorAll<HTMLButtonElement>("button.btn.icon")];
    expect(buttons.map((b) => b.textContent)).toEqual([UNDO_GLYPH, REDO_GLYPH]);
    expect(buttons[0]!.style.pointerEvents).toBe("");
    expect(buttons[1]!.style.pointerEvents).toBe("");
  });

  it("replays a fresh queued flight across StrictMode's dev double-mount", () => {
    useUiStore.setState({ hiddenChrome: [] });
    queueChromeFlight(
      "zoom.undo",
      { undo: rect(1048, 624, 22, 22), redo: rect(1074, 624, 22, 22) },
      { containerWidth: 124 },
    );
    const created: ReturnType<typeof fakeAnimation>[] = [];
    HTMLElement.prototype.animate = function () {
      const a = fakeAnimation();
      created.push(a);
      return a;
    };
    mockVisibleRects();

    root = createRoot(host);
    act(() => root.render(h(StrictMode, null, h(Harness))));
    expect(created).toHaveLength(6);
    for (const a of created.slice(0, 3)) expect(a.cancel).toHaveBeenCalledTimes(1);
    for (const a of created.slice(3)) expect(a.cancel).not.toHaveBeenCalled();
  });

  it("does not replay an expired activeFlightRef if the clock passes FLIGHT_TTL_MS before re-setup", () => {
    useUiStore.setState({ hiddenChrome: [] });
    let now = 10_000;
    vi.spyOn(Date, "now").mockImplementation(() => now);
    queueChromeFlight(
      "zoom.undo",
      { undo: rect(1048, 624, 22, 22), redo: rect(1074, 624, 22, 22) },
      { containerWidth: 124, now },
    );
    const created: ReturnType<typeof fakeAnimation>[] = [];
    HTMLElement.prototype.animate = function () {
      const a = fakeAnimation();
      // Advance clock past TTL right when cleanup cancels the first pass.
      a.cancel.mockImplementation(() => {
        now = 12_000;
      });
      created.push(a);
      return a;
    };
    mockVisibleRects();

    root = createRoot(host);
    act(() => root.render(h(StrictMode, null, h(Harness))));
    // First mount pass animated (3 calls), cleanup advanced clock past TTL, second pass skipped replay.
    expect(created).toHaveLength(3);
    for (const a of created) expect(a.cancel).toHaveBeenCalledTimes(1);
  });

  it("restores and flies in when activated from the keyboard with Enter", () => {
    const animateSpy = vi.fn(() => fakeAnimation());
    HTMLElement.prototype.animate = animateSpy;
    mockVisibleRects();

    root = createRoot(host);
    act(() => root.render(h(Harness)));
    const bar = host.querySelector<HTMLDivElement>(".zoom-controls")!;
    act(() => {
      bar.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true, clientX: 1200, clientY: 684 }));
    });
    act(() => {
      document.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true }));
    });
    expect(useUiStore.getState().hiddenChrome).not.toContain("zoom.undo");
    expect(animateSpy).toHaveBeenCalledTimes(3);
  });

  it("does not offer Show undo and redo and drops queued flights on a read-only canvas", () => {
    useCanvasStore.setState({ capability: "read" } as never);
    const animateSpy = vi.fn(() => fakeAnimation());
    HTMLElement.prototype.animate = animateSpy;
    mockVisibleRects();

    root = createRoot(host);
    act(() => root.render(h(Harness)));
    const bar = host.querySelector<HTMLDivElement>(".zoom-controls")!;
    act(() => {
      bar.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true, clientX: 1200, clientY: 684 }));
    });
    expect(host.querySelector(".context-menu")).toBeNull();

    queueChromeFlight("zoom.undo", { undo: rect(1048, 624, 22, 22) }, { containerWidth: 124 });
    act(() => useUiStore.setState({ hiddenChrome: [] }));
    expect(animateSpy).not.toHaveBeenCalled();
    expect(consumeChromeFlight("zoom.undo")).toBeNull();
  });

  it("anchors Hide undo and redo above .zoom-controls as well", () => {
    useUiStore.setState({ hiddenChrome: [] });
    vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(function (this: HTMLElement) {
      if (this.classList.contains("zoom-controls")) return rect(1070, 664, 194, 40);
      if (this.classList.contains("context-menu")) return rect(0, 0, 320, 72);
      return rect(0, 0, 0, 0);
    });

    root = createRoot(host);
    act(() => root.render(h(Harness)));
    const undoBtn = host.querySelector<HTMLButtonElement>(".zoom-controls button.btn.icon")!;
    act(() => {
      undoBtn.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true, clientX: 1088, clientY: 684 }));
    });
    const menu = host.querySelector<HTMLDivElement>(".context-menu")!;
    expect(menu.style.left).toBe("944px");
    expect(menu.style.top).toBe("584px");
  });

  it("skips WAAPI animations when prefers-reduced-motion is enabled", () => {
    window.matchMedia = vi.fn().mockReturnValue({ matches: true }) as typeof window.matchMedia;
    const animateSpy = vi.fn(() => fakeAnimation());
    HTMLElement.prototype.animate = animateSpy;
    mockVisibleRects();

    root = createRoot(host);
    act(() => root.render(h(Harness)));
    const bar = host.querySelector<HTMLDivElement>(".zoom-controls")!;
    act(() => {
      bar.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true, clientX: 1200, clientY: 684 }));
    });
    act(() => host.querySelector<HTMLButtonElement>(".context-item")!.click());
    expect(useUiStore.getState().hiddenChrome).not.toContain("zoom.undo");
    expect(animateSpy).not.toHaveBeenCalled();
  });
});
