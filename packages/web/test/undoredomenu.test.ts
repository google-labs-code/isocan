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

function fakeAnimation() {
  const anim = {
    cancel: vi.fn(),
    finished: Promise.resolve(),
  };
  return anim as unknown as Animation & { cancel: ReturnType<typeof vi.fn> };
}

function Harness() {
  const menu = useUiStore((s) => s.contextMenu);
  return h(
    "div",
    null,
    h(ZoomControls, { canvasId: "prj_acme", actor }),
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
    queueChromeFlight("zoom.undo", { undo: rect(10, 20, 22, 22) }, 124, 1000);
    expect(consumeChromeFlight("zoom.undo", 1200)?.containerWidth).toBe(124);
    expect(consumeChromeFlight("zoom.undo", 1200)).toBeNull();

    queueChromeFlight("zoom.undo", { undo: rect(10, 20, 22, 22) }, 124, 1000);
    expect(consumeChromeFlight("zoom.undo", 2500)).toBeNull();
  });

  it("clears any pending flight when the control is hidden again", () => {
    queueChromeFlight("zoom.undo", { undo: rect(10, 20, 22, 22) }, 124, 1000);
    hideChrome("zoom.undo");
    expect(consumeChromeFlight("zoom.undo", 1050)).toBeNull();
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
    useUiStore.setState({ contextMenu: null, hiddenChrome: [] });
    clearChromeFlight("zoom.undo");
  });

  it("opens above .zoom-controls with undo/redo icon chips and flies both buttons into place", () => {
    const calls: { el: Element; keyframes: Keyframe[]; opts: KeyframeAnimationOptions }[] = [];
    HTMLElement.prototype.animate = function (
      this: HTMLElement,
      keyframes: Keyframe[] | PropertyIndexedKeyframes | null,
      options?: number | KeyframeAnimationOptions,
    ) {
      calls.push({
        el: this,
        keyframes: Array.isArray(keyframes) ? keyframes : [],
        opts: typeof options === "object" && options ? options : {},
      });
      return fakeAnimation();
    };

    const getRectSpy = vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(function (this: HTMLElement) {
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

    try {
      root = createRoot(host);
      // Wrap in StrictMode to prove the single-use flight survives dev double-effects.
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
      expect(calls[1]!.el).toBe(buttons[0]);
      expect(calls[1]!.opts.delay).toBe(0);
      expect(calls[1]!.opts.fill).toBe("backwards");
      expect(calls[2]!.el).toBe(buttons[1]);
      expect(calls[2]!.opts.delay).toBe(45);
      expect(calls[2]!.opts.fill).toBe("backwards");
    } finally {
      getRectSpy.mockRestore();
    }
  });

  it("replays a queued flight across StrictMode's dev double-mount", () => {
    useUiStore.setState({ hiddenChrome: [] });
    queueChromeFlight(
      "zoom.undo",
      { undo: rect(1048, 624, 22, 22), redo: rect(1074, 624, 22, 22) },
      124,
    );
    const created: ReturnType<typeof fakeAnimation>[] = [];
    HTMLElement.prototype.animate = function () {
      const a = fakeAnimation();
      created.push(a);
      return a;
    };
    const getRectSpy = vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(function (this: HTMLElement) {
      if (this.classList.contains("zoom-controls")) return rect(1070, 664, 194, 40);
      if (this.tagName === "BUTTON" && this.textContent === UNDO_GLYPH) return rect(1077, 669, 28, 30);
      if (this.tagName === "BUTTON" && this.textContent === REDO_GLYPH) return rect(1110, 669, 28, 30);
      return rect(0, 0, 0, 0);
    });
    try {
      root = createRoot(host);
      act(() => root.render(h(StrictMode, null, h(Harness))));
      expect(created).toHaveLength(6);
      for (const a of created.slice(0, 3)) expect(a.cancel).toHaveBeenCalledTimes(1);
      for (const a of created.slice(3)) expect(a.cancel).not.toHaveBeenCalled();
    } finally {
      getRectSpy.mockRestore();
    }
  });

  it("restores and flies in when activated from the keyboard with Enter", () => {
    const animateSpy = vi.fn(() => fakeAnimation());
    HTMLElement.prototype.animate = animateSpy;
    const getRectSpy = vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(function (this: HTMLElement) {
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
    try {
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
    } finally {
      getRectSpy.mockRestore();
    }
  });

  it("drops a queued flight on a read-only canvas without animating", () => {
    useCanvasStore.setState({ capability: "read" } as never);
    useUiStore.setState({ hiddenChrome: [] });
    queueChromeFlight("zoom.undo", { undo: rect(1048, 624, 22, 22) }, 124);
    const animateSpy = vi.fn(() => fakeAnimation());
    HTMLElement.prototype.animate = animateSpy;
    root = createRoot(host);
    act(() => root.render(h(Harness)));
    expect(animateSpy).not.toHaveBeenCalled();
    expect(consumeChromeFlight("zoom.undo")).toBeNull();
  });

  it("anchors Hide undo and redo above .zoom-controls as well", () => {
    useUiStore.setState({ hiddenChrome: [] });
    const getRectSpy = vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(function (this: HTMLElement) {
      if (this.classList.contains("zoom-controls")) return rect(1070, 664, 194, 40);
      if (this.classList.contains("context-menu")) return rect(0, 0, 320, 72);
      return rect(0, 0, 0, 0);
    });
    try {
      root = createRoot(host);
      act(() => root.render(h(Harness)));
      const undoBtn = host.querySelector<HTMLButtonElement>(".zoom-controls button.btn.icon")!;
      act(() => {
        undoBtn.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true, clientX: 1088, clientY: 684 }));
      });
      const menu = host.querySelector<HTMLDivElement>(".context-menu")!;
      expect(menu.style.left).toBe("944px");
      expect(menu.style.top).toBe("584px");
    } finally {
      getRectSpy.mockRestore();
    }
  });

  it("skips WAAPI animations when prefers-reduced-motion is enabled", () => {
    window.matchMedia = vi.fn().mockReturnValue({ matches: true }) as typeof window.matchMedia;
    const animateSpy = vi.fn(() => fakeAnimation());
    HTMLElement.prototype.animate = animateSpy;
    const getRectSpy = vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(function (this: HTMLElement) {
      if (this.classList.contains("zoom-controls")) return rect(1140, 664, 124, 40);
      if (this.classList.contains("context-menu")) return rect(0, 0, 230, 42);
      if (this.dataset.restoreChip === "undo") return rect(1048, 624, 22, 22);
      if (this.dataset.restoreChip === "redo") return rect(1074, 624, 22, 22);
      return rect(1077, 669, 28, 30);
    });
    try {
      root = createRoot(host);
      act(() => root.render(h(Harness)));
      const bar = host.querySelector<HTMLDivElement>(".zoom-controls")!;
      act(() => {
        bar.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true, clientX: 1200, clientY: 684 }));
      });
      act(() => host.querySelector<HTMLButtonElement>(".context-item")!.click());
      expect(useUiStore.getState().hiddenChrome).not.toContain("zoom.undo");
      expect(animateSpy).not.toHaveBeenCalled();
    } finally {
      getRectSpy.mockRestore();
    }
  });
});
