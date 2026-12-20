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

import { describe, expect, it } from "vitest";
import {
  AUTO_LAYOUT_DETACH_THRESHOLD_PX,
  isAutoLayoutPulledOut,
} from "../src/canvas-groups.ts";
import {
  PRIVATE_CREATE_CLIS,
  RUN_COMMAND_LINE_MAX,
  assertRunCommandLineFits,
  isPrivateCreateEligible,
} from "../src/careful.ts";
import { scrubSecrets } from "../src/failures.ts";
import { parseImageMetadata } from "../src/image-metadata.ts";
import {
  LIVE_VISION_TRANSPORT,
  liveVisionTransportFor,
} from "../src/models.ts";
import {
  FRAME_SHOWN_PRESERVE_MIN_ZOOM,
  shouldPreserveZoomOnFrame,
} from "../src/safe-viewport.ts";
import {
  CONTENT_NODE_MAX_EDGE,
  KIND_SIZE_POLICY,
  MEDIA_CALIBRATED_LONG_EDGE,
  calibratedSizeFor,
  hiDpiScaleFor,
} from "../src/sizing.ts";
import {
  DELEGATED_FOLLOWUP_STEER_WINDOW_MS,
  POST_TOOL_QUIET_MS,
  VISUAL_INPUT_LIMIT,
  classifyDelegationOutcome,
  formatDelegationOutcomeNote,
  isBarePassiveBackchannel,
  isVagueDelegatedBrief,
  resolveLiveModelCapabilities,
  selectVisualInputsForTurn,
  shouldCoalesceDelegatedFollowup,
  shouldSkipPreflightDecide,
} from "../src/voice-choreography.ts";

function buildPngWithPhys(width: number, height: number, pxPerMeter: number): Uint8Array {
  const sig = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
  const chunk = (type: string, data: number[]): number[] => {
    const len = data.length;
    return [
      (len >>> 24) & 0xff, (len >>> 16) & 0xff, (len >>> 8) & 0xff, len & 0xff,
      type.charCodeAt(0), type.charCodeAt(1), type.charCodeAt(2), type.charCodeAt(3),
      ...data,
      0, 0, 0, 0, // CRC placeholder (not validated by metadata reader)
    ];
  };
  const ihdr = chunk("IHDR", [
    (width >>> 24) & 0xff, (width >>> 16) & 0xff, (width >>> 8) & 0xff, width & 0xff,
    (height >>> 24) & 0xff, (height >>> 16) & 0xff, (height >>> 8) & 0xff, height & 0xff,
    8, 6, 0, 0, 0,
  ]);
  const phys = chunk("pHYs", [
    (pxPerMeter >>> 24) & 0xff, (pxPerMeter >>> 16) & 0xff, (pxPerMeter >>> 8) & 0xff, pxPerMeter & 0xff,
    (pxPerMeter >>> 24) & 0xff, (pxPerMeter >>> 16) & 0xff, (pxPerMeter >>> 8) & 0xff, pxPerMeter & 0xff,
    1, // meters
  ]);
  const iend = chunk("IEND", []);
  return new Uint8Array([...sig, ...ihdr, ...phys, ...iend]);
}

