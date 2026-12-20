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
 * **OpenAI Realtime API WebSocket adapter** (voice-agent phase 3), on the GA
 * interface.
 *
 * The beta interface (`OpenAI-Beta: realtime=v1`) was shut down on 12 May 2026
 * and `gpt-4o-realtime-preview` on 7 May 2026 (developers.openai.com/api/docs/
 * deprecations), so this speaks GA only: no beta header, `session.type:
 * "realtime"`, audio settings under `session.audio.{input,output}`, and the
 * `response.output_*` event names.
 *
 * - Auth: `Authorization: Bearer` on the server-side WebSocket upgrade; the
 *   key never appears in the URL and never reaches the browser.
 * - Session setup: `session.update` with instructions, 24 kHz `audio/pcm` in
 *   and out, input transcription, server VAD, voice, and the shared safe
 *   `LIVE_TOOLS` vocabulary as standard JSON Schema.
 * - Inbound audio: the browser's 16 kHz PCM16 resampled continuously to
 *   24 kHz and sent as `input_audio_buffer.append`.
 * - Function calls: each call starts when its arguments complete; at
 *   `response.done` every result is sent, then ONE `response.create`.
 * - Interruption: playback is tracked apart from generation, and speech over
 *   audio still playing flushes it and sends `conversation.item.truncate`.
 * - Reconnect: OpenAI cannot resume a session, so a reconnect replays the
 *   remembered conversation into the new one and says how much it restored.
 */
import { WebSocket as WsWebSocket } from "ws";
import { Resampler } from "@isocan/core/voice-dsp";
import { LIVE_TOOLS, VOICE_RULES, voiceInstruction } from "./live.ts";
import {
  decodeSocketMessage,
  type LiveCallbacks,
  type LiveSession,
  type LiveSessionStats,
  type LiveSocketConstructor,
  type LiveSocketLike,
  type VoiceBackend,
  type VoiceBackendConnectOptions,
  type VoiceKey,
  type VoiceToolDeclaration,
} from "./provider-types.ts";

/** Default OpenAI Realtime model: a GA realtime model (the preview ones are shut down). */
export const OPENAI_REALTIME_MODEL = "gpt-realtime-2.1";

/** Input transcription model for the GA session (`whisper-1` is deprecated). */
export const OPENAI_TRANSCRIPTION_MODEL = "gpt-transcribe";

/** Voices supported by the OpenAI Realtime API. */
export const OPENAI_REALTIME_VOICES = [
  "alloy",
  "ash",
  "ballad",
  "coral",
  "echo",
  "sage",
  "shimmer",
  "verse",
  "marin",
  "cedar",
] as const;

/** One of OpenAI Realtime's supported voice names. */
export type OpenAIRealtimeVoice = (typeof OPENAI_REALTIME_VOICES)[number];

/** Whether a string names a supported OpenAI Realtime voice. */
export function isOpenAIVoice(value: unknown): value is OpenAIRealtimeVoice {
  return typeof value === "string" && (OPENAI_REALTIME_VOICES as readonly string[]).includes(value);
}

/** Build the OpenAI Realtime WebSocket URL (key is sent in headers, never the URL). */
export function openaiRealtimeUrl(
  model: string = OPENAI_REALTIME_MODEL,
  host = "api.openai.com",
): string {
  const bare = model.trim().replace(/^openai:/, "");
  return `wss://${host}/v1/realtime?model=${encodeURIComponent(bare)}`;
}

/** Build the HTTP upgrade headers for OpenAI's server-side GA Realtime WebSocket. */
export function openaiRealtimeHeaders(apiKey: string): Record<string, string> {
  // No `OpenAI-Beta: realtime=v1`: that selects the beta interface, which is shut down.
  return { Authorization: `Bearer ${apiKey}` };
}

/**
 * Recursively normalize Gemini's uppercase JSON Schema `type` tokens
 * (`OBJECT`, `STRING`, `NUMBER`, `BOOLEAN`, `ARRAY`) into standard lowercase
 * JSON Schema expected by OpenAI Realtime tool definitions.
 */
function normalizeSchema(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(normalizeSchema);
  if (value === null || typeof value !== "object") return value;
  const src = value as Record<string, unknown>;
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(src)) {
    if (k === "type" && typeof v === "string") {
      out[k] = v.toLowerCase();
    } else {
      out[k] = normalizeSchema(v);
    }
  }
  return out;
}

