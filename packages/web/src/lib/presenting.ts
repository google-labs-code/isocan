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

import {
  DECK_REPEAT_NEXT_KEYS,
  DECK_REPEAT_PREV_KEYS,
  deckForItem,
  deckJump,
  deckStep,
  type CanvasContents,
  type Item,
  type SlideDigit,
} from "@isocan/core";
import { isTyping } from "./keys.ts";

const REPEAT_NEXT: ReadonlySet<string> = new Set(DECK_REPEAT_NEXT_KEYS);
const REPEAT_PREV: ReadonlySet<string> = new Set(DECK_REPEAT_PREV_KEYS);

const ACTIVATABLE_CONTROL_SELECTOR =
  'button, a[href], summary, [role="button"], [role="link"], [role="checkbox"], [role="switch"], [role="tab"], [role="menuitem"], [role="menuitemcheckbox"], [role="menuitemradio"], [role="option"], [role="radio"], [role="slider"], video[controls], audio[controls]';

const MEDIA_CONTROL_SELECTOR = "video[controls], audio[controls]";
const BLOCKING_MENU_SELECTOR = '[role="menu"], [role="listbox"]';
const CLOSED_OVERLAY_ANCESTOR_SELECTOR =
  '[hidden], [inert], [aria-hidden="true"], [data-closed]';
/** Top-level modal overlays layered above `--z-fullscreen` (55). Deliberately
 * omits `.stack-open` (`--z-overlay` = 50), which lives underneath the cover. */
export const TOP_MODAL_OVERLAY_SELECTOR =
  '.palette[role="dialog"], .shell-settings-dialog[role="dialog"], .modal-card[role="dialog"], .identity-backdrop';
const PRESENTATION_OVERLAY_SELECTOR =
  `.fs-bar [role="menu"], .fs-bar .identity-popover, .fs-bar .canvas-popover, .fullscreen .thread-popover, .fullscreen [role="dialog"], ${TOP_MODAL_OVERLAY_SELECTOR}`;

/**
 * **The slide's frame, when it is holding the keyboard.**
 *
 * Full screen hears its keys — the arrows, Esc, N — on the page's own window.
 * A slide is somebody's page in a cross-origin frame, and once focus is
 * inside it (a click on the slide; a return to the tab that lands there) its
 * key presses go to that page and never reach ours: the deck stopped turning
 * and Esc stopped leaving. The frame is the one place focus must not stay
 * while presenting, and this finds it.
 */
export function stageFrameHolding(doc: Document): HTMLIFrameElement | null {
  const active = doc.activeElement;
  if (!active || active.tagName !== "IFRAME") return null;
  return active.closest(".fullscreen-stage") ? (active as HTMLIFrameElement) : null;
}

/** How often a mounted presentation surface checks for cross-frame focus jumps. */
const FOCUS_POLL_MS = 120;

/**
 * Take the keyboard back from the slide. The click that put focus there has
 * already gone to the slide by then — a click is delivered where the pointer
 * is, not where focus is — so its links and buttons still work; only a text
 * field inside a slide loses its caret, which presenting has no use for.
 *
 * Guarded by `doc.hasFocus()` so a cached iframe `activeElement` never pulls
 * focus back from an outer host window or a sibling pane (in the HTML spec,
 * `hasFocus()` stays `true` while a descendant frame owns focus).
 */
export function reclaimKeyboard(doc: Document): boolean {
  if (!doc.hasFocus()) return false;
  const frame = stageFrameHolding(doc);
  if (!frame) return false;
  frame.blur();
  doc.defaultView?.focus();
  return true;
}

/**
 * Keep the keyboard on the presenting window while a slide fills the stage.
 *
 * `blur` catches a click from this window into its cross-origin slide frame.
 * When this window is embedded and already blurred (for example while typing
 * in a host pane beside the canvas), clicking straight into the slide frame
 * jumps focus across this window without firing `blur`, `focus`, `focusin`, or
 * `visibilitychange` here. Polling while visible catches that transition, and
 * `reclaimKeyboard`'s `hasFocus()` guard keeps focus from ever being stolen
 * away from an outer host.
 */
export function watchPresentingKeyboard(
  win: Window,
  doc: Document,
  pollMs: number = FOCUS_POLL_MS,
): () => void {
  let frame = 0;
  const check = () => {
    if (doc.visibilityState === "visible") reclaimKeyboard(doc);
  };
  const schedule = () => {
    win.cancelAnimationFrame(frame);
    frame = win.requestAnimationFrame(check);
  };
  const interval = pollMs > 0 ? win.setInterval(check, pollMs) : 0;
  // A frame later, not inside `blur`: a blur taken back from within the
  // handler does not stick.
  win.addEventListener("blur", schedule);
  win.addEventListener("focus", schedule);
  doc.addEventListener("visibilitychange", schedule);
  return () => {
    win.cancelAnimationFrame(frame);
    if (interval) win.clearInterval(interval);
    win.removeEventListener("blur", schedule);
    win.removeEventListener("focus", schedule);
    doc.removeEventListener("visibilitychange", schedule);
  };
}

