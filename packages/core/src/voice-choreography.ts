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
 * **Voice choreography & co-listening** (Open Stitch Phase 6, OS1 ADR 0019 / 0279 / 0290).
 *
 * Pure, DOM-free contracts shared across `@isocan/core`, the talk module, and
 * CLI/voice surfaces:
 *
 * 1. `PendingCallGate`: holds Live tool function responses as "permission to
 *    speak" until the corresponding `paint.ack` / `visible` signal arrives (or
 *    timeout fallback), preventing the model from claiming something is on
 *    screen before it paints.
 * 2. `SpeechBudget`: tracks recent spoken summaries/utterances so an agent
 *    never narrates the same op or receipt twice.
 * 3. `AgentDisposition`: 5-axis tuning (`initiative`, `curiosity`,
 *    `divergence`, `depth`, `partnering` in `0..1`, default `0.5`) +
 *    `dispositionToPromptHint(d)`.
 * 4. `detectFollowMeIntent(transcript)`: pure phrase detector for "follow me",
 *    "look at this", "come look", etc.
 * 5. `MediaControlCommand`: pure ephemeral command schema for co-listening
 *    playback control (`play | pause | seek | rate | volume | status |
 *    find_by_transcript`) — never written to the oplog.
 */

/* -------------------------------------------------------------------------- */
/* 1. Held function responses (PendingCallGate, OS1 ADR 0019)                 */
/* -------------------------------------------------------------------------- */

type PendingCallReleaseReason = "paint_ack" | "visible" | "timeout" | "cancelled";

/** Input describing a tool call held until the canvas paints its effect. */
export interface PendingCallInput {
  callId: string;
  name: string;
  response: Record<string, unknown>;
  /** Work-visible past-tense summary reused across CLI, cards, and speech. */
  summary?: string;
  /** Optional oplog sequence number to match `paint.ack` monotone seqs. */
  seq?: number;
  /** Override default timeout in ms for this call. */
  timeoutMs?: number;
}

/** Release payload emitted once a held tool call paints or times out. */
export interface PendingCallRelease {
  callId: string;
  name: string;
  response: Record<string, unknown>;
  summary?: string;
  visible: boolean;
  reason: PendingCallReleaseReason;
  waitedMs: number;
}

/** Configuration for `PendingCallGate` fallback timeouts and test clocks. */
export interface PendingCallGateOptions {
  /** Fallback timeout before releasing if no paint ack arrives (default 1200ms). */
  timeoutMs?: number;
  /** Clock function for deterministic testing (default `Date.now`). */
  now?: () => number;
}

interface PendingCallEntry {
  callId: string;
  name: string;
  response: Record<string, unknown>;
  summary?: string;
  seq?: number;
  createdAt: number;
  timer: ReturnType<typeof setTimeout> | null;
  resolve: (release: PendingCallRelease) => void;
}

const DEFAULT_PAINT_TIMEOUT_MS = 1200;

/**
 * Holds Live tool `functionResponse` payloads until the canvas surface
 * acknowledges paint (`ackPaint` / `markVisible`) or the fallback timeout fires.
 */
export class PendingCallGate {
  private readonly defaultTimeoutMs: number;
  private readonly now: () => number;
  private readonly pending = new Map<string, PendingCallEntry>();

  constructor(options: PendingCallGateOptions = {}) {
    this.defaultTimeoutMs = Math.max(0, options.timeoutMs ?? DEFAULT_PAINT_TIMEOUT_MS);
    this.now = options.now ?? Date.now;
  }

  /** Number of calls currently held waiting for paint. */
  pendingCount(): number {
    return this.pending.size;
  }

  /** True if any call is currently held. */
  hasPending(): boolean {
    return this.pending.size > 0;
  }

  /** True if `callId` is currently held. */
  isPending(callId: string): boolean {
    return this.pending.has(callId);
  }

  /**
   * Hold a function response until `ackPaint`, `markVisible`, `cancel`, or
   * timeout. Returns a Promise that resolves with the released response.
   */
  hold(input: PendingCallInput): Promise<PendingCallRelease> {
    if (this.pending.has(input.callId)) {
      this.cancel(input.callId);
    }

    const createdAt = this.now();
    const timeoutMs = Math.max(0, input.timeoutMs ?? this.defaultTimeoutMs);

    return new Promise<PendingCallRelease>((resolve) => {
      const entry: PendingCallEntry = {
        callId: input.callId,
        name: input.name,
        response: input.response,
        ...(input.summary !== undefined ? { summary: input.summary } : {}),
        ...(input.seq !== undefined ? { seq: input.seq } : {}),
        createdAt,
        timer: null,
        resolve,
      };

      if (timeoutMs > 0) {
        entry.timer = setTimeout(() => {
          this.releaseEntry(entry, "timeout", false);
        }, timeoutMs);
        if (typeof entry.timer === "object" && entry.timer !== null && "unref" in entry.timer) {
          (entry.timer as { unref?: () => void }).unref?.();
        }
      }

      this.pending.set(input.callId, entry);

      if (timeoutMs === 0) {
        this.releaseEntry(entry, "timeout", false);
      }
    });
  }

  /**
   * Signal that the canvas has painted up to `paintedSeq` (number) or a
   * specific `callId` (string). Returns the number of held calls released.
   */
  ackPaint(seqOrCallId: number | string): number {
    if (typeof seqOrCallId === "string") {
      const entry = this.pending.get(seqOrCallId);
      if (!entry) return 0;
      this.releaseEntry(entry, "paint_ack", true);
      return 1;
    }

    if (!Number.isFinite(seqOrCallId)) return 0;
    let count = 0;
    for (const entry of [...this.pending.values()]) {
      if (entry.seq === undefined || entry.seq <= seqOrCallId) {
        this.releaseEntry(entry, "paint_ack", true);
        count++;
      }
    }
    return count;
  }

  /** Mark a specific `callId` as visible on screen and release it. */
  markVisible(callId: string): boolean {
    const entry = this.pending.get(callId);
    if (!entry) return false;
    this.releaseEntry(entry, "visible", true);
    return true;
  }

  /** Cancel a held call without marking it visible. */
  cancel(callId: string): boolean {
    const entry = this.pending.get(callId);
    if (!entry) return false;
    this.releaseEntry(entry, "cancelled", false);
    return true;
  }

  /** Cancel all held calls and clear timers. */
  clear(): void {
    for (const entry of [...this.pending.values()]) {
      this.releaseEntry(entry, "cancelled", false);
    }
  }

