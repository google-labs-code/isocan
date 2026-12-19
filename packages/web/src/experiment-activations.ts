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

import type { CanvasContents, Item } from "@isocan/core";
import type { DeferredActivation } from "./modules.ts";

function currentMime(item: Item | undefined): string {
  if (!item) return "";
  const cur = item.versions.find((v) => v.id === item.currentVersionId) ?? item.versions[0];
  return cur?.mimeType ?? "";
}

function hasPropPrefix(canvas: CanvasContents, prefix: string): boolean {
  for (const item of Object.values(canvas.items)) {
    for (const key of Object.keys(item.properties)) {
      if (key.startsWith(prefix)) return true;
    }
  }
  return false;
}

const MOOD_IMAGE_MIMES = ["image/jpeg", "image/png", "image/webp", "image/gif"];

/**
 * Build the lightweight `deferredModule` activation descriptor for one of the
 * heavy experiment-gated modules from its already-imported core/activation
 * export, keeping `@isocan/*` package specifiers confined to `modules.ts` and
 * keeping full `web.tsx` UI chunks off the canvas until a matching item renders
 * or the user explicitly opens its dialog, mic, menu, or workspace.
 */
export function buildExperimentActivation(
  id: string,
  mod: Record<string, unknown>,
): DeferredActivation | null {
  switch (id) {
    case "modules.anatomy":
      return mod.anatomyActivation as DeferredActivation;
    case "modules.talk": {
      const voiceCore = mod.voiceCore as DeferredActivation["core"];
      return {
        core: voiceCore,
        actions: [
          {
            id: "talk",
            name: "Configure voice",
            hint: "the model, and a test listen",
            opens: "voice",
          },
        ],
        dialogs: [{ id: "voice", title: "Voice settings" }],
      };
    }
    case "motion": {
      const motionModule = mod.motionModule as DeferredActivation["core"];
      const isMotion = (item: Item | undefined) => Boolean(item && (item.properties["motion.kind"] || item.properties["motion.recipe"] || item.properties["motion.spec"]));
      const isSvg = (item: Item | undefined) => currentMime(item) === "image/svg+xml";
      const one = (canvas: CanvasContents, selection: readonly string[]) =>
        selection.length === 1 ? canvas.items[selection[0]!] : undefined;
      return {
        core: motionModule,
        actions: [
          {
            id: "motion.animate",
            name: "Animate…",
            hint: "make the selected SVGs move — a recipe, or words for your agent",
            available: ({ canvas, selection }) => selection.length > 0 && selection.every((sid) => isSvg(canvas.items[sid])),
            opens: "motion-animate",
          },
          {
            id: "motion.refresh",
            name: "Refresh from sources",
            hint: "a new version of this motion from its sources' newer versions",
            available: ({ canvas, selection }) => isMotion(one(canvas, selection)),
            opens: "motion-refresh",
          },
          {
            id: "motion.render",
            name: "Render movie…",
            hint: "record this motion to an MP4, WebM or GIF beside it",
            available: ({ canvas, selection }) => isMotion(one(canvas, selection)),
            opens: "motion-render",
          },
        ],
        dialogs: [
          { id: "motion-animate", title: "Animate" },
          { id: "motion-refresh", title: "Refresh from sources" },
          { id: "motion-render", title: "Render movie" },
        ],
      };
    }
    case "moodboard": {
      const moodModule = mod.moodModule as DeferredActivation["core"];
      const hasMood = (canvas: CanvasContents) => hasPropPrefix(canvas, "mood.");
      return {
        core: moodModule,
        actions: [
          {
            id: "mood.explore",
            name: "Explore a look",
            hint: "generate non-UI images to find how this should feel",
            opens: "mood-explore",
          },
        ],
        dialogs: [{ id: "mood-explore", title: "Explore a look", wide: true }],
        overlays: [{ region: "right", label: "Mood tray", needed: hasMood }],
        renderers: [{ mimes: MOOD_IMAGE_MIMES, property: "mood.swatches" }],
      };
    }
    case "critique": {
      const critiqueCore = mod.critiqueCore as DeferredActivation["core"];
      const CRITIC_PROP = mod.CRITIC_PROP as string;
      const hasCritique = (canvas: CanvasContents) =>
        Object.values(canvas.items).some((item) => Boolean(item.properties[CRITIC_PROP])) ||
        Object.values(canvas.threads).some((t) => t.comments.some((c) => Boolean(c.record)));
      return {
        core: critiqueCore,
        renderers: [{ mimes: ["text/markdown"], property: CRITIC_PROP }],
        actions: [
          { id: "critique.critics", name: "Critics", hint: "the roster, this canvas's critics — add, write, release", opens: "critics" },
          { id: "critique.room", name: "Critics in the room", hint: "the lenses the lead wears — on or off, how loud, when; ask the room about a screen", opens: "critics-room" },
        ],
        overlays: [{ region: "right", label: "Read of the room", needed: hasCritique }],
        dialogs: [
          { id: "critics-room", title: "Critics in the room", wide: true },
          { id: "room-both", title: "Build both" },
          { id: "critics", title: "Critics" },
          { id: "critique-with", title: "Critique with" },
          { id: "critique-read", title: "The read", wide: true },
          { id: "critique-both", title: "Build both" },
        ],
      };
    }
    case "exact": {
      const exactModule = mod.exactModule as DeferredActivation["core"];
      const EXACT_INDEX_MIME = mod.EXACT_INDEX_MIME as string;
      const EXACT_ANATOMY_MIME = mod.EXACT_ANATOMY_MIME as string;
      const EXACT_WALL_MIME = mod.EXACT_WALL_MIME as string;
      const EXACT_STORY_MIME = mod.EXACT_STORY_MIME as string;
      const EXACT_LANE_MIME = mod.EXACT_LANE_MIME as string;
      const EXACT_PROPS = mod.EXACT_PROPS as Record<"release" | "classification" | "proposal" | "persona" | "film" | "route", string>;
      const exactMimes = new Set([EXACT_INDEX_MIME, EXACT_ANATOMY_MIME, EXACT_WALL_MIME, EXACT_STORY_MIME, EXACT_LANE_MIME]);
      const hasExact = (canvas: CanvasContents) =>
        hasPropPrefix(canvas, "exact.") || Object.values(canvas.items).some((item) => exactMimes.has(currentMime(item)));
      return {
        core: exactModule,
        underlays: [{ needed: hasExact }, { needed: hasExact }],
        renderers: [
          { mimes: [EXACT_INDEX_MIME] },
          { mimes: [EXACT_ANATOMY_MIME] },
          { mimes: [EXACT_WALL_MIME] },
          { mimes: [EXACT_STORY_MIME] },
          { mimes: [EXACT_LANE_MIME] },
          { mimes: ["text/markdown"], property: EXACT_PROPS.release },
          { mimes: ["text/markdown"], property: EXACT_PROPS.classification },
          { mimes: ["image/png"], property: EXACT_PROPS.proposal },
          { mimes: ["image/png"], property: EXACT_PROPS.persona },
          { mimes: ["image/png"], property: EXACT_PROPS.film },
          { mimes: ["image/png"], property: EXACT_PROPS.route },
        ],
        overlays: [
          { region: "right", label: "Exact", needed: hasExact },
          { region: "right", label: "Exact inspector", needed: hasExact },
          { region: "right", label: "Exact tokens", needed: hasExact },
          { region: "right", label: "Exact design system", needed: hasExact },
        ],
      };
    }
    default:
      return null;
  }
}
