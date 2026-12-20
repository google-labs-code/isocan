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
export declare function resolveLiveModelCapabilities(modelId: string): LiveModelCapabilities;
/** On `usesAsyncReasoning` models, `turnComplete` is not final while `interactionStatus === "IN_PROGRESS"`. */
export declare function isLiveTurnSettled(caps: Pick<LiveModelCapabilities, "usesAsyncReasoning">, turnComplete: boolean, interactionStatus?: "IN_PROGRESS" | "IDLE" | string | null): boolean;
/** Strip `scheduling` from a Live tool response when the active model rejects it. */
export declare function sanitizeLiveToolResponse<T extends {
    scheduling?: unknown;
}>(caps: Pick<LiveModelCapabilities, "supportsResponseScheduling">, response: T): T;
/** Non-realtime Live WebSocket payload lane, used to pace and debounce sends independently. */
export type LiveSendCategory = "context_update" | "screen_image" | "annotation" | "periodic_capture" | "deferred_tool_response";
/** Per-category minimum interval (ms) between consecutive Live sends so noisy frames do not flood the socket. */
export declare const LIVE_SEND_DEBOUNCE_MS: Readonly<Record<LiveSendCategory, number>>;
/** Default inter-send spacing (ms) across categories to prevent 1008 WebSocket disconnects on bursty frames. */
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
/** Strict 5-outcome terminal settlement for delegated agent tasks (OS1 ADR 0355). */
export type DelegationOutcome = "landed" | "landed_with_errors" | "landed_no_changes" | "blocked" | "failed";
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
export declare function classifyDelegationOutcome(input: DelegationSettlementInput): DelegationOutcome;
/** Build a compact, honest summary line for a settled delegation outcome. */
export declare function formatDelegationOutcomeNote(outcome: DelegationOutcome, counts?: {
    landed?: number;
    removed?: number;
    failed?: number;
    blocked?: number;
}): string;
/** Post-tool quiet re-arm window so read calls (`inspect_canvas`, `status`) always speak findings (ADR 0355). */
export declare const POST_TOOL_QUIET_MS = 3500;
/**
 * True when an utterance is a bare passive listener backchannel ("Okay.",
 * "Uh-huh.", "Got it.") with no question mark or task request (OS1 `ac989337`).
 */
export declare function isBarePassiveBackchannel(text: string): boolean;
/**
 * Skip preflight `/api/decide` calls on short fragments (< 4 words) or
 * dangling prepositions when Listen/Write-Together is off (OS1 `ac989337`).
 */
export declare function shouldSkipPreflightDecide(text: string): boolean;
/** Window after a vague delegated run in which follow-up speech coalesces into steer (OS1 `ac989337` / `1104b433`). */
export declare const DELEGATED_FOLLOWUP_STEER_WINDOW_MS = 2000;
/** True when a delegated brief is short or underspecified enough that rapid follow-up should steer it. */
export declare function isVagueDelegatedBrief(text: string): boolean;
/**
 * True when a rapid follow-up after a vague delegated run should coalesce into
 * `steer` instead of spawning an orphan task (OS1 `1104b433` P1-1: never
 * swallows unrelated follow-ups after detailed briefs).
 */
export declare function shouldCoalesceDelegatedFollowup(opts: {
    prevCreatedAt: number;
    prevBrief: string;
    nextBrief: string;
    userText?: string;
    nowMs: number;
    parallel?: boolean;
}): boolean;
/** Maximum visual inputs attached to a single model turn (OS1 ADR 0356). */
export declare const VISUAL_INPUT_LIMIT = 4;
/** Source category for visual inputs attached to a turn. */
export type VisualInputSource = "screen" | "selection" | "marks" | "canvas_sight" | "viewport";
/**
 * Filter and prioritize visual inputs for a model turn (OS1 ADR 0356):
 * - Fail-closed on shared canvases: excludes `canvas_sight` and `screen`.
 * - Prioritizes active `screen` share ahead of `canvas_sight` / `viewport`
 *   within the `VISUAL_INPUT_LIMIT` (`4`) cap.
 */