export { AUTO_ADVANCE_DEFAULT_S, autoAdvanceSeconds } from "./autoadvance.ts";

/**
 * **Where the deck turns to on its own: the next slide, and from the last,
 * the first.** Null when there is nowhere else to go (empty or one slide).
 */
export function nextInLoop(canvas: CanvasContents, itemId: string): Item | null {
  const next = deckStep(canvas, itemId, 1) ?? deckForItem(canvas, itemId)[0] ?? null;
  return next && next.id !== itemId ? next : null;
}

/**
 * **`⌘\` (`Ctrl+\`) shows or hides the top bar while presenting.**
 *
 * Matches the canvas's own `Hide or show the interface` shortcut (`⌘\`),
 * freeing `Space` to advance slides.
 */
export function chromeToggleFromKey(
  e: Pick<KeyboardEvent, "key" | "metaKey" | "ctrlKey" | "altKey" | "shiftKey"> & { isComposing?: boolean },
): boolean {
  if (e.isComposing || e.key === "Process") return false;
  if (!(e.metaKey || e.ctrlKey) || e.altKey || e.shiftKey) return false;
  return e.key === "\\";
}

function isVisibleOverlayMatch(el: Element): boolean {
  if (el.hasAttribute?.("data-closed")) return false;
  if (typeof el.closest === "function" && el.closest(CLOSED_OVERLAY_ANCESTOR_SELECTOR) !== null) {
    return false;
  }
  return true;
}

/** True when a visible top-level overlay matching `selector` is currently open. */
export function hasVisibleOverlay(
  doc: SlideOverlayDoc | null | undefined,
  selector: string,
): boolean {
  if (!doc) return false;
  if (typeof doc.querySelectorAll === "function") {
    for (const el of doc.querySelectorAll(selector)) {
      if (isVisibleOverlayMatch(el)) return true;
    }
    return false;
  }
  const match = doc.querySelector?.(selector);
  return match ? isVisibleOverlayMatch(match) : false;
}

/** True when `node` matches `:focus-visible` (safe on browsers/jsdom without it). */
function matchesFocusVisible(el: Element | null | undefined): boolean {
  if (!el || typeof el.matches !== "function") return false;
  try {
    return el.matches(":focus-visible");
  } catch {
    return false;
  }
}

/**
 * Drop focus from a `.fs-bar` descendant when the bar is explicitly hidden via
 * `⌘\`, so a keyboard-focused button or `<input>` does not stay armed behind an
 * invisible `opacity: 0` strip.
 */
export function blurBarFocus(doc: Document): void {
  const active = doc.activeElement as HTMLElement | null;
  if (active && typeof active.closest === "function" && active.closest(".fs-bar")) {
    active.blur?.();
  }
}

function isInsideSelector(target: EventTarget | null | undefined, selector: string): boolean {
  const el = target as Element | null | undefined;
  return Boolean(el && typeof el.closest === "function" && el.closest(selector) !== null);
}

/**
 * True when a user reached a **visible** interactive control **by keyboard**
 * (`:focus-visible`), so `Space`/`Enter` should activate it instead of flipping
 * slides. Controls left focused by a mouse click (`▶ Auto`, `Notes`), inside a
 * hidden resting `.fs-bar`, or mounted on the covered canvas underneath
 * `.fullscreen` return `false` so pressing `Space`/`Enter` never triggers an
 * invisible button.
 */
function isKeyboardFocusedControl(
  target: EventTarget | null | undefined,
  hasFullscreenRoot: boolean,
  selector: string = ACTIVATABLE_CONTROL_SELECTOR,
): boolean {
  const el = target as Element | null | undefined;
  if (!el || typeof el.closest !== "function") return false;
  const control = el.closest(selector);
  if (!control) return false;
  if (control.closest(".fullscreen.resting .fs-bar")) return false;
  if (hasFullscreenRoot && !control.closest(".fullscreen")) return false;
  return matchesFocusVisible(control);
}

/**
 * **A bare number key while presenting, read as a slide jump (`deckJump`).**
 *
 * `1`–`8` name those slides and `9` names the last, like Chrome's `⌘1`–`⌘9`
 * for tabs — which is also why any modifier returns null: `⌘1` and `Ctrl+1`
 * belong to the browser's tabs, and `⇧1`/`⇧2` to the canvas's zoom family.
 * Typing into a field (the auto-advance seconds box, a title rename) keeps its
 * digits; a button merely left focused by a click does not need them.
 */
export function slideDigitFromKey(
  e: Pick<KeyboardEvent, "key" | "metaKey" | "ctrlKey" | "altKey" | "shiftKey" | "target"> & { isComposing?: boolean },
): SlideDigit | null {
  if (e.isComposing || e.key === "Process") return null;
  if (e.metaKey || e.ctrlKey || e.altKey || e.shiftKey) return null;
  if (e.key.length !== 1 || e.key < "1" || e.key > "9") return null;
  if (isTyping(e.target)) return null;
  return Number(e.key) as SlideDigit;
}

