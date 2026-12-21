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
 * **Gemini Multimodal Live API adapter** (voice-agent phase 3).
 *
 * Owns the bidirectional WebSocket to Google's `BidiGenerateContent` endpoint:
 * 16 kHz PCM16 inbound (`realtimeInput.audio`), 24 kHz PCM16 outbound
 * (`serverContent.modelTurn.parts`), synchronous tool call/response turns, and
 * socket lifetime management (`sessionResumptionUpdate` handles, `goAway`
 * proactive reconnect before the ~10–15 minute connection limit, and bounded
 * recovery after unexpected mid-session drops).
 */
import { LIVE_MODEL, VOICE_RULES, liveSetup, liveUrl } from "./live.ts";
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

/** Options for opening a Gemini Multimodal Live WebSocket session. */
export interface GeminiLiveSessionOptions {
  key: VoiceKey;
  model?: string;
  instructions?: { source: string; text: string } | null;
  /** The rules the person has edited, if any — the inspector shows the same text. */
  rules?: string;
  /** Optional prebuilt Gemini voice name (`LIVE_VOICES`). */
  voice?: string | null;
  /** Tool declarations to advertise; unset means `LIVE_TOOLS`, `[]` means none. */
  tools?: readonly VoiceToolDeclaration[];
  callbacks?: LiveCallbacks;
  urlFor?: (key: string) => string;
  WebSocketImpl?: typeof WebSocket | LiveSocketConstructor;
  /** Request Gemini session resumption tokens in setup so `goAway` / mid-session
   * drops can resume without losing conversational context. */
  sessionResumption?: boolean;
  /** Initial resumption handle if resuming an earlier session explicitly. */
  resumptionHandle?: string;
  /** Automatically reconnect on `goAway` or unexpected mid-session socket drops
   * once setup has completed. Never reconnects on pre-setup refusals or after
   * an explicit `close()`. */
  autoReconnect?: boolean;
  /** Maximum mid-session reconnect attempts before surfacing socket close (default 3). */
  maxReconnects?: number;
  /** Delay before reconnecting after an unexpected drop, in milliseconds (default 250). */
  reconnectDelayMs?: number;
}

/**
 * **One Gemini Live session.** Opened by the harness, fed by the page, and
 * closed when either side says so. A failure is reported in the provider's own
 * words: a key the provider rejects, a model it does not have, a quota — the
 * message is the message, and guessing at its cause on this side is how the
 * key panel came to refuse a real key.
 */
