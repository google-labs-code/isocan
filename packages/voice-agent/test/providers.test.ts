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

import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";
import { Resampler } from "@isocan/core/voice-dsp";
import { parseVoiceArgs, USAGE } from "../src/cli.ts";
import {
  GeminiLiveBackend,
  LIVE_MODEL,
  LIVE_TOOLS,
  OPENAI_REALTIME_MODEL,
  OpenAIRealtimeBackend,
  checkKey,
  forgetVoiceKey,
  listModels,
  liveSetup,
  modelNameShape,
  openaiRealtimeHeaders,
  openaiRealtimeUrl,
  openaiSessionUpdate,
  openaiToolsFromLive,
  readVoiceKey,
  resamplePcm16kTo24k,
  startLiveSession,
  testModel,
  transcribe,
  voiceKeyFile,
  writeVoiceKey,
  type LiveSocketConstructor,
} from "../src/voice-harness.ts";

/**
 * **Live cloud provider adapters — Gemini Live & OpenAI Realtime**
 * (voice-agent phase 3).
 *
 * Pure mock-WebSocket / mock-fetch verification of framing, serialization,
 * audio resampling, tool call/response turns, key custody, model validation,
 * and socket lifetime / session resumption recovery — zero network egress and
 * zero API spend in the default suite.
 */

/** Controllable mock WebSocket recording URL, upgrade headers, and outbound frames. */
class MockSocket {
  static instances: MockSocket[] = [];
  readyState = 1;
  onopen: ((event?: unknown) => void) | null = null;
  onclose: ((event?: { code?: number; reason?: unknown }) => void) | null = null;
  onerror: ((event?: unknown) => void) | null = null;
  onmessage: ((event: { data: unknown }) => void) | null = null;
  sent: string[] = [];
  closed = false;
  closeCode: number | undefined;
  closeReason: string | undefined;

  constructor(
    readonly url: string,
    readonly options?: { headers?: Record<string, string> },
  ) {
    MockSocket.instances.push(this);
    queueMicrotask(() => {
      if (!this.closed) this.onopen?.();
    });
  }

  send(data: string): void {
    this.sent.push(String(data));
  }

  close(code?: number, reason?: string): void {
    this.closed = true;
    this.readyState = 3;
    this.closeCode = code;
    this.closeReason = reason;
  }

  emit(message: unknown): void {
    this.onmessage?.({ data: JSON.stringify(message) });
  }

  drop(code: number, reason = ""): void {
    this.readyState = 3;
    this.onclose?.({ code, reason });
  }

  parsedSent(): Record<string, any>[] {
    return this.sent.map((raw) => JSON.parse(raw) as Record<string, any>);
  }
}

const FAKE_GEMINI_KEY = "fake-gemini-synthetic-not-a-real-key";
const FAKE_OPENAI_KEY = "fake-openai-synthetic-not-a-real-key";

const tick = (ms = 0) => new Promise((resolve) => setTimeout(resolve, ms));

let home: string;

beforeEach(async () => {
  MockSocket.instances = [];
  home = await fs.mkdtemp(path.join(os.tmpdir(), "isocan-voice-providers-"));
});

afterEach(async () => {
  await fs.rm(home, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 });
});

