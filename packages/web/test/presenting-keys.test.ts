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

import { afterEach, describe, expect, it, vi } from "vitest";
import type { CanvasContents, Item } from "@isocan/core";
import {
  AUTO_ADVANCE_DEFAULT_S,
  autoAdvanceSeconds,
  chromeToggleFromKey,
  deckTurnTarget,
  nextInLoop,
  reclaimKeyboard,
  slideDigitFromKey,
  slideKeyAction,
  stageFrameHolding,
  watchPresentingKeyboard,
} from "../src/lib/presenting.ts";

/**
 * **Presenting keeps the keyboard, and a deck left running loops.**
 *
 * Dion, 10 Nov 2026: in full screen, after leaving the tab and coming back,
 * the arrows stopped turning the deck. Coming back is usually a click on the
 * slide, and a click on the slide put focus in its cross-origin frame — whose
 * key presses never reach the page that listens for them. Reproduced in a real
 * browser (focus `IFRAME.html-view`, → did nothing) and fixed by taking focus
 * back from the slide's frame; the same day asked for the deck to turn itself
 * every so many seconds, looping from the last slide to the first.
 */

const slide = (id: string, x: number, containerId?: string): Item =>
  ({
    id,
    title: id,
    x,
    y: 0,
    width: 100,
    height: 100,
    ...(containerId ? { containerId } : {}),
    properties: {},
    reactions: {},
    versions: [],
    currentVersionId: "v",
    createdAt: "2026-01-01T00:00:00.000Z",
    updatedAt: "2026-01-01T00:00:00.000Z",
  }) as unknown as Item;

const canvasOf = (items: Item[]) =>
  ({ items: Object.fromEntries(items.map((i) => [i.id, i])), threads: {} }) as unknown as CanvasContents;

describe("the slide's frame never keeps the keyboard", () => {
  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
    document.body.innerHTML = "";
  });

  function stage(): HTMLIFrameElement {
    document.body.innerHTML = `<div class="fullscreen"><div class="fullscreen-stage"><iframe class="html-view" title="Acme slide"></iframe></div></div><iframe id="elsewhere" title="Acme elsewhere"></iframe>`;
    return document.querySelector(".fullscreen-stage iframe") as HTMLIFrameElement;
  }

  it("finds the stage's frame when it holds focus, and takes focus back from it", () => {
    const frame = stage();
    frame.focus();
    expect(document.activeElement).toBe(frame);
    expect(stageFrameHolding(document)).toBe(frame);
    expect(reclaimKeyboard(document)).toBe(true);
    expect(document.activeElement).not.toBe(frame);
    expect(stageFrameHolding(document)).toBeNull();
  });

  it("leaves focus alone anywhere but the slide's frame", () => {
    stage();
    const elsewhere = document.getElementById("elsewhere") as HTMLIFrameElement;
    elsewhere.focus();
    expect(stageFrameHolding(document)).toBeNull();
    expect(reclaimKeyboard(document)).toBe(false);
    expect(document.activeElement).toBe(elsewhere);
  });
  it("does not steal focus when an outer host window owns focus", () => {
    const frame = stage();
    frame.focus();
    vi.spyOn(document, "hasFocus").mockReturnValue(false);
    const winFocus = vi.spyOn(window, "focus").mockImplementation(() => {});
    const frameBlur = vi.spyOn(frame, "blur");
    expect(reclaimKeyboard(document)).toBe(false);
    expect(frameBlur).not.toHaveBeenCalled();
    expect(winFocus).not.toHaveBeenCalled();
  });

  it("reclaims focus across skipped blur events when embedded and stops after teardown", () => {
    vi.useFakeTimers();
    const frame = stage();
    frame.focus();
    let owned = false;
    vi.spyOn(document, "hasFocus").mockImplementation(() => owned);
    const winFocus = vi.spyOn(window, "focus").mockImplementation(() => {});
    const stop = watchPresentingKeyboard(window, document, 50);

    // Focus sits in an outer host pane: do not disturb it.
    vi.advanceTimersByTime(120);
    expect(document.activeElement).toBe(frame);
    expect(winFocus).not.toHaveBeenCalled();

    // User clicks straight into the cross-origin slide frame (no blur/focus on this window).
    owned = true;
    vi.advanceTimersByTime(60);
    expect(document.activeElement).not.toBe(frame);
    expect(winFocus).toHaveBeenCalledTimes(1);

    // After unmount, the poll stops.
    stop();
    frame.focus();
    vi.advanceTimersByTime(200);
    expect(document.activeElement).toBe(frame);
    expect(winFocus).toHaveBeenCalledTimes(1);
  });

  it("skips reclaiming while the document is hidden", () => {
    vi.useFakeTimers();
    const frame = stage();
    frame.focus();
    vi.spyOn(document, "visibilityState", "get").mockReturnValue("hidden");
    const stop = watchPresentingKeyboard(window, document, 50);
    vi.advanceTimersByTime(150);
    expect(document.activeElement).toBe(frame);
    stop();
  });
});