  private releaseEntry(
    entry: PendingCallEntry,
    reason: PendingCallReleaseReason,
    visible: boolean,
  ): void {
    if (!this.pending.delete(entry.callId)) return;
    if (entry.timer !== null) {
      clearTimeout(entry.timer);
      entry.timer = null;
    }
    const waitedMs = Math.max(0, this.now() - entry.createdAt);
    const enrichedResponse: Record<string, unknown> = {
      ...entry.response,
      visible,
      ...(entry.summary !== undefined && !("summary" in entry.response)
        ? { summary: entry.summary }
        : {}),
    };
    entry.resolve({
      callId: entry.callId,
      name: entry.name,
      response: enrichedResponse,
      ...(entry.summary !== undefined ? { summary: entry.summary } : {}),
      visible,
      reason,
      waitedMs,
    });
  }
}

/* -------------------------------------------------------------------------- */
/* 2. Speech budget & anti-double-narration (SpeechBudget)                    */
/* -------------------------------------------------------------------------- */

interface SpeechBudgetEntry {
  text: string;
  normalized: string;
  key?: string;
  spokenAt: number;
}

/** Configuration for `SpeechBudget` deduplication window and capacity. */
export interface SpeechBudgetOptions {
  /** Deduplication window in ms (default 30_000ms). */
  windowMs?: number;
  /** Maximum retained entries (default 100). */
  maxEntries?: number;
  /** Clock function for deterministic testing (default `Date.now`). */
  now?: () => number;
}

/** Result of attempting to claim a spoken utterance in `SpeechBudget`. */
export interface SpeechClaimResult {
  allowed: boolean;
  reason?: "empty" | "duplicate_key" | "duplicate_text";
}

function normalizeUtterance(text: string): string {
  return text
    .trim()
    .toLowerCase()
    .replace(/[\s\u00a0]+/g, " ")
    .replace(/[.!?]+$/g, "");
}

/**
 * Tracks recent spoken summaries/utterances and op/receipt keys so an agent
 * never narrates the same operation or receipt twice.
 */
export class SpeechBudget {
  private readonly windowMs: number;
  private readonly maxEntries: number;
  private readonly now: () => number;
  private entries: SpeechBudgetEntry[] = [];

  constructor(options: SpeechBudgetOptions = {}) {
    this.windowMs = Math.max(0, options.windowMs ?? 30_000);
    this.maxEntries = Math.max(1, options.maxEntries ?? 100);
    this.now = options.now ?? Date.now;
  }

  /** Check whether `text` (and optional `key`) can be spoken without duplicating recent speech. */
  canSpeak(text: string, key?: string): boolean {
    return this.evaluate(text, key).allowed;
  }

  /**
   * Attempt to claim the speech budget for `text` (and optional `key`).
   * Records the utterance if allowed.
   */
  claim(text: string, key?: string): SpeechClaimResult {
    const verdict = this.evaluate(text, key);
    if (!verdict.allowed) return verdict;

    const now = this.now();
    this.prune(now);
    this.entries.push({
      text: text.trim(),
      normalized: normalizeUtterance(text),
      ...(key !== undefined && key.trim() ? { key: key.trim() } : {}),
      spokenAt: now,
    });
    if (this.entries.length > this.maxEntries) {
      this.entries = this.entries.slice(this.entries.length - this.maxEntries);
    }
    return { allowed: true };
  }

  /** Convenience boolean wrapper around {@link claim}. */
  record(text: string, key?: string): boolean {
    return this.claim(text, key).allowed;
  }

  /** Recent active entries within the deduplication window. */
  recent(): ReadonlyArray<{ text: string; key?: string; spokenAt: number }> {
    this.prune(this.now());
    return this.entries.map((e) => ({
      text: e.text,
      ...(e.key !== undefined ? { key: e.key } : {}),
      spokenAt: e.spokenAt,
    }));
  }

  clear(): void {
    this.entries = [];
  }

  private evaluate(text: string, key?: string): SpeechClaimResult {
    const normalized = normalizeUtterance(text);
    if (!normalized) return { allowed: false, reason: "empty" };

    const now = this.now();
    this.prune(now);

    const trimmedKey = key?.trim();
    if (trimmedKey && this.entries.some((e) => e.key === trimmedKey)) {
      return { allowed: false, reason: "duplicate_key" };
    }
    if (this.entries.some((e) => e.normalized === normalized)) {
      return { allowed: false, reason: "duplicate_text" };
    }
    return { allowed: true };
  }

  private prune(now: number): void {
    if (this.windowMs <= 0) {
      this.entries = [];
      return;
    }
    const cutoff = now - this.windowMs;
    this.entries = this.entries.filter((e) => e.spokenAt > cutoff);
  }
}

/* -------------------------------------------------------------------------- */
/* 3. Disposition axes (AgentDisposition, OS1 ADR 0279)                       */
/* -------------------------------------------------------------------------- */

/** Five normalized `[0, 1]` axes tuning how a live voice agent collaborates. */
export interface AgentDisposition {
  /** 0 = reactive (ask first), 0.5 = collaborative, 1 = proactive (act at once). */
  initiative: number;
  /** 0 = decisive (pick defaults), 0.5 = balanced, 1 = exploratory (ask clarifying questions). */
  curiosity: number;
  /** 0 = convergent (one clear direction), 0.5 = balanced, 1 = divergent (varied alternatives). */
  divergence: number;
  /** 0 = concise (1 short sentence), 0.5 = standard, 1 = thorough (walk through reasoning). */
  depth: number;
  /** 0 = candid (direct critique), 0.5 = neutral, 1 = encouraging (warm, constructive). */
  partnering: number;
}

/** Balanced midpoint defaults (`0.5` on every axis) for `AgentDisposition`. */
export const DEFAULT_AGENT_DISPOSITION: Readonly<AgentDisposition> = Object.freeze({
  initiative: 0.5,
  curiosity: 0.5,
  divergence: 0.5,
  depth: 0.5,
  partnering: 0.5,
});

function clampUnit(value: unknown, fallback: number): number {
  if (typeof value !== "number" || !Number.isFinite(value)) return fallback;
  return Math.max(0, Math.min(1, value));
}

type PartialAgentDisposition = {
  [K in keyof AgentDisposition]?: AgentDisposition[K] | undefined;
};

