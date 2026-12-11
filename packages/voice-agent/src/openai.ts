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
 * **OpenAI Realtime API WebSocket adapter** (voice-agent phase 3).
 *
 * Implements the server-side WebSocket connection to OpenAI's Realtime API
 * (`wss://api.openai.com/v1/realtime?model=…`), authenticating via HTTP
 * `Authorization: Bearer` + `OpenAI-Beta: realtime=v1` headers (the key never
 * appears in the URL and never reaches the browser).
 *
 * Protocol framing matches `docs/projects/voice-agent/design.md` Section 1.2:
 * - Session setup: `session.update` with modalities, instructions, voice,
 *   24 kHz PCM16 audio formats, Whisper input transcription, server VAD, and
 *   the shared safe `LIVE_TOOLS` vocabulary converted to standard JSON Schema.
 * - Inbound audio: resamples the browser's 16 kHz PCM16 chunks continuously
 *   to 24 kHz PCM16 and sends `input_audio_buffer.append`.
 * - Inbound text: sends `conversation.item.create` (`role: "user"`) +
 *   `response.create`.
 * - Outbound audio: decodes `response.audio.delta` (and GA
 *   `response.output_audio.delta`) directly as 24 kHz PCM16 for playback.
 * - Function calls: receives `response.function_call_arguments.done`, runs the
 *   canvas tool handler, and emits `conversation.item.create`
 *   (`function_call_output`) + `response.create`.
 * - Socket lifetime: bounded mid-session reconnect after unexpected drops once
 *   setup has succeeded, while never retrying setup refusals or explicit close.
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

/** Default OpenAI Realtime model (design.md Section 1.2, journey.md Journey 8). */
export const OPENAI_REALTIME_MODEL = "gpt-4o-realtime-preview";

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

/** Build the HTTP upgrade headers required by OpenAI's server-side Realtime WebSocket. */
export function openaiRealtimeHeaders(apiKey: string): Record<string, string> {
  return {
    Authorization: `Bearer ${apiKey}`,
    "OpenAI-Beta": "realtime=v1",
  };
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

/** Build the OpenAI Realtime `session.update` event frame. */
export function openaiSessionUpdate(options: {
  instructions?: { source: string; text: string } | null;
  rules?: string;
  voice?: string | null;
  tools?: readonly VoiceToolDeclaration[];
} = {}): {
  type: "session.update";
  session: {
    modalities: ["audio", "text"];
    instructions: string;
    voice?: OpenAIRealtimeVoice;
    input_audio_format: "pcm16";
    output_audio_format: "pcm16";
    input_audio_transcription: { model: "whisper-1" };
    turn_detection: { type: "server_vad" };
    tools: OpenAIRealtimeTool[];
    tool_choice: "auto";
  };
} {
  const voice = isOpenAIVoice(options.voice) ? options.voice : undefined;
  return {
    type: "session.update",
    session: {
      modalities: ["audio", "text"],
      instructions: voiceInstruction(options.rules ?? VOICE_RULES, options.instructions),
      ...(voice ? { voice } : {}),
      input_audio_format: "pcm16",
      output_audio_format: "pcm16",
      input_audio_transcription: { model: "whisper-1" },
      turn_detection: { type: "server_vad" },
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

  let socket!: LiveSocketLike;
  let settled = false;
  let settle: (value: boolean) => void = () => {};
  let userClosed = false;
  let everReady = false;
  let setupDone = false;
  let assistantSpeaking = false;
  let audioUpFrames = 0;
  let audioUpGatedFrames = 0;
  let audioUpLostFrames = 0;
  let audioDownFrames = 0;
  let messagesIn = 0;
  let reconnects = 0;
  let reconnectTimer: ReturnType<typeof setTimeout> | null = null;
  let resampler = new Resampler(16000 / 24000);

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

  function scheduleReconnect(reason: string): void {
    if (userClosed || reconnects >= maxReconnects) return;
    reconnects++;
    setupDone = false;
    assistantSpeaking = false;
    resampler = new Resampler(16000 / 24000);
    callbacks.onEvent?.("reconnecting", {
      provider: "openai",
      attempt: reconnects,
      reason,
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
      assistantSpeaking = false;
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
      const wasReconnect = everReady;
      setupDone = true;
      everReady = true;
      callbacks.onEvent?.("setup_complete", { provider: "openai", ...(wasReconnect ? { reconnected: true } : {}) });
      if (wasReconnect) callbacks.onEvent?.("reconnected", { provider: "openai", attempt: reconnects });
      callbacks.onState?.("live", false);
      settle(true);
      return;
    }

    if (type === "response.audio.delta" || type === "response.output_audio.delta") {
      if (typeof message.delta === "string" && message.delta.length > 0) {
        assistantSpeaking = true;
        audioDownFrames++;
        const bytes = Buffer.from(message.delta, "base64");
        callbacks.onAudio?.(bytes);
      }
      return;
    }

    if (
      type === "response.audio_transcript.delta" ||
      type === "response.output_audio_transcript.delta" ||
      type === "response.text.delta"
    ) {
      if (typeof message.delta === "string" && message.delta.length > 0) {
        callbacks.onText?.(message.delta);
      }
      return;
    }

    if (type === "conversation.item.input_audio_transcription.completed") {
      if (typeof message.transcript === "string" && message.transcript.trim()) {
        callbacks.onHeard?.(message.transcript.trim());
      }
      return;
    }

    if (type === "input_audio_buffer.speech_started") {
      callbacks.onEvent?.("speech_started", { provider: "openai" });
      if (assistantSpeaking) {
        assistantSpeaking = false;
        callbacks.onInterrupt?.();
        callbacks.onState?.("the model was interrupted", false);
      }
      return;
    }

    if (type === "response.function_call_arguments.done") {
      const callId = String(message.call_id ?? "");
      const name = String(message.name ?? "");
      let args: Record<string, unknown> = {};
      let parseError: string | null = null;
      if (typeof message.arguments === "string" && message.arguments.trim()) {
        try {
          const parsed = JSON.parse(message.arguments) as unknown;
          if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
            args = parsed as Record<string, unknown>;
          } else {
            parseError = "tool arguments were not a JSON object";
          }
        } catch (err) {
          parseError = `invalid JSON tool arguments: ${(err as Error).message}`;
        }
      }
      const rawAnswer = parseError
        ? { ok: false, error: parseError }
        : await (callbacks.onToolCall?.(name, args) ?? Promise.resolve({ ok: true }));
      const output = callbacks.decorateResponse ? callbacks.decorateResponse(rawAnswer) : rawAnswer;
      if (socket === current && current.readyState === 1) {
        current.send(
          JSON.stringify({
            type: "conversation.item.create",
            item: {
              type: "function_call_output",
              call_id: callId,
              output: JSON.stringify(output),
            },
          }),
        );
        current.send(JSON.stringify({ type: "response.create" }));
      }
      return;
    }

    if (type === "response.done") {
      assistantSpeaking = false;
      callbacks.onEvent?.("turn_complete", {
        provider: "openai",
        ...(typeof message.response?.status === "string" ? { status: message.response.status } : {}),
      });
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
      socket.send(
        JSON.stringify({
          type: "conversation.item.create",
          item: {
            type: "message",
            role: "user",
            content: [{ type: "input_text", text }],
          },
        }),
      );
      socket.send(JSON.stringify({ type: "response.create" }));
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
