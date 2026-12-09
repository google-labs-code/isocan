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

export type LiveSendCategory =
  | "context_update"
  | "screen_image"
  | "annotation"
  | "periodic_capture"
  | "deferred_tool_response";

export const LIVE_SEND_DEBOUNCE_MS: Readonly<Record<LiveSendCategory, number>> = {
  annotation: 3000,
  periodic_capture: 1500,
  screen_image: 500,
  context_update: 0,
  deferred_tool_response: 0,
};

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
/* Option/Alt Walkie-Talkie state machine & dwell pointing (OS1 ADR 0359 S2)  */
/* -------------------------------------------------------------------------- */

/** Hold delay (ms) before Option/Alt enters push-to-talk `held` (ADR 0359 D4). */
export const HOLD_OPEN_MS = 200;
/** Hover dwell (ms) before a hovered item is appended to pointed turn scope. */
export const DWELL_MS = 400;
/** Pointer movement (px) that cancels an armed talk-key press (lets Option+drag through). */
export const DRAG_CANCEL_PX = 4;
/** Grace window (ms) held after releasing Live push-to-talk before re-muting. */
export const LIVE_RELEASE_TAIL_MS = 250;
/** Press-and-hold delay (ms) for avatar/mic buttons (longer than a normal click). */
export const SOURCE_HOLD_MS = 350;

/** Fixed mode captured at press start: one-shot typed dictation when Live is off, or push-to-talk grant in Live. */
export type TalkMode = "dictation" | "live";
/** Finite state-machine phases for Option/Alt walkie-talkie and mic/avatar press-and-hold. */
export type TalkPhase = "idle" | "armed" | "held" | "latched" | "sending" | "cancelled";
/** Input trigger that started the active walkie-talkie press so keyboard and pointer presses stay isolated. */
export type TalkSource = "key" | "avatar" | "mic";

/** Pure state snapshot consumed and returned by {@link reduceTalkKey}. */
export interface TalkKeyState {
  readonly phase: TalkPhase;
  readonly mode: TalkMode | null;
  readonly source: TalkSource | null;
  readonly pressedAt: number | null;
  readonly secondTapDown: boolean;
  /** Pointerdown, wheel, other key, or repeat occurred during this Alt press. */
  readonly dirty: boolean;
}

/** Input event stream fed into {@link reduceTalkKey} (keyboard, pointer, drag, focus, and timer ticks). */
export type TalkKeyEvent =
  | {
      readonly type: "altDown";
      readonly now: number;
      readonly mode: TalkMode;
      readonly editable: boolean;
      readonly modalOpen: boolean;
      readonly otherModifiers: boolean;
      readonly repeat: boolean;
    }
  | { readonly type: "altUp"; readonly now: number }
  | { readonly type: "holdElapsed"; readonly now: number }
  | { readonly type: "otherKey"; readonly key: string }
  | { readonly type: "enter"; readonly editable: boolean }
  | { readonly type: "escape" }
  | { readonly type: "dragStart"; readonly penDrawing: boolean }
  | { readonly type: "blur"; readonly iframeFocused: boolean }
  | { readonly type: "visibilityHidden" }
  | { readonly type: "pointerDown" }
  | { readonly type: "wheel" }
  | { readonly type: "externalStop" }
  | { readonly type: "sourceDown"; readonly source: "avatar" | "mic"; readonly now: number; readonly mode: TalkMode }
  | { readonly type: "sourceHoldElapsed"; readonly now: number }
  | { readonly type: "sourceUp"; readonly now: number }
  | { readonly type: "sourceDrag" }
  | { readonly type: "sendSettled" }
  | { readonly type: "micError" }
  | { readonly type: "reset" };

/** Declarative side effect emitted by {@link reduceTalkKey} for the web/Live host hook to execute. */
export type TalkKeyEffect =
  | { readonly type: "startHoldTimer"; readonly ms: number }
  | { readonly type: "clearHoldTimer" }
  | { readonly type: "openMic"; readonly kind: "hold" | "latched" }
  | { readonly type: "stopMicAndSend" }
  | { readonly type: "cancelMic" }
  | { readonly type: "beginLiveTalk" }
  | { readonly type: "endLiveTalk"; readonly discard: boolean }
  | { readonly type: "toggleLiveMute" }
  | { readonly type: "preventAltKeyup" }
  | { readonly type: "captureTarget" }
  | { readonly type: "clearTurn" }
  | { readonly type: "notice"; readonly reason: "externalStop" };