/** One slide-navigation keyboard intent recognized while presenting. */
export type SlideKeyAction =
  | { kind: "step"; delta: 1 | -1; repeatable: boolean }
  | { kind: "jump"; digit: SlideDigit; repeatable: false };

/** Minimal keyboard event shape read by `slideKeyAction`, so tests can pass plain objects without a DOM event. */
export interface SlideKeyEvent {
  key: string;
  code?: string;
  metaKey?: boolean;
  ctrlKey?: boolean;
  altKey?: boolean;
  shiftKey?: boolean;
  isComposing?: boolean;
  target: EventTarget | null;
}

interface SlideOverlayDoc {
  activeElement?: Element | null;
  querySelector?: (selector: string) => Element | null;
  querySelectorAll?: (selector: string) => Iterable<Element>;
}

/**
 * **One decoder for slide-navigation keys across `FullScreen` and `Viewer`.**
 *
 * - Next slide: `ArrowRight`, `ArrowDown`, `PageDown`, `Space`, `Enter`
 * - Previous slide: `ArrowLeft`, `ArrowUp`, `PageUp`, `Shift+Space`,
 *   `Shift+Enter`, `Backspace`
 * - Jump: `1`–`8` (slide N), `9` (last), `Home` (first), `End` (last)
 *
 * Returns `null` for typing targets, open presentation menus/popovers/dialogs,
 * top-level modals layered above `.fullscreen` (never background `.stack-open`),
 * IME composition (`isComposing` / `"Process"`), modifier combos, keyboard-focused
 * visible controls (`:focus-visible`) on `Space`/`Enter`, `[role="slider"]`, and
 * keyboard-focused native `<video controls>` / `<audio controls>`.
 */
export function slideKeyAction(
  e: SlideKeyEvent,
  overlayDoc?: SlideOverlayDoc | null,
): SlideKeyAction | null {
  if (e.isComposing || e.key === "Process") return null;
  if (e.metaKey || e.ctrlKey || e.altKey) return null;
  const doc =
    overlayDoc === undefined
      ? (typeof document !== "undefined" ? document : null)
      : overlayDoc;
  const active = doc?.activeElement ?? null;
  if (isTyping(e.target) || isTyping(active)) return null;
  if (isInsideSelector(e.target, BLOCKING_MENU_SELECTOR) || isInsideSelector(active, BLOCKING_MENU_SELECTOR)) {
    return null;
  }
  if (hasVisibleOverlay(doc, PRESENTATION_OVERLAY_SELECTOR)) return null;

  const hasFullscreenRoot = Boolean(doc?.querySelector?.(".fullscreen"));
  const isSpace =
    e.key === " " ||
    (e.code === "Space" && (e.key === "" || e.key === "Spacebar" || e.key === "Unidentified"));
  if (isSpace || e.key === "Enter") {
    if (
      isKeyboardFocusedControl(e.target, hasFullscreenRoot) ||
      isKeyboardFocusedControl(active, hasFullscreenRoot)
    ) {
      return null;
    }
    return { kind: "step", delta: e.shiftKey ? -1 : 1, repeatable: false };
  }
  if (e.shiftKey) return null;

  const digit = slideDigitFromKey({
    key: e.key,
    metaKey: false,
    ctrlKey: false,
    altKey: false,
    shiftKey: false,
    target: e.target,
  });
  if (digit !== null) return { kind: "jump", digit, repeatable: false };
  const keepsRangeKeys = () =>
    isInsideSelector(e.target, '[role="slider"]') ||
    isInsideSelector(active, '[role="slider"]') ||
    isKeyboardFocusedControl(e.target, hasFullscreenRoot, MEDIA_CONTROL_SELECTOR) ||
    isKeyboardFocusedControl(active, hasFullscreenRoot, MEDIA_CONTROL_SELECTOR);
  if (e.key === "Home") return keepsRangeKeys() ? null : { kind: "jump", digit: 1, repeatable: false };
  if (e.key === "End") return keepsRangeKeys() ? null : { kind: "jump", digit: 9, repeatable: false };
  if (e.key === "Backspace") return { kind: "step", delta: -1, repeatable: false };

  if (REPEAT_NEXT.has(e.key)) return keepsRangeKeys() ? null : { kind: "step", delta: 1, repeatable: true };
  if (REPEAT_PREV.has(e.key)) return keepsRangeKeys() ? null : { kind: "step", delta: -1, repeatable: true };
  return null;
}

/**
 * Resolve a `SlideKeyAction` against `canvas` into the slide to turn to and
 * the motion direction. Forward past the last slide loops to the first
 * (`nextInLoop`); back from the first stays put (`deckStep(..., -1)`).
 */
export function deckTurnTarget(
  canvas: CanvasContents,
  itemId: string | null,
  action: SlideKeyAction,
): { item: Item; forward: boolean } | null {
  if (action.kind === "jump") return deckJump(canvas, itemId, action.digit);
  if (!itemId) return null;
  const item = action.delta === 1 ? nextInLoop(canvas, itemId) : deckStep(canvas, itemId, -1);
  return item ? { item, forward: action.delta === 1 } : null;
}