/** OpenAI Realtime function tool shape sent inside `session.update`. */
export interface OpenAIRealtimeTool {
  type: "function";
  name: string;
  description: string;
  parameters: Record<string, unknown>;
}

/**
 * Convert `LIVE_TOOLS` (or a custom `VoiceToolDeclaration[]`) into OpenAI
 * Realtime function tool definitions, keeping the exact same safe operation
 * surface (never exposing `trash.empty`, `project.delete`, or `canvas.delete`).
 */
export function openaiToolsFromLive(
  tools: readonly VoiceToolDeclaration[] = LIVE_TOOLS as unknown as VoiceToolDeclaration[],
): OpenAIRealtimeTool[] {
  return tools.map((tool) => ({
    type: "function",
    name: tool.name,
    description: tool.description,
    parameters: normalizeSchema(tool.parameters) as Record<string, unknown>,
  }));
}

/** 24 kHz PCM16, the only PCM rate the GA Realtime interface takes. */
const PCM_24K = { type: "audio/pcm", rate: 24000 } as const;

/** Build the GA Realtime `session.update` event frame. */
export function openaiSessionUpdate(options: {
  instructions?: { source: string; text: string } | null;
  rules?: string;
  voice?: string | null;
  tools?: readonly VoiceToolDeclaration[];
} = {}): {
  type: "session.update";
  session: {
    type: "realtime";
    output_modalities: ["audio"];
    instructions: string;
    audio: {
      input: {
        format: typeof PCM_24K;
        transcription: { model: string };
        turn_detection: { type: "server_vad" };
      };
      output: { format: typeof PCM_24K; voice?: OpenAIRealtimeVoice };
    };
    tools: OpenAIRealtimeTool[];
    tool_choice: "auto";
  };
} {
  const voice = isOpenAIVoice(options.voice) ? options.voice : undefined;
  return {
    type: "session.update",
    session: {
      type: "realtime",
      // Audio output carries its own transcript; GA refuses audio AND text.
      output_modalities: ["audio"],
      instructions: voiceInstruction(options.rules ?? VOICE_RULES, options.instructions),
      audio: {
        input: {
          format: PCM_24K,
          transcription: { model: OPENAI_TRANSCRIPTION_MODEL },
          turn_detection: { type: "server_vad" },
        },
        output: { format: PCM_24K, ...(voice ? { voice } : {}) },
      },
      tools: openaiToolsFromLive(options.tools),
      tool_choice: "auto",
    },
  };
}

/**
 * Upsample raw 16-bit little-endian mono PCM from 16 kHz (what the browser
 * microphone capture streams to the harness) to 24 kHz (what OpenAI Realtime
 * expects for `pcm16`). Passing a persistent `Resampler(16000 / 24000)` keeps
 * filter phase continuous across audio chunks.
 */
export function resamplePcm16kTo24k(
  pcm16k: Uint8Array,
  resampler: Resampler = new Resampler(16000 / 24000),
): Uint8Array {
  const sampleCount = Math.floor(pcm16k.byteLength / 2);
  if (sampleCount === 0) return new Uint8Array(0);
  const view = new DataView(pcm16k.buffer, pcm16k.byteOffset, sampleCount * 2);
  const floats = new Float32Array(sampleCount);
  for (let i = 0; i < sampleCount; i++) {
    floats[i] = view.getInt16(i * 2, true) / 0x8000;
  }
  const upsampled = resampler.push(floats);
  const out = new Uint8Array(upsampled.length * 2);
  const outView = new DataView(out.buffer);
  for (let i = 0; i < upsampled.length; i++) {
    outView.setInt16(i * 2, upsampled[i]!, true);
  }
  return out;
}

/** Options for opening an OpenAI Realtime WebSocket session. */
export interface OpenAIRealtimeSessionOptions {
  key: VoiceKey;
  model?: string;
  instructions?: { source: string; text: string } | null;
  rules?: string;
  voice?: string | null;
  tools?: readonly VoiceToolDeclaration[];
  /** Sample rate of PCM16 chunks handed to `send()` (default 16000; resampled to 24000). */
  inputSampleRate?: 16000 | 24000;
  callbacks?: LiveCallbacks;
  urlFor?: (key: string) => string;
  WebSocketImpl?: typeof WebSocket | LiveSocketConstructor;
  /** Automatically reconnect after unexpected mid-session socket drops once setup succeeded. */
  autoReconnect?: boolean;
  /** Maximum mid-session reconnect attempts before surfacing socket close (default 3). */
  maxReconnects?: number;
  /** Delay before reconnecting after an unexpected drop, in milliseconds (default 250). */
  reconnectDelayMs?: number;
  /** Most conversation items replayed into a reconnected session (default 40). */
  maxRestoredItems?: number;
  /** Clock for the playback estimate; tests pass a fake one. */
  now?: () => number;
}

