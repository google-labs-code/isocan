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

import { useUiStore } from "../stores/uiStore.ts";
import { shortcut } from "@isocan/core";

/**
 * **Chrome you can turn off** (`docs/research/2026-09-02-chrome-you-can-turn-off.md`).
 *
 * One list of the controls a person may hide. The rule for what may be in
 * it: a control may be hidden only if the thing it does is reachable another
 * way — `shortcut` names the entry in core's `SHORTCUTS` (its `does` text)
 * or `command` names the ⌘K action's id, and `web/test/hideable.test.ts`
 * refuses an entry with neither. Hiding is per control, not per group: the
 * zoom number is how you know where you are and has no other door, so it is
 * not here.
 *
 * Local, per browser (`uiStore.hiddenChrome`), beside the theme and the text
 * style: the same person may want the rail bare on a laptop and full on a
 * desk, and a canvas is not the place to record anybody's taste. Not a
 * capability — a hidden control changes nothing an op can see.
 *
 * (`chrome.ts` beside this is the item chrome's geometry — a different
 * "chrome"; this file is the controls a person may turn off.)
 */
interface HideableEntry {
  id: string;
  /** What it is called where a person reads it. */
  name: string;
  /** Where on the screen it lives — the area a right-click would show it from. */
  where: string;
  /** How to do the thing once the control is gone — one of the two. */
  shortcut?: string;
  command?: string;
  /** What the menu says beside "Hide …", so nothing is hidden without being
   *  told where the door is. */
  stillReachable: string;
}

export const HIDEABLE: readonly HideableEntry[] = [
  {
    id: "zoom.undo",
    name: "Undo and redo",
    where: "the zoom cluster",
    shortcut: "Undo and redo",
    stillReachable: `${shortcut("Z")} still undoes; Settings brings the buttons back`,
  },
  {
    id: "rail.zoom",
    name: "Zoom tool",
    where: "the rail",
    shortcut: "Zoom — click an item to fit it, or drag a region",
    stillReachable: `Z still zooms; Settings brings the button back`,
  },
  {
    id: "rail.design",
    name: "Design systems",
    where: "the rail",
    command: "open-design-systems",
    stillReachable: `${shortcut("K")} “Design systems” still opens it; Settings brings the button back`,
  },
  {
    id: "rail.reactions",
    name: "Reactions",
    where: "the rail",
    command: "open-reactions",
    stillReachable: `${shortcut("K")} “Open Reactions” still opens it; Settings brings the button back`,
  },
  {
    id: "rail.history",
    name: "History",
    where: "the rail",
    command: "open-history",
    stillReachable: `${shortcut("K")} “Open History” still opens it; Settings brings the button back`,
  },
  /**
   * **The top fade**: a wash of the page's ground under the top controls, so
   * the title, the faces and Share read over a busy canvas — the effect
   * Stitch has at the top of a scrolled canvas, in this app's own ground
   * colour so it is white on light and near-black on dark. Chrome, not
   * canvas: it is in the registry because a person who wants every pixel of
   * their work should be able to switch it off and get it back.
   */
  {
    id: "canvas.topfade",
    name: "Top fade",
    where: "the top edge",
    command: "top-fade",
    stillReachable: `${shortcut("K")} “Top fade” brings it back, and so does Settings`,
  },
];

/**
 * **What this browser draws, which is not the same as what it hides.**
 *
 * The cursor glow lived in the `···` menu while everything else of its kind
 * lived in Settings, so one category had two homes and neither named the
 * other. It is in Settings now — but not in `HIDEABLE`, because that list has
 * a rule and the glow fails it: a control may be hidden only if what it DOES
 * is reachable another way, and `hideable.test.ts` refuses an entry with
 * neither a shortcut nor a command. The glow does nothing. Turning it off
 * strands nobody, which is precisely why it cannot claim a door.
 *
 * Same section on screen, same storage, different list — and the difference
 * is stated rather than smoothed over. A row here answers the question a
 * person actually has about an effect: whether switching it off changes what
 * a collaborator sees.
 */
interface DisplaySwitch {
  id: string;
  name: string;
  /** What it is, in the words of somebody deciding whether they want it. */
  what: string;
}

/** The switches themselves. One today; a second one is a row, not a redesign. */
export const DISPLAY_SWITCHES: readonly DisplaySwitch[] = [
  {
    id: "cursor.glow",
    name: "Cursor glow",
    what: "the soft light under live cursors · yours only, nobody else's view changes",
  },
  {
    /**
     * **The last per-browser switch that was still in the `···` menu** (14 Sep).
     *
     * It sat beside Background, which is the same question — what this canvas
     * looks like — asked about a different owner. A ground is a canvas fact
     * every collaborator sees; the minimap is this browser's alone, like the
     * glow above it. Two kinds of switch in one row taught nobody which was
     * which, and a person looking for "the things I can turn off" had to know
     * to look in two places.
     */
    id: "canvas.minimap",
    name: "Minimap",
    what: `the small map of the canvas, bottom left · yours only, and ${shortcut("K")} still toggles it`,
  },
  {
    id: "canvas.radar",
    name: "Edge radar",
    what: "thin rim bars pointing to off-screen items while the minimap is shut · yours only, nobody else's view changes",
  },
];