/** Transition tuple pairing the next {@link TalkKeyState} with ordered host effects. */
export interface TalkKeyResult {
  readonly state: TalkKeyState;
  readonly effects: readonly TalkKeyEffect[];
}

/** Construct a fresh idle {@link TalkKeyState} with no active press or dirty flag. */
export function initialTalkKeyState(): TalkKeyState {
  return {
    phase: "idle",
    mode: null,
    source: null,
    pressedAt: null,
    secondTapDown: false,
    dirty: false,
  };
}

/** True when a keyboard event targets the Option/Alt talk key (replaces hold-Space; ADR 0359 D4). */
export function isTalkKeyEvent(e: { readonly key: string }): boolean {
  return e.key === "Alt";
}

/** True when Meta, Ctrl, or Shift is also held alongside Option/Alt. */
export function hasOtherModifiers(e: {
  readonly metaKey?: boolean;
  readonly ctrlKey?: boolean;
  readonly shiftKey?: boolean;
}): boolean {
  return Boolean(e.metaKey || e.ctrlKey || e.shiftKey);
}

function isPressSource(source: TalkSource | null): boolean {
  return source === "avatar" || source === "mic";
}

function holdStartEffects(mode: TalkMode | null): TalkKeyEffect[] {
  return mode === "live" ? [{ type: "beginLiveTalk" }] : [{ type: "openMic", kind: "hold" }];
}

function cancelActiveTalkEffects(mode: TalkMode | null): TalkKeyEffect[] {
  return mode === "live"
    ? [{ type: "endLiveTalk", discard: true }, { type: "clearTurn" }]
    : [{ type: "cancelMic" }, { type: "clearTurn" }];
}

