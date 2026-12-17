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
 * **Shared contracts for live cloud voice providers** (voice-agent phase 3).
 *
 * Both Gemini Live (`gemini.ts`) and OpenAI Realtime (`openai.ts`) satisfy the
 * same `LiveSession` / `VoiceBackend` surface so the standing harness, its
 * presence, its oplog operations and its tests speak one vocabulary regardless
 * of which cloud socket sits behind the daemon.
 */

/** The live cloud voice providers this harness speaks to. */
export type VoiceProvider = "gemini" | "openai";

/** Whether a string names a supported live cloud voice provider. */
export function isVoiceProvider(value: unknown): value is VoiceProvider {
  return value === "gemini" || value === "openai";
}

/** A provider credential held by the local harness process, never the browser. */
export interface VoiceKey {
  provider: VoiceProvider;
  key: string;
}

/** Event hooks emitted by any live cloud voice session. */
export interface LiveCallbacks {
  onHeard?: (text: string) => void;
  onText?: (text: string) => void;
  /** The model asked for an operation. Answers with what to say back to it. */
  onToolCall?: (name: string, args: Record<string, unknown>) => Promise<Record<string, unknown>>;
  /** Last chance to add context — recent actions with their ids and acks —
   * to every tool result the model sees. */
  decorateResponse?: (answer: Record<string, unknown>) => Record<string, unknown>;
  onAudio?: (pcm: Uint8Array) => void;
  onInterrupt?: () => void;
  onState?: (state: string, bad?: boolean) => void;
  onEvent?: (event: string, details?: Record<string, unknown>) => void;
}

/**
 * **What crossed the wire, and what did not.** Three numbers on the way up
 * because "sent" was doing two jobs at once: a frame handed to a socket that
 * had not finished setting up, and a frame the provider actually took. The
 * distinction is the whole of a readiness contract — without it, 48 dropped
 * page frames and 128 premature ones are the same silence (isocan-xsh.8.4).
 * `messagesIn` counts every provider message parsed, separately from the
 * audio parts inside them, so a provider that keeps talking but stops sending
 * audio is distinguishable from one that has gone quiet.
 */
export interface LiveSessionStats {
  /** Frames the provider socket accepted — `send` returned. */
  audioUpFrames: number;
  /** Frames refused because setup acknowledgement had not arrived yet. */
  audioUpGatedFrames: number;
  /** Frames refused by a socket that was not open, or whose `send` threw. */
  audioUpLostFrames: number;
  /** Audio parts the provider sent down. */
  audioDownFrames: number;
  /** Provider messages parsed, of any kind. */
  messagesIn: number;
  /** Reconnects initiated after mid-session drops or `goAway` signals. */
  reconnects?: number;
}

/** A live bidirectional provider session managed by the local harness. */
export interface LiveSession {
  send(pcm: Uint8Array): void;
  /** A typed line into the same conversation — what a summons becomes when
   * the microphone is already standing: the model hears it, not the grammar. */
  sendText(text: string): void;
  close(): void;
  readonly ready: Promise<boolean>;
  stats(): LiveSessionStats;
}

/** Provider-agnostic JSON Schema tool declaration (design.md Section 3). */
export interface VoiceToolDeclaration {
  name: string;
  description: string;
  parameters: Record<string, unknown>;
}

/** Connection options for the `VoiceBackend` seam (design.md Section 3). */
export interface VoiceBackendConnectOptions {
  voiceName?: string;
  systemInstruction?: string;
  instructions?: { source: string; text: string } | null;
  tools?: VoiceToolDeclaration[];
  onAudioOut: (pcm24k: Uint8Array) => void;
  onTranscript: (speaker: "user" | "agent", text: string) => void;
  onToolCall: (call: { id: string; name: string; args: Record<string, unknown> }) => Promise<Record<string, unknown>>;
  onInterrupt?: () => void;
  onState?: (state: string, bad?: boolean) => void;
  onEvent?: (event: string, details?: Record<string, unknown>) => void;
}

/** Provider-agnostic live voice backend abstraction (design.md Section 3). */
export interface VoiceBackend {
  readonly id: "gemini" | "openai" | "simulated";
  connect(options: VoiceBackendConnectOptions): Promise<void>;
  sendAudioChunk(pcm16k: Uint8Array): void;
  sendTextMessage(text: string): void;
  disconnect(): Promise<void>;
}

/** Minimal WebSocket surface shared by DOM WebSocket, `ws`, and mock sockets. */
export interface LiveSocketLike {
  readyState: number;
  onopen: ((event?: unknown) => void) | null;
  onclose: ((event?: { code?: number; reason?: unknown }) => void) | null;
  onerror: ((event?: unknown) => void) | null;
  onmessage: ((event: { data: unknown }) => void) | null;
  send(data: string): void;
  close(code?: number, reason?: string): void;
}

/** Constructor signature accepted by `WebSocketImpl` overrides in tests and adapters. */
export type LiveSocketConstructor = new (
  url: string,
  options?: { headers?: Record<string, string> },
) => LiveSocketLike;

/** Decode a WebSocket message payload (string, Buffer/Uint8Array, ArrayBuffer, or Blob-like). */
export async function decodeSocketMessage(raw: unknown): Promise<string | null> {
  if (typeof raw === "string") return raw;
  if (raw instanceof Uint8Array || raw instanceof ArrayBuffer) {
    return new TextDecoder().decode(raw instanceof ArrayBuffer ? new Uint8Array(raw) : raw);
  }
  if (raw && typeof (raw as { text?: () => Promise<string> }).text === "function") {
    return (raw as { text: () => Promise<string> }).text();
  }
  return null;
}
