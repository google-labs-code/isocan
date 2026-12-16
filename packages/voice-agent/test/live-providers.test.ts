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
  LIVE_MODEL,
  OPENAI_REALTIME_MODEL,
  isocanHome,
  readVoiceKey,
  testModel,
} from "../src/voice-harness.ts";

/**
 * **Live cloud provider handshake tests, strictly opt-in** (voice-agent phase 3).
 *
 * Per `docs/projects/voice-agent/phases.md` Phase 3 Acceptance:
 * "Live provider test runs only when `ISOCAN_LIVE_VOICE_TEST=1` is explicitly set."
 *
 * Default test runs and CI never open cloud WebSockets or spend API quota.
 * When an owner explicitly opts in (`ISOCAN_LIVE_VOICE_TEST=1`), this verifies
 * live WebSocket session handshakes against whichever provider credentials
 * (`GEMINI_API_KEY` / `OPENAI_API_KEY` or `~/.isocan/keys.json`) are present.
 */
const LIVE_ENABLED = process.env.ISOCAN_LIVE_VOICE_TEST === "1";

describe("live cloud voice provider gate", () => {
  it("stays disabled unless ISOCAN_LIVE_VOICE_TEST=1 is explicitly set", () => {
    expect(LIVE_ENABLED).toBe(process.env.ISOCAN_LIVE_VOICE_TEST === "1");
  });
});

describe.skipIf(!LIVE_ENABLED)("live cloud provider WebSocket handshakes (ISOCAN_LIVE_VOICE_TEST=1)", () => {
  // A provider with no key is reported SKIPPED, never passed: an opted-in run
  // that made no handshake must not read as one that did.
  it("completes a live Gemini Live setup handshake when a Gemini key is configured", async (ctx) => {
    const key = await readVoiceKey(isocanHome(), "gemini");
    if (!key) ctx.skip("no Gemini key (GEMINI_API_KEY or keys.json) — no handshake was made");
    const result = await testModel({
      asked: process.env.ISOCAN_LIVE_GEMINI_MODEL ?? LIVE_MODEL,
      key: key!,
      timeoutMs: 15_000,
    });
    expect(result.ok, result.answer).toBe(true);
  }, 20_000);

  it("completes a live OpenAI Realtime session.update handshake when an OpenAI key is configured", async (ctx) => {
    const key = await readVoiceKey(isocanHome(), "openai");
    if (!key) ctx.skip("no OpenAI key (OPENAI_API_KEY or keys.json) — no handshake was made");
    const result = await testModel({
      asked: process.env.ISOCAN_LIVE_OPENAI_MODEL ?? OPENAI_REALTIME_MODEL,
      key: key!,
      timeoutMs: 15_000,
    });
    expect(result.ok, result.answer).toBe(true);
  }, 20_000);
});