/** Pure reducer for Option/Alt walkie-talkie and mic/avatar press-and-hold (OS1 ADR 0359 D3–D6, D13). */
export function reduceTalkKey(state: TalkKeyState, event: TalkKeyEvent): TalkKeyResult {
  if (event.type === "reset") {
    const effects: TalkKeyEffect[] = [{ type: "clearHoldTimer" }];
    if (state.mode === "dictation" && (state.phase === "held" || state.phase === "latched")) {
      effects.push({ type: "cancelMic" });
    } else if (state.mode === "live" && state.phase === "held") {
      effects.push({ type: "endLiveTalk", discard: true });
    }
    effects.push({ type: "clearTurn" });
    return { state: initialTalkKeyState(), effects };
  }
  if (event.type === "micError") {
    return { state: initialTalkKeyState(), effects: [{ type: "clearHoldTimer" }, { type: "clearTurn" }] };
  }
  if (event.type === "externalStop") {
    if (state.phase === "armed") {
      return { state: initialTalkKeyState(), effects: [{ type: "clearHoldTimer" }, { type: "clearTurn" }] };
    }
    if (state.mode === "live" && state.phase === "held") {
      return { state: initialTalkKeyState(), effects: [{ type: "endLiveTalk", discard: true }, { type: "clearTurn" }] };
    }
    if (state.mode === "dictation" && (state.phase === "held" || state.phase === "latched")) {
      return { state: initialTalkKeyState(), effects: [{ type: "clearTurn" }, { type: "notice", reason: "externalStop" }] };
    }
    return { state, effects: [] };
  }
  const keyEvt = event.type === "altDown" || event.type === "altUp" || event.type === "holdElapsed";
  const srcEvt =
    event.type === "sourceDown" ||
    event.type === "sourceHoldElapsed" ||
    event.type === "sourceUp" ||
    event.type === "sourceDrag";
  if (isPressSource(state.source) && keyEvt) return { state, effects: [] };
  if (state.source === "key" && srcEvt) return { state, effects: [] };

  switch (state.phase) {
    case "idle": {
      if (event.type === "altDown") {
        if (event.repeat || event.editable || event.modalOpen || event.otherModifiers) {
          return { state, effects: [] };
        }
        return {
          state: { phase: "armed", mode: event.mode, source: "key", pressedAt: event.now, secondTapDown: false, dirty: false },
          effects: [{ type: "captureTarget" }, { type: "startHoldTimer", ms: HOLD_OPEN_MS }],
        };
      }
      if (event.type === "sourceDown") {
        return {
          state: { phase: "armed", mode: event.mode, source: event.source, pressedAt: event.now, secondTapDown: false, dirty: false },
          effects: [{ type: "captureTarget" }, { type: "startHoldTimer", ms: SOURCE_HOLD_MS }],
        };
      }
      return { state, effects: [] };
    }
    case "armed": {
      if ((event.type === "holdElapsed" || event.type === "sourceHoldElapsed") && state.dirty) {
        return { state, effects: [] };
      }
      if (event.type === "holdElapsed" && state.source === "key") {
        return { state: { ...state, phase: "held" }, effects: holdStartEffects(state.mode) };
      }
      if (event.type === "sourceHoldElapsed" && isPressSource(state.source)) {
        return { state: { ...state, phase: "held" }, effects: holdStartEffects(state.mode) };
      }
      if (
        state.source === "key" &&
        (event.type === "pointerDown" || event.type === "wheel" || (event.type === "altDown" && event.repeat))
      ) {
        return state.dirty ? { state, effects: [] } : { state: { ...state, dirty: true }, effects: [] };
      }
      if (event.type === "altUp" && state.source === "key") {
        if (state.dirty) {
          return { state: initialTalkKeyState(), effects: [{ type: "clearHoldTimer" }, { type: "clearTurn" }] };
        }
        if (state.mode === "dictation") {
          return {
            state: { ...state, phase: "latched", secondTapDown: false, dirty: false },
            effects: [{ type: "clearHoldTimer" }, { type: "openMic", kind: "latched" }, { type: "preventAltKeyup" }],
          };
        }
        return {
          state: initialTalkKeyState(),
          effects: [{ type: "clearHoldTimer" }, { type: "toggleLiveMute" }, { type: "preventAltKeyup" }, { type: "clearTurn" }],
        };
      }
      if (
        ((event.type === "sourceUp" || event.type === "sourceDrag") && isPressSource(state.source)) ||
        event.type === "otherKey" ||
        event.type === "dragStart" ||
        event.type === "blur" ||
        event.type === "visibilityHidden"
      ) {
        return { state: initialTalkKeyState(), effects: [{ type: "clearHoldTimer" }, { type: "clearTurn" }] };
      }
      return { state, effects: [] };
    }
    case "held": {
      if (event.type === "altUp" && state.source === "key") {
        if (state.mode === "dictation") {
          return {
            state: { ...state, phase: "sending", secondTapDown: false },
            effects: [{ type: "stopMicAndSend" }, { type: "preventAltKeyup" }],
          };
        }
        return {
          state: initialTalkKeyState(),
          effects: [{ type: "endLiveTalk", discard: false }, { type: "preventAltKeyup" }, { type: "clearTurn" }],
        };
      }
      if (event.type === "sourceUp" && isPressSource(state.source)) {
        if (state.mode === "dictation") {
          return { state: { ...state, phase: "sending", secondTapDown: false }, effects: [{ type: "stopMicAndSend" }] };
        }
        return { state: initialTalkKeyState(), effects: [{ type: "endLiveTalk", discard: false }, { type: "clearTurn" }] };
      }
      if (event.type === "dragStart" && event.penDrawing) return { state, effects: [] };
      if (
        (event.type === "sourceDrag" && isPressSource(state.source)) ||
        event.type === "dragStart" ||
        event.type === "otherKey" ||
        event.type === "blur" ||
        event.type === "visibilityHidden" ||
        event.type === "escape"
      ) {
        return { state: initialTalkKeyState(), effects: cancelActiveTalkEffects(state.mode) };
      }
      return { state, effects: [] };
    }
    case "latched": {
      if (event.type === "altDown" && state.source === "key") {
        if (state.secondTapDown) {
          return event.repeat && !state.dirty ? { state: { ...state, dirty: true }, effects: [] } : { state, effects: [] };
        }
        if (event.repeat) return { state, effects: [] };
        return { state: { ...state, secondTapDown: true, dirty: false }, effects: [] };
      }
      if (
        state.secondTapDown &&
        !state.dirty &&
        (event.type === "pointerDown" || event.type === "wheel" || event.type === "otherKey" || event.type === "dragStart")
      ) {
        return { state: { ...state, dirty: true }, effects: [] };
      }
      if (event.type === "altUp" && state.source === "key") {
        if (!state.secondTapDown) return { state, effects: [] };
        if (state.dirty) return { state: { ...state, secondTapDown: false, dirty: false }, effects: [] };
        return {
          state: { ...state, phase: "sending", secondTapDown: false },
          effects: [{ type: "stopMicAndSend" }, { type: "preventAltKeyup" }],
        };
      }
      if (event.type === "enter" && !event.editable) {
        return { state: { ...state, phase: "sending", secondTapDown: false }, effects: [{ type: "stopMicAndSend" }] };
      }
      if (event.type === "escape" || event.type === "visibilityHidden") {
        return { state: initialTalkKeyState(), effects: [{ type: "cancelMic" }, { type: "clearTurn" }] };
      }
      return { state, effects: [] };
    }
    case "sending":
      return event.type === "sendSettled"
        ? { state: initialTalkKeyState(), effects: [{ type: "clearTurn" }] }
        : { state, effects: [] };
    case "cancelled":
      return { state, effects: [] };
  }
}

