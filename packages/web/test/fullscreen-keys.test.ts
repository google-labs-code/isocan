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

import { act, createElement as h } from "react";
import { createRoot, type Root } from "react-dom/client";
import { MemoryRouter, Route, Routes, useLocation, useParams } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Actor, Canvas, CanvasContents, Item } from "@isocan/core";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

vi.mock("../src/components/ArtifactStage.tsx", () => ({
  ArtifactStage: ({ itemId }: { itemId: string }) => h("div", { "data-stage-item": itemId }),
}));
vi.mock("../src/components/LazyMorphStage.tsx", () => ({
  LazyMorphStage: () => null,
}));
vi.mock("../src/components/FocusHeader.tsx", () => ({
  FocusHeader: () => h("div", { className: "fs-bar" }, h("button", { type: "button", id: "auto-btn" }, "Auto")),
}));
vi.mock("../src/components/ItemView.tsx", () => ({
  VersionContent: ({ blobHash }: { blobHash: string }) => h("div", { "data-blob": blobHash }),
}));
vi.mock("../src/components/Inbox.tsx", () => ({
  Inbox: () => null,
}));
vi.mock("../src/lib/phone.ts", () => ({
  usePhone: () => false,
}));
vi.mock("../src/lib/zoomactions.ts", () => ({
  revealItem: () => {},
}));

import { FullScreen } from "../src/components/FullScreen.tsx";
import { Viewer } from "../src/components/Viewer.tsx";
import { Navigation } from "../src/components/Navigation.tsx";
import { useCanvasStore } from "../src/stores/canvasStore.ts";
import { useUiStore } from "../src/stores/uiStore.ts";

const actor: Actor = { id: "usr_owner", name: "Acme Owner" };
const record: Canvas = {
  id: "prj_deck",
  title: "Acme Deck",
  description: "",
  properties: {},
  createdAt: "2026-12-01T00:00:00Z",
  updatedAt: "2026-12-01T00:00:00Z",
  createdBy: actor,
  updatedBy: actor,
};

function makeSlide(id: string, x: number): Item {
  return {
    id,
    title: id.toUpperCase(),
    description: "",
    x,
    y: 0,
    width: 800,
    height: 450,
    createdAt: "2026-12-01T00:00:00Z",
    updatedAt: "2026-12-01T00:00:00Z",
    createdBy: actor,
    updatedBy: actor,
    versions: [
      {
        id: `ver_${id}`,
        blobHash: `hash_${id}`,
        mimeType: "image/png",
        filename: `${id}.png`,
        size: 1,
        createdAt: "2026-12-01T00:00:00Z",
        createdBy: actor,
      },
    ],
    currentVersionId: `ver_${id}`,
    properties: { slide: "yes" },
    reactions: {},
  } as Item;
}

const deckCanvas: CanvasContents = {
  items: {
    s1: makeSlide("s1", 0),
    s2: makeSlide("s2", 900),
    s3: makeSlide("s3", 1800),
  },
  threads: {},
  edges: {},
} as unknown as CanvasContents;

function currentPath(host: HTMLElement): string {
  return host.querySelector("[data-path]")?.getAttribute("data-path") ?? "";
}

function PathTracker() {
  const { pathname } = useLocation();
  return h("span", { "data-path": pathname });
}

function FullScreenRoute() {
  const { itemId = "s1" } = useParams();
  return h(FullScreen, {
    canvasId: "prj_deck",
    itemId,
    actor,
    onIdentity: () => {},
  });
}

function ViewerRoute() {
  const { itemId = null } = useParams();
  return h(Viewer, { canvasId: "prj_deck", itemId });
}

function pressKey(
  key: string,
  opts: Partial<KeyboardEventInit> & { target?: EventTarget } = {},
): KeyboardEvent {
  const { target, ...init } = opts;
  const ev = new KeyboardEvent("keydown", {
    key,
    bubbles: true,
    cancelable: true,
    ...init,
  });
  act(() => {
    (target ?? window).dispatchEvent(ev);
  });
  return ev;
}