describe("a deck left running", () => {
  const canvas = canvasOf([slide("acme-1", 0), slide("acme-2", 150), slide("acme-3", 300)]);

  it("turns to the next slide, and from the last back to the first", () => {
    expect(nextInLoop(canvas, "acme-1")?.id).toBe("acme-2");
    expect(nextInLoop(canvas, "acme-2")?.id).toBe("acme-3");
    expect(nextInLoop(canvas, "acme-3")?.id).toBe("acme-1");
  });

  it("has nowhere to go with one slide", () => {
    expect(nextInLoop(canvasOf([slide("acme-only", 0)]), "acme-only")).toBeNull();
  });

  it("loops inside the current group rather than jumping to another group", () => {
    const group = (id: string): Item =>
      ({ ...slide(id, 0), properties: { kind: "group" } }) as unknown as Item;
    const grouped = canvasOf([
      group("grp_a"),
      slide("a-1", 0, "grp_a"),
      slide("a-2", 150, "grp_a"),
      group("grp_b"),
      slide("b-1", 0, "grp_b"),
      slide("b-2", 150, "grp_b"),
    ]);
    expect(nextInLoop(grouped, "b-1")?.id).toBe("b-2");
    expect(nextInLoop(grouped, "b-2")?.id).toBe("b-1");
    expect(nextInLoop(grouped, "a-2")?.id).toBe("a-1");
  });

  it("runs at ten seconds unless told otherwise, and only at a pace a deck can keep", () => {
    expect(AUTO_ADVANCE_DEFAULT_S).toBe(10);
    expect(autoAdvanceSeconds("")).toBe(10);
    expect(autoAdvanceSeconds("abc")).toBe(10);
    expect(autoAdvanceSeconds(0)).toBe(2);
    expect(autoAdvanceSeconds(7.4)).toBe(7);
    expect(autoAdvanceSeconds(99_999)).toBe(600);
  });
});

describe("⌘\\ toggles the bar while presenting", () => {
  it("matches Cmd+\\ and Ctrl+\\, and leaves bare \\ or other modifiers alone", () => {
    expect(chromeToggleFromKey({ key: "\\", metaKey: true, ctrlKey: false, altKey: false, shiftKey: false })).toBe(true);
    expect(chromeToggleFromKey({ key: "\\", metaKey: false, ctrlKey: true, altKey: false, shiftKey: false })).toBe(true);
    expect(chromeToggleFromKey({ key: "\\", metaKey: false, ctrlKey: false, altKey: false, shiftKey: false })).toBe(false);
    expect(chromeToggleFromKey({ key: "\\", metaKey: true, ctrlKey: false, altKey: true, shiftKey: false })).toBe(false);
    expect(chromeToggleFromKey({ key: "\\", metaKey: true, ctrlKey: false, altKey: false, shiftKey: true })).toBe(false);
    expect(chromeToggleFromKey({ key: "\\", metaKey: true, ctrlKey: false, altKey: false, shiftKey: false, isComposing: true })).toBe(false);
    expect(chromeToggleFromKey({ key: " ", metaKey: false, ctrlKey: false, altKey: false, shiftKey: false })).toBe(false);
  });
});