describe("Gemini Live adapter & session resumption lifetime", () => {
  it("omits sessionResumption by default and includes it when requested or resuming", () => {
    const plain = liveSetup(LIVE_MODEL) as { setup: Record<string, unknown> };
    expect(plain.setup.sessionResumption).toBeUndefined();

    const enabled = liveSetup(LIVE_MODEL, null, undefined, null, {}) as { setup: Record<string, unknown> };
    expect(enabled.setup.sessionResumption).toEqual({});

    const resuming = liveSetup(LIVE_MODEL, null, undefined, null, { handle: "tok-resume-1" }) as {
      setup: Record<string, unknown>;
    };
    expect(resuming.setup.sessionResumption).toEqual({ handle: "tok-resume-1" });
  });

  it("handles GeminiLiveBackend full turn lifecycle: audio, transcripts, tool call, interrupt, disconnect", async () => {
    const audioOut: Uint8Array[] = [];
    const transcripts: { speaker: string; text: string }[] = [];
    const toolCalls: { id: string; name: string; args: Record<string, unknown> }[] = [];
    let interrupts = 0;

    const backend = new GeminiLiveBackend({
      apiKey: FAKE_GEMINI_KEY,
      WebSocketImpl: MockSocket as unknown as LiveSocketConstructor,
      reconnectDelayMs: 0,
    });

    const connecting = backend.connect({
      voiceName: "Puck",
      systemInstruction: "Be concise.",
      onAudioOut: (pcm) => audioOut.push(pcm),
      onTranscript: (speaker, text) => transcripts.push({ speaker, text }),
      onToolCall: async (call) => {
        toolCalls.push(call);
        return { ok: true, moved: "Checkout" };
      },
      onInterrupt: () => {
        interrupts++;
      },
    });

    await tick();
    const sock = MockSocket.instances[0]!;
    expect(sock.url).toContain("BidiGenerateContent?key=" + FAKE_GEMINI_KEY);
    const setupMsg = sock.parsedSent()[0]!;
    expect(setupMsg.setup.sessionResumption).toEqual({});
    expect(setupMsg.setup.generationConfig.speechConfig.voiceConfig.prebuiltVoiceConfig.voiceName).toBe("Puck");

    sock.emit({ setupComplete: {} });
    await connecting;

    // 16 kHz PCM16 audio chunk up
    backend.sendAudioChunk(new Uint8Array([10, 20, 30, 40]));
    const up = sock.parsedSent()[1]!;
    expect(up.realtimeInput.audio.mimeType).toBe("audio/pcm;rate=16000");
    expect(Buffer.from(up.realtimeInput.audio.data, "base64")).toEqual(Buffer.from([10, 20, 30, 40]));

    // Text message up
    backend.sendTextMessage("move Checkout right");
    expect(sock.parsedSent()[2]).toEqual({ realtimeInput: { text: "move Checkout right" } });

    // Server audio (24 kHz PCM16), transcripts, and interruption
    sock.emit({
      serverContent: {
        inputTranscription: { text: "move checkout" },
        outputTranscription: { text: "Moving Checkout." },
        modelTurn: {
          parts: [{ inlineData: { mimeType: "audio/pcm;rate=24000", data: Buffer.from([1, 2, 3, 4]).toString("base64") } }],
        },
        interrupted: true,
      },
    });
    await tick();
    expect(audioOut).toEqual([Buffer.from([1, 2, 3, 4])]);
    expect(transcripts).toEqual([
      { speaker: "user", text: "move checkout" },
      { speaker: "agent", text: "Moving Checkout." },
    ]);
    expect(interrupts).toBe(1);

    // Synchronous function call -> toolResponse
    sock.emit({
      toolCall: { functionCalls: [{ id: "gem-fn-1", name: "move_item", args: { item_ref: "Checkout", by_x: 40 } }] },
    });
    await tick();
    expect(toolCalls).toHaveLength(1);
    expect(toolCalls[0]).toMatchObject({ name: "move_item", args: { item_ref: "Checkout", by_x: 40 } });
    const toolReply = sock.parsedSent().at(-1)!;
    expect(toolReply.toolResponse.functionResponses[0]).toEqual({
      id: "gem-fn-1",
      name: "move_item",
      response: { ok: true, moved: "Checkout" },
    });

    await backend.disconnect();
    expect(sock.closed).toBe(true);
    expect(backend.stats()).toBeNull();
  });

  it("tracks sessionResumptionUpdate without logging raw tokens and proactively reconnects on goAway", async () => {
    const events: { event: string; details?: Record<string, unknown> }[] = [];
    const session = startLiveSession({
      key: { provider: "gemini", key: FAKE_GEMINI_KEY },
      sessionResumption: true,
      autoReconnect: true,
      reconnectDelayMs: 0,
      WebSocketImpl: MockSocket as unknown as LiveSocketConstructor,
      callbacks: {
        onEvent: (event, details) => events.push({ event, ...(details !== undefined ? { details } : {}) }),
      },
    });

    await tick();
    const first = MockSocket.instances[0]!;
    first.emit({ setupComplete: {} });
    expect(await session.ready).toBe(true);

    // Server issues a session resumption token before timeout
    first.emit({ sessionResumptionUpdate: { newHandle: "secret-resume-handle-42", resumable: true } });
    await tick();

    // Ensure raw handle is never leaked into event logs
    expect(JSON.stringify(events)).not.toContain("secret-resume-handle-42");
    expect(events.some((e) => e.event === "session_resumption_token" && e.details?.hasHandle === true)).toBe(true);

    // Server warns goAway before the ~10-15 min limit -> proactive reconnect with saved handle
    first.emit({ goAway: { timeLeft: "30s" } });
    await tick(10);

    expect(first.closed).toBe(true);
    expect(MockSocket.instances).toHaveLength(2);
    const second = MockSocket.instances[1]!;
    const secondSetup = second.parsedSent()[0]!;
    expect(secondSetup.setup.sessionResumption).toEqual({ handle: "secret-resume-handle-42" });

    // Audio is gated while reconnecting until the resumed socket sends setupComplete
    session.send(new Uint8Array([9, 9]));
    expect(session.stats().audioUpGatedFrames).toBe(1);

    second.emit({ setupComplete: {} });
    await tick();
    expect(events.some((e) => e.event === "reconnected")).toBe(true);

    session.send(new Uint8Array([7, 8]));
    expect(session.stats().audioUpFrames).toBe(1);
    expect(session.stats().reconnects).toBe(1);

    session.close();
  });

  it("defers goAway rotation while the session is not resumable, then rotates onto the fresh handle", async () => {
    const events: { event: string; details?: Record<string, unknown> }[] = [];
    const session = startLiveSession({
      key: { provider: "gemini", key: FAKE_GEMINI_KEY },
      sessionResumption: true,
      autoReconnect: true,
      reconnectDelayMs: 0,
      WebSocketImpl: MockSocket as unknown as LiveSocketConstructor,
      callbacks: { onEvent: (event, details) => events.push({ event, ...(details !== undefined ? { details } : {}) }) },
    });
    await tick();
    const first = MockSocket.instances[0]!;
    first.emit({ setupComplete: {} });
    expect(await session.ready).toBe(true);
    first.emit({ sessionResumptionUpdate: { newHandle: "handle-old", resumable: true } });
    // Mid-generation / mid-tool: the provider says the session cannot be
    // resumed right now. Resuming on "handle-old" would restore an OLDER
    // checkpoint and lose everything since.
    first.emit({ sessionResumptionUpdate: { resumable: false } });
    first.emit({ goAway: { timeLeft: "20s" } });
    await tick(10);
    expect(MockSocket.instances).toHaveLength(1);
    expect(first.closed).toBe(false);
    expect(events.find((e) => e.event === "go_away")?.details).toMatchObject({ deferred: true });
    // Still live on the old socket while deferred.
    session.send(new Uint8Array([1, 2]));
    expect(session.stats().audioUpFrames).toBe(1);

    // Resumption becomes safe again with a fresh handle: rotate onto THAT one.
    first.emit({ sessionResumptionUpdate: { newHandle: "handle-new", resumable: true } });
    await tick(10);
    expect(first.closed).toBe(true);
    expect(MockSocket.instances).toHaveLength(2);
    expect(MockSocket.instances[1]!.parsedSent()[0]!.setup.sessionResumption).toEqual({ handle: "handle-new" });
    session.close();
  });

  it("a deferred goAway still recovers if the provider closes the socket with 1000 first", async () => {
    const session = startLiveSession({
      key: { provider: "gemini", key: FAKE_GEMINI_KEY },
      sessionResumption: true,
      autoReconnect: true,
      reconnectDelayMs: 0,
      WebSocketImpl: MockSocket as unknown as LiveSocketConstructor,
    });
    await tick();
    const first = MockSocket.instances[0]!;
    first.emit({ setupComplete: {} });
    await session.ready;
    first.emit({ sessionResumptionUpdate: { newHandle: "handle-a", resumable: true } });
    first.emit({ sessionResumptionUpdate: { resumable: false } });
    first.emit({ goAway: { timeLeft: "1s" } });
    await tick();
    first.drop(1000, "connection lifetime reached");
    await tick(10);
    expect(MockSocket.instances).toHaveLength(2);
    session.close();
  });

  it("scopes the goAway swap to the OLD socket: its late close does not swallow the replacement's drop", async () => {
    const events: string[] = [];
    const session = startLiveSession({
      key: { provider: "gemini", key: FAKE_GEMINI_KEY },
      sessionResumption: true,
      autoReconnect: true,
      reconnectDelayMs: 0,
      WebSocketImpl: MockSocket as unknown as LiveSocketConstructor,
      callbacks: { onEvent: (e) => events.push(e) },
    });
    await tick();
    const first = MockSocket.instances[0]!;
    first.emit({ setupComplete: {} });
    await session.ready;
    first.emit({ sessionResumptionUpdate: { newHandle: "handle-1", resumable: true } });
    first.emit({ goAway: { timeLeft: "30s" } });
    await tick(10);
    const second = MockSocket.instances[1]!;
    // The real socket's close event arrives asynchronously, AFTER the
    // replacement is installed.
    first.drop(1000, "resuming before goAway");
    second.emit({ setupComplete: {} });
    await tick();
    // The replacement then drops unexpectedly: this must recover, not vanish.
    second.drop(1006, "network drop");
    await tick(10);
    expect(MockSocket.instances).toHaveLength(3);
    expect(events.filter((e) => e === "reconnecting")).toHaveLength(2);
    session.close();
  });

  it("forwards the connect() tools to the Gemini setup frame, including an empty set", async () => {
    const custom = [{ name: "only_tool", description: "one tool", parameters: { type: "OBJECT", properties: {} } }];
    for (const tools of [custom, []]) {
      MockSocket.instances = [];
      const backend = new GeminiLiveBackend({
        apiKey: FAKE_GEMINI_KEY,
        WebSocketImpl: MockSocket as unknown as LiveSocketConstructor,
      });
      const connecting = backend.connect({
        tools,
        onAudioOut: () => {},
        onTranscript: () => {},
        onToolCall: async () => ({ ok: true }),
      });
      await tick();
      const sock = MockSocket.instances[0]!;
      const setup = sock.parsedSent()[0]!.setup;
      if (tools.length === 0) {
        expect(setup.tools).toBeUndefined();
      } else {
        expect(setup.tools[0].functionDeclarations.map((t: { name: string }) => t.name)).toEqual(["only_tool"]);
      }
      sock.emit({ setupComplete: {} });
      await connecting;
      await backend.disconnect();
    }
  });

  it("recovers from unexpected mid-session drop up to maxReconnects and does not reconnect on setup refusal", async () => {
    const events: string[] = [];
    const session = startLiveSession({
      key: { provider: "gemini", key: FAKE_GEMINI_KEY },
      autoReconnect: true,
      maxReconnects: 2,
      reconnectDelayMs: 0,
      WebSocketImpl: MockSocket as unknown as LiveSocketConstructor,
      callbacks: { onEvent: (e) => events.push(e) },
    });

    await tick();
    MockSocket.instances[0]!.emit({ setupComplete: {} });
    expect(await session.ready).toBe(true);

    // Unexpected drop #1 -> reconnect #1
    MockSocket.instances[0]!.drop(1006, "network drop");
    await tick(10);
    expect(MockSocket.instances).toHaveLength(2);
    MockSocket.instances[1]!.emit({ setupComplete: {} });
    await tick();

    // Unexpected drop #2 -> reconnect #2
    MockSocket.instances[1]!.drop(1011, "server restart");
    await tick(10);
    expect(MockSocket.instances).toHaveLength(3);
    MockSocket.instances[2]!.emit({ setupComplete: {} });
    await tick();

    // Unexpected drop #3 -> ceiling hit, emits socket_closed without opening a 4th socket
    MockSocket.instances[2]!.drop(1006, "dropped again");
    await tick(10);
    expect(MockSocket.instances).toHaveLength(3);
    expect(events).toContain("socket_closed");
    expect(session.stats().reconnects).toBe(2);

    // Pre-setup refusal NEVER reconnects
    MockSocket.instances = [];
    const bad = startLiveSession({
      key: { provider: "gemini", key: FAKE_GEMINI_KEY },
      autoReconnect: true,
      maxReconnects: 3,
      reconnectDelayMs: 0,
      WebSocketImpl: MockSocket as unknown as LiveSocketConstructor,
    });
    await tick();
    MockSocket.instances[0]!.drop(1008, "model not found");
    expect(await bad.ready).toBe(false);
    await tick(10);
    expect(MockSocket.instances).toHaveLength(1);
  });
});

