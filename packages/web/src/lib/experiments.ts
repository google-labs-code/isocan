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

/**
 * **Things that are on because you turned them on** (9 Sep 2026).
 *
 * > "have a 'Settings' section for experiments and have 'Stickers' as a
 * > boolean that people can turn on and then we can merge all of this"
 *
 * The mechanism that lets unfinished work reach `main` without reaching
 * everybody. A module behind an experiment ships in the bundle, is off, and
 * costs a person who never turns it on nothing but the bytes — which is the
 * trade that makes merging an exploration honest rather than a decision to
 * support it forever.
 *
 * ## It is the same mechanism the API needs, which is why it is worth having
 *
 * VS Code's answer to "move fast without breaking extensions" is two API
 * surfaces: a stable one that is append-only and has essentially never broken
 * since 1.0, and **proposed** APIs that change without notice, must be named
 * in the extension's manifest, only run when the user has explicitly enabled
 * them, and cannot be published to the marketplace at all. Fast on one side,
 * frozen on the other, and the boundary is a list a person opts into.
 *
 * This is that list. A module using a slot we are still shaping — overlays,
 * drops, the host — is an experiment for the same reason a proposed API is:
 * not because it is buggy, but because **we intend to change it**, and
 * somebody should have said yes to that before it is on their screen.
 *
 * ## Per person, not per canvas
 *
 * An experiment is this browser's, like `hiddenChrome` and unlike a theme: it
 * changes what YOU see, not what the canvas IS. A sticker somebody made with
 * the experiment on is an ordinary item with a mime, and it stays on the
 * canvas for everybody — readable by anyone whose build knows the kind, and a
 * file with a legible mime to anyone whose does not. That is #156's removal
 * story, and it is what makes an experiment safe to turn off again.
 *
 * ## Only Settings reads this list
 *
 * So it is only in Settings' lazy chunk, sentences and all. Whether one is on
 * is the ui store's `experiments` — read where it is needed (`modules.ts`,
 * `CanvasPage`) without pulling this file into a first visit.
 */
interface Experiment {
  id: string;
  /** What it is called where a person reads it. */
  name: string;
  /** One sentence: what turning it on gets you, and what is unfinished. */
  what: string;
  /** Optional grouping in Settings: coarse capability packs vs unfinished labs. */
  group?: "pack" | "lab";
  /** Shown only while this other experiment is on: a refinement meaningless without it. */
  under?: string;
  /**
   * Offered only where the home's text model looks at pictures
   * (`TEXT_PICTURES_ROUTE`); elsewhere the row says why, and stays off.
   */
  needsPictures?: true;
  /**
   * Ticked along with the experiment it is `under`, the moment that one is
   * ticked — a refinement that is the default once you asked for its parent,
   * and stays a switch you can untick (exact phase 2: Live frames).
   */
  withParent?: true;
}

/**
 * Every capability pack and experiment Settings lists.
 *
 * Legacy per-module ids (`moodboard`, `motion`, `critique`, `modules.image`, …)
 * are still honoured in `modules.ts` (`PACK_FOR`) so stored browser preferences
 * and individual tests keep working without 27 separate checkboxes in Settings.
 */
export const EXPERIMENTS: readonly Experiment[] = [
  {
    id: "pack.media",
    group: "pack",
    name: "Media & generation",
    what: "Image generation and edit, Mood board exploration with swatches, async video generation, audio/music/speech cards, 3D GLB viewer, SVG Motion animation & movie export, and local FFmpeg clip editing.",
  },
  {
    id: "pack.design",
    group: "pack",
    name: "Design, critique & research",
    what: "Critics in the room (pinned non-editing review notes and Build both), grounded research jobs, structured design systems & mockups, HTML prototype tiers, agent descriptions, memory pointer items, Workspace Docs/Sheets/Slides sync, and Browser clipper.",
  },
  {
    id: "pack.code",
    group: "pack",
    name: "Code & agent sessions",
    what: "Anatomy codebase concept maps with four exploration lenses, plus Workbench local agent and terminal session cards (Antigravity, Gemini CLI, Claude Code, PTY).",
  },
  {
    id: "exact",
    group: "pack",
    name: "Exact",
    what: "Exact apps on the canvas: flow maps, device walls across web/iOS/macOS, live frames with Alt-click to source lines, recorded interaction filmstrips, Tamber proposals, and OTA release lanes.",
  },
  {
    id: "exact.local",
    group: "pack",
    name: "Live frames",
    what: "Exact screens can run your app's dev page live, through a bridge on this machine you pair with once. Off, this browser opens no connection to your machine at all: every screen is a capture refreshed on each save, and Alt-click still points at its line from the capture.",
    under: "exact",
    withParent: true,
  },
  {
    id: "ui.devtools",
    group: "lab",
    name: "UI Devtools menus",
    what: "Show Customize UI… and right-click Tweak <Piece>… entries across menus and floating chrome. Off by default to keep menus calm; ⌥D and Settings → Appearance always open Devtools.",
  },
  {
    id: "lens",
    group: "lab",
    name: "Lens",
    what: "See everything one person or agent has made, across every canvas at this home. Off by default to keep the home screen and command palette simpler; turn it on to restore the Lens link, command, and /lens page.",
  },
  {
    id: "inbox",
    group: "lab",
    name: "Inbox",
    what: "Everything addressed to you, across every canvas at this home. Off while its shape settles: what a row shows, what the count counts, and what a whole-home read costs on a busy home are all still moving.",
  },
  {
    id: "semantic.zoom",
    group: "lab",
    name: "Semantic Zoom",
    what: "Far away, a long note, a group or an area shows a short model-written summary instead of words too small to read, marked ≈.",
  },
  {
    id: "semantic.zoom.vision",
    group: "lab",
    name: "Semantic Zoom: look at pictures",
    what: "Screens and pictures — alone, or in a group or an area — are summarised from what they show, not only their titles. One costs about ten text summaries, so a canvas makes at most 15 an hour.",
    under: "semantic.zoom",
    needsPictures: true,
  },
  {
    id: "design.partner",
    group: "lab",
    name: "Design partner",
    what: "Start a design task from any message, and publish design questions into a thread. Off while its shape settles: today it puts a control under EVERY comment and one at the foot of every thread.",
  },
  {
    id: "presentation.transitions",
    name: "Presentation Transitions",
    group: "lab",
    what: "Choose how full screen moves between slides — Push, Fade, Zoom, Depth, Cube, Flip, Morph or None — from the bar and the drawer. Off, a deck of screens dissolves and a deck of pictures pushes.",
  },
  {
    id: "modules.talk",
    name: "Voice (Talk to the canvas)",
    group: "lab",
    what: "Live two-way voice session in the prompt bar and Chat (also enabled automatically when you click the mic). Turn off here to unload the voice module.",
  },
  {
    id: "modules.stickers",
    group: "lab",
    name: "Stickers",
    what: "A tray of emoji you drag onto the canvas — a testbed for the proposed overlay, drop and host module APIs, which are still changing.",
  },
];