describe("slideKeyAction decodes presentation keys", () => {
  afterEach(() => {
    document.body.innerHTML = "";
  });

  const action = (
    key: string,
    opts: {
      code?: string;
      shiftKey?: boolean;
      metaKey?: boolean;
      ctrlKey?: boolean;
      altKey?: boolean;
      isComposing?: boolean;
      target?: EventTarget | null;
    } = {},
  ) => slideKeyAction({ key, target: opts.target ?? document.body, ...opts });

  it("advances on arrows, PageDown, Space, and Enter", () => {
    expect(action("ArrowRight")).toEqual({ kind: "step", delta: 1, repeatable: true });
    expect(action("ArrowDown")).toEqual({ kind: "step", delta: 1, repeatable: true });
    expect(action("PageDown")).toEqual({ kind: "step", delta: 1, repeatable: true });
    expect(action(" ", { code: "Space" })).toEqual({ kind: "step", delta: 1, repeatable: false });
    expect(action("", { code: "Space" })).toEqual({ kind: "step", delta: 1, repeatable: false });
    expect(action("Enter")).toEqual({ kind: "step", delta: 1, repeatable: false });
  });

  it("steps back on arrows, PageUp, Shift+Space, Shift+Enter, and Backspace", () => {
    expect(action("ArrowLeft")).toEqual({ kind: "step", delta: -1, repeatable: true });
    expect(action("ArrowUp")).toEqual({ kind: "step", delta: -1, repeatable: true });
    expect(action("PageUp")).toEqual({ kind: "step", delta: -1, repeatable: true });
    expect(action(" ", { code: "Space", shiftKey: true })).toEqual({ kind: "step", delta: -1, repeatable: false });
    expect(action("Enter", { shiftKey: true })).toEqual({ kind: "step", delta: -1, repeatable: false });
    expect(action("Backspace")).toEqual({ kind: "step", delta: -1, repeatable: false });
  });

  it("jumps straight to slides with 1–8, 9, Home, and End", () => {
    for (const d of [1, 2, 3, 4, 5, 6, 7, 8, 9] as const) {
      expect(action(String(d))).toEqual({ kind: "jump", digit: d, repeatable: false });
    }
    expect(action("Home")).toEqual({ kind: "jump", digit: 1, repeatable: false });
    expect(action("End")).toEqual({ kind: "jump", digit: 9, repeatable: false });
  });

  it("ignores Shift on non-Space/Enter keys, modifiers, IME composition, and typing fields", () => {
    expect(action("ArrowRight", { shiftKey: true })).toBeNull();
    expect(action("Backspace", { shiftKey: true })).toBeNull();
    expect(action("Home", { shiftKey: true })).toBeNull();
    expect(action("End", { shiftKey: true })).toBeNull();
    expect(action(" ", { metaKey: true })).toBeNull();
    expect(action(" ", { ctrlKey: true })).toBeNull();
    expect(action(" ", { altKey: true })).toBeNull();
    expect(action("Enter", { metaKey: true })).toBeNull();
    expect(action("Enter", { isComposing: true })).toBeNull();
    expect(action(" ", { isComposing: true })).toBeNull();
    expect(action("Process", { code: "Space" })).toBeNull();
    expect(action("x", { code: "Space" })).toBeNull();
    expect(action("n")).toBeNull();
    expect(action("0")).toBeNull();

    const input = document.createElement("input");
    document.body.append(input);
    expect(action(" ", { code: "Space", target: input })).toBeNull();
    expect(action("Enter", { target: input })).toBeNull();
    expect(action("Backspace", { target: input })).toBeNull();
    expect(action("Home", { target: input })).toBeNull();
    expect(action("ArrowRight", { target: input })).toBeNull();
    input.focus();
    expect(action(" ", { code: "Space", target: document.body })).toBeNull();
  });

  it("takes Space and Enter from a button a mouse click left focused, but yields to keyboard-focused controls", () => {
    const button = document.createElement("button");
    document.body.append(button);
    expect(action(" ", { code: "Space", target: button })).toEqual({ kind: "step", delta: 1, repeatable: false });
    expect(action("Enter", { target: button })).toEqual({ kind: "step", delta: 1, repeatable: false });

    const origMatches = button.matches.bind(button);
    button.matches = (sel: string) => (sel === ":focus-visible" ? true : origMatches(sel));
    expect(action(" ", { code: "Space", target: button })).toBeNull();
    expect(action("Enter", { target: button })).toBeNull();
    expect(action("ArrowRight", { target: button })).toEqual({ kind: "step", delta: 1, repeatable: true });
    expect(action("Backspace", { target: button })).toEqual({ kind: "step", delta: -1, repeatable: false });
  });

  it("ignores :focus-visible buttons inside a resting bar or covered canvas underneath .fullscreen", () => {
    document.body.innerHTML = `
      <div class="toolbar"><button id="bg" type="button">Behind</button></div>
      <div class="fullscreen resting">
        <div class="fs-bar"><button id="bar" type="button">Back</button></div>
      </div>
    `;
    const barBtn = document.getElementById("bar")!;
    const bgBtn = document.getElementById("bg")!;
    for (const el of [barBtn, bgBtn]) {
      const orig = el.matches.bind(el);
      el.matches = (sel: string) => (sel === ":focus-visible" ? true : orig(sel));
    }
    expect(action(" ", { code: "Space", target: barBtn })).toEqual({ kind: "step", delta: 1, repeatable: false });
    expect(action("Enter", { target: barBtn })).toEqual({ kind: "step", delta: 1, repeatable: false });
    expect(action(" ", { code: "Space", target: bgBtn })).toEqual({ kind: "step", delta: 1, repeatable: false });
    expect(action("Enter", { target: bgBtn })).toEqual({ kind: "step", delta: 1, repeatable: false });

    // Once the bar is visible (no `.resting`), keyboard-focused bar buttons keep Space/Enter.
    document.querySelector(".fullscreen")!.classList.remove("resting");
    expect(action(" ", { code: "Space", target: barBtn })).toBeNull();
    expect(action("Enter", { target: barBtn })).toBeNull();
    // Background canvas buttons remain invisible underneath and still do not hijack Space/Enter.
    expect(action(" ", { code: "Space", target: bgBtn })).toEqual({ kind: "step", delta: 1, repeatable: false });
  });

  it("yields arrows/Home/End/Space/Enter to [role=slider] and keyboard-focused native media controls", () => {
    document.body.innerHTML = `
      <div class="fullscreen">
        <div role="slider" id="s"></div>
        <video controls id="v"></video>
        <audio controls id="a"></audio>
      </div>
    `;
    const slider = document.getElementById("s")!;
    for (const key of ["ArrowLeft", "ArrowRight", "PageUp", "PageDown", "Home", "End"]) {
      expect(action(key, { target: slider }), key).toBeNull();
    }
    for (const id of ["v", "a"]) {
      const media = document.getElementById(id)!;
      // Not :focus-visible -> pointer user still flips slides.
      expect(action(" ", { code: "Space", target: media })).toEqual({ kind: "step", delta: 1, repeatable: false });
      expect(action("ArrowRight", { target: media })).toEqual({ kind: "step", delta: 1, repeatable: true });
      const orig = media.matches.bind(media);
      media.matches = (sel: string) => (sel === ":focus-visible" ? true : orig(sel));
      for (const key of [" ", "Enter", "ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown", "Home", "End"]) {
        expect(action(key, { target: media }), `${id}:${key}`).toBeNull();
      }
    }
  });

  it("yields to open presentation menus, popovers, threads, and top-level modals — never a hidden canvas stack or closed portal", () => {
    document.body.innerHTML = `<div class="stack-open" role="dialog">hidden canvas stack</div>`;
    expect(action(" ", { code: "Space" })).toEqual({ kind: "step", delta: 1, repeatable: false });

    document.body.innerHTML = `<div class="fullscreen"><div class="fs-bar"><div role="menu" hidden></div></div></div>`;
    expect(action(" ", { code: "Space" })).toEqual({ kind: "step", delta: 1, repeatable: false });

    document.body.innerHTML = `<div class="palette" role="dialog" data-closed></div>`;
    expect(action(" ", { code: "Space" })).toEqual({ kind: "step", delta: 1, repeatable: false });

    for (const markup of [
      `<div class="fullscreen"><div class="fs-bar"><div role="menu"></div></div></div>`,
      `<div class="fullscreen"><div class="fs-bar"><div class="identity-popover"></div></div></div>`,
      `<div class="fullscreen"><div class="fs-bar"><div class="canvas-popover"></div></div></div>`,
      `<div class="fullscreen"><div class="thread-popover"></div></div>`,
      `<div class="fullscreen"><aside role="dialog">notes</aside></div>`,
      `<div class="palette" role="dialog"></div>`,
      `<div class="shell-settings-dialog" role="dialog"></div>`,
      `<div class="modal-card" role="dialog"></div>`,
      `<div class="identity-backdrop"></div>`,
    ]) {
      document.body.innerHTML = markup;
      expect(action(" ", { code: "Space" }), markup).toBeNull();
      expect(action("ArrowRight"), markup).toBeNull();
    }
  });

  it("resolves actions against a group-scoped deck via deckTurnTarget (#694)", () => {
    const group = (id: string): Item =>
      ({ ...slide(id, 0), properties: { kind: "group" } }) as unknown as Item;
    const grouped = canvasOf([
      group("grp_a"),
      slide("a-1", 0, "grp_a"),
      slide("a-2", 150, "grp_a"),
      group("grp_b"),
      slide("b-1", 400, "grp_b"),
      slide("b-2", 550, "grp_b"),
    ]);
    expect(deckTurnTarget(grouped, "a-2", { kind: "step", delta: 1, repeatable: false })?.item.id).toBe("a-1");
    expect(deckTurnTarget(grouped, "a-1", { kind: "step", delta: -1, repeatable: false })).toBeNull();
    expect(deckTurnTarget(grouped, "a-1", { kind: "jump", digit: 9, repeatable: false })?.item.id).toBe("a-2");
    expect(deckTurnTarget(grouped, "b-2", { kind: "jump", digit: 1, repeatable: false })?.item.id).toBe("b-1");
  });

  it("resolves actions against a deck via deckTurnTarget (wrapping forward, stopping backward)", () => {
    const canvas = canvasOf([slide("acme-1", 0), slide("acme-2", 150), slide("acme-3", 300)]);
    expect(deckTurnTarget(canvas, "acme-1", { kind: "step", delta: 1, repeatable: false })?.item.id).toBe("acme-2");
    expect(deckTurnTarget(canvas, "acme-3", { kind: "step", delta: 1, repeatable: false })).toEqual({
      item: expect.objectContaining({ id: "acme-1" }),
      forward: true,
    });
    expect(deckTurnTarget(canvas, "acme-1", { kind: "step", delta: -1, repeatable: false })).toBeNull();
    expect(deckTurnTarget(canvas, "acme-2", { kind: "step", delta: -1, repeatable: false })).toEqual({
      item: expect.objectContaining({ id: "acme-1" }),
      forward: false,
    });
    expect(deckTurnTarget(canvas, "acme-1", { kind: "jump", digit: 9, repeatable: false })).toEqual({
      item: expect.objectContaining({ id: "acme-3" }),
      forward: true,
    });
    expect(deckTurnTarget(canvas, "acme-3", { kind: "jump", digit: 1, repeatable: false })).toEqual({
      item: expect.objectContaining({ id: "acme-1" }),
      forward: false,
    });
  });
});