export declare function selectVisualInputsForTurn<T extends {
    readonly source: VisualInputSource;
}>(inputs: readonly T[], opts?: {
    sharedCanvas?: boolean;
    limit?: number;
}): T[];
/** Default peek duration below the top-bar NotificationBell before tucking (OS1 ADR 0362 N3). */
export declare const NOTIFICATION_PEEK_MS = 5000;
/** All 15 voice-reachable UI/Bell control actions (OS1 ADR 0362 R4). */
export declare const VOICE_CONTROL_ACTIONS: readonly ["live_listen_start", "live_listen_stop", "live_write_together_start", "live_write_together_commit", "live_go_to_note", "live_done", "vision_resume_share", "vision_enable_canvas_sight", "auth_reconnect", "auth_continue", "voice_undo", "persona_confirm_yes", "persona_confirm_no", "bell_dismiss", "bell_act"];
/** One of the allowed voice control actions defined in `VOICE_CONTROL_ACTIONS`. */
export type VoiceControlAction = (typeof VOICE_CONTROL_ACTIONS)[number];
/** True when `action` is one of the 15 ADR 0362 R4 voice control actions. */
export declare function isVoiceControlAction(action: unknown): action is VoiceControlAction;
/**
 * Safety approvals (permissions, Careful Mode drafts, and `draft-approval:`
 * Bell items) stay strictly click-only and may never be triggered by voice
 * (OS1 ADR 0362 R4 / ADR 0348 D11).
 */
export declare function isClickOnlyBellAction(idOrKind: string | null | undefined): boolean;
/**
 * Decide whether a Bell notification action may be invoked by voice during Live
 * (OS1 ADR 0362 R4): safety approvals always return `click_only`; other Bell
 * actions must explicitly opt in with `voiceSafe: true`.
 */
export declare function evaluateVoiceBellAction(item: {
    readonly id: string;
    readonly kind?: string;
    readonly voiceSafe?: boolean;
}): {
    readonly allowed: true;
} | {
    readonly allowed: false;
    readonly reason: "click_only" | "not_voice_safe";
};
/**
 * HTTP status codes from memory recall endpoints that are **non-fatal** for an
 * active Live Voice call (OS1 ADR 0377 Phase 0 `cb6dec13`): a declined scope or
 * empty personal profile must return a graceful tool response rather than
 * calling `stop()` and disconnecting Live mid-sentence.
 */
export declare function isNonFatalVoiceRecallStatus(status: number): boolean;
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
export declare function evaluateWhisperMode(opts: {
    readonly liveActive: boolean;
    readonly isSharedCanvas: boolean;
}): WhisperModeState;
/**
 * Guard BOTH `bell_act` and `bell_dismiss` voice controls (OS1 WKL-06):
 * permission, Careful Mode draft, and approval Bell cards may never be acted on
 * OR dismissed/suppressed by voice. Non-approval cards may be dismissed by voice
 * while actions still require explicit `voiceSafe: true`.
 */
export declare function evaluateVoiceBellControl(action: "bell_act" | "bell_dismiss", item: {
    readonly id: string;
    readonly kind?: string;
    readonly voiceSafe?: boolean;
}): {
    readonly allowed: true;
} | {
    readonly allowed: false;
    readonly reason: "click_only" | "not_voice_safe";
};
/**
 * Decide whether a Bell notification should peek below the Bell for ~5 s
 * before tucking into the list (`needs-you` / `attention` / `error` / `auth`),
 * vs incrementing the unread badge silently (`task-complete` / `info`; ADR 0362 N3).
 */
export declare function shouldPeekNotification(item: {
    readonly kind?: string;
    readonly category?: string;
    readonly peek?: boolean;
}): boolean;
export {};