/** Normalize partial or out-of-range disposition values into `[0, 1]`. */
export function normalizeAgentDisposition(
  raw?: PartialAgentDisposition | null,
  base: AgentDisposition = DEFAULT_AGENT_DISPOSITION,
): AgentDisposition {
  return {
    initiative: clampUnit(raw?.initiative, clampUnit(base.initiative, 0.5)),
    curiosity: clampUnit(raw?.curiosity, clampUnit(base.curiosity, 0.5)),
    divergence: clampUnit(raw?.divergence, clampUnit(base.divergence, 0.5)),
    depth: clampUnit(raw?.depth, clampUnit(base.depth, 0.5)),
    partnering: clampUnit(raw?.partnering, clampUnit(base.partnering, 0.5)),
  };
}

const LOW_THRESHOLD = 0.35;
const HIGH_THRESHOLD = 0.65;

/**
 * Convert a 5-axis `AgentDisposition` into a compact prompt hint for Live
 * voice sessions. Returns `""` when all axes are in the balanced middle band.
 */
export function dispositionToPromptHint(d: PartialAgentDisposition | AgentDisposition): string {
  const norm = normalizeAgentDisposition(d);
  const clauses: string[] = [];

  if (norm.initiative < LOW_THRESHOLD) clauses.push("ask before starting canvas changes");
  else if (norm.initiative > HIGH_THRESHOLD) clauses.push("act at once on plausible intent");

  if (norm.curiosity < LOW_THRESHOLD) clauses.push("pick sensible defaults without asking");
  else if (norm.curiosity > HIGH_THRESHOLD) clauses.push("ask brief clarifying questions on gaps");

  if (norm.divergence < LOW_THRESHOLD) clauses.push("converge on one clear direction");
  else if (norm.divergence > HIGH_THRESHOLD) clauses.push("offer varied creative directions");

  if (norm.depth < LOW_THRESHOLD) clauses.push("keep spoken replies to 1 short sentence");
  else if (norm.depth > HIGH_THRESHOLD) clauses.push("walk through key reasoning clearly");

  if (norm.partnering < LOW_THRESHOLD) clauses.push("give direct, unvarnished critique without hedging");
  else if (norm.partnering > HIGH_THRESHOLD) clauses.push("keep tone warm and encouraging");

  if (clauses.length === 0) return "";
  return `[disposition] ${clauses.join("; ")}.`;
}

/* -------------------------------------------------------------------------- */
/* 4. "Follow me" voice intent detector                                       */
/* -------------------------------------------------------------------------- */