describe("mounted presentation keyboard behavior", () => {
  let host: HTMLDivElement;
  let root: Root;

  beforeEach(() => {
    if (typeof window.matchMedia !== "function") {
      window.matchMedia = (() => ({
        matches: true,
        media: "",
        onchange: null,
        addEventListener: () => {},
        removeEventListener: () => {},
        addListener: () => {},
        removeListener: () => {},
        dispatchEvent: () => false,
      })) as unknown as typeof window.matchMedia;
    }
    host = document.createElement("div");
    document.body.appendChild(host);
    root = createRoot(host);
    useCanvasStore.setState({
      canvasId: "prj_deck",
      canvas: deckCanvas,
      record,
      connection: "live",
    });
    useUiStore.setState({
      uiHidden: false,
      autoAdvance: false,
      presenterNotes: false,
    });
  });

  afterEach(() => {
    act(() => {
      root.unmount();
    });
    host.remove();
  });

  it("advances and reverses slides in FullScreen with Space, Shift+Space, Enter, Shift+Enter, Backspace, Home, End, and blocks propagation underneath", () => {
    const bubbleSeen: string[] = [];
    const onBubble = (e: KeyboardEvent) => bubbleSeen.push(e.key);
    window.addEventListener("keydown", onBubble);
    try {
      act(() => {
        root.render(
          h(
            MemoryRouter,
            { initialEntries: ["/p/prj_deck/i/s1"] },
            h(PathTracker),
            h(
              Routes,
              null,
              h(Route, { path: "/p/prj_deck/i/:itemId", element: h(FullScreenRoute) }),
              h(Route, { path: "/p/prj_deck", element: h("div", { "data-canvas": "1" }) }),
            ),
          ),
        );
      });

      expect(currentPath(host)).toBe("/p/prj_deck/i/s1");

      // Space advances s1 -> s2 and stops propagation so CanvasViewport stays quiet.
      const sp = pressKey(" ", { code: "Space", target: document.body });
      expect(sp.defaultPrevented).toBe(true);
      expect(currentPath(host)).toBe("/p/prj_deck/i/s2");
      expect(bubbleSeen).toEqual([]);

      // Autorepeated Space does NOT skip past s2, still cancels default & stops propagation.
      const spRepeat = pressKey(" ", { code: "Space", repeat: true, target: document.body });
      expect(spRepeat.defaultPrevented).toBe(true);
      expect(currentPath(host)).toBe("/p/prj_deck/i/s2");

      // Enter advances s2 -> s3.
      pressKey("Enter", { target: document.body });
      expect(currentPath(host)).toBe("/p/prj_deck/i/s3");

      // Forward Space on last slide wraps to first (s3 -> s1).
      pressKey(" ", { code: "Space", target: document.body });
      expect(currentPath(host)).toBe("/p/prj_deck/i/s1");

      // Backspace on first slide stays put.
      pressKey("Backspace", { target: document.body });
      expect(currentPath(host)).toBe("/p/prj_deck/i/s1");

      // End jumps to last (s3), Shift+Space reverses s3 -> s2, Shift+Enter reverses s2 -> s1.
      pressKey("End", { target: document.body });
      expect(currentPath(host)).toBe("/p/prj_deck/i/s3");
      pressKey(" ", { code: "Space", shiftKey: true, target: document.body });
      expect(currentPath(host)).toBe("/p/prj_deck/i/s2");
      pressKey("Enter", { shiftKey: true, target: document.body });
      expect(currentPath(host)).toBe("/p/prj_deck/i/s1");

      // Jump to s3 with 9, back to s2 with Backspace, Home -> s1.
      pressKey("9", { target: document.body });
      expect(currentPath(host)).toBe("/p/prj_deck/i/s3");
      pressKey("Backspace", { target: document.body });
      expect(currentPath(host)).toBe("/p/prj_deck/i/s2");
      pressKey("Home", { target: document.body });
      expect(currentPath(host)).toBe("/p/prj_deck/i/s1");

      // Autorepeated arrows DO advance; autorepeated Enter/Backspace/Home/End/9 do NOT.
      pressKey("ArrowRight", { repeat: true, target: document.body });
      expect(currentPath(host)).toBe("/p/prj_deck/i/s2");
      pressKey("Enter", { repeat: true, target: document.body });
      expect(currentPath(host)).toBe("/p/prj_deck/i/s2");
      pressKey("Backspace", { repeat: true, target: document.body });
      expect(currentPath(host)).toBe("/p/prj_deck/i/s2");
      pressKey("9", { repeat: true, target: document.body });
      expect(currentPath(host)).toBe("/p/prj_deck/i/s2");
      pressKey("End", { repeat: true, target: document.body });
      expect(currentPath(host)).toBe("/p/prj_deck/i/s2");
      pressKey("Home", { target: document.body });
      expect(currentPath(host)).toBe("/p/prj_deck/i/s1");

      // Space over a mouse-clicked focused button (not :focus-visible) in .fs-bar
      // advances rather than clicking the button. (In jsdom, programmatic focus()
      // reports :focus-visible=true, so stub the pointer-click state explicitly.)
      const btn = host.querySelector<HTMLButtonElement>(".fs-bar button")!;
      let clicks = 0;
      btn.addEventListener("click", () => { clicks += 1; });
      const origMatches = btn.matches.bind(btn);
      let keyboardVisible = false;
      btn.matches = (sel: string) => (sel === ":focus-visible" ? keyboardVisible : origMatches(sel));
      act(() => { btn.focus(); });
      const clickedEv = pressKey(" ", { code: "Space", target: btn });
      expect(clickedEv.defaultPrevented).toBe(true);
      expect(clicks).toBe(0);
      expect(currentPath(host)).toBe("/p/prj_deck/i/s2");

      // A keyboard-focused (:focus-visible) button keeps Space while the bar is visible.
      keyboardVisible = true;
      const kbEv = pressKey(" ", { code: "Space", target: btn });
      expect(kbEv.defaultPrevented).toBe(false);
      expect(currentPath(host)).toBe("/p/prj_deck/i/s2");

      // Cmd+\ hides the bar AND blurs the keyboard-focused button so Space advances instead of firing an invisible button.
      pressKey("\\", { metaKey: true });
      expect(document.activeElement).not.toBe(btn);
      pressKey(" ", { code: "Space", target: document.body });
      expect(currentPath(host)).toBe("/p/prj_deck/i/s3");
    } finally {
      window.removeEventListener("keydown", onBubble);
    }
  });

  it("toggles the FullScreen top bar on Cmd+\\ without flipping canvas uiHidden in Navigation", () => {
    act(() => {
      root.render(
        h(
          MemoryRouter,
          { initialEntries: ["/p/prj_deck/i/s1"] },
          h(Navigation, { actor }),
          h(
            Routes,
            null,
            h(Route, { path: "/p/prj_deck/i/:itemId", element: h(FullScreenRoute) }),
            h(Route, { path: "/p/prj_deck", element: h("div", { "data-canvas": "1" }) }),
          ),
        ),
      );
    });

    const el = host.querySelector(".fullscreen")!;
    expect(el.classList.contains("resting")).toBe(false);
    expect(useUiStore.getState().uiHidden).toBe(false);

    pressKey("\\", { metaKey: true });
    expect(el.classList.contains("resting")).toBe(true);
    expect(useUiStore.getState().uiHidden).toBe(false);

    // Repeating keydown doesn't flicker the bar back on.
    pressKey("\\", { metaKey: true, repeat: true });
    expect(el.classList.contains("resting")).toBe(true);

    // Pressing Ctrl+\ brings the bar back.
    pressKey("\\", { ctrlKey: true });
    expect(el.classList.contains("resting")).toBe(false);
    expect(useUiStore.getState().uiHidden).toBe(false);

    // Space does NOT toggle resting — it advances slides instead.
    pressKey(" ", { code: "Space", target: document.body });
    expect(el.classList.contains("resting")).toBe(false);
  });

  it("pins the bar awake past REST_AFTER_MS on Cmd+\\ until pointer moves, and preserves uiHidden on Esc", () => {
    vi.useFakeTimers();
    try {
      useUiStore.setState({ uiHidden: true });
      act(() => {
        root.render(
          h(
            MemoryRouter,
            { initialEntries: ["/p/prj_deck/i/s1"] },
            h(PathTracker),
            h(Navigation, { actor }),
            h(
              Routes,
              null,
              h(Route, { path: "/p/prj_deck/i/:itemId", element: h(FullScreenRoute) }),
              h(Route, { path: "/p/prj_deck", element: h("div", { "data-canvas": "1" }) }),
            ),
          ),
        );
      });
      const el = host.querySelector(".fullscreen")!;
      // Hide via Cmd+\, then re-open via Cmd+\ — it stays visible past 2500ms!
      pressKey("\\", { metaKey: true });
      expect(el.classList.contains("resting")).toBe(true);
      expect(useUiStore.getState().uiHidden).toBe(true);
      pressKey("\\", { metaKey: true });
      expect(el.classList.contains("resting")).toBe(false);
      act(() => { vi.advanceTimersByTime(10_000); });
      expect(el.classList.contains("resting")).toBe(false);

      // Moving the pointer restarts the resting timer.
      act(() => { window.dispatchEvent(new Event("pointermove")); });
      act(() => { vi.advanceTimersByTime(3_000); });
      expect(el.classList.contains("resting")).toBe(true);

      // Esc leaves FullScreen without silently clearing the canvas's pre-existing uiHidden.
      pressKey("Escape");
      expect(currentPath(host)).toBe("/p/prj_deck");
      expect(useUiStore.getState().uiHidden).toBe(true);
    } finally {
      vi.useRealTimers();
    }
  });

  it("stops capturing keys in Viewer when the canvas connection is terminal", () => {
    useCanvasStore.setState({ connection: "gone" });
    act(() => {
      root.render(
        h(
          MemoryRouter,
          { initialEntries: ["/p/prj_deck/i/s1"] },
          h(PathTracker),
          h(
            Routes,
            null,
            h(Route, { path: "/p/prj_deck/i/:itemId", element: h(ViewerRoute) }),
          ),
        ),
      );
    });
    const sp = pressKey(" ", { code: "Space", target: document.body });
    expect(sp.defaultPrevented).toBe(false);
    expect(currentPath(host)).toBe("/p/prj_deck/i/s1");
    const cmd = pressKey("\\", { metaKey: true });
    expect(cmd.defaultPrevented).toBe(false);
  });

  it("answers the exact same keys and Cmd+\\ bar toggle in Viewer", () => {
    act(() => {
      root.render(
        h(
          MemoryRouter,
          { initialEntries: ["/p/prj_deck/i/s1"] },
          h(PathTracker),
          h(
            Routes,
            null,
            h(Route, { path: "/p/prj_deck/i/:itemId", element: h(ViewerRoute) }),
          ),
        ),
      );
    });

    const el = host.querySelector(".fullscreen")!;
    expect(currentPath(host)).toBe("/p/prj_deck/i/s1");

    pressKey(" ", { code: "Space", target: document.body });
    expect(currentPath(host)).toBe("/p/prj_deck/i/s2");

    pressKey("Enter", { target: document.body });
    expect(currentPath(host)).toBe("/p/prj_deck/i/s3");

    // Forward loop matches FullScreen.
    pressKey(" ", { code: "Space", target: document.body });
    expect(currentPath(host)).toBe("/p/prj_deck/i/s1");

    pressKey("End", { target: document.body });
    expect(currentPath(host)).toBe("/p/prj_deck/i/s3");

    pressKey(" ", { code: "Space", shiftKey: true, target: document.body });
    expect(currentPath(host)).toBe("/p/prj_deck/i/s2");

    pressKey("Backspace", { target: document.body });
    expect(currentPath(host)).toBe("/p/prj_deck/i/s1");

    // Cmd+\ hides and restores the viewer bar too.
    expect(el.classList.contains("resting")).toBe(false);
    pressKey("\\", { metaKey: true });
    expect(el.classList.contains("resting")).toBe(true);
    pressKey("\\", { metaKey: true });
    expect(el.classList.contains("resting")).toBe(false);
  });
});
