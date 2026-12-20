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

import type { Actor, CoreModule, ModuleKind } from "@isocan/core";
import type { OpenNodeEnvelope } from "@isocan/core/open-node-spec";
import type { SessionModelInfo, SessionSummary } from "@isocan/core/session-driver";

export const WORKBENCH_DRIVERS_ROUTE = "/api/m/workbench/drivers";
export const WORKBENCH_SESSIONS_ROUTE = "/api/m/workbench/sessions";
export const WORKBENCH_START_ROUTE = "/api/m/workbench/start";
export const WORKBENCH_SEND_ROUTE = "/api/m/workbench/send";
export const WORKBENCH_APPROVE_ROUTE = "/api/m/workbench/approve";
export const WORKBENCH_CANCEL_ROUTE = "/api/m/workbench/cancel";
export const WORKBENCH_EMIT_ROUTE = "/api/m/workbench/emit";
export const WORKBENCH_DEBUG_ROUTE = "/api/m/workbench/debug";

export const SESSION_MIME = "application/vnd.isocan.session+json";
export const TERMINAL_MIME = "application/vnd.isocan.terminal+json";

export const SESSION_KIND: ModuleKind = {
  id: "session",
  mimes: [SESSION_MIME],
  extensions: ["session"],
  label: "Sessions",
  noun: "session",
  icon: "note",
};

export const TERMINAL_KIND: ModuleKind = {
  id: "terminal",
  mimes: [TERMINAL_MIME],
  extensions: ["terminal"],
  label: "Terminals",
  noun: "terminal",
  icon: "note",
};

export const WORKBENCH_PROPS = {
  driver: "workbench.driver",
  sessionId: "workbench.sessionId",
  workspace: "workbench.workspace",
  status: "workbench.status",
  autoPreview: "workbench.autoPreview",
  sourceRef: "workbench.sourceRef",
} as const;

export const WORKBENCH_PROPERTY_KEYS = Object.values(WORKBENCH_PROPS);

export interface WorkbenchDriverDescriptor {
  id: string;
  label: string;
  available: boolean;
  models: SessionModelInfo[];
}

export interface WorkbenchDriversResponse {
  drivers: WorkbenchDriverDescriptor[];
}

export interface WorkbenchSessionsResponse {
  sessions: SessionSummary[];
}

export interface WorkbenchStartRequest {
  canvasId: string;
  driver: string;
  kind?: "session" | "terminal";
  workspace?: string;
  prompt?: string;
  command?: string;
  model?: string;
  title?: string;
  autoPreview?: boolean;
  actor?: Actor;
}

export interface WorkbenchStartResponse {
  session: SessionSummary;
  itemId: string;
  driver: string;
}

export interface WorkbenchSendRequest {
  canvasId: string;
  driver: string;
  sessionId: string;
  text: string;
}

export interface WorkbenchApproveRequest {
  canvasId: string;
  driver: string;
  sessionId: string;
  interactionId: string;
  decision?: boolean | string;
}

export interface WorkbenchCancelRequest {
  canvasId: string;
  driver: string;
  sessionId: string;
}

export interface WorkbenchEmitRequest {
  canvasId: string;
  spec: OpenNodeEnvelope | unknown;
  trustedProducer?: string;
  actor?: Actor;
}

export interface WorkbenchEmitResponse {
  itemIds: string[];
  updatedIds: string[];
  edgeCount: number;
  patchCount: number;
}

export interface WorkbenchDebugRequest {
  canvasId: string;
  itemId: string;
  driver: string;
  mode?: "plan" | "fix";
  workspace?: string;
  model?: string;
  prompt?: string;
  actor?: Actor;
}

export interface WorkbenchDebugResponse {
  session: SessionSummary;
  itemId: string;
  targetItemId: string;
}

export const workbenchModule: CoreModule = {
  name: "@isocan/workbench",
  propertyKeys: WORKBENCH_PROPERTY_KEYS,
  kinds: [SESSION_KIND, TERMINAL_KIND],
};

/* -------------------------------------------------------------------------- */
/* Session work-loop liveness, stale-card filtering, & safe deep links        */
/* (OS1 ADR 0383 Wave 1: `494741df`, `1b2cf771`, `cda2f4a7`)                  */
/* -------------------------------------------------------------------------- */

/** Idle session cards untouched for >24h are excluded from automatic live-watch subscriptions (ADR 0383 D26). */
export const STALE_SESSION_CARD_IDLE_MS = 24 * 60 * 60 * 1000;
/** Reconnect grace window before surfacing an offline flash on brief WS recycles (ADR 0383 D25). */
export const CLOUDTOP_OFFLINE_GRACE_MS = 7_000;
/** Consecutive SSE/hub errors before flipping `liveViewPaused: true` (ADR 0383 D3). */
export const LIVE_VIEW_FAILURE_THRESHOLD = 2;
/** Active-turn silence window (ms) before flipping `liveViewPaused: true` (ADR 0383 D3). */
export const LIVE_VIEW_SILENCE_MS = 20_000;

/**
 * True when an idle session card has not been updated within
 * {@link STALE_SESSION_CARD_IDLE_MS} (24h) or has a missing/unparseable
 * `updatedAt` timestamp, so background watchers skip it (ADR 0383 D26).
 */
export function isStaleSessionCard(opts: {
  readonly status?: string | null | undefined;
  readonly updatedAt?: string | null | undefined;
  readonly nowMs?: number | undefined;
}): boolean {
  const status = (opts.status ?? "").trim().toLowerCase();
  if (status === "running" || status === "active" || status === "working") {
    return false;
  }
  const ts = opts.updatedAt ? Date.parse(opts.updatedAt) : Number.NaN;
  if (!Number.isFinite(ts)) return true;
  const now = opts.nowMs ?? Date.now();
  return now - ts > STALE_SESSION_CARD_IDLE_MS;
}

/** Ephemeral live-view liveness state for an active session turn (ADR 0383 D3). */
export interface LiveViewStatusState {
  readonly consecutiveErrors: number;
  readonly lastFrameAt: number;
  readonly liveViewPaused: boolean;
}

/**
 * Transition live-view liveness state cleanly on frames, SSE/hub errors, or
 * silence ticks so transient disconnects never prematurely fail an active turn
 * (ADR 0383 D3 + `9d01e61e`).
 */
export function stepLiveViewStatus(
  state: LiveViewStatusState,
  event:
    | { readonly kind: "frame"; readonly nowMs: number }
    | { readonly kind: "error"; readonly nowMs: number; readonly relayOriginMismatch?: boolean }
    | { readonly kind: "tick"; readonly nowMs: number; readonly turnActive: boolean },
): LiveViewStatusState {
  if (event.kind === "frame") {
    return {
      consecutiveErrors: 0,
      lastFrameAt: event.nowMs,
      liveViewPaused: false,
    };
  }
  if (event.kind === "error") {
    // Rejected `relay_origin_mismatch` on an unrelated ID never pauses active turns (ADR 0383 D3).
    if (event.relayOriginMismatch) return state;
    const nextErrors = state.consecutiveErrors + 1;
    return {
      consecutiveErrors: nextErrors,
      lastFrameAt: state.lastFrameAt,
      liveViewPaused: state.liveViewPaused || nextErrors >= LIVE_VIEW_FAILURE_THRESHOLD,
    };
  }
  if (!event.turnActive || state.lastFrameAt <= 0) return state;
  if (event.nowMs - state.lastFrameAt >= LIVE_VIEW_SILENCE_MS) {
    return { ...state, liveViewPaused: true };
  }
  return state;
}

export default workbenchModule;
