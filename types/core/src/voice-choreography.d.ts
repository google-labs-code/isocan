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
/**
 * Holds Live tool `functionResponse` payloads until the canvas surface
 * acknowledges paint (`ackPaint` / `markVisible`) or the fallback timeout fires.
 */
export declare class PendingCallGate {
    private readonly defaultTimeoutMs;
    private readonly now;
    private readonly pending;
    constructor(options?: PendingCallGateOptions);
    /** Number of calls currently held waiting for paint. */
    pendingCount(): number;
    /** True if any call is currently held. */
    hasPending(): boolean;
    /** True if `callId` is currently held. */
    isPending(callId: string): boolean;
    /**
     * Hold a function response until `ackPaint`, `markVisible`, `cancel`, or
     * timeout. Returns a Promise that resolves with the released response.
     */
    hold(input: PendingCallInput): Promise<PendingCallRelease>;
    /**
     * Signal that the canvas has painted up to `paintedSeq` (number) or a
     * specific `callId` (string). Returns the number of held calls released.
     */
    ackPaint(seqOrCallId: number | string): number;
    /** Mark a specific `callId` as visible on screen and release it. */
    markVisible(callId: string): boolean;
    /** Cancel a held call without marking it visible. */
    cancel(callId: string): boolean;
    /** Cancel all held calls and clear timers. */
    clear(): void;
    private releaseEntry;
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
/**
 * Tracks recent spoken summaries/utterances and op/receipt keys so an agent
 * never narrates the same operation or receipt twice.
 */
export declare class SpeechBudget {
    private readonly windowMs;
    private readonly maxEntries;
    private readonly now;
    private entries;
    constructor(options?: SpeechBudgetOptions);
    /** Check whether `text` (and optional `key`) can be spoken without duplicating recent speech. */
    canSpeak(text: string, key?: string): boolean;
    /**
     * Attempt to claim the speech budget for `text` (and optional `key`).
     * Records the utterance if allowed.
     */
    claim(text: string, key?: string): SpeechClaimResult;
    /** Convenience boolean wrapper around {@link claim}. */
    record(text: string, key?: string): boolean;
    /** Recent active entries within the deduplication window. */
    recent(): ReadonlyArray<{
        text: string;
        key?: string;
        spokenAt: number;
    }>;
    clear(): void;
    private evaluate;
    private prune;
}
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
export declare const DEFAULT_AGENT_DISPOSITION: Readonly<AgentDisposition>;
type PartialAgentDisposition = {
    [K in keyof AgentDisposition]?: AgentDisposition[K] | undefined;
};
/** Normalize partial or out-of-range disposition values into `[0, 1]`. */
export declare function normalizeAgentDisposition(raw?: PartialAgentDisposition | null, base?: AgentDisposition): AgentDisposition;
/**
 * Convert a 5-axis `AgentDisposition` into a compact prompt hint for Live
 * voice sessions. Returns `""` when all axes are in the balanced middle band.
 */
export declare function dispositionToPromptHint(d: PartialAgentDisposition | AgentDisposition): string;
/**
 * Pure phrase detector for "follow me" viewport-handoff intent in spoken
 * transcripts ("follow me", "look at this", "come look", etc.).
 */
export declare function detectFollowMeIntent(transcript: string): boolean;
/** Allowed ephemeral media playback control verbs for co-listening. */
export declare const MEDIA_CONTROL_ACTIONS: readonly ["play", "pause", "seek", "rate", "volume", "status", "find_by_transcript"];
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
export declare function parseMediaControlCommand(raw: unknown): MediaControlCommand | null;
/** Minimum throttle interval (ms) between silent Live presence context notes (OS1 ADR 0350 B11). */
export declare const PRESENCE_NOTE_THROTTLE_MS = 2000;
/**
 * Linear-time Unicode-aware dynamic name matcher for voice/chat addressing
 * (OS1 ADR 0350 B10, `bb8e0af1`): requires a `>= 3`-letter non-stopword name
 * and matches either a leading direct greeting (`"Hey <name>"`, `"<name>,"`)
 * or any word-boundary mention when `requireLeading` is `false`.
 */
export declare function matchesAgentNameAddress(utterance: string, agentName: string | null | undefined, opts?: {
    requireLeading?: boolean;
}): boolean;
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
export declare function shouldEmitPresenceContextNote(state: PresenceNoteTrackerState, signature: string, now: number, throttleMs?: number): {
    emit: boolean;
    next: PresenceNoteTrackerState;
};
/** Wire capabilities that vary across Gemini Live model families (Stitch `editor/live/config.ts`). */
export interface LiveModelCapabilities {
    readonly model: string;
    readonly supportsResponseScheduling: boolean;
    readonly usesAsyncReasoning: boolean;
    readonly includesAllVideoInTurn: boolean;
    readonly reGreetOnResume: false;
}
/** Resolve Live wire capabilities from a model ID without ad-hoc string branching at call sites. */
export declare function resolveLiveModelCapabilities(modelId: string): LiveModelCapabilities;
/** On `usesAsyncReasoning` models, `turnComplete` is not final while `interactionStatus === "IN_PROGRESS"`. */
export declare function isLiveTurnSettled(caps: Pick<LiveModelCapabilities, "usesAsyncReasoning">, turnComplete: boolean, interactionStatus?: "IN_PROGRESS" | "IDLE" | string | null): boolean;
/** Strip `scheduling` from a Live tool response when the active model rejects it. */
export declare function sanitizeLiveToolResponse<T extends {
    scheduling?: unknown;
}>(caps: Pick<LiveModelCapabilities, "supportsResponseScheduling">, response: T): T;
export type LiveSendCategory = "context_update" | "screen_image" | "annotation" | "periodic_capture" | "deferred_tool_response";
export declare const LIVE_SEND_DEBOUNCE_MS: Readonly<Record<LiveSendCategory, number>>;
export declare const LIVE_SEND_GAP_MS = 150;
/**
 * Serializes non-realtime Live WebSocket data sends with per-category debouncing
 * and a 150ms inter-send gap to prevent 1008 disconnects (Stitch `LiveSendScheduler.ts`).
 */
export declare class LiveSendScheduler {
    private readonly queue;
    private readonly lastSend;
    private lastAnySendAt;
    private readonly now;
    private readonly gapMs;
    private readonly wait;
    private processing;
    private disposed;
    constructor(opts?: {
        now?: () => number;
        gapMs?: number;
        wait?: (ms: number) => Promise<void>;
    });
    enqueue(category: LiveSendCategory, execute: () => void): boolean;
    dispose(): void;
    private drain;
}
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
export declare function createLiveNoteState(): LiveNoteSessionState;
/** Transition `LiveNoteMode`, resetting per-run grants when leaving or switching modes. */
export declare function setLiveNoteMode(state: LiveNoteSessionState, mode: LiveNoteMode, targetItemId?: string | null): LiveNoteSessionState;
/** Open a turn-scoped grant (for example, direct agent address or one-shot quiet check-in). */
export declare function openLiveNoteGrant(state: LiveNoteSessionState, kind: LiveNoteGrantKind): LiveNoteSessionState;
/** Close a specific grant or all active turn-scoped grants on turn completion. */
export declare function closeLiveNoteGrant(state: LiveNoteSessionState, kind?: LiveNoteGrantKind): LiveNoteSessionState;
/** True when any turn-scoped speaking grant is currently open (OS1 ADR 0354 D8). */
export declare function hasOpenLiveNoteGrant(state: LiveNoteSessionState): boolean;
/**
 * Single unified silence predicate across all voice gates (audio output,
 * watchdog, tool dispatch, and transcript emission — OS1 ADR 0354 D8).
 */
export declare function isLiveNoteSilenced(state: LiveNoteSessionState): boolean;
/**
 * Pure rhetorical-question guard (OS1 ADR 0354 D8): returns true when a
 * question spoken while thinking out loud is self-directed rather than asking
 * the agent to break silence.
 */
export declare function isRhetoricalQuestion(utterance: string): boolean;
/** True when an utterance explicitly ends a `listen` or `node_dictation` run. */
export declare function isListenStopCue(utterance: string): boolean;
/**
 * Whole-turn commit gate for `write_together` mode (OS1 ADR 0354 D11, `1f7e1e92`):
 * accepts explicit and polite commit questions ("Want to put that down?") while
 * rejecting negated phrasing ("don't write that down yet").
 */
export declare function isWriteTogetherCommitCue(utterance: string): boolean;
/** Result of checking distilled bullets against the raw spoken transcript. */
export interface ListenFidelityResult {
    readonly ok: boolean;
    readonly missingNumbers: readonly string[];
    readonly negationPolarityChanged: boolean;
}
/**
 * Faithfulness validator for distilled Listen-mode notes (OS1 ADR 0354 D7):
 * verifies that numeric tokens (digits, amounts, dates) and negation polarity
 * (`not`, `no`, `never`, `none`, `don't`, `won't`, `can't`, `without`) are not
 * silently dropped or flipped during distillation.
 */
export declare function validateListenFidelity(source: string, distilled: string): ListenFidelityResult;
/**
 * Zero-word-loss raw bullet fallback when distillation times out, fails, or
 * fails `validateListenFidelity` (OS1 ADR 0354 D7).
 */
export declare function fallbackRawBullets(transcript: string): string;
export {};
