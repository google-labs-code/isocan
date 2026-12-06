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
import { isStrictGoogleWorkspaceUrl } from "../src/careful.ts";
import {
  detectPlainProseQuestions,
  extractFollowUpQuestions,
  parseFollowUpQuestionsPayload,
  parseRecommendedLabel,
} from "../src/follow-up-questions.ts";
import { computeResponsiveChromeScale } from "../src/node-chrome.ts";
import {
  DEFAULT_TOOLBAR_PLACEMENT,
  flipFreeToolbarOrientation,
  nudgeToolbarEdge,
  parseToolbarPlacement,
  resolveEffectiveToolbarPlacement,
  resolveToolbarDrop,
  toolbarOrientationFor,
} from "../src/toolbar-placement.ts";
import {
  closeLiveNoteGrant,
  createLiveNoteState,
  fallbackRawBullets,
  hasOpenLiveNoteGrant,
  isListenStopCue,
  isLiveNoteSilenced,
  isRhetoricalQuestion,
  isWriteTogetherCommitCue,
  openLiveNoteGrant,
  setLiveNoteMode,
  validateListenFidelity,
} from "../src/voice-choreography.ts";

describe("OpenStitch Dec 5 sync — LiveNoteMode & listenFidelity (ADR 0354)", () => {
  it("keeps a single unified silence predicate across listen and node_dictation", () => {
    let state = createLiveNoteState();
    expect(isLiveNoteSilenced(state)).toBe(false);

    state = setLiveNoteMode(state, "listen", "itm_doc");
    expect(isLiveNoteSilenced(state)).toBe(true);
    expect(hasOpenLiveNoteGrant(state)).toBe(false);

    state = openLiveNoteGrant(state, "address");
    expect(isLiveNoteSilenced(state)).toBe(false);
    expect(hasOpenLiveNoteGrant(state)).toBe(true);

    state = closeLiveNoteGrant(state);
    expect(isLiveNoteSilenced(state)).toBe(true);

    // One-shot quiet check-in grant only fires once per listen run.
    state = openLiveNoteGrant(state, "quiet_check_in");
    expect(state.quietCheckInGrant).toBe(true);
    state = closeLiveNoteGrant(state, "quiet_check_in");
    state = openLiveNoteGrant(state, "quiet_check_in");
    expect(state.quietCheckInGrant).toBe(false);

    // write_together is conversational (not silenced); node_dictation is silenced.
    state = setLiveNoteMode(state, "write_together", "itm_doc");
    expect(isLiveNoteSilenced(state)).toBe(false);
    state = setLiveNoteMode(state, "node_dictation", "itm_doc");
    expect(isLiveNoteSilenced(state)).toBe(true);
  });

  it("classifies rhetorical questions, listen stop cues, and write-together commit cues", () => {
    expect(isRhetoricalQuestion("That makes total sense, right?")).toBe(true);
    expect(isRhetoricalQuestion("I wonder if we even need that")).toBe(true);
    expect(isRhetoricalQuestion("Can you summarize section 2?")).toBe(false);

    expect(isListenStopCue("Okay, stop listening.")).toBe(true);
    expect(isListenStopCue("We're done!")).toBe(true);
    expect(isListenStopCue("Let's keep going")).toBe(false);

    expect(isWriteTogetherCommitCue("Want to put that down?")).toBe(true);
    expect(isWriteTogetherCommitCue("Let's write that down in the notes")).toBe(true);
    expect(isWriteTogetherCommitCue("Don't write that down yet")).toBe(false);
    expect(isWriteTogetherCommitCue("Wait, hold off on adding that")).toBe(false);
  });

  it("validates numbers and negation polarity in listenFidelity with raw bullet fallback", () => {
    expect(
      validateListenFidelity(
        "Budget is $12,500 and we will not ship before 2026-12-15.",
        "- Budget: $12,500\n- Do not ship before 2026-12-15",
      ),
    ).toEqual({ ok: true, missingNumbers: [], negationPolarityChanged: false });

    const droppedNumber = validateListenFidelity(
      "Target latency is 150ms with 3 retries.",
      "- Keep latency low with 3 retries.",
    );
    expect(droppedNumber.ok).toBe(false);
    expect(droppedNumber.missingNumbers).toContain("150ms");

    const flippedNegation = validateListenFidelity(
      "We must never overwrite user files.",
      "- Overwrite user files when needed.",
    );
    expect(flippedNegation.ok).toBe(false);
    expect(flippedNegation.negationPolarityChanged).toBe(true);

    expect(fallbackRawBullets("First point. Second point! Third?")).toBe(
      "- First point.\n- Second point!\n- Third?",
    );
  });
});