const FOLLOW_ME_PATTERNS: readonly RegExp[] = [
  /\bfollow\s+me\b/i,
  /\blook\s+at\s+this\b/i,
  /\bcome\s+look\b/i,
  /\blook\s+here\b/i,
  /\bcome\s+over\s+here\b/i,
  /\bcheck\s+this\s+out\b/i,
  /\bsee\s+what\s+i(?:'m|\s+am)\s+looking\s+at\b/i,
  /\blook\s+at\s+what\s+i(?:'m|\s+am)\s+looking\s+at\b/i,
  /\bjoin\s+my\s+view\b/i,
];

/**
 * Pure phrase detector for "follow me" viewport-handoff intent in spoken
 * transcripts ("follow me", "look at this", "come look", etc.).
 */
export function detectFollowMeIntent(transcript: string): boolean {
  if (typeof transcript !== "string") return false;
  const trimmed = transcript.trim();
  if (!trimmed) return false;
  return FOLLOW_ME_PATTERNS.some((pattern) => pattern.test(trimmed));
}

/* -------------------------------------------------------------------------- */
/* 5. Co-listening media control (MediaControlCommand)                        */
/* -------------------------------------------------------------------------- */

/** Allowed ephemeral media playback control verbs for co-listening. */
export const MEDIA_CONTROL_ACTIONS = [
  "play",
  "pause",
  "seek",
  "rate",
  "volume",
  "status",
  "find_by_transcript",
] as const;

/** Union of ephemeral co-listening media control actions. */
export type MediaControlAction = (typeof MEDIA_CONTROL_ACTIONS)[number];

/**
 * Ephemeral playback control command for video/audio canvas items.
 * Never written to the oplog.
 */
export interface MediaControlCommand {
  action: MediaControlAction;
  /** Target canvas item id (optional when `find_by_transcript` or active item). */
  itemId?: string;
  /** Target playback timestamp in seconds (for `seek`). */
  timeSec?: number;
  /** Playback rate multiplier (for `rate`, e.g. 0.5..2.0). */
  rate?: number;
  /** Volume level in `0..1` (for `volume`). */
  volume?: number;
  /** Spoken/transcript search query (for `find_by_transcript`). */
  query?: string;
}

/** Validate and normalize an untrusted object into a `MediaControlCommand`, or `null`. */
export function parseMediaControlCommand(raw: unknown): MediaControlCommand | null {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const r = raw as Record<string, unknown>;
  if (typeof r.action !== "string" || !(MEDIA_CONTROL_ACTIONS as readonly string[]).includes(r.action)) {
    return null;
  }
  const action = r.action as MediaControlAction;
  const cmd: MediaControlCommand = { action };

  if (typeof r.itemId === "string" && r.itemId.trim()) cmd.itemId = r.itemId.trim();
  if (typeof r.timeSec === "number" && Number.isFinite(r.timeSec)) cmd.timeSec = Math.max(0, r.timeSec);
  if (typeof r.rate === "number" && Number.isFinite(r.rate)) cmd.rate = Math.max(0.25, Math.min(4, r.rate));
  if (typeof r.volume === "number" && Number.isFinite(r.volume)) cmd.volume = Math.max(0, Math.min(1, r.volume));
  if (typeof r.query === "string" && r.query.trim()) cmd.query = r.query.trim();

  if (action === "seek" && cmd.timeSec === undefined) return null;
  if (action === "rate" && cmd.rate === undefined) return null;
  if (action === "volume" && cmd.volume === undefined) return null;
  if (action === "find_by_transcript" && !cmd.query) return null;

  return cmd;
}

/* -------------------------------------------------------------------------- */
/* Dynamic name addressing & throttled silent presence notes (OS1 ADR 0350)    */
/* -------------------------------------------------------------------------- */

const ADDRESS_STOPWORDS = new Set([
  "the", "and", "for", "you", "are", "hey", "hi", "can", "bot", "agent", "assistant",
]);

/** Minimum throttle interval (ms) between silent Live presence context notes (OS1 ADR 0350 B11). */
export const PRESENCE_NOTE_THROTTLE_MS = 2_000;

/**
 * Linear-time Unicode-aware dynamic name matcher for voice/chat addressing
 * (OS1 ADR 0350 B10, `bb8e0af1`): requires a `>= 3`-letter non-stopword name
 * and matches either a leading direct greeting (`"Hey <name>"`, `"<name>,"`)
 * or any word-boundary mention when `requireLeading` is `false`.
 */
export function matchesAgentNameAddress(
  utterance: string,
  agentName: string | null | undefined,
  opts: { requireLeading?: boolean } = {},
): boolean {
  const cleanName = (agentName ?? "").trim().replace(/^@+/, "");
  const lettersOnly = cleanName.replace(/[^\p{L}]/gu, "");
  if (lettersOnly.length < 3) return false;
  const lowerName = cleanName.toLowerCase();
  if (ADDRESS_STOPWORDS.has(lowerName)) return false;

  const text = utterance.trim().toLowerCase();
  if (!text) return false;

  const escaped = lowerName.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  if (opts.requireLeading) {
    const leading = new RegExp(`^(?:(?:hey|hi|hello|yo|ok|okay)\\s+)?@?${escaped}(?:$|[\\s,.:;!?])`, "u");
    return leading.test(text);
  }
  const anywhere = new RegExp(`(?:^|[^\\p{L}\\p{N}_])@?${escaped}(?:$|[^\\p{L}\\p{N}_])`, "u");
  return anywhere.test(text);
}

/** State snapshot tracked by {@link shouldEmitPresenceContextNote} (OS1 ADR 0350 B11). */
export interface PresenceNoteTrackerState {
  readonly lastSignature: string | null;
  readonly lastSentAt: number;
}

/**
 * Gate silent Live `context_update` presence notes so they send at most once
 * every {@link PRESENCE_NOTE_THROTTLE_MS} (`2 s`) and only on discrete state
 * changes, keeping presence out of `systemInstruction` (OS1 ADR 0350 B11).
 */
export function shouldEmitPresenceContextNote(
  state: PresenceNoteTrackerState,
  signature: string,
  now: number,
  throttleMs = PRESENCE_NOTE_THROTTLE_MS,
): { emit: boolean; next: PresenceNoteTrackerState } {
  const normalized = signature.trim();
  if (!normalized || normalized === state.lastSignature) {
    return { emit: false, next: state };
  }
  if (state.lastSentAt > 0 && now - state.lastSentAt < throttleMs) {
    return { emit: false, next: state };
  }
  return {
    emit: true,
    next: { lastSignature: normalized, lastSentAt: now },
  };
}

/* -------------------------------------------------------------------------- */
/* Live model capability flags & serialized send scheduler (Stitch editor/live) */
/* -------------------------------------------------------------------------- */

/** Wire capabilities that vary across Gemini Live model families (Stitch `editor/live/config.ts` + OS1 ADR 0356). */
export interface LiveModelCapabilities {
  readonly model: string;
  readonly supportsResponseScheduling: boolean;
  readonly usesAsyncReasoning: boolean;
  /**
   * False on `gemini-3.8-live`: empirically verified (`2026-12-05`, OS1 ADR 0356)
   * to ignore `realtimeInput.video` (`0/4`); images must be pulled via Path A
   * `functionResponse.parts[].inlineData`.
   */
  readonly includesAllVideoInTurn: boolean;
  readonly liveVisionTransport: "function_response" | "none";
  readonly reGreetOnResume: false;
}

/** Resolve Live wire capabilities from a model ID without ad-hoc string branching at call sites. */
export function resolveLiveModelCapabilities(modelId: string): LiveModelCapabilities {
  const lower = modelId.trim().toLowerCase();
  const is38 = lower.includes("3.8-live") || lower.includes("3.8") || lower.includes("live-3.8");
  const isExtendedThinking = lower.includes("extended-thinking") || lower.includes("thinking");
  return {
    model: modelId,
    supportsResponseScheduling: !isExtendedThinking,
    usesAsyncReasoning: isExtendedThinking,
    includesAllVideoInTurn: false,
    liveVisionTransport: is38 ? "function_response" : "none",
    reGreetOnResume: false,
  };
}

/** On `usesAsyncReasoning` models, `turnComplete` is not final while `interactionStatus === "IN_PROGRESS"`. */
export function isLiveTurnSettled(
  caps: Pick<LiveModelCapabilities, "usesAsyncReasoning">,
  turnComplete: boolean,
  interactionStatus?: "IN_PROGRESS" | "IDLE" | string | null,
): boolean {
  if (!turnComplete) return false;
  if (caps.usesAsyncReasoning && interactionStatus === "IN_PROGRESS") return false;
  return true;
}

/** Strip `scheduling` from a Live tool response when the active model rejects it. */
export function sanitizeLiveToolResponse<T extends { scheduling?: unknown }>(
  caps: Pick<LiveModelCapabilities, "supportsResponseScheduling">,
  response: T,
): T {
  if (caps.supportsResponseScheduling || response.scheduling === undefined) return response;
  const { scheduling: _omitted, ...rest } = response;
  return rest as T;
}

/** Non-realtime Live WebSocket payload lane, used to pace and debounce sends independently. */
export type LiveSendCategory =
  | "context_update"
  | "screen_image"
  | "annotation"
  | "periodic_capture"
  | "deferred_tool_response";

/** Per-category minimum interval (ms) between consecutive Live sends so noisy frames do not flood the socket. */
export const LIVE_SEND_DEBOUNCE_MS: Readonly<Record<LiveSendCategory, number>> = {
  annotation: 3000,
  periodic_capture: 1500,
  screen_image: 500,
  context_update: 0,
  deferred_tool_response: 0,
};

/** Default inter-send spacing (ms) across categories to prevent 1008 WebSocket disconnects on bursty frames. */
export const LIVE_SEND_GAP_MS = 150;

/**
 * Serializes non-realtime Live WebSocket data sends with per-category debouncing
 * and a 150ms inter-send gap to prevent 1008 disconnects (Stitch `LiveSendScheduler.ts`).
 */
export class LiveSendScheduler {
  private readonly queue: Array<{ category: LiveSendCategory; execute: () => void }> = [];
  private readonly lastSend = new Map<LiveSendCategory, number>();
  private lastAnySendAt = -Infinity;
  private readonly now: () => number;
  private readonly gapMs: number;
  private readonly wait: (ms: number) => Promise<void>;
  private processing = false;
  private disposed = false;

  constructor(opts: { now?: () => number; gapMs?: number; wait?: (ms: number) => Promise<void> } = {}) {
    this.now = opts.now ?? (() => Date.now());
    this.gapMs = opts.gapMs ?? LIVE_SEND_GAP_MS;
    this.wait = opts.wait ?? ((ms) => new Promise((r) => setTimeout(r, ms)));
  }

  enqueue(category: LiveSendCategory, execute: () => void): boolean {
    if (this.disposed) return false;
    const debounceMs = LIVE_SEND_DEBOUNCE_MS[category] ?? 0;
    const prev = this.lastSend.get(category) ?? -Infinity;
    if (debounceMs > 0 && this.now() - prev < debounceMs) return false;
    this.queue.push({ category, execute });
    void this.drain();
    return true;
  }

  dispose(): void {
    this.disposed = true;
    this.queue.length = 0;
  }

  private async drain(): Promise<void> {
    if (this.processing || this.disposed) return;
    this.processing = true;
    while (this.queue.length > 0 && !this.disposed) {
      const waitMs = this.gapMs - (this.now() - this.lastAnySendAt);
      if (waitMs > 0) await this.wait(waitMs);
      if (this.disposed) break;
      const next = this.queue.shift();
      if (!next) break;
      try {
        next.execute();
        const ts = this.now();
        this.lastSend.set(next.category, ts);
        this.lastAnySendAt = ts;
      } catch {
        // Non-fatal: keep draining remaining sends.
      }
    }
    this.processing = false;
  }
}

/* -------------------------------------------------------------------------- */
/* 8. Unified LiveNoteMode, rhetorical guards & listenFidelity (OS1 ADR 0354) */
/* -------------------------------------------------------------------------- */

/**
 * Ephemeral live note-taking mode (OS1 ADR 0354 D5).
 *
 * Kept strictly in client/presence state — NEVER persisted as a `scribe`
 * property on canvas items so finalized notes remain shareable documents
 * without false `[thinking note]` graph tags.
 */
export type LiveNoteMode = "off" | "node_dictation" | "listen" | "write_together";

/** Turn-scoped grants that temporarily lift silence during `listen` or `node_dictation`. */
export type LiveNoteGrantKind = "address" | "trigger_ack" | "quiet_check_in";

/** Pure state for a unified LiveNoteMode session. */
export interface LiveNoteSessionState {
  readonly mode: LiveNoteMode;
  readonly targetItemId: string | null;
  readonly addressGrant: boolean;
  readonly triggerAckGrant: boolean;
  readonly quietCheckInGrant: boolean;
  /** True once the one-shot 30s silence check-in has fired for the current listen run. */
  readonly quietCheckInUsed: boolean;
}

/** Create an initial idle `LiveNoteSessionState`. */
export function createLiveNoteState(): LiveNoteSessionState {
  return {
    mode: "off",
    targetItemId: null,
    addressGrant: false,
    triggerAckGrant: false,
    quietCheckInGrant: false,
    quietCheckInUsed: false,
  };
}

/** Transition `LiveNoteMode`, resetting per-run grants when leaving or switching modes. */
export function setLiveNoteMode(
  state: LiveNoteSessionState,
  mode: LiveNoteMode,
  targetItemId?: string | null,
): LiveNoteSessionState {
  if (mode === "off") {
    return createLiveNoteState();
  }
  const nextTarget = targetItemId !== undefined ? targetItemId : state.targetItemId;
  const switched = state.mode !== mode || state.targetItemId !== nextTarget;
  return {
    mode,
    targetItemId: nextTarget,
    addressGrant: switched ? false : state.addressGrant,
    triggerAckGrant: switched ? false : state.triggerAckGrant,
    quietCheckInGrant: switched ? false : state.quietCheckInGrant,
    quietCheckInUsed: switched ? false : state.quietCheckInUsed,
  };
}

/** Open a turn-scoped grant (for example, direct agent address or one-shot quiet check-in). */
export function openLiveNoteGrant(
  state: LiveNoteSessionState,
  kind: LiveNoteGrantKind,
): LiveNoteSessionState {
  if (kind === "address") return { ...state, addressGrant: true };
  if (kind === "trigger_ack") return { ...state, triggerAckGrant: true };
  if (state.quietCheckInUsed) return state;
  return { ...state, quietCheckInGrant: true, quietCheckInUsed: true };
}

/** Close a specific grant or all active turn-scoped grants on turn completion. */
export function closeLiveNoteGrant(
  state: LiveNoteSessionState,
  kind?: LiveNoteGrantKind,
): LiveNoteSessionState {
  if (!kind) {
    return {
      ...state,
      addressGrant: false,
      triggerAckGrant: false,
      quietCheckInGrant: false,
    };
  }
  if (kind === "address") return { ...state, addressGrant: false };
  if (kind === "trigger_ack") return { ...state, triggerAckGrant: false };
  return { ...state, quietCheckInGrant: false };
}

/** True when any turn-scoped speaking grant is currently open (OS1 ADR 0354 D8). */
export function hasOpenLiveNoteGrant(state: LiveNoteSessionState): boolean {
  return state.addressGrant || state.triggerAckGrant || state.quietCheckInGrant;
}

/**
 * Single unified silence predicate across all voice gates (audio output,
 * watchdog, tool dispatch, and transcript emission — OS1 ADR 0354 D8).
 */
export function isLiveNoteSilenced(state: LiveNoteSessionState): boolean {
  return (state.mode === "listen" || state.mode === "node_dictation") && !hasOpenLiveNoteGrant(state);
}

const RHETORICAL_PATTERNS: readonly RegExp[] = [
  /\b(?:you know|right|isn't it|aren't they|doesn't it|wouldn't it|don't you think|make sense)\s*\?\s*$/i,
  /^(?:why|how)\s+(?:on earth|the heck|the hell|would anyone|could anyone)\b/i,
  /\b(?:what was i saying|where was i|what am i thinking|who knows)\s*\??\s*$/i,
  /^(?:i wonder|i'm wondering)\b/i,
];

/**
 * Pure rhetorical-question guard (OS1 ADR 0354 D8): returns true when a
 * question spoken while thinking out loud is self-directed rather than asking
 * the agent to break silence.
 */
export function isRhetoricalQuestion(utterance: string): boolean {
  const trimmed = utterance.trim();
  if (!trimmed) return false;
  return RHETORICAL_PATTERNS.some((re) => re.test(trimmed));
}

const LISTEN_STOP_RE =
  /^(?:(?:ok(?:ay)?|alright|great|thanks|thank you)[,\s]+)?(?:stop\s+(?:listening|taking\s+notes|scribing|dictating)|that'?s\s+(?:it|all)(?:\s+for\s+now)?|we'?re\s+done|i'?m\s+done|done\s+(?:listening|taking\s+notes|dictating))(?:\s*[.!?])?$/i;

/** True when an utterance explicitly ends a `listen` or `node_dictation` run. */
export function isListenStopCue(utterance: string): boolean {
  return LISTEN_STOP_RE.test(utterance.trim());
}

const WRITE_TOGETHER_NEGATION_RE =
  /\b(?:don'?t|do\s+not|not\s+yet|hold\s+off|wait|never\s+mind|skip\s+that|don'?t\s+write|don'?t\s+add|don'?t\s+put)\b/i;

const WRITE_TOGETHER_COMMIT_RE =
  /\b(?:write\s+(?:that|it|this)\s+down|put\s+(?:that|it|this)\s+(?:down|in(?:\s+the\s+notes?)?)|add\s+(?:that|it|this)(?:\s+to\s+the\s+(?:doc|note|notes|list))?|capture\s+(?:that|this)|save\s+(?:that|this)\s+(?:in|to)\s+the\s+(?:doc|note|notes)|let'?s\s+(?:write|add|put|capture)\s+(?:that|it|this)|want\s+to\s+(?:put|write|add)\s+(?:that|it|this)\s+(?:down|in)?)\b/i;

/**
 * Whole-turn commit gate for `write_together` mode (OS1 ADR 0354 D11, `1f7e1e92`):
 * accepts explicit and polite commit questions ("Want to put that down?") while
 * rejecting negated phrasing ("don't write that down yet").
 */
export function isWriteTogetherCommitCue(utterance: string): boolean {
  const trimmed = utterance.trim();
  if (!trimmed) return false;
  if (WRITE_TOGETHER_NEGATION_RE.test(trimmed)) return false;
  return WRITE_TOGETHER_COMMIT_RE.test(trimmed);
}

const NUMBER_TOKEN_RE = /(?:\$|€|£)?\b\d+(?:[.,:/-]\d+)*(?:%|k|m|b|ms|s|px|kb|mb|gb)?\b/gi;
const NEGATION_TOKEN_RE = /\b(?:not|no|never|none|don't|won't|can't|without)\b/gi;

/** Result of checking distilled bullets against the raw spoken transcript. */
export interface ListenFidelityResult {
  readonly ok: boolean;
  readonly missingNumbers: readonly string[];
  readonly negationPolarityChanged: boolean;
}

function normalizeToken(raw: string): string {
  return raw.toLowerCase().replace(/,/g, "");
}

/**
 * Faithfulness validator for distilled Listen-mode notes (OS1 ADR 0354 D7):
 * verifies that numeric tokens (digits, amounts, dates) and negation polarity
 * (`not`, `no`, `never`, `none`, `don't`, `won't`, `can't`, `without`) are not
 * silently dropped or flipped during distillation.
 */
export function validateListenFidelity(source: string, distilled: string): ListenFidelityResult {
  const srcNums = new Set((source.match(NUMBER_TOKEN_RE) ?? []).map(normalizeToken));
  const dstNums = new Set((distilled.match(NUMBER_TOKEN_RE) ?? []).map(normalizeToken));
  const missingNumbers = [...srcNums].filter((n) => !dstNums.has(n));

  const srcNegs = (source.match(NEGATION_TOKEN_RE) ?? []).length;
  const dstNegs = (distilled.match(NEGATION_TOKEN_RE) ?? []).length;
  // Flag polarity inversion when the source negated something and the distilled
  // text dropped all negation, or vice versa when the source had zero negation.
  const negationPolarityChanged = (srcNegs > 0 && dstNegs === 0) || (srcNegs === 0 && dstNegs > 0);

  return {
    ok: missingNumbers.length === 0 && !negationPolarityChanged,
    missingNumbers,
    negationPolarityChanged,
  };
}

/**
 * Zero-word-loss raw bullet fallback when distillation times out, fails, or
 * fails `validateListenFidelity` (OS1 ADR 0354 D7).
 */
export function fallbackRawBullets(transcript: string): string {
  const cleaned = transcript.replace(/\s+/g, " ").trim();
  if (!cleaned) return "";
  const sentences = cleaned
    .split(/(?<=[.!?])\s+/)
    .map((s) => s.trim())
    .filter(Boolean);
  return sentences.map((s) => `- ${s}`).join("\n");
}

/* -------------------------------------------------------------------------- */
/* Truthful 5-outcome delegation settlement (OS1 ADR 0355, `9bf32987`)        */
/* -------------------------------------------------------------------------- */

/** Strict 5-outcome terminal settlement for delegated agent tasks (OS1 ADR 0355). */
export type DelegationOutcome =
  | "landed"
  | "landed_with_errors"
  | "landed_no_changes"
  | "blocked"
  | "failed";

/** Measured canvas and step inputs used to settle a delegated run honestly. */
interface DelegationSettlementInput {
  readonly landedCount: number;
  readonly removedCount?: number;
  readonly failedSteps?: number;
  readonly blockedSteps?: number;
  readonly terminalError?: string | null;
}

/**
 * Classify a delegated run into one of 5 truthful terminal outcomes so voice
 * and status cards never claim `"ready on the canvas"` after failed, blocked,
 * or zero-delta runs (OS1 ADR 0355 `9bf32987`).
 */
export function classifyDelegationOutcome(input: DelegationSettlementInput): DelegationOutcome {
  const landed = Math.max(0, input.landedCount);
  const removed = Math.max(0, input.removedCount ?? 0);
  const failed = Math.max(0, input.failedSteps ?? 0);
  const blocked = Math.max(0, input.blockedSteps ?? 0);
  const hasCanvasDelta = landed > 0 || removed > 0;

  if (blocked > 0 && !hasCanvasDelta) return "blocked";
  if ((input.terminalError || failed > 0) && !hasCanvasDelta) return "failed";
  if (hasCanvasDelta && (failed > 0 || blocked > 0 || Boolean(input.terminalError))) {
    return "landed_with_errors";
  }
  if (hasCanvasDelta) return "landed";
  return "landed_no_changes";
}

/** Build a compact, honest summary line for a settled delegation outcome. */
export function formatDelegationOutcomeNote(
  outcome: DelegationOutcome,
  counts: { landed?: number; removed?: number; failed?: number; blocked?: number } = {},
): string {
  const landed = counts.landed ?? 0;
  const removed = counts.removed ?? 0;
  const failed = counts.failed ?? 0;
  const blocked = counts.blocked ?? 0;
  switch (outcome) {
    case "landed":
      return `Landed on canvas (${landed} updated${removed > 0 ? `, ${removed} removed` : ""}).`;
    case "landed_with_errors":
      return `Partially landed (${landed} updated, ${failed + blocked} step${failed + blocked === 1 ? "" : "s"} failed or blocked).`;
    case "landed_no_changes":
      return "Finished with no canvas changes.";
    case "blocked":
      return `Blocked awaiting approval (${blocked || 1} step${blocked === 1 || blocked === 0 ? "" : "s"}).`;
    case "failed":
      return `Failed before landing canvas changes (${failed || 1} error${failed === 1 || failed === 0 ? "" : "s"}).`;
  }
}

/* -------------------------------------------------------------------------- */
/* Voice turn-taking guardrails (OS1 Phase 6 Wave C, `ac989337` / `1104b433`)  */
/* -------------------------------------------------------------------------- */

/** Post-tool quiet re-arm window so read calls (`inspect_canvas`, `status`) always speak findings (ADR 0355). */
export const POST_TOOL_QUIET_MS = 3_500;

const PASSIVE_BACKCHANNEL_PHRASE =
  "(?:ok(?:ay)?|uh[- ]huh|mm[- ]hmm|mhm|got it|right|yeah|yep|yes|sure|cool|alright|all right|sounds good|thank you|thanks|nice|great|hmm|fine|fair enough)";

const PASSIVE_BACKCHANNEL_RE = new RegExp(
  `^${PASSIVE_BACKCHANNEL_PHRASE}(?:[.!,\\s]+${PASSIVE_BACKCHANNEL_PHRASE})*[.!\\s]*$`,
  "i",
);

/**
 * True when an utterance is a bare passive listener backchannel ("Okay.",
 * "Uh-huh.", "Got it.") with no question mark or task request (OS1 `ac989337`).
 */
export function isBarePassiveBackchannel(text: string): boolean {
  const trimmed = text.trim();
  if (!trimmed || trimmed.includes("?")) return false;
  return PASSIVE_BACKCHANNEL_RE.test(trimmed);
}

/** Trailing prepositions marking an incomplete mid-clause voice fragment (OS1 `ac989337`). */
const TRAILING_PREPOSITIONS: ReadonlySet<string> = new Set([
  "to", "for", "with", "about", "on", "in", "at", "of", "from", "into",
]);

function voiceWordTokens(s: string): string[] {
  return String(s ?? "")
    .toLowerCase()
    .replace(/[^a-z0-9'\s-]/g, " ")
    .split(/\s+/)
    .filter(Boolean);
}

/**
 * Skip preflight `/api/decide` calls on short fragments (< 4 words) or
 * dangling prepositions when Listen/Write-Together is off (OS1 `ac989337`).
 */
export function shouldSkipPreflightDecide(text: string): boolean {
  const trimmed = text.trim();
  if (!trimmed) return true;
  const tokens = voiceWordTokens(trimmed);
  if (tokens.length < 4) return true;
  const last = tokens[tokens.length - 1];
  return Boolean(last && TRAILING_PREPOSITIONS.has(last));
}

/** Window after a vague delegated run in which follow-up speech coalesces into steer (OS1 `ac989337` / `1104b433`). */
export const DELEGATED_FOLLOWUP_STEER_WINDOW_MS = 2_000;

const EXPLICIT_PARALLEL_TASK_RE = /\b(?:in parallel|parallel task|separate task|new task|different task)\b/i;

/** True when a delegated brief is short or underspecified enough that rapid follow-up should steer it. */
export function isVagueDelegatedBrief(text: string): boolean {
  const tokens = voiceWordTokens(text);
  if (tokens.length <= 6) return true;
  const trimmed = text.trim();
  if (TRAILING_PREPOSITIONS.has(tokens[tokens.length - 1] ?? "")) return true;
  return /\b(?:it|this|that|something|stuff|things?)\s*[.!]?$/i.test(trimmed) && tokens.length <= 10;
}

/**
 * True when a rapid follow-up after a vague delegated run should coalesce into
 * `steer` instead of spawning an orphan task (OS1 `1104b433` P1-1: never
 * swallows unrelated follow-ups after detailed briefs).
 */
export function shouldCoalesceDelegatedFollowup(opts: {
  prevCreatedAt: number;
  prevBrief: string;
  nextBrief: string;
  userText?: string;
  nowMs: number;
  parallel?: boolean;
}): boolean {
  if (opts.parallel) return false;
  if (opts.prevCreatedAt <= 0) return false;
  const elapsed = opts.nowMs - opts.prevCreatedAt;
  if (elapsed < 0 || elapsed >= DELEGATED_FOLLOWUP_STEER_WINDOW_MS) return false;
  if (
    EXPLICIT_PARALLEL_TASK_RE.test(opts.nextBrief) ||
    (opts.userText && EXPLICIT_PARALLEL_TASK_RE.test(opts.userText))
  ) {
    return false;
  }
  return isVagueDelegatedBrief(opts.prevBrief);
}

/* -------------------------------------------------------------------------- */
/* Unified 3-layer perception slot selection (OS1 ADR 0356, `e868d419`)       */
/* -------------------------------------------------------------------------- */

/** Maximum visual inputs attached to a single model turn (OS1 ADR 0356). */
export const VISUAL_INPUT_LIMIT = 4;

/** Source category for visual inputs attached to a turn. */
export type VisualInputSource = "screen" | "selection" | "marks" | "canvas_sight" | "viewport";

const VISUAL_INPUT_PRIORITY: Readonly<Record<VisualInputSource, number>> = {
  screen: 0,
  selection: 1,
  marks: 2,
  canvas_sight: 3,
  viewport: 4,
};

/**
 * Filter and prioritize visual inputs for a model turn (OS1 ADR 0356):
 * - Fail-closed on shared canvases: excludes `canvas_sight` and `screen`.
 * - Prioritizes active `screen` share ahead of `canvas_sight` / `viewport`
 *   within the `VISUAL_INPUT_LIMIT` (`4`) cap.
 */
export function selectVisualInputsForTurn<T extends { readonly source: VisualInputSource }>(
  inputs: readonly T[],
  opts: { sharedCanvas?: boolean; limit?: number } = {},
): T[] {
  const limit = Math.max(0, opts.limit ?? VISUAL_INPUT_LIMIT);
  if (limit === 0 || inputs.length === 0) return [];
  const allowed = opts.sharedCanvas
    ? inputs.filter((item) => item.source !== "canvas_sight" && item.source !== "screen")
    : [...inputs];
  return allowed
    .map((item, index) => ({ item, index, prio: VISUAL_INPUT_PRIORITY[item.source] ?? 99 }))
    .sort((a, b) => a.prio - b.prio || a.index - b.index)
    .slice(0, limit)
    .map((entry) => entry.item);
}

/* -------------------------------------------------------------------------- */
/* UI Rules R3/R4: Top-bar Bell peek & voice parity guard (OS1 ADR 0362)      */
/* -------------------------------------------------------------------------- */

/** Default peek duration below the top-bar NotificationBell before tucking (OS1 ADR 0362 N3). */
export const NOTIFICATION_PEEK_MS = 5_000;

/** All 15 voice-reachable UI/Bell control actions (OS1 ADR 0362 R4). */
export const VOICE_CONTROL_ACTIONS = [
  "live_listen_start",
  "live_listen_stop",
  "live_write_together_start",
  "live_write_together_commit",
  "live_go_to_note",
  "live_done",
  "vision_resume_share",
  "vision_enable_canvas_sight",
  "auth_reconnect",
  "auth_continue",
  "voice_undo",
  "persona_confirm_yes",
  "persona_confirm_no",
  "bell_dismiss",
  "bell_act",
] as const;

/** One of the allowed voice control actions defined in `VOICE_CONTROL_ACTIONS`. */
export type VoiceControlAction = (typeof VOICE_CONTROL_ACTIONS)[number];

/** True when `action` is one of the 15 ADR 0362 R4 voice control actions. */
export function isVoiceControlAction(action: unknown): action is VoiceControlAction {
  return typeof action === "string" && (VOICE_CONTROL_ACTIONS as readonly string[]).includes(action);
}

const CLICK_ONLY_APPROVAL_RE = /^(?:permission|careful-draft|draft-approval)(?:[:_-]|$)/i;

/**
 * Safety approvals (permissions, Careful Mode drafts, and `draft-approval:`
 * Bell items) stay strictly click-only and may never be triggered by voice
 * (OS1 ADR 0362 R4 / ADR 0348 D11).
 */
export function isClickOnlyBellAction(idOrKind: string | null | undefined): boolean {
  if (!idOrKind) return false;
  return CLICK_ONLY_APPROVAL_RE.test(idOrKind.trim());
}

/**
 * Decide whether a Bell notification action may be invoked by voice during Live
 * (OS1 ADR 0362 R4): safety approvals always return `click_only`; other Bell
 * actions must explicitly opt in with `voiceSafe: true`.
 */
export function evaluateVoiceBellAction(item: {
  readonly id: string;
  readonly kind?: string;
  readonly voiceSafe?: boolean;
}): { readonly allowed: true } | { readonly allowed: false; readonly reason: "click_only" | "not_voice_safe" } {
  if (isClickOnlyBellAction(item.id) || isClickOnlyBellAction(item.kind)) {
    return { allowed: false, reason: "click_only" };
  }
  if (!item.voiceSafe) {
    return { allowed: false, reason: "not_voice_safe" };
  }
  return { allowed: true };
}

/* -------------------------------------------------------------------------- */
/* Live Voice recall resilience & Private Whisper Mode (ADRs 0377 & 0378)     */
/* -------------------------------------------------------------------------- */

/**
 * HTTP status codes from memory recall endpoints that are **non-fatal** for an
 * active Live Voice call (OS1 ADR 0377 Phase 0 `cb6dec13`): a declined scope or
 * empty personal profile must return a graceful tool response rather than
 * calling `stop()` and disconnecting Live mid-sentence.
 */
export function isNonFatalVoiceRecallStatus(status: number): boolean {
  return status === 400 || status === 403 || status === 404;
}

/** Private Whisper Mode policy when persistent Live Voice crosses onto a shared canvas (OS1 ADR 0378 D6B). */
interface WhisperModeState {
  readonly keepConnected: boolean;
  readonly whisperMode: boolean;
  readonly broadcastToCollaborators: boolean;
  readonly writeCanvasReceipts: boolean;
}

/**
 * Evaluate ADR 0378 D6B Private Whisper Mode: entering a shared canvas while
 * Live Voice is active keeps the owner's Live call connected in private whisper
 * mode without broadcasting speech or leaking private receipts into the shared
 * canvas.
 */
export function evaluateWhisperMode(opts: {
  readonly liveActive: boolean;
  readonly isSharedCanvas: boolean;
}): WhisperModeState {
  if (!opts.liveActive) {
    return {
      keepConnected: false,
      whisperMode: false,
      broadcastToCollaborators: false,
      writeCanvasReceipts: false,
    };
  }
  if (opts.isSharedCanvas) {
    return {
      keepConnected: true,
      whisperMode: true,
      broadcastToCollaborators: false,
      writeCanvasReceipts: false,
    };
  }
  return {
    keepConnected: true,
    whisperMode: false,
    broadcastToCollaborators: false,
    writeCanvasReceipts: true,
  };
}

/**
 * Guard BOTH `bell_act` and `bell_dismiss` voice controls (OS1 WKL-06):
 * permission, Careful Mode draft, and approval Bell cards may never be acted on
 * OR dismissed/suppressed by voice. Non-approval cards may be dismissed by voice
 * while actions still require explicit `voiceSafe: true`.
 */
export function evaluateVoiceBellControl(
  action: "bell_act" | "bell_dismiss",
  item: {
    readonly id: string;
    readonly kind?: string;
    readonly voiceSafe?: boolean;
  },
): { readonly allowed: true } | { readonly allowed: false; readonly reason: "click_only" | "not_voice_safe" } {
  if (isClickOnlyBellAction(item.id) || isClickOnlyBellAction(item.kind)) {
    return { allowed: false, reason: "click_only" };
  }
  if (action === "bell_dismiss") {
    return { allowed: true };
  }
  return evaluateVoiceBellAction(item);
}

const PEEK_URGENT_KINDS = new Set([
  "needs-you",
  "attention",
  "agent_question",
  "error",
  "auth",
]);

/**
 * Decide whether a Bell notification should peek below the Bell for ~5 s
 * before tucking into the list (`needs-you` / `attention` / `error` / `auth`),
 * vs incrementing the unread badge silently (`task-complete` / `info`; ADR 0362 N3).
 */
export function shouldPeekNotification(item: {
  readonly kind?: string;
  readonly category?: string;
  readonly peek?: boolean;
}): boolean {
  if (item.peek === false) return false;
  if (item.peek === true) return true;
  if (item.category && PEEK_URGENT_KINDS.has(item.category)) return true;
  if (item.kind && PEEK_URGENT_KINDS.has(item.kind)) return true;
  return false;
}