describe("OpenAI Realtime adapter framing, resampling, tools & recovery", () => {
  it("builds URL without the API key and puts Bearer + OpenAI-Beta in upgrade headers", () => {
    const url = openaiRealtimeUrl("openai:gpt-4o-realtime-preview");
    expect(url).toBe("wss://api.openai.com/v1/realtime?model=gpt-4o-realtime-preview");
    expect(url).not.toContain(FAKE_OPENAI_KEY);

    const headers = openaiRealtimeHeaders(FAKE_OPENAI_KEY);
    expect(headers).toEqual({
      Authorization: `Bearer ${FAKE_OPENAI_KEY}`,
      "OpenAI-Beta": "realtime=v1",
    });
  });

  it("converts LIVE_TOOLS to lowercase JSON Schema functions and preserves safety exclusions", () => {
    const tools = openaiToolsFromLive();
    expect(tools.length).toBe(LIVE_TOOLS.length);

    const move = tools.find((t) => t.name === "move_item")!;
    expect(move.type).toBe("function");
    expect(move.parameters.type).toBe("object");
    const props = move.parameters.properties as Record<string, { type: string }>;
    expect(props.item_ref?.type).toBe("string");
    expect(props.by_x?.type).toBe("number");

    const draw = tools.find((t) => t.name === "drawing_add")!;
    const drawProps = draw.parameters.properties as Record<string, { type: string; items?: { type: string; properties?: Record<string, { type: string }> } }>;
    expect(drawProps.points?.type).toBe("array");
    expect(drawProps.points?.items?.type).toBe("object");
    expect(drawProps.points?.items?.properties?.x?.type).toBe("number");

    // Safety fences: destructive operations are omitted by construction
    const names = tools.map((t) => t.name);
    expect(names).not.toContain("trash_empty");
    expect(names).not.toContain("trash.empty");
    expect(names).not.toContain("project_delete");
    expect(names).not.toContain("canvas_delete");
  });

  it("builds session.update with modalities, pcm16 formats, whisper-1 transcription, server_vad, voice and tools", () => {
    const frame = openaiSessionUpdate({
      rules: "Stay brief.",
      instructions: { source: "canvas", text: "Items: Login" },
      voice: "coral",
    });
    expect(frame.type).toBe("session.update");
    expect(frame.session.modalities).toEqual(["audio", "text"]);
    expect(frame.session.voice).toBe("coral");
    expect(frame.session.input_audio_format).toBe("pcm16");
    expect(frame.session.output_audio_format).toBe("pcm16");
    expect(frame.session.input_audio_transcription).toEqual({ model: "whisper-1" });
    expect(frame.session.turn_detection).toEqual({ type: "server_vad" });
    expect(frame.session.instructions).toContain("Stay brief.");
    expect(frame.session.instructions).toContain("Items: Login");
    expect(frame.session.tools.length).toBe(LIVE_TOOLS.length);
  });

  it("upsamples 16 kHz PCM16 to 24 kHz PCM16 cleanly with unity DC gain and continuous chunks", () => {
    const resampler = new Resampler(16000 / 24000);
    // 160 samples at 16 kHz = 10 ms -> should yield 240 samples (480 bytes) at 24 kHz
    const makeConstPcm16 = (samples: number, value: number): Uint8Array => {
      const buf = new Uint8Array(samples * 2);
      const view = new DataView(buf.buffer);
      for (let i = 0; i < samples; i++) view.setInt16(i * 2, value, true);
      return buf;
    };

    const chunk1 = resamplePcm16kTo24k(makeConstPcm16(160, 16384), resampler);
    const chunk2 = resamplePcm16kTo24k(makeConstPcm16(160, 16384), resampler);
    expect(chunk1.byteLength).toBe(240 * 2);
    expect(chunk2.byteLength).toBe(240 * 2);

    const view = new DataView(chunk1.buffer, chunk1.byteOffset, chunk1.byteLength);
    for (let i = 0; i < 240; i++) {
      // Exact unity gain (~16384, allowing ±2 for int16 rounding) — no double-counting!
      expect(Math.abs(view.getInt16(i * 2, true) - 16384)).toBeLessThanOrEqual(2);
    }
  });

  it("speaks OpenAI Realtime wire: auth headers, session.update gate, input_audio_buffer.append, conversation.item.create, tool output & response.create", async () => {
    const audioOut: Uint8Array[] = [];
    const heard: string[] = [];
    const replies: string[] = [];
    const events: string[] = [];
    let interrupts = 0;
    const calls: { name: string; args: Record<string, unknown> }[] = [];

    const session = startLiveSession({
      key: { provider: "openai", key: FAKE_OPENAI_KEY },
      model: OPENAI_REALTIME_MODEL,
      voice: "alloy",
      WebSocketImpl: MockSocket as unknown as LiveSocketConstructor,
      callbacks: {
        onAudio: (pcm) => audioOut.push(pcm),
        onHeard: (text) => heard.push(text),
        onText: (text) => replies.push(text),
        onEvent: (event) => events.push(event),
        onInterrupt: () => {
          interrupts++;
        },
        decorateResponse: (answer) => ({ ...answer, recent: ["ok"] }),
        onToolCall: async (name, args) => {
          calls.push({ name, args });
          return { ok: true, id: "itm_1" };
        },
      },
    });

    await tick();
    const sock = MockSocket.instances[0]!;
    expect(sock.url).toBe("wss://api.openai.com/v1/realtime?model=gpt-4o-realtime-preview");
    expect(sock.options?.headers).toEqual({
      Authorization: `Bearer ${FAKE_OPENAI_KEY}`,
      "OpenAI-Beta": "realtime=v1",
    });

    // First outbound frame is session.update
    const setupFrame = sock.parsedSent()[0]!;
    expect(setupFrame.type).toBe("session.update");
    expect(setupFrame.session.voice).toBe("alloy");

    // Audio before session.updated is gated (never sent early)
    session.send(new Uint8Array(320));
    expect(session.stats().audioUpGatedFrames).toBe(1);
    expect(session.stats().audioUpFrames).toBe(0);

    // Server sends session.created then session.updated
    sock.emit({ type: "session.created", session: { id: "sess_123" } });
    sock.emit({ type: "session.updated", session: { id: "sess_123" } });
    expect(await session.ready).toBe(true);
    expect(events).toContain("session_created");
    expect(events).toContain("setup_complete");

    // Audio after session.updated is resampled 16k->24k and framed as input_audio_buffer.append
    const pcm16k = new Uint8Array(320); // 160 samples at 16 kHz
    session.send(pcm16k);
    const appendFrame = sock.parsedSent()[1]!;
    expect(appendFrame.type).toBe("input_audio_buffer.append");
    expect(Buffer.from(appendFrame.audio, "base64").byteLength).toBe(480); // 240 samples at 24 kHz
    expect(session.stats().audioUpFrames).toBe(1);

    // Typed summons -> conversation.item.create + response.create
    session.sendText("rename Checkout to Payment");
    expect(sock.parsedSent()[2]).toEqual({
      type: "conversation.item.create",
      item: {
        type: "message",
        role: "user",
        content: [{ type: "input_text", text: "rename Checkout to Payment" }],
      },
    });
    expect(sock.parsedSent()[3]).toEqual({ type: "response.create" });

    // Inbound audio delta + transcripts + interruption + turn_complete
    sock.emit({ type: "conversation.item.input_audio_transcription.completed", transcript: "rename checkout" });
    sock.emit({ type: "response.audio.delta", delta: Buffer.from([5, 6, 7, 8]).toString("base64") });
    sock.emit({ type: "response.output_audio.delta", delta: Buffer.from([9, 10]).toString("base64") });
    sock.emit({ type: "response.audio_transcript.delta", delta: "Renamed." });
    sock.emit({ type: "input_audio_buffer.speech_started" });
    sock.emit({ type: "response.done", response: { status: "completed" } });
    await tick();

    expect(heard).toEqual(["rename checkout"]);
    expect(replies).toEqual(["Renamed."]);
    expect(audioOut).toEqual([Buffer.from([5, 6, 7, 8]), Buffer.from([9, 10])]);
    expect(interrupts).toBe(1);
    expect(events).toContain("turn_complete");
    expect(session.stats().audioDownFrames).toBe(2);

    // Function call -> conversation.item.create (function_call_output) + response.create
    sock.emit({
      type: "response.function_call_arguments.done",
      call_id: "call_openai_99",
      name: "rename_item",
      arguments: JSON.stringify({ item_ref: "Checkout", title: "Payment" }),
    });
    await tick();
    expect(calls).toEqual([{ name: "rename_item", args: { item_ref: "Checkout", title: "Payment" } }]);
    const sentAfterTool = sock.parsedSent().slice(-2);
    expect(sentAfterTool[0]).toEqual({
      type: "conversation.item.create",
      item: {
        type: "function_call_output",
        call_id: "call_openai_99",
        output: JSON.stringify({ ok: true, id: "itm_1", recent: ["ok"] }),
      },
    });
    expect(sentAfterTool[1]).toEqual({ type: "response.create" });

    // Malformed tool JSON does not crash — returns structured error output
    sock.emit({
      type: "response.function_call_arguments.done",
      call_id: "call_bad_json",
      name: "rename_item",
      arguments: "{not-json",
    });
    await tick();
    const badReply = sock.parsedSent().slice(-2)[0]!;
    expect(badReply.item.call_id).toBe("call_bad_json");
    expect(JSON.parse(badReply.item.output).ok).toBe(false);
    expect(JSON.parse(badReply.item.output).error).toContain("invalid JSON");

    session.close();
    expect(sock.closed).toBe(true);
  });

  it("surfaces OpenAI error events verbatim and recovers from mid-session drops via OpenAIRealtimeBackend", async () => {
    const states: { state: string; bad?: boolean }[] = [];
    const events: string[] = [];

    const backend = new OpenAIRealtimeBackend({
      apiKey: FAKE_OPENAI_KEY,
      WebSocketImpl: MockSocket as unknown as LiveSocketConstructor,
      maxReconnects: 2,
      reconnectDelayMs: 0,
    });

    const connecting = backend.connect({
      voiceName: "verse",
      onAudioOut: () => {},
      onTranscript: () => {},
      onToolCall: async () => ({ ok: true }),
      onState: (state, bad) => states.push({ state, ...(bad !== undefined ? { bad } : {}) }),
      onEvent: (e) => events.push(e),
    });

    await tick();
    MockSocket.instances[0]!.emit({ type: "session.updated", session: { id: "s1" } });
    await connecting;

    // Mid-session unexpected drop -> automatic reconnect + fresh session.update
    MockSocket.instances[0]!.drop(1006, "connection reset");
    await tick(10);
    expect(MockSocket.instances).toHaveLength(2);
    expect(MockSocket.instances[1]!.parsedSent()[0]?.type).toBe("session.update");
    MockSocket.instances[1]!.emit({ type: "session.updated", session: { id: "s2" } });
    await tick();
    expect(events).toContain("reconnected");
    expect(backend.stats()?.reconnects).toBe(1);

    await backend.disconnect();
    expect(MockSocket.instances[1]!.closed).toBe(true);

    // Pre-setup error refuses cleanly with provider's words verbatim and no reconnect
    MockSocket.instances = [];
    const errStates: string[] = [];
    const failBackend = new OpenAIRealtimeBackend({
      apiKey: FAKE_OPENAI_KEY,
      WebSocketImpl: MockSocket as unknown as LiveSocketConstructor,
      reconnectDelayMs: 0,
    });
    const failPromise = failBackend.connect({
      onAudioOut: () => {},
      onTranscript: () => {},
      onToolCall: async () => ({ ok: true }),
      onState: (s) => errStates.push(s),
    });
    await tick();
    MockSocket.instances[0]!.emit({
      type: "error",
      error: { type: "invalid_request_error", message: "Incorrect API key provided." },
    });
    await expect(failPromise).rejects.toThrow(/failed to establish/);
    expect(errStates).toContain("Incorrect API key provided.");
    await tick(10);
    expect(MockSocket.instances).toHaveLength(1);
  });
});