/** PCM16 mono at 24 kHz: 48 bytes per millisecond of audio. */
const OUTPUT_BYTES_PER_MS = 48;

/**
 * One conversation item as this side saw it complete, kept so a reconnect can
 * put the conversation back rather than continue with an empty one.
 */
type HistoryItem =
  | { kind: "user"; text: string }
  | { kind: "assistant"; text: string; itemId: string }
  | { kind: "call"; callId: string; name: string; arguments: string; output: string };

/** The `conversation.item.create` frames that recreate one history item. */
function restoreFrames(item: HistoryItem): object[] {
  if (item.kind === "user") {
    return [{ type: "conversation.item.create", item: { type: "message", role: "user", content: [{ type: "input_text", text: item.text }] } }];
  }
  if (item.kind === "assistant") {
    return [{ type: "conversation.item.create", item: { type: "message", role: "assistant", content: [{ type: "output_text", text: item.text }] } }];
  }
  return [
    { type: "conversation.item.create", item: { type: "function_call", call_id: item.callId, name: item.name, arguments: item.arguments } },
    { type: "conversation.item.create", item: { type: "function_call_output", call_id: item.callId, output: item.output } },
  ];
}

/**
 * **One OpenAI Realtime session.** Mirrors `startGeminiLiveSession` on the
 * `LiveSession` interface so the standing harness, its audio loopback socket,
 * its tool executor, and its presence log work identically across providers.
 */