describe("OpenStitch Dec 5 sync — Stepped follow-up Q&A (ADR 0353 D4–D6)", () => {
  it("parses (Recommended) prefix and suffix markers cleanly", () => {
    expect(parseRecommendedLabel("(Recommended) Use Gemini 4")).toEqual({
      label: "Use Gemini 4",
      recommended: true,
    });
    expect(parseRecommendedLabel("Keep defaults (Recommended)")).toEqual({
      label: "Keep defaults",
      recommended: true,
    });
    expect(parseRecommendedLabel("Custom setup")).toEqual({
      label: "Custom setup",
      recommended: false,
    });
  });

  it("validates bounded payloads and rejects unsafe prototype keys", () => {
    const valid = parseFollowUpQuestionsPayload({
      questions: [
        {
          id: "scope",
          prompt: "Which layout should we try first?",
          options: ["(Recommended) Grid", "Timeline"],
        },
      ],
    });
    expect(valid?.questions).toHaveLength(1);
    expect(valid?.questions[0]?.options[0]?.recommended).toBe(true);
    expect(valid?.questions[0]?.options[0]?.label).toBe("Grid");
    expect(valid?.questions[0]?.writeIn).toBe(true);

    // Rejects prototype pollution keys.
    expect(
      parseFollowUpQuestionsPayload('{"__proto__":{"polluted":true},"questions":[{"prompt":"Hi?","options":["A","B"]}]}'),
    ).toBeNull();
    // Rejects <2 options or >5 questions.
    expect(parseFollowUpQuestionsPayload({ questions: [{ prompt: "Only one?", options: ["Yes"] }] })).toBeNull();
  });

  it("strips complete, unclosed, and partial-header fences safely during streaming", () => {
    const complete = extractFollowUpQuestions(
      'Here is my plan.\n\n```os1-questions\n{"questions":[{"prompt":"Ready?","options":["Yes","No"]}]}\n```',
    );
    expect(complete.cleanMarkdown).toBe("Here is my plan.");
    expect(complete.pendingFence).toBe(false);
    expect(complete.questionSet?.questions[0]?.prompt).toBe("Ready?");

    const unclosed = extractFollowUpQuestions('Drafting...\n```os1-questions\n{"questions":[');
    expect(unclosed.cleanMarkdown).toBe("Drafting...");
    expect(unclosed.pendingFence).toBe(true);
    expect(unclosed.questionSet).toBeNull();

    const partial = extractFollowUpQuestions("Done.\n```os1-que");
    expect(partial.cleanMarkdown).toBe("Done.");
    expect(partial.pendingFence).toBe(true);
  });

  it("detects plain-prose questions while ignoring code, blockquotes, URLs, and pleasantries", () => {
    expect(detectPlainProseQuestions("## Open questions\n- Pick A or B")).toBe(true);
    expect(detectPlainProseQuestions("Which theme?\nWhich font?")).toBe(true);
    expect(detectPlainProseQuestions("Looks good! Would you like me to proceed?")).toBe(false);
    expect(detectPlainProseQuestions("> Quoted question?\n```ts\nconst x = a ? b : c;\n```\nSee https://example.com?a=1")).toBe(false);
  });
});