/** Prefix introducing the ordered inline pointing note attached to walkie-talkie turns. */
export const POINTING_NOTE_PREFIX = "[Pointing at, in order:";

/** Pure hover-dwell tracker promoting hovered item IDs after `dwellMs` (ADR 0359 D5). */
export function createDwellTracker(opts: { readonly dwellMs?: number } = {}): {
  start: (initialId: string | null, now: number) => void;
  move: (itemId: string | null, now: number) => string | null;
  tick: (now: number) => string | null;
  ids: () => string[];
  reset: () => void;
} {
  const dwellMs = Math.max(0, opts.dwellMs ?? DWELL_MS);
  let added: string[] = [];
  let seen = new Set<string>();
  let candidate: string | null = null;
  let enteredAt = 0;

  const reset = () => {
    added = [];
    seen = new Set<string>();
    candidate = null;
    enteredAt = 0;
  };
  const promote = (now: number): string | null => {
    if (!candidate || seen.has(candidate) || now - enteredAt < dwellMs) return null;
    seen.add(candidate);
    added.push(candidate);
    return candidate;
  };
  return {
    start(initialId, now) {
      reset();
      if (initialId) {
        seen.add(initialId);
        added.push(initialId);
        candidate = initialId;
        enteredAt = now;
      }
    },
    move(itemId, now) {
      const norm = itemId || null;
      if (norm !== candidate) {
        candidate = norm;
        enteredAt = now;
      }
      return promote(now);
    },
    tick: promote,
    ids: () => [...added],
    reset,
  };
}

/** Merge pointed IDs (first, in dwell order) with selection IDs, deduplicated. */
export function composeTurnScope(input: {
  readonly pointedIds: readonly string[];
  readonly selectionIds: readonly string[];
}): string[] {
  const out: string[] = [];
  const seen = new Set<string>();
  for (const id of [...input.pointedIds, ...input.selectionIds]) {
    if (!id || seen.has(id)) continue;
    seen.add(id);
    out.push(id);
  }
  return out;
}