export function startOpenAIRealtimeSession(options: OpenAIRealtimeSessionOptions): LiveSession {
  const Socket = (options.WebSocketImpl ?? (WsWebSocket as unknown as LiveSocketConstructor)) as LiveSocketConstructor;
  const callbacks = options.callbacks ?? {};
  const model = options.model ?? OPENAI_REALTIME_MODEL;
  const url = options.urlFor ? options.urlFor(options.key.key) : openaiRealtimeUrl(model);
  const headers = openaiRealtimeHeaders(options.key.key);
  const inputSampleRate = options.inputSampleRate ?? 16000;
  const maxReconnects = options.maxReconnects ?? 3;
  const reconnectDelayMs = options.reconnectDelayMs ?? 250;
  const shouldAutoReconnect = options.autoReconnect ?? false;
  const maxRestoredItems = options.maxRestoredItems ?? 40;
  const now = options.now ?? (() => Date.now());

  let socket!: LiveSocketLike;
  let settled = false;
  let settle: (value: boolean) => void = () => {};
  let userClosed = false;
  let everReady = false;
  let setupDone = false;
  let audioUpFrames = 0;
  let audioUpGatedFrames = 0;
  let audioUpLostFrames = 0;
  let audioDownFrames = 0;
  let messagesIn = 0;
  let reconnects = 0;
  let reconnectTimer: ReturnType<typeof setTimeout> | null = null;
  let resampler = new Resampler(16000 / 24000);

  /**
   * **Generation is not playback.** `response.done` says the model stopped
   * producing audio; the browser may still be playing seconds of it, because
   * the provider sends faster than real time. So the session keeps an estimate
   * of when queued playback ends — each chunk is appended after the later of
   * "now" and the previous chunk's end — and the item that audio belongs to.
   * Speech that starts before that estimate is an interruption, whatever the
   * response state says.
   */
  let playbackEndsAt = 0;
  let playingItem: { itemId: string; contentIndex: number; audioMs: number } | null = null;

  /** Only one response may write to the default conversation at a time. */
  let responseActive = false;
  /** A response was asked for while one was active; send it at `response.done`. */
  let responseWanted = false;
  /** Tool calls of the current response, started as their arguments complete. */
  let pendingCalls: Promise<HistoryItem & { kind: "call" }>[] = [];

  const history: HistoryItem[] = [];
  /**
   * Assistant items cut off by the person speaking. GA still sends their whole
   * transcript afterwards (`response.output_audio_transcript.done` arrives on
   * cancellation too), and remembering it would restore words never heard.
   */
  const truncatedItems = new Set<string>();
  function remember(item: HistoryItem): void {
    history.push(item);
    if (history.length > maxRestoredItems) history.splice(0, history.length - maxRestoredItems);
  }

  function stats(): LiveSessionStats {
    return {
      audioUpFrames,
      audioUpGatedFrames,
      audioUpLostFrames,
      audioDownFrames,
      messagesIn,
      ...(reconnects > 0 ? { reconnects } : {}),
    };
  }

  function resetTurnState(): void {
    responseActive = false;
    responseWanted = false;
    pendingCalls = [];
    playbackEndsAt = 0;
    playingItem = null;
  }

  function sendFrame(current: LiveSocketLike, frame: object): boolean {
    if (socket !== current || current.readyState !== 1) return false;
    current.send(JSON.stringify(frame));
    return true;
  }

  /** Ask for a response now, or as soon as the active one is done. */
  function requestResponse(current: LiveSocketLike): void {
    if (responseActive) {
      responseWanted = true;
      return;
    }
    if (sendFrame(current, { type: "response.create" })) {
      responseActive = true;
      responseWanted = false;
    }
  }

  function scheduleReconnect(reason: string): void {
    if (userClosed || reconnects >= maxReconnects) return;
    reconnects++;
    setupDone = false;
    resetTurnState();
    resampler = new Resampler(16000 / 24000);
    callbacks.onEvent?.("reconnecting", {
      provider: "openai",
      attempt: reconnects,
      reason,
      // OpenAI has no resumption handle: the new socket is a new session, and
      // what carries over is what this side replays into it.
      restorable: history.length,
    });
    const run = () => {
      reconnectTimer = null;
      if (userClosed) return;
      openSocket(true);
    };
    if (reconnectDelayMs <= 0) {
      queueMicrotask(run);
    } else {
      reconnectTimer = setTimeout(run, reconnectDelayMs);
    }
  }

  function openSocket(isReconnect: boolean): void {
    callbacks.onEvent?.("socket_opening", {
      url: url.split("?")[0],
      provider: "openai",
      ...(isReconnect ? { reconnectAttempt: reconnects } : {}),
    });
    const current = new Socket(url, { headers });
    socket = current;

    current.onopen = () => {
      if (socket !== current || userClosed) return;
      callbacks.onEvent?.("socket_open", { provider: "openai", model });
      current.send(
        JSON.stringify(
          openaiSessionUpdate({
            ...(options.instructions !== undefined ? { instructions: options.instructions } : {}),
            rules: options.rules ?? VOICE_RULES,
            ...(options.voice !== undefined ? { voice: options.voice } : {}),
            ...(options.tools ? { tools: options.tools } : {}),
          }),
        ),
      );
    };

    current.onerror = () => {
      if (socket !== current || userClosed) return;
      callbacks.onState?.("the live socket refused", true);
      settle(false);
    };

    current.onclose = (event?: { code?: number; reason?: unknown }) => {
      if (socket !== current) return;
      const code = event?.code;
      const reason = event?.reason ? String(event.reason) : "";
      const canRecover =
        !userClosed &&
        everReady &&
        code !== 1000 &&
        shouldAutoReconnect &&
        reconnects < maxReconnects;

      if (canRecover) {
        scheduleReconnect(reason || `code ${code ?? 0}`);
        return;
      }

      setupDone = false;
      resetTurnState();
      callbacks.onEvent?.("socket_closed", { code, reason, ...stats() });
      if (code && code !== 1000) {
        const closeMsg = `provider closed socket: code ${code}${reason ? ` — ${reason}` : ""}`;
        callbacks.onState?.(closeMsg, true);
      }
      settle(false);
    };

    current.onmessage = (event: { data: unknown }) => {
      if (socket !== current) return;
      void handleMessage(current, event.data);
    };
  }

  /** Put the remembered conversation into a fresh session, oldest first. */
  function restoreInto(current: LiveSocketLike): number {
    let restored = 0;
    for (const item of history) {
      for (const frame of restoreFrames(item)) sendFrame(current, frame);
      restored++;
    }
    return restored;
  }

  /** Run one tool call; its result is remembered whether or not the socket survives. */
  async function runTool(message: Record<string, any>): Promise<HistoryItem & { kind: "call" }> {
    const callId = String(message.call_id ?? "");
    const name = String(message.name ?? "");
    const rawArgs = typeof message.arguments === "string" ? message.arguments : "";
    let args: Record<string, unknown> = {};
    let parseError: string | null = null;
    if (rawArgs.trim()) {
      try {
        const parsed = JSON.parse(rawArgs) as unknown;
        if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
          args = parsed as Record<string, unknown>;
        } else {
          parseError = "tool arguments were not a JSON object";
        }
      } catch (err) {
        parseError = `invalid JSON tool arguments: ${(err as Error).message}`;
      }
    }
    let rawAnswer: Record<string, unknown>;
    try {
      rawAnswer = parseError
        ? { ok: false, error: parseError }
        : await (callbacks.onToolCall?.(name, args) ?? Promise.resolve({ ok: true }));
    } catch (err) {
      rawAnswer = { ok: false, error: String((err as Error).message ?? err) };
    }
    const output = callbacks.decorateResponse ? callbacks.decorateResponse(rawAnswer) : rawAnswer;
    return { kind: "call", callId, name, arguments: rawArgs || "{}", output: JSON.stringify(output) };
  }

  /**
   * **A tool that ran is history the moment it finishes**, not when its
   * response does: a reconnect before `response.done` used to drop an action
   * that had already changed the canvas. The result is remembered at once; if
   * the socket it was asked on has since been replaced and the new session is
   * already set up, it is put into that session directly (before setup, the
   * replay at `session.updated` carries it). It is never run a second time.
   */
  function settleCall(origin: LiveSocketLike, result: HistoryItem & { kind: "call" }): HistoryItem & { kind: "call" } {
    remember(result);
    if (socket !== origin && setupDone) {
      for (const frame of restoreFrames(result)) sendFrame(socket, frame);
      callbacks.onEvent?.("tool_result_restored", { provider: "openai", name: result.name });
    }
    return result;
  }

  /**
   * **One continuation after every tool result is in.** A response can call
   * several tools; answering each with its own `response.create` asked for
   * overlapping responses, and could continue before the rest had answered.
   */
  async function finishResponse(current: LiveSocketLike, status: string | undefined): Promise<void> {
    const calls = pendingCalls;
    pendingCalls = [];
    if (calls.length > 0) {
      const results = await Promise.all(calls);
      for (const result of results) {
        sendFrame(current, {
          type: "conversation.item.create",
          item: { type: "function_call_output", call_id: result.callId, output: result.output },
        });
      }
      // A cancelled response was interrupted by the person speaking: the
      // results are recorded, and their turn is what produces the next answer.
      if (status !== "cancelled") responseWanted = true;
    }
    if (responseWanted && !responseActive) {
      responseWanted = false;
      requestResponse(current);
    }
  }

  /** The person spoke over audio that is still playing: stop it and say how much was heard. */
  function interruptPlayback(current: LiveSocketLike): void {
    const at = now();
    const playing = playingItem;
    if (!playing || at >= playbackEndsAt) return;
    const unplayedMs = playbackEndsAt - at;
    const heardMs = Math.max(0, Math.min(playing.audioMs, Math.floor(playing.audioMs - unplayedMs)));
    playbackEndsAt = at;
    playingItem = null;
    callbacks.onInterrupt?.();
    callbacks.onState?.("the model was interrupted", false);
    // The server keeps the transcript of audio the person never heard unless
    // told otherwise; truncation also deletes that unheard text.
    sendFrame(current, {
      type: "conversation.item.truncate",
      item_id: playing.itemId,
      content_index: playing.contentIndex,
      audio_end_ms: heardMs,
    });
    truncatedItems.add(playing.itemId);
    const index = history.findIndex((item) => item.kind === "assistant" && item.itemId === playing.itemId);
    if (index >= 0) history.splice(index, 1);
    callbacks.onEvent?.("truncated", { provider: "openai", audioEndMs: heardMs });
  }

  async function handleMessage(current: LiveSocketLike, raw: unknown): Promise<void> {
    const text = await decodeSocketMessage(raw);
    if (text === null) return;
    let message: Record<string, any>;
    try {
      message = JSON.parse(text) as Record<string, any>;
    } catch {
      return;
    }
    messagesIn++;
    const type = typeof message.type === "string" ? message.type : "";

    if (type === "error") {
      const errObj = message.error as { message?: string; code?: string; type?: string } | undefined;
      const msg = String(errObj?.message ?? JSON.stringify(errObj ?? message));
      callbacks.onEvent?.("provider_error", {
        provider: "openai",
        ...(errObj?.code ? { code: errObj.code } : {}),
        ...(errObj?.type ? { errorType: errObj.type } : {}),
        message: msg,
      });
      callbacks.onState?.(msg, true);
      if (!setupDone) settle(false);
      return;
    }

    if (type === "session.created") {
      callbacks.onEvent?.("session_created", {
        provider: "openai",
        ...(typeof message.session?.id === "string" ? { sessionId: message.session.id } : {}),
      });
      return;
    }

    if (type === "session.updated") {
      if (setupDone) return; // a later update of a session already set up
      const wasReconnect = everReady;
      setupDone = true;
      everReady = true;
      callbacks.onEvent?.("setup_complete", { provider: "openai", ...(wasReconnect ? { reconnected: true } : {}) });
      if (wasReconnect) {
        const restored = restoreInto(current);
        callbacks.onEvent?.("reconnected", { provider: "openai", attempt: reconnects, restoredItems: restored });
      }
      callbacks.onState?.("live", false);
      settle(true);
      return;
    }

    if (type === "response.created") {
      responseActive = true;
      return;
    }

    if (type === "response.output_audio.delta") {
      if (typeof message.delta === "string" && message.delta.length > 0) {
        audioDownFrames++;
        const bytes = Buffer.from(message.delta, "base64");
        const chunkMs = bytes.byteLength / OUTPUT_BYTES_PER_MS;
        const itemId = String(message.item_id ?? "");
        if (!playingItem || playingItem.itemId !== itemId) {
          playingItem = { itemId, contentIndex: Number(message.content_index ?? 0), audioMs: 0 };
        }
        playingItem.audioMs += chunkMs;
        playbackEndsAt = Math.max(now(), playbackEndsAt) + chunkMs;
        callbacks.onAudio?.(bytes);
      }
      return;
    }

    if (type === "response.output_audio_transcript.delta" || type === "response.output_text.delta") {
      if (typeof message.delta === "string" && message.delta.length > 0) {
        callbacks.onText?.(message.delta);
      }
      return;
    }

    if (type === "response.output_audio_transcript.done" || type === "response.output_text.done") {
      const said = typeof message.transcript === "string" ? message.transcript : message.text;
      const itemId = String(message.item_id ?? "");
      if (typeof said === "string" && said.trim() && !truncatedItems.has(itemId)) {
        remember({ kind: "assistant", text: said, itemId });
      }
      return;
    }

    if (type === "conversation.item.input_audio_transcription.completed") {
      if (typeof message.transcript === "string" && message.transcript.trim()) {
        const heard = message.transcript.trim();
        remember({ kind: "user", text: heard });
        callbacks.onHeard?.(heard);
      }
      return;
    }

    if (type === "input_audio_buffer.speech_started") {
      callbacks.onEvent?.("speech_started", { provider: "openai" });
      interruptPlayback(current);
      return;
    }

    if (type === "response.function_call_arguments.done") {
      pendingCalls.push(runTool(message).then((result) => settleCall(current, result)));
      return;
    }

    if (type === "response.done") {
      responseActive = false;
      const status = typeof message.response?.status === "string" ? message.response.status : undefined;
      callbacks.onEvent?.("turn_complete", { provider: "openai", ...(status ? { status } : {}) });
      await finishResponse(current, status);
    }
  }

  const ready = new Promise<boolean>((resolve) => {
    settle = (value: boolean) => {
      if (!settled) {
        settled = true;
        resolve(value);
      }
    };
    openSocket(false);
  });

  return {
    send(pcm) {
      if (!setupDone) {
        audioUpGatedFrames++;
        return;
      }
      if (socket.readyState !== 1) {
        audioUpLostFrames++;
        return;
      }
      const wirePcm = inputSampleRate === 24000 ? pcm : resamplePcm16kTo24k(pcm, resampler);
      if (wirePcm.byteLength === 0) return;
      try {
        socket.send(
          JSON.stringify({
            type: "input_audio_buffer.append",
            audio: Buffer.from(wirePcm.buffer, wirePcm.byteOffset, wirePcm.byteLength).toString("base64"),
          }),
        );
      } catch {
        audioUpLostFrames++;
        return;
      }
      audioUpFrames++;
    },
    sendText(text) {
      if (socket.readyState !== 1 || !text.trim()) return;
      const current = socket;
      sendFrame(current, {
        type: "conversation.item.create",
        item: {
          type: "message",
          role: "user",
          content: [{ type: "input_text", text }],
        },
      });
      remember({ kind: "user", text });
      requestResponse(current);
    },
    close() {
      userClosed = true;
      if (reconnectTimer !== null) {
        clearTimeout(reconnectTimer);
        reconnectTimer = null;
      }
      try {
        socket.close();
      } catch {
        // already gone
      }
    },
    ready,
    stats,
  };
}