describe("OpenStitch Dec 6 Wave 2 sync (OS1 66ffa577..bcef6d50)", () => {
  describe("ADR 0358 sizing, Retina pHYs DPI, and uncapped manual resize", () => {
    it("lifts 1280px initial media cap and raises content ceilings to 8192×8192", () => {
      expect(MEDIA_CALIBRATED_LONG_EDGE).toBeUndefined();
      expect(CONTENT_NODE_MAX_EDGE).toBe(8192);
      for (const policy of Object.values(KIND_SIZE_POLICY)) {
        expect(policy.maxWidth).toBe(8192);
        expect(policy.maxHeight).toBe(8192);
      }
      expect(calibratedSizeFor("image", { width: 2400, height: 1600 })).toEqual({
        width: 2400,
        height: 1600,
      });
    });

    it("detects @2x filenames and 144 dpi PNG pHYs Retina screenshots", () => {
      expect(hiDpiScaleFor({ filename: "Screenshot@2x.png" })).toBe(2);
      expect(hiDpiScaleFor({ filename: "photo.png", dpiX: 72, dpiY: 72 })).toBe(1);
      expect(hiDpiScaleFor({ filename: "shot.png", dpiX: 144, dpiY: 144 })).toBe(2);

      // 144 DPI = 5669 px/m
      const meta = parseImageMetadata(buildPngWithPhys(2880, 1800, 5669));
      expect(meta.dpiX).toBe(144);
      expect(meta.dpiY).toBe(144);
      const scale = hiDpiScaleFor({ dpiX: meta.dpiX, dpiY: meta.dpiY });
      expect(calibratedSizeFor("image", { width: meta.width!, height: meta.height! }, { nativeScale: scale })).toEqual({
        width: 1440,
        height: 900,
      });
    });

    it("applies zoom-constant 40px pull-out hysteresis for auto-layout groups", () => {
      expect(AUTO_LAYOUT_DETACH_THRESHOLD_PX).toBe(40);
      const box = { x: 100, y: 100, width: 300, height: 200 };
      // At zoom 2, 40 screen px = 20 world px
      expect(isAutoLayoutPulledOut({ x: 415, y: 150 }, box, { zoom: 2 })).toBe(false);
      expect(isAutoLayoutPulledOut({ x: 425, y: 150 }, box, { zoom: 2 })).toBe(true);
      // Hysteresis: stays pulled out outside box even within threshold until re-entering
      expect(isAutoLayoutPulledOut({ x: 410, y: 150 }, box, { zoom: 2, currentlyPulledOut: true })).toBe(true);
      expect(isAutoLayoutPulledOut({ x: 350, y: 150 }, box, { zoom: 2, currentlyPulledOut: true })).toBe(false);
    });
  });

  describe("ADR 0355 truthful 5-outcome delegation & Wave C turn-taking guardrails", () => {
    it("classifies delegated runs into 5 truthful outcomes", () => {
      expect(classifyDelegationOutcome({ landedCount: 3 })).toBe("landed");
      expect(classifyDelegationOutcome({ landedCount: 2, failedSteps: 1 })).toBe("landed_with_errors");
      expect(classifyDelegationOutcome({ landedCount: 0 })).toBe("landed_no_changes");
      expect(classifyDelegationOutcome({ landedCount: 0, blockedSteps: 1 })).toBe("blocked");
      expect(classifyDelegationOutcome({ landedCount: 0, terminalError: "timeout" })).toBe("failed");
      expect(formatDelegationOutcomeNote("landed_no_changes")).toContain("no canvas changes");
      expect(formatDelegationOutcomeNote("blocked", { blocked: 2 })).toContain("2 steps");
    });

    it("gates bare passive backchannels, short/dangling fragments, and vague-brief follow-up steer", () => {
      expect(POST_TOOL_QUIET_MS).toBe(3500);
      expect(DELEGATED_FOLLOWUP_STEER_WINDOW_MS).toBe(2000);

      expect(isBarePassiveBackchannel("Okay.")).toBe(true);
      expect(isBarePassiveBackchannel("Uh-huh, got it")).toBe(true);
      expect(isBarePassiveBackchannel("Okay?")).toBe(false);
      expect(isBarePassiveBackchannel("Okay, make a card")).toBe(false);

      expect(shouldSkipPreflightDecide("make it")).toBe(true);
      expect(shouldSkipPreflightDecide("can you put this with")).toBe(true);
      expect(shouldSkipPreflightDecide("add three sticky notes here")).toBe(false);

      expect(isVagueDelegatedBrief("fix it")).toBe(true);
      expect(isVagueDelegatedBrief("Build a three-column pricing comparison table with dark mode tokens")).toBe(false);

      // Coalesces rapid follow-up after vague brief, never after detailed brief (P1-1 1104b433)
      expect(
        shouldCoalesceDelegatedFollowup({
          prevCreatedAt: 1000,
          prevBrief: "update it",
          nextBrief: "use blue headers",
          nowMs: 2200,
        }),
      ).toBe(true);
      expect(
        shouldCoalesceDelegatedFollowup({
          prevCreatedAt: 1000,
          prevBrief: "Build a three-column pricing comparison table with dark mode tokens",
          nextBrief: "also draft an onboarding flow",
          nowMs: 1500,
        }),
      ).toBe(false);
      expect(
        shouldCoalesceDelegatedFollowup({
          prevCreatedAt: 1000,
          prevBrief: "update it",
          nextBrief: "start a separate task for footer",
          nowMs: 1500,
        }),
      ).toBe(false);
    });
  });

  describe("ADR 0356 pull-only Live vision transport & 3-layer perception slots", () => {
    it("locks gemini-3.8-live to Path A function_response transport", () => {
      expect(LIVE_VISION_TRANSPORT["gemini-3.8-live"]).toBe("function_response");
      expect(liveVisionTransportFor("models/gemini-3.8-live")).toBe("function_response");
      expect(liveVisionTransportFor("gemini-4-neon")).toBe("none");
      const caps = resolveLiveModelCapabilities("models/gemini-3.8-live");
      expect(caps.includesAllVideoInTurn).toBe(false);
      expect(caps.liveVisionTransport).toBe("function_response");
    });

    it("prioritizes screen share within VISUAL_INPUT_LIMIT=4 and fails closed on shared canvases", () => {
      expect(VISUAL_INPUT_LIMIT).toBe(4);
      const inputs = [
        { id: "vp", source: "viewport" as const },
        { id: "cs", source: "canvas_sight" as const },
        { id: "sel1", source: "selection" as const },
        { id: "sel2", source: "selection" as const },
        { id: "scr", source: "screen" as const },
      ];
      expect(selectVisualInputsForTurn(inputs).map((i) => i.id)).toEqual(["scr", "sel1", "sel2", "cs"]);
      expect(selectVisualInputsForTurn(inputs, { sharedCanvas: true }).map((i) => i.id)).toEqual([
        "sel1",
        "sel2",
        "vp",
      ]);
    });
  });

  describe("ADR 0355 Careful Mode private-create allowlist, Allow bounds, & prose-safe scrubbing", () => {
    it("permits single-player private Workspace creates and fails closed on shared canvases or unsafe flags", () => {
      expect(PRIVATE_CREATE_CLIS.has("gdocs")).toBe(true);
      expect(isPrivateCreateEligible('gdocs create --title "Weekly Notes" --markdown "# Hi"')).toBe(true);
      expect(isPrivateCreateEligible('gdocs create --title="Weekly Notes" --pageless')).toBe(true);
      expect(isPrivateCreateEligible('gdocs create --title "Q4 {draft}"')).toBe(true);
      expect(isPrivateCreateEligible('gdocs create --title "a*b ~ ?"')).toBe(true);
      expect(isPrivateCreateEligible('"gdocs" create --title x')).toBe(true);
      expect(isPrivateCreateEligible('gslides create --title "Deck"')).toBe(true);
      expect(isPrivateCreateEligible('gsheets create "Q4 Budget"')).toBe(true);
      expect(isPrivateCreateEligible('gsheets create --json "Q4 Budget"')).toBe(true);
      expect(isPrivateCreateEligible('gdocs create --title "Notes"', { sharedCanvas: true })).toBe(false);
      expect(isPrivateCreateEligible('gdocs create --title "Notes" --share user@example.com')).toBe(false);
      expect(isPrivateCreateEligible('gdocs create --title "Notes" --share=public')).toBe(false);
      expect(isPrivateCreateEligible('gdocs create --title "--share=public"')).toBe(false);
      expect(isPrivateCreateEligible('gdocs create --title "x" --markdown "mail bob@example.com"')).toBe(false);
      expect(isPrivateCreateEligible('gdocs create --title "Notes" && rm -rf /')).toBe(false);
      expect(isPrivateCreateEligible("gdocs edit --id 123")).toBe(false);
      expect(isPrivateCreateEligible('gdocs CREATE --title "Notes"')).toBe(false);
      expect(isPrivateCreateEligible('/tmp/evil/gdocs create --title "Notes"')).toBe(false);
      expect(isPrivateCreateEligible('GDOCS create --title "Notes"')).toBe(false);
      expect(isPrivateCreateEligible('gdocs\u00a0create --title "Notes"')).toBe(false);
      expect(isPrivateCreateEligible('gdocs create --title "a\u001bb"')).toBe(false);
      expect(isPrivateCreateEligible('gdocs create --title "unterminated')).toBe(false);
      expect(isPrivateCreateEligible("gdocs create --title 'unterminated")).toBe(false);
      expect(isPrivateCreateEligible("gsheets create {--share=bob@evil.com,x}")).toBe(false);
      expect(isPrivateCreateEligible("gdocs create --title {Notes,--share=public}")).toBe(false);
      expect(isPrivateCreateEligible("gsheets create *")).toBe(false);
      expect(isPrivateCreateEligible("gsheets create Q?")).toBe(false);
      expect(isPrivateCreateEligible("gsheets create [ab]")).toBe(false);
      expect(isPrivateCreateEligible("gdocs create --title ~")).toBe(false);
      expect(isPrivateCreateEligible("gdocs create --title x #c")).toBe(false);
      expect(isPrivateCreateEligible("gdocs create --title hi!")).toBe(false);
    });

    it("fails closed on empty or over-long run_command lines and preserves ordinary prose in scrubSecrets", () => {
      expect(RUN_COMMAND_LINE_MAX).toBe(8000);
      expect(assertRunCommandLineFits("npm test")).toBe("npm test");
      expect(() => assertRunCommandLineFits("   ")).toThrow();
      expect(() => assertRunCommandLineFits("x".repeat(RUN_COMMAND_LINE_MAX + 1))).toThrow();
      expect(scrubSecrets("We need a basic understanding of the layout.")).toBe(
        "We need a basic understanding of the layout.",
      );
    });
  });

  describe("Camera framing zoom preservation (bc981a44)", () => {
    it("preserves zoom when target already fits comfortably at scale >= 0.75", () => {
      expect(FRAME_SHOWN_PRESERVE_MIN_ZOOM).toBe(0.75);
      expect(
        shouldPreserveZoomOnFrame(
          { tx: 0, ty: 0, scale: 1 },
          { width: 1200, height: 800 },
          { x: 100, y: 100, width: 400, height: 300 },
        ),
      ).toBe(true);
      expect(
        shouldPreserveZoomOnFrame(
          { tx: 0, ty: 0, scale: 0.5 },
          { width: 1200, height: 800 },
          { x: 100, y: 100, width: 400, height: 300 },
        ),
      ).toBe(false);
      expect(
        shouldPreserveZoomOnFrame(
          { tx: 0, ty: 0, scale: 1 },
          { width: 1200, height: 800 },
          { x: 1100, y: 100, width: 400, height: 300 },
        ),
      ).toBe(false);
    });
  });
});