export function startGeminiLiveSession(options: GeminiLiveSessionOptions): LiveSession {
  const Socket = (options.WebSocketImpl ?? WebSocket) as LiveSocketConstructor;
  const callbacks = options.callbacks ?? {};
  const model = options.model ?? LIVE_MODEL;
  const url = options.urlFor ? options.urlFor(options.key.key) : liveUrl(options.key.key);
  const maxReconnects = options.maxReconnects ?? 3;
  const reconnectDelayMs = options.reconnectDelayMs ?? 250;
  const shouldAutoReconnect = options.autoReconnect ?? false;

  let socket!: LiveSocketLike;
  let settled = false;
  let settle: (value: boolean) => void = () => {};
  let userClosed = false;
  let everReady = false;
  let audioUpFrames = 0;
  let audioUpGatedFrames = 0;
  let audioUpLostFrames = 0;
  let audioDownFrames = 0;
  let messagesIn = 0;
  let reconnects = 0;
  let reconnectTimer: ReturnType<typeof setTimeout> | null = null;
  let resumptionHandle: string | undefined = options.resumptionHandle;
  /**
   * Whether the provider's latest `sessionResumptionUpdate` said the session
   * can be resumed NOW. Mid-generation or mid-tool it says `resumable: false`
   * and sends no handle; resuming on the previous handle then would restore an
   * older checkpoint and lose everything since, so a `goAway` waits for this.
   */
  let resumableNow = true;
  /** A `goAway` arrived while resumption was unsafe; rotate when it is safe. */
  let goAwayPending = false;
  /**
   * Sockets retired on purpose (the `goAway` swap). Scoped to the socket, not
   * a session-wide flag: the old socket's close event arrives asynchronously,
   * after the replacement is installed, and a flag left set by it swallowed the
   * replacement's next real disconnect.
   */
  const retired = new WeakSet<LiveSocketLike>();

  /**
   * The provider's own acknowledgement that it is ready for audio. An OPEN
   * socket is not this: the wire measurement that filed isocan-xsh.8.5 sent 192
   * of 208 frames before `setupComplete` keyless, and 128 before acknowledgement
   * on a real key.
   */
  let setupDone = false;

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

  function buildSetupFrame(): object {
    const resumption =
      resumptionHandle
        ? { handle: resumptionHandle }
        : options.sessionResumption
          ? {}
          : undefined;
    return liveSetup(
      model,
      options.instructions,
      options.rules ?? VOICE_RULES,
      options.voice,
      resumption,
      options.tools,
    );
  }

  function scheduleReconnect(reason: string, immediate: boolean): void {
    if (userClosed || reconnects >= maxReconnects) return;
    reconnects++;
    setupDone = false;
    callbacks.onEvent?.("reconnecting", {
      provider: "gemini",
      attempt: reconnects,
      reason,
      hasResumptionHandle: Boolean(resumptionHandle),
      // An unexpected drop while the provider said "not resumable" can only
      // resume the last safe checkpoint; the log says so rather than hiding it.
      ...(resumptionHandle && !resumableNow ? { olderCheckpoint: true } : {}),
    });
    const run = () => {
      reconnectTimer = null;
      if (userClosed) return;
      openSocket(true);
    };
    if (immediate || reconnectDelayMs <= 0) {
      queueMicrotask(run);
    } else {
      reconnectTimer = setTimeout(run, reconnectDelayMs);
    }
  }

  function openSocket(isReconnect: boolean): void {
    callbacks.onEvent?.("socket_opening", {
      url: url.split("?")[0],
      ...(isReconnect ? { reconnectAttempt: reconnects } : {}),
    });
    const current = new Socket(url);
    socket = current;

    current.onopen = () => {
      if (socket !== current || userClosed) return;
      callbacks.onEvent?.("socket_open", { model, ...(isReconnect ? { resumed: Boolean(resumptionHandle) } : {}) });
      current.send(JSON.stringify(buildSetupFrame()));
    };

    current.onerror = () => {
      if (socket !== current || userClosed) return;
      callbacks.onState?.("the live socket refused", true);
      settle(false);
    };

    current.onclose = (event?: { code?: number; reason?: unknown }) => {
      if (socket !== current || retired.has(current)) return;
      const code = event?.code;
      const reason = event?.reason ? String(event.reason) : "";
      // A deferred `goAway` means the provider is ending this connection on
      // purpose, so even a clean 1000 close is one to recover from.
      const canRecover =
        !userClosed &&
        everReady &&
        (code !== 1000 || goAwayPending) &&
        (shouldAutoReconnect || Boolean(resumptionHandle)) &&
        reconnects < maxReconnects;

      if (canRecover) {
        goAwayPending = false;
        scheduleReconnect(reason || `code ${code ?? 0}`, false);
        return;
      }

      setupDone = false;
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

  function canRotate(): boolean {
    return !userClosed && (shouldAutoReconnect || Boolean(resumptionHandle)) && reconnects < maxReconnects;
  }

  /** Retire `current` on purpose and open its replacement on the latest handle. */
  function rotate(current: LiveSocketLike): void {
    goAwayPending = false;
    retired.add(current);
    try {
      current.close(1000, "resuming before goAway");
    } catch {
      // already closing
    }
    scheduleReconnect("goAway", true);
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
    // Every message, before any branching on what it turned out to be: the
    // audio-part counter alone cannot tell "the provider stopped sending audio"
    // from "the provider stopped answering".
    messagesIn++;
    if (message.error) {
      // The provider's own words, verbatim: it is the judge of the key, the
      // model and the quota, and a paraphrase here is how a real key came to
      // be called invalid.
      callbacks.onState?.(String(message.error.message ?? JSON.stringify(message.error)), true);
      settle(false);
      return;
    }
    if (message.setupComplete) {
      const wasReconnect = everReady;
      setupDone = true;
      everReady = true;
      callbacks.onEvent?.("setup_complete", wasReconnect ? { resumed: Boolean(resumptionHandle) } : {});
      if (wasReconnect) callbacks.onEvent?.("reconnected", { provider: "gemini", attempt: reconnects });
      callbacks.onState?.("live", false);
      settle(true);
      return;
    }
    if (message.sessionResumptionUpdate) {
      const update = message.sessionResumptionUpdate as { newHandle?: unknown; resumable?: unknown };
      const resumable = update.resumable !== false;
      resumableNow = resumable;
      if (typeof update.newHandle === "string" && update.newHandle && resumable) {
        resumptionHandle = update.newHandle;
      }
      callbacks.onEvent?.("session_resumption_token", {
        resumable,
        hasHandle: Boolean(resumptionHandle),
      });
      // The deferred rotation, now that a fresh checkpoint exists.
      if (goAwayPending && resumable && canRotate()) {
        rotate(current);
        return;
      }
    }
    if (message.goAway) {
      const timeLeft = typeof message.goAway.timeLeft === "string" ? message.goAway.timeLeft : undefined;
      // Proactively rotate the connection before the 10–15 minute timeout
      // drops it — but never onto a handle the provider has said is stale.
      const deferred = canRotate() && Boolean(resumptionHandle) && !resumableNow;
      callbacks.onEvent?.("go_away", {
        ...(timeLeft ? { timeLeft } : {}),
        hasResumptionHandle: Boolean(resumptionHandle),
        ...(deferred ? { deferred: true } : {}),
      });
      if (deferred) {
        goAwayPending = true;
      } else if (canRotate()) {
        rotate(current);
        return;
      }
    }
    const content = message.serverContent;
    if (content) {
      if (content.inputTranscription?.text) callbacks.onHeard?.(content.inputTranscription.text);
      if (content.outputTranscription?.text) callbacks.onText?.(content.outputTranscription.text);
      for (const part of content.modelTurn?.parts ?? []) {
        if (part.text) callbacks.onText?.(part.text);
        if (part.inlineData?.data) {
          audioDownFrames++;
          const bytes = Buffer.from(part.inlineData.data, "base64");
          callbacks.onAudio?.(bytes);
        }
      }
      if (content.interrupted) {
        callbacks.onInterrupt?.();
        callbacks.onState?.("the model was interrupted", false);
      }
      // **A turn boundary, as the provider reported it.** This is the one
      // signal that says the model heard a whole utterance; without it a
      // silent session and a slow one look identical in the log, which is
      // exactly how a broken resampler spent a day disguised as a UI problem.
      // Recorded, never inferred from a frame counter.
      if (content.turnComplete) callbacks.onEvent?.("turn_complete", {});
      // The extended-thinking model keeps reasoning (and calling tools) after
      // `turnComplete: true` — its docs say the idle signal is this, and it is
      // passed through for the log rather than interpreted.
      const status = content.interaction_status ?? message.interaction_status;
      if (status) callbacks.onEvent?.("interaction_status", { status });
    }
    if (message.toolCall?.functionCalls) {
      const responses: Record<string, unknown>[] = [];
      for (const call of message.toolCall.functionCalls) {
        const answer = await (callbacks.onToolCall?.(call.name, call.args ?? {}) ?? Promise.resolve({ ok: true }));
        responses.push({
          id: call.id,
          name: call.name,
          response: callbacks.decorateResponse ? callbacks.decorateResponse(answer) : answer,
        });
      }
      // Function calling is synchronous: the conversation waits for this, so
      // it carries the RESULT of the operation, not a promise of one.
      if (socket === current && current.readyState === 1) {
        current.send(JSON.stringify({ toolResponse: { functionResponses: responses } }));
      }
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
      // **Gate on the provider's acknowledgement, not on the socket being open.**
      // Until `setupComplete` the provider is still setting up, and a frame sent
      // into that window is a frame it never heard — which is what made a silent
      // turn and a slow one look identical. Dropped rather than buffered: the
      // bead that filed this asked for readiness handling "without replaying
      // stale effects", and audio from four seconds ago is stale by the time the
      // provider can use it.
      if (!setupDone) {
        audioUpGatedFrames++;
        return;
      }
      if (socket.readyState !== 1) {
        audioUpLostFrames++;
        return;
      }
      try {
        socket.send(
          JSON.stringify({
            // `realtimeInput.audio` is the current field. `mediaChunks` is marked
            // "DEPRECATED: Use one of `audio`, `video`, or `text` instead" in
            // ai.google.dev/api/live, and this tree once carried it by accident.
            realtimeInput: { audio: { data: Buffer.from(pcm).toString("base64"), mimeType: "audio/pcm;rate=16000" } },
          }),
        );
      } catch {
        // A throw out of `send` used to travel up into the page's audio pump.
        // Counted as lost, because this counter means "the provider took it".
        audioUpLostFrames++;
        return;
      }
      audioUpFrames++;
    },
    sendText(text) {
      if (socket.readyState !== 1 || !text.trim()) return;
      socket.send(JSON.stringify({ realtimeInput: { text } }));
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

/** Configuration for constructing a `GeminiLiveBackend` instance. */
export interface GeminiLiveBackendOptions {
  apiKey: string;
  model?: string;
  urlFor?: (key: string) => string;
  WebSocketImpl?: typeof WebSocket | LiveSocketConstructor;
  sessionResumption?: boolean;
  autoReconnect?: boolean;
  maxReconnects?: number;
  reconnectDelayMs?: number;
}

/**
 * **Provider-agnostic `VoiceBackend` implementation for Gemini Live**
 * (`docs/projects/voice-agent/design.md` Section 3, phase 3 step 1).
 */
export class GeminiLiveBackend implements VoiceBackend {
  readonly id = "gemini" as const;
  private session: LiveSession | null = null;
  private readonly options: GeminiLiveBackendOptions;

  constructor(options: GeminiLiveBackendOptions) {
    this.options = options;
  }

  async connect(connectOptions: VoiceBackendConnectOptions): Promise<void> {
    if (this.session) {
      this.session.close();
      this.session = null;
    }
    let callSeq = 0;
    const session = startGeminiLiveSession({
      key: { provider: "gemini", key: this.options.apiKey },
      ...(this.options.model ? { model: this.options.model } : {}),
      ...(connectOptions.voiceName ? { voice: connectOptions.voiceName } : {}),
      ...(connectOptions.systemInstruction ? { rules: connectOptions.systemInstruction } : {}),
      ...(connectOptions.instructions !== undefined ? { instructions: connectOptions.instructions } : {}),
      ...(connectOptions.tools ? { tools: connectOptions.tools } : {}),
      ...(this.options.urlFor ? { urlFor: this.options.urlFor } : {}),
      ...(this.options.WebSocketImpl ? { WebSocketImpl: this.options.WebSocketImpl } : {}),
      sessionResumption: this.options.sessionResumption ?? true,
      autoReconnect: this.options.autoReconnect ?? true,
      ...(this.options.maxReconnects !== undefined ? { maxReconnects: this.options.maxReconnects } : {}),
      ...(this.options.reconnectDelayMs !== undefined ? { reconnectDelayMs: this.options.reconnectDelayMs } : {}),
      callbacks: {
        onAudio: connectOptions.onAudioOut,
        onHeard: (text) => connectOptions.onTranscript("user", text),
        onText: (text) => connectOptions.onTranscript("agent", text),
        onToolCall: (name, args) => connectOptions.onToolCall({ id: `gemini-call-${++callSeq}`, name, args }),
        ...(connectOptions.onInterrupt ? { onInterrupt: connectOptions.onInterrupt } : {}),
        ...(connectOptions.onState ? { onState: connectOptions.onState } : {}),
        ...(connectOptions.onEvent ? { onEvent: connectOptions.onEvent } : {}),
      },
    });
    this.session = session;
    const ok = await session.ready;
    if (!ok) {
      throw new Error("Gemini Live session failed to establish");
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