export function hideableEntry(id: string): HideableEntry | undefined {
  return HIDEABLE.find((entry) => entry.id === id);
}

/** Read in a component: `const hidden = useChromeHidden("zoom.undo")`. */
export function useChromeHidden(id: string): boolean {
  return useUiStore((s) => s.hiddenChrome.includes(id));
}

/** Canonical Undo mark shared by the zoom bar and its restore menu preview. */
export const UNDO_GLYPH = "↩︎";
/** Canonical Redo mark shared by the zoom bar and its restore menu preview. */
export const REDO_GLYPH = "↪︎";

/** Minimal screen-space box captured before a restore flight starts. */
export interface ChromeFlightRect {
  left: number;
  top: number;
  width: number;
  height: number;
}

/** One-shot origin record consumed when a restored chrome control mounts. */
export interface PendingChromeFlight {
  id: string;
  parts: Record<string, ChromeFlightRect>;
  containerWidth?: number;
  /** The host container that opened the restore menu, so a second mounted (e.g.
   *  `display: none` desktop) instance cannot steal another bar's flight. */
  anchor?: Element;
  at: number;
}

const FLIGHT_TTL_MS = 1000;
const pendingFlights = new Map<string, PendingChromeFlight>();

/** Whether a captured restore flight is still within its playback window. */
export function isChromeFlightFresh(flight: PendingChromeFlight, now = Date.now()): boolean {
  return now - flight.at <= FLIGHT_TTL_MS;
}

/** Record the screen-space origin of a hideable control's preview icon(s) right
 *  before restoring it, so the newly mounted control can fly into its slot. */
export function queueChromeFlight(
  id: string,
  parts: Record<string, ChromeFlightRect>,
  options: { containerWidth?: number; anchor?: Element; now?: number } = {},
): void {
  const flight: PendingChromeFlight = { id, parts, at: options.now ?? Date.now() };
  if (options.containerWidth !== undefined) flight.containerWidth = options.containerWidth;
  if (options.anchor !== undefined) flight.anchor = options.anchor;
  pendingFlights.set(id, flight);
}

/** Consume a queued restore flight once, discarding stale entries (e.g. if a
 *  read-only viewer toggled state and only gained edit permission later). When
 *  the flight names an `anchor` element, a different mounted instance leaves it
 *  queued so the visible bar that opened the menu receives it. */
export function consumeChromeFlight(
  id: string,
  target?: Element | null,
  now = Date.now(),
): PendingChromeFlight | null {
  const flight = pendingFlights.get(id);
  if (!flight) return null;
  if (!isChromeFlightFresh(flight, now)) {
    pendingFlights.delete(id);
    return null;
  }
  if (flight.anchor && flight.anchor !== target) return null;
  pendingFlights.delete(id);
  return flight;
}

/** Discard any pending restore flight for `id`. */
export function clearChromeFlight(id: string): void {
  pendingFlights.delete(id);
}

/** FLIP keyframes from a menu preview chip into the mounted control's slot,
 *  with a subtle upward arc and scale lift so the button feels like it flies
 *  into place rather than snapping or sliding rigidly. */
export function computeFlightKeyframes(
  from: ChromeFlightRect,
  to: ChromeFlightRect,
): Keyframe[] | null {
  if (from.width <= 0 || from.height <= 0 || to.width <= 0 || to.height <= 0) return null;
  const dx = from.left + from.width / 2 - (to.left + to.width / 2);
  const dy = from.top + from.height / 2 - (to.top + to.height / 2);
  const sx = Math.max(0.5, Math.min(2, from.width / to.width));
  const sy = Math.max(0.5, Math.min(2, from.height / to.height));
  const arc = Math.min(8, Math.max(3, Math.hypot(dx, dy) * 0.08));
  const midX = dx * 0.45;
  const midY = dy * 0.4 - arc;
  return [
    { offset: 0, transform: `translate(${dx}px, ${dy}px) scale(${sx}, ${sy})`, opacity: 0.9 },
    { offset: 0.5, transform: `translate(${midX}px, ${midY}px) scale(1.06)`, opacity: 1 },
    { offset: 1, transform: "translate(0px, 0px) scale(1)", opacity: 1 },
  ];
}

export function hideChrome(id: string): void {
  clearChromeFlight(id);
  useUiStore.getState().setChromeHidden(id, true);
}

export function showChrome(id: string): void {
  useUiStore.getState().setChromeHidden(id, false);
}

/** The bottom of the Settings list, and a ⌘K command that cannot itself be
 *  hidden: a person who hid everything still has a working app. */
export function showAllChrome(): void {
  for (const entry of HIDEABLE) useUiStore.getState().setChromeHidden(entry.id, false);
}