describe("OpenStitch Dec 5 sync — 4-edge ToolbarPlacement (6fc4c25a)", () => {
  it("migrates legacy left/right values and supports free-float orientation flips", () => {
    expect(parseToolbarPlacement("right")).toEqual({ mode: "edge", edge: "right" });
    expect(parseToolbarPlacement({ side: "left" })).toEqual({ mode: "edge", edge: "left" });
    expect(parseToolbarPlacement(null)).toEqual(DEFAULT_TOOLBAR_PLACEMENT);

    const free = parseToolbarPlacement({ mode: "free", xRatio: 1.5, yRatio: -1, orientation: "horizontal" });
    expect(free).toEqual({ mode: "free", xRatio: 0.96, yRatio: 0.04, orientation: "horizontal" });
    expect(flipFreeToolbarOrientation(free)).toEqual({
      mode: "free",
      xRatio: 0.96,
      yRatio: 0.04,
      orientation: "vertical",
    });
    expect(toolbarOrientationFor({ mode: "edge", edge: "top" })).toBe("horizontal");
    expect(nudgeToolbarEdge("ArrowDown")).toEqual({ mode: "edge", edge: "bottom" });
  });

  it("applies chat-top > edge > free priority and auto-flips away from side-docked chat", () => {
    expect(
      resolveToolbarDrop({
        x: 120,
        y: 24,
        viewportWidth: 1440,
        viewportHeight: 900,
        chatDock: "left",
        chatDrawerWidth: 360,
      }),
    ).toEqual({ mode: "chat-top", fallbackEdge: "right" });

    // Dropping near bottom-docked composer lifts snap zone above composer.
    expect(
      resolveToolbarDrop({
        x: 700,
        y: 800,
        viewportWidth: 1440,
        viewportHeight: 900,
        chatDock: "bottom",
        bottomComposerInset: 80,
      }),
    ).toEqual({ mode: "edge", edge: "bottom" });

    // Same-side edge auto-flips to opposite edge while chat is open.
    expect(resolveEffectiveToolbarPlacement({ mode: "edge", edge: "left" }, "left")).toEqual({
      mode: "edge",
      edge: "right",
    });
    // chat-top falls back to fallbackEdge when chat closes or docks bottom.
    expect(resolveEffectiveToolbarPlacement({ mode: "chat-top", fallbackEdge: "right" }, "closed")).toEqual({
      mode: "edge",
      edge: "right",
    });
  });
});

describe("OpenStitch Dec 5 sync — Responsive chrome scale & strict Workspace URLs", () => {
  it("computes quantized responsive chrome scale for in-node footers (ADR 0352 D6)", () => {
    expect(computeResponsiveChromeScale(0.5)).toEqual({ band: 0.5, fontScale: 1.35, compact: true });
    expect(computeResponsiveChromeScale(1.0)).toEqual({ band: 1, fontScale: 1, compact: false });
    expect(computeResponsiveChromeScale(1.8)).toEqual({ band: 1.5, fontScale: 0.9, compact: false });
  });

  it("enforces strict HTTPS Google Workspace URLs without userinfo (ADR 0339 F1)", () => {
    expect(isStrictGoogleWorkspaceUrl("https://docs.google.com/document/d/abc12345678/edit")).toBe(true);
    expect(isStrictGoogleWorkspaceUrl("https://drive.google.com/file/d/abc12345678/preview")).toBe(true);
    expect(isStrictGoogleWorkspaceUrl("http://docs.google.com/document/d/abc12345678/edit")).toBe(false);
    expect(isStrictGoogleWorkspaceUrl("https://user:pass@docs.google.com/document/d/abc12345678/edit")).toBe(false);
    expect(isStrictGoogleWorkspaceUrl("https://evil.example.com/document/d/abc12345678/edit")).toBe(false);
  });
});