describe("number keys while presenting", () => {
  const press = (key: string, target: EventTarget | null = document.body, mods: Partial<KeyboardEvent> = {}) =>
    slideDigitFromKey({ key, metaKey: false, ctrlKey: false, altKey: false, shiftKey: false, target, ...mods });

  it("reads bare 1 through 9, and neither 0 nor non-digit keys", () => {
    for (const d of [1, 2, 3, 4, 5, 6, 7, 8, 9] as const) {
      expect(press(String(d))).toBe(d);
    }
    for (const other of ["0", "10", "F1", "a", " ", "ArrowRight"]) {
      expect(press(other), other).toBeNull();
    }
    expect(press("1", document.body, { isComposing: true })).toBeNull();
    expect(press("Process")).toBeNull();
  });

  it("leaves modified numbers to the browser's tabs and the canvas's zoom keys", () => {
    for (const mod of ["metaKey", "ctrlKey", "altKey", "shiftKey"] as const) {
      expect(press("1", document.body, { [mod]: true }), mod).toBeNull();
      expect(press("9", document.body, { [mod]: true }), mod).toBeNull();
    }
  });

  it("leaves digits to a field being typed in, and still answers over a clicked button", () => {
    const input = document.createElement("input");
    const button = document.createElement("button");
    document.body.append(input, button);
    expect(press("9", input)).toBeNull();
    expect(press("1", input)).toBeNull();
    expect(press("9", button)).toBe(9);
    input.remove();
    button.remove();
  });
});