/** Format pointed canvas items into a bounded inline prompt note (`max = 6`). */
export function formatPointingNote(
  items: readonly { readonly id: string; readonly title?: string | null }[],
  ids: readonly string[],
  max = 6,
): string {
  const byId = new Map<string, { readonly id: string; readonly title?: string | null }>();
  for (const item of items) if (!byId.has(item.id)) byId.set(item.id, item);
  const resolved: { readonly id: string; readonly title?: string | null }[] = [];
  const seen = new Set<string>();
  for (const id of ids) {
    if (!id || seen.has(id)) continue;
    const found = byId.get(id);
    if (found) {
      seen.add(id);
      resolved.push(found);
    }
  }
  const cap = Math.max(0, Math.floor(max));
  if (cap === 0 || resolved.length === 0) return "";
  const shown = resolved.slice(0, cap);
  const overflow = resolved.length - shown.length;
  const parts = shown.map((item) => {
    const clean = (item.title ?? "").replace(/\s+/g, " ").trim().replace(/"/g, "'").slice(0, 60).trim() || "untitled";
    return `"${clean}" (item ${item.id})`;
  });
  return `${POINTING_NOTE_PREFIX} ${parts.join(", ")}${overflow > 0 ? ` and ${overflow} more` : ""}]`;
}

/* -------------------------------------------------------------------------- */
/* Live-coupled single-instance agent presence (OS1 ADR 0350/0346 amendment)  */
/* -------------------------------------------------------------------------- */

/** Calmer selection dwell (ms) during Live roaming (raised 500 -> 1000 ms, `bdaffad0`). */
export const LIVE_SELECTION_DWELL_MS = 1_000;
/** Calmer critically damped spring omega for Live roaming (lowered 14 -> 9, `bdaffad0`). */
export const LIVE_ROAMING_SPRING_OMEGA = 9;

/** User-selectable avatar movement policies during an active Live session (`roaming` vs `avatar`). */
export type LiveFloatingMode = "roaming" | "avatar";
/** Persisted avatar display mode including legacy `"panel"` records read without a migration. */
export type PersistedPresenceMode = LiveFloatingMode | "panel";

/** Resolve legacy `"panel"` display records onto a valid Live floating mode with zero migration. */
export function resolveLiveFloatingMode(
  stored: PersistedPresenceMode | null | undefined,
  lastFloating: LiveFloatingMode = "roaming",
): LiveFloatingMode {
  return stored === "roaming" || stored === "avatar" ? stored : lastFloating;
}

/**
 * Compute single-instance avatar & AgentDock visibility (OS1 ADR 0350 B6 amendment):
 * strictly one avatar instance exists across canvas and panel; `"go away"` sets
 * session-only `liveTuckedInPanel` without mutating persisted mode; urgent
 * decisions always remain reachable even when `panelHidden` is true.
 */
export function resolveAgentPanelPresence(input: {
  readonly liveActive: boolean;
  readonly liveTuckedInPanel?: boolean;
  readonly panelHidden?: boolean;
  readonly hasUrgentDecision?: boolean;
}): {
  readonly avatarOnCanvas: boolean;
  readonly showParkedTile: boolean;
  readonly suppressPassiveCards: boolean;
  readonly anchorDecisionToAvatar: boolean;
} {
  const tucked = Boolean(input.liveActive && input.liveTuckedInPanel);
  const avatarOnCanvas = Boolean(input.liveActive && !tucked);
  const showParkedTile = !avatarOnCanvas;
  const suppressPassiveCards = Boolean(input.panelHidden && !input.hasUrgentDecision);
  const anchorDecisionToAvatar = Boolean(avatarOnCanvas && input.panelHidden);
  return { avatarOnCanvas, showParkedTile, suppressPassiveCards, anchorDecisionToAvatar };
}

/* -------------------------------------------------------------------------- */
/* Remote steering relay outcome taxonomy (OS1 ADR 0351 D2, `8a9d6186`)       */
/* -------------------------------------------------------------------------- */

/** Browser/media session lifecycle actions refused over MCP because they require a real user tap (ADR 0351 P1-1). */
export const REMOTE_RELAY_REFUSED_ACTIONS = ["connect", "resume"] as const;

/** Typed outcome taxonomy for remote browser/media steering calls including `outcome_unknown` (ADR 0351 P1-3). */
export const REMOTE_RELAY_OUTCOMES = [
  "ok",
  "no_tab",
  "no_live_session",
  "outcome_unknown",
  "relay_unavailable",
  "rate_limited",
  "text_too_long",
  "needs_tap",
  "shared_canvas",
] as const;
/** Union of {@link REMOTE_RELAY_OUTCOMES}. */
export type RemoteRelayOutcome = (typeof REMOTE_RELAY_OUTCOMES)[number];

/** Ordered reasons a subscribed browser tab may decline a remote steering command. */
export const REMOTE_RELAY_DECLINE_REASONS = [
  "no_controller",
  "idle",
  "duplicate",
  "lock_busy",
  "flag_off",
  "shared_canvas",
  "needs_tap",
  "rate_limited",
  "paused_mutating",
] as const;
/** Union of {@link REMOTE_RELAY_DECLINE_REASONS}. */
export type RemoteRelayDeclineReason = (typeof REMOTE_RELAY_DECLINE_REASONS)[number];

const DECLINE_PRIORITY: Readonly<Record<RemoteRelayDeclineReason, number>> = {
  no_controller: 1,
  idle: 2,
  duplicate: 3,
  lock_busy: 4,
  flag_off: 5,
  shared_canvas: 6,
  needs_tap: 7,
  rate_limited: 8,
  paused_mutating: 9,
};

/** Pre-flight action gate for remote browser/media steering (ADR 0351 P1-1 & P1-4). */
export function classifyRemoteRelayAction(input: {
  readonly action: string;
  readonly isSharedCanvas: boolean;
}): { readonly allow: true; readonly mutating: boolean } | { readonly allow: false; readonly outcome: RemoteRelayOutcome } {
  if (input.isSharedCanvas) return { allow: false, outcome: "shared_canvas" };
  if (input.action === "connect" || input.action === "resume") {
    return { allow: false, outcome: "needs_tap" };
  }
  return { allow: true, mutating: input.action !== "status" };
}

/** Pick the highest-signal decline reason when every subscribed tab declines a relay call. */
export function pickTopRelayDeclineReason(
  reasons: readonly RemoteRelayDeclineReason[],
): RemoteRelayDeclineReason {
  let best: RemoteRelayDeclineReason = "no_controller";
  let bestPrio = 0;
  for (const reason of reasons) {
    const prio = DECLINE_PRIORITY[reason] ?? 0;
    if (prio > bestPrio) {
      best = reason;
      bestPrio = prio;
    }
  }
  return best;
}