/** Configuration for constructing an `OpenAIRealtimeBackend` instance. */
export interface OpenAIRealtimeBackendOptions {
  apiKey: string;
  model?: string;
  inputSampleRate?: 16000 | 24000;
  urlFor?: (key: string) => string;
  WebSocketImpl?: typeof WebSocket | LiveSocketConstructor;
  autoReconnect?: boolean;
  maxReconnects?: number;
  reconnectDelayMs?: number;
}

/**
 * **Provider-agnostic `VoiceBackend` implementation for OpenAI Realtime**
 * (`docs/projects/voice-agent/design.md` Section 3, phase 3 step 2).
 */
export class OpenAIRealtimeBackend implements VoiceBackend {
  readonly id = "openai" as const;
  private session: LiveSession | null = null;
  private readonly options: OpenAIRealtimeBackendOptions;

  constructor(options: OpenAIRealtimeBackendOptions) {
    this.options = options;
  }

  async connect(connectOptions: VoiceBackendConnectOptions): Promise<void> {
    if (this.session) {
      this.session.close();
      this.session = null;
    }
    let callSeq = 0;
    const session = startOpenAIRealtimeSession({
      key: { provider: "openai", key: this.options.apiKey },
      ...(this.options.model ? { model: this.options.model } : {}),
      ...(this.options.inputSampleRate ? { inputSampleRate: this.options.inputSampleRate } : {}),
      ...(connectOptions.voiceName ? { voice: connectOptions.voiceName } : {}),
      ...(connectOptions.systemInstruction ? { rules: connectOptions.systemInstruction } : {}),
      ...(connectOptions.instructions !== undefined ? { instructions: connectOptions.instructions } : {}),
      ...(connectOptions.tools ? { tools: connectOptions.tools } : {}),
      ...(this.options.urlFor ? { urlFor: this.options.urlFor } : {}),
      ...(this.options.WebSocketImpl ? { WebSocketImpl: this.options.WebSocketImpl } : {}),
      autoReconnect: this.options.autoReconnect ?? true,
      ...(this.options.maxReconnects !== undefined ? { maxReconnects: this.options.maxReconnects } : {}),
      ...(this.options.reconnectDelayMs !== undefined ? { reconnectDelayMs: this.options.reconnectDelayMs } : {}),
      callbacks: {
        onAudio: connectOptions.onAudioOut,
        onHeard: (text) => connectOptions.onTranscript("user", text),
        onText: (text) => connectOptions.onTranscript("agent", text),
        onToolCall: (name, args) => connectOptions.onToolCall({ id: `openai-call-${++callSeq}`, name, args }),
        ...(connectOptions.onInterrupt ? { onInterrupt: connectOptions.onInterrupt } : {}),
        ...(connectOptions.onState ? { onState: connectOptions.onState } : {}),
        ...(connectOptions.onEvent ? { onEvent: connectOptions.onEvent } : {}),
      },
    });
    this.session = session;
    const ok = await session.ready;
    if (!ok) {
      throw new Error("OpenAI Realtime session failed to establish");
    }
  }

  sendAudioChunk(pcm16k: Uint8Array): void {
    this.session?.send(pcm16k);
  }

  sendTextMessage(text: string): void {
    this.session?.sendText(text);
  }

  async disconnect(): Promise<void> {
    if (this.session) {
      this.session.close();
      this.session = null;
    }
  }

  /** Current session wire counters, or null when disconnected. */
  stats(): LiveSessionStats | null {
    return this.session ? this.session.stats() : null;
  }
}