describe("multi-provider key custody, model discovery, validation, transcription & CLI flags", () => {
  it("reads OPENAI_API_KEY from env first, then keys.json (0600 enforced), without clobbering gemini", async () => {
    await writeVoiceKey(home, { provider: "gemini", key: FAKE_GEMINI_KEY });
    await writeVoiceKey(home, { provider: "openai", key: FAKE_OPENAI_KEY });

    expect(await readVoiceKey(home, "gemini", {})).toEqual({ provider: "gemini", key: FAKE_GEMINI_KEY });
    expect(await readVoiceKey(home, "openai", {})).toEqual({ provider: "openai", key: FAKE_OPENAI_KEY });

    // OPENAI_API_KEY env var wins over keys.json
    expect(await readVoiceKey(home, "openai", { OPENAI_API_KEY: "fake-openai-env-override" })).toEqual({
      provider: "openai",
      key: "fake-openai-env-override",
    });

    // Forgetting openai leaves gemini untouched
    await forgetVoiceKey(home, "openai");
    expect(await readVoiceKey(home, "openai", {})).toBeNull();
    expect(await readVoiceKey(home, "gemini", {})).toEqual({ provider: "gemini", key: FAKE_GEMINI_KEY });

    // Loose permissions on keys.json are still refused
    await fs.chmod(voiceKeyFile(home), 0o644);
    await expect(readVoiceKey(home, "openai", {})).rejects.toThrow(/not 600/);
  });

  it("checks key, lists Realtime models, validates model shape & handshake, and transcribes for OpenAI", async () => {
    const openaiKey = { provider: "openai" as const, key: FAKE_OPENAI_KEY };

    // checkKey
    const seenHeaders: Record<string, string>[] = [];
    const okCheck = await checkKey(openaiKey, (async (_url: string, init?: RequestInit) => {
      seenHeaders.push((init?.headers ?? {}) as Record<string, string>);
      return { ok: true, status: 200, text: async () => "{}" };
    }) as unknown as typeof fetch);
    expect(okCheck).toEqual({ ok: true, answer: "accepted", provider: "openai" });
    expect(seenHeaders[0]?.Authorization).toBe(`Bearer ${FAKE_OPENAI_KEY}`);

    // listModels
    const listed = await listModels(openaiKey, (async () => ({
      ok: true,
      status: 200,
      text: async () =>
        JSON.stringify({
          data: [
            { id: "gpt-4o-realtime-preview", owned_by: "openai" },
            { id: "gpt-4o-mini-realtime-preview", owned_by: "openai" },
            { id: "gpt-4o-transcribe-realtime", owned_by: "openai" },
            { id: "gpt-4o", owned_by: "openai" },
          ],
        }),
    })) as unknown as typeof fetch);
    expect(listed.ok).toBe(true);
    expect(listed.models.filter((m) => m.live).map((m) => m.name)).toEqual([
      "gpt-4o-realtime-preview",
      "gpt-4o-mini-realtime-preview",
      "gpt-4o-transcribe-realtime",
    ]);
    expect(listed.models.filter((m) => m.conversational).map((m) => m.name)).toEqual([
      "gpt-4o-realtime-preview",
      "gpt-4o-mini-realtime-preview",
    ]);

    // modelNameShape for OpenAI
    expect(modelNameShape("gpt-4o-realtime-preview", "openai")).toEqual({
      ok: true,
      name: "gpt-4o-realtime-preview",
    });
    expect(modelNameShape("openai:gpt-4o-mini-realtime-preview", "openai")).toEqual({
      ok: true,
      name: "gpt-4o-mini-realtime-preview",
    });
    expect(modelNameShape("bad model!", "openai").ok).toBe(false);

    // testModel for OpenAI (accepted handshake)
    MockSocket.instances = [];
    const testing = testModel({
      asked: "gpt-4o-realtime-preview",
      key: openaiKey,
      known: listed.models,
      WebSocketImpl: MockSocket as unknown as LiveSocketConstructor,
    });
    await tick();
    expect(MockSocket.instances[0]!.parsedSent()[0]?.type).toBe("session.update");
    MockSocket.instances[0]!.emit({ type: "session.updated", session: { id: "s" } });
    const tested = await testing;
    expect(tested.ok).toBe(true);
    expect(tested.model).toBe("gpt-4o-realtime-preview");

    // transcribe for OpenAI (Whisper multipart endpoint)
    let postedUrl = "";
    let postedAuth = "";
    const transcript = await transcribe({
      wav: new Uint8Array([82, 73, 70, 70]).buffer,
      key: openaiKey,
      fetchImpl: (async (url: string, init?: RequestInit) => {
        postedUrl = String(url);
        postedAuth = String((init?.headers as Record<string, string>)?.Authorization ?? "");
        return { ok: true, status: 200, json: async () => ({ text: "move the login card" }) };
      }) as unknown as typeof fetch,
    });
    expect(postedUrl).toBe("https://api.openai.com/v1/audio/transcriptions");
    expect(postedAuth).toBe(`Bearer ${FAKE_OPENAI_KEY}`);
    expect(transcript).toEqual({ text: "move the login card", provider: "openai" });
  });

  it("parses --provider gemini|openai in CLI args, refuses unknown providers, and documents it in USAGE", () => {
    expect(parseVoiceArgs(["--provider", "openai", "--model", "gpt-4o-realtime-preview"])).toMatchObject({
      provider: "openai",
      model: "gpt-4o-realtime-preview",
    });
    expect(parseVoiceArgs(["--provider", "GEMINI"])).toMatchObject({ provider: "gemini" });
    expect(() => parseVoiceArgs(["--provider", "unknown"])).toThrow(/gemini.*openai/);
    expect(USAGE).toContain("--provider <gemini|openai>");
  });
});
