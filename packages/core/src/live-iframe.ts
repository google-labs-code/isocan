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
 * **Live-iframe budget, hardened bridge policy, and embed press-latch rules
 * (`@isocan/core/live-iframe`)** (OS1 ADR 0360 Wave 3 `a23c7c1a` / `acf8aedb` /
 * `6a9fb66c` & Release 0364 `59957f94`).
 *
 * Zero React, DOM, or store imports so web, server, and CLI tests share one
 * pure contract:
 * - Max-6 mounted live-iframe LRU reducer with 3 s minimum lifetime, 5 pin
 *   flags, and `evictedWhileVisible` anti-thrash guard.
 * - Mathematical lower-bound UTF-8 JSON sanitizer catching DAG/giant-array
 *   amplification and prototype-pollution keys at any depth.
 * - Zero-DOM `summarizeArtifactState` (keys/types/counts only, Bidi-stripped).
 * - Explicit `postMessage` bridge allowlist (`accept | confirm | drop`),
 *   single-`load` + `pagehide` `channelDead` lifecycle, `Ctrl/Cmd+wheel` zoom
 *   coordinate relay, and dual-bucket widget action rate limiter.
 * - OOPIF cross-origin embed press-latch & orphaned-drag predicates.
 */

/** Maximum concurrently mounted Lane 2 always-live HTML iframes (ADR 0360 D9). */
export const LIVE_IFRAME_MAX_ACTIVE = 6;

/** Minimum age before a freshly mounted live iframe becomes eviction-eligible. */
export const LIVE_IFRAME_MIN_LIFETIME_MS = 3_000;

/** IntersectionObserver rootMargin for passive live-iframe viewport tracking. */
export const LIVE_IFRAME_INTERSECTION_MARGIN = "200px";

/** Cooldown (ms) after closing or expiring a widget-action confirmation pill (`acf8aedb`). */
export const WIDGET_ACTION_CONFIRM_COOLDOWN_MS = 500;

/** Depth, UTF-8 byte, and top-level key caps enforced on untrusted iframe JSON payloads. */
export interface PlainJsonLimits {
  readonly maxDepth: number;
  readonly maxBytes: number;
  readonly maxKeys: number;
}

/** Persisted Lane 2 `artifactState` bounds (ADR 0360 D6: 16 KB, depth 8, 64 top-level keys). */
export const ARTIFACT_STATE_LIMITS: PlainJsonLimits = {
  maxDepth: 8,
  maxBytes: 16_384,
  maxKeys: 64,
};

/** Untrusted `widget-action` payload bounds (ADR 0360 D5: 4 KB, depth 4, 64 top-level keys). */
export const WIDGET_PAYLOAD_LIMITS: PlainJsonLimits = {
  maxDepth: 4,
  maxBytes: 4_096,
  maxKeys: 64,
};

/* -------------------------------------------------------------------------- */
/* 1. Max-6 live-iframe LRU budget with eviction-loop guard (ADR 0360 D9)     */
/* -------------------------------------------------------------------------- */

/** Visibility and pin flags protecting a mounted live iframe from LRU eviction (ADR 0360 D9). */
export interface LiveIframeFlags {
  readonly intersecting: boolean;
  readonly selected: boolean;
  readonly hovered: boolean;
  readonly focused: boolean;
  readonly pendingConfirm: boolean;
  readonly pendingFlush: boolean;
}

/** Partial update merged into an item's {@link LiveIframeFlags}. */
export type LiveIframeFlagPatch = Partial<LiveIframeFlags>;

/** Immutable LRU snapshot tracking mounted live iframes and anti-thrash eviction markers. */
export interface LiveIframeBudgetState {
  readonly maxActive: number;
  /** Mounted item IDs, least recently used first. */
  readonly active: readonly string[];
  readonly flags: Readonly<Record<string, LiveIframeFlags>>;
  readonly mountedAt: Readonly<Record<string, number>>;
  /** Visible items held as thumbnails until explicit `wake` or fresh viewport entry. */
  readonly evictedWhileVisible: Readonly<Record<string, true>>;
}

const DEFAULT_FLAGS: LiveIframeFlags = {
  intersecting: true,
  selected: false,
  hovered: false,
  focused: false,
  pendingConfirm: false,
  pendingFlush: false,
};

function hasOwn(obj: object, key: string): boolean {
  return Object.prototype.hasOwnProperty.call(obj, key);
}

function mergeFlags(prev: LiveIframeFlags | undefined, patch: LiveIframeFlagPatch | undefined): LiveIframeFlags {
  const base = prev ?? DEFAULT_FLAGS;
  return {
    intersecting: patch?.intersecting ?? base.intersecting,
    selected: patch?.selected ?? base.selected,
    hovered: patch?.hovered ?? base.hovered,
    focused: patch?.focused ?? base.focused,
    pendingConfirm: patch?.pendingConfirm ?? base.pendingConfirm,
    pendingFlush: patch?.pendingFlush ?? base.pendingFlush,
  };
}

function isPinned(flags: LiveIframeFlags | undefined): boolean {
  return Boolean(
    flags &&
      (flags.selected || flags.hovered || flags.focused || flags.pendingConfirm || flags.pendingFlush),
  );
}

function withoutKey<T>(rec: Readonly<Record<string, T>>, key: string): Record<string, T> {
  if (!hasOwn(rec, key)) return rec as Record<string, T>;
  const next: Record<string, T> = {};
  for (const k of Object.keys(rec)) {
    if (k !== key) next[k] = rec[k]!;
  }
  return next;
}

function eligibleForEviction(
  state: LiveIframeBudgetState,
  now: number,
  protectId: string | null,
): string[] {
  const eligible = state.active.filter((id) => {
    if (id === protectId) return false;
    if (isPinned(state.flags[id])) return false;
    const mounted = state.mountedAt[id] ?? 0;
    return now - mounted >= LIVE_IFRAME_MIN_LIFETIME_MS;
  });
  const offscreen = eligible.filter((id) => state.flags[id]?.intersecting === false);
  const onscreen = eligible.filter((id) => state.flags[id]?.intersecting !== false);
  return [...offscreen, ...onscreen];
}

function removeEvicted(state: LiveIframeBudgetState, evicted: readonly string[]): LiveIframeBudgetState {
  if (evicted.length === 0) return state;
  const evictedSet = new Set(evicted);
  const nextMountedAt: Record<string, number> = {};
  for (const k of Object.keys(state.mountedAt)) {
    if (!evictedSet.has(k)) nextMountedAt[k] = state.mountedAt[k]!;
  }
  const nextEvictedVisible: Record<string, true> = { ...state.evictedWhileVisible };
  for (const id of evicted) {
    if (state.flags[id]?.intersecting !== false) {
      nextEvictedVisible[id] = true;
    }
  }
  return {
    ...state,
    active: state.active.filter((id) => !evictedSet.has(id)),
    mountedAt: nextMountedAt,
    evictedWhileVisible: nextEvictedVisible,
  };
}

function trimOverBudget(
  state: LiveIframeBudgetState,
  now: number,
  protectId: string | null,
): { state: LiveIframeBudgetState; evicted: string[] } {
  const overflow = state.active.length - state.maxActive;
  if (overflow <= 0) return { state, evicted: [] };
  const evicted = eligibleForEviction(state, now, protectId).slice(0, overflow);
  return { state: removeEvicted(state, evicted), evicted };
}

/** Create an empty live-iframe budget state (defaults to `maxActive = 6`). */
export function createLiveIframeBudgetState(
  maxActive = LIVE_IFRAME_MAX_ACTIVE,
): LiveIframeBudgetState {
  return {
    maxActive: Math.max(0, Math.floor(maxActive)),
    active: [],
    flags: {},
    mountedAt: {},
    evictedWhileVisible: {},
  };
}

/** Passive viewport entry: mounts only when budget allows without thrashing evicted visible items. */
export function enterLiveIframeViewport(
  prev: LiveIframeBudgetState,
  itemId: string,
  now: number,
): { state: LiveIframeBudgetState; mounted: boolean; evicted: string[] } {
  let state: LiveIframeBudgetState = {
    ...prev,
    flags: { ...prev.flags, [itemId]: mergeFlags(prev.flags[itemId], { intersecting: true }) },
  };
  if (state.active.includes(itemId)) {
    return { state, mounted: true, evicted: [] };
  }
  if (hasOwn(state.evictedWhileVisible, itemId)) {
    return { state, mounted: false, evicted: [] };
  }
  if (state.maxActive <= 0) {
    return {
      state: { ...state, evictedWhileVisible: { ...state.evictedWhileVisible, [itemId]: true } },
      mounted: false,
      evicted: [],
    };
  }
  const needed = state.active.length + 1 - state.maxActive;
  const candidates = needed > 0 ? eligibleForEviction(state, now, itemId) : [];
  if (needed > 0 && candidates.length < needed) {
    return {
      state: { ...state, evictedWhileVisible: { ...state.evictedWhileVisible, [itemId]: true } },
      mounted: false,
      evicted: [],
    };
  }
  const evicted = needed > 0 ? candidates.slice(0, needed) : [];
  state = removeEvicted(state, evicted);
  return {
    state: {
      ...state,
      active: [...state.active, itemId],
      mountedAt: { ...state.mountedAt, [itemId]: now },
    },
    mounted: true,
    evicted,
  };
}

/** Viewport exit: marks the item offscreen and allows fresh passive mounting on re-entry. */
export function leaveLiveIframeViewport(
  prev: LiveIframeBudgetState,
  itemId: string,
): LiveIframeBudgetState {
  return {
    ...prev,
    flags: { ...prev.flags, [itemId]: mergeFlags(prev.flags[itemId], { intersecting: false }) },
    evictedWhileVisible: withoutKey(prev.evictedWhileVisible, itemId),
  };
}

/** Explicit user wake (hover, click, focus): mounts as most recent and evicts eligible others. */
export function wakeLiveIframe(
  prev: LiveIframeBudgetState,
  itemId: string,
  patch: LiveIframeFlagPatch | undefined,
  now: number,
): { state: LiveIframeBudgetState; evicted: string[] } {
  const alreadyMounted = prev.active.includes(itemId);
  const nextActive = alreadyMounted
    ? [...prev.active.filter((id) => id !== itemId), itemId]
    : [...prev.active, itemId];
  const base: LiveIframeBudgetState = {
    ...prev,
    active: nextActive,
    flags: { ...prev.flags, [itemId]: mergeFlags(prev.flags[itemId], patch) },
    mountedAt: alreadyMounted ? prev.mountedAt : { ...prev.mountedAt, [itemId]: now },
    evictedWhileVisible: withoutKey(prev.evictedWhileVisible, itemId),
  };
  return trimOverBudget(base, now, itemId);
}

/** Update pin/visibility flags without mounting; trims over-budget frames once unpinned. */
export function setLiveIframeFlags(
  prev: LiveIframeBudgetState,
  itemId: string,
  patch: LiveIframeFlagPatch,
  now: number,
): { state: LiveIframeBudgetState; evicted: string[] } {
  const base: LiveIframeBudgetState = {
    ...prev,
    flags: { ...prev.flags, [itemId]: mergeFlags(prev.flags[itemId], patch) },
  };
  return trimOverBudget(base, now, null);
}

/** Forget an item on delete or canvas unmount. */
export function releaseLiveIframe(
  prev: LiveIframeBudgetState,
  itemId: string,
): LiveIframeBudgetState {
  return {
    ...prev,
    active: prev.active.filter((id) => id !== itemId),
    flags: withoutKey(prev.flags, itemId),
    mountedAt: withoutKey(prev.mountedAt, itemId),
    evictedWhileVisible: withoutKey(prev.evictedWhileVisible, itemId),
  };
}

/* -------------------------------------------------------------------------- */
/* 2. Lower-bound UTF-8 JSON sanitizer & artifact state summary               */
/* -------------------------------------------------------------------------- */

const FORBIDDEN_JSON_KEYS = new Set(["__proto__", "constructor", "prototype"]);
const SUMMARY_UNSAFE_RE = /[\u0000-\u001f\u007f-\u009f\u200b-\u200f\u2028-\u202e\u2060-\u206f\ufeff\p{Cf}]/gu;
const SUMMARY_PLAIN_KEY_RE = /^[A-Za-z_$][\w$.-]*$/;
const SUMMARY_KEY_MAX = 32;

const utf8Encoder = new TextEncoder();
function utf8ByteLength(text: string): number {
  return utf8Encoder.encode(text).length;
}

class PlainJsonRejection extends Error {}
function rejectJson(reason: string): never {
  throw new PlainJsonRejection(reason);
}

function clonePlainJsonValue(
  value: unknown,
  depth: number,
  limits: PlainJsonLimits,
  ancestors: object[],
  budget: { bytes: number },
): unknown {
  if (value === null) {
    budget.bytes -= 4;
    if (budget.bytes < 0) rejectJson("too_large");
    return null;
  }
  switch (typeof value) {
    case "string":
      budget.bytes -= value.length + 2;
      if (budget.bytes < 0) rejectJson("too_large");
      return value;
    case "boolean":
      budget.bytes -= value ? 4 : 5;
      if (budget.bytes < 0) rejectJson("too_large");
      return value;
    case "number":
      if (!Number.isFinite(value)) rejectJson("non_finite_number");
      budget.bytes -= String(value).length;
      if (budget.bytes < 0) rejectJson("too_large");
      return value;
    case "object":
      break;
    default:
      rejectJson("unsupported_value");
  }
  const obj = value as object;
  if (depth > limits.maxDepth) rejectJson("too_deep");
  if (ancestors.includes(obj)) rejectJson("cycle");
  const proto: unknown = Object.getPrototypeOf(obj);
  ancestors.push(obj);
  let out: unknown;
  if (Array.isArray(obj)) {
    if (proto !== Array.prototype) rejectJson("not_plain_object");
    // Lower bound: [] is 2 bytes; each element adds >= 1 byte plus commas.
    const minArrayBytes = 2 + (obj.length > 0 ? obj.length * 2 - 1 : 0);
    if (minArrayBytes > budget.bytes) rejectJson("too_large");
    budget.bytes -= 2 + (obj.length > 0 ? obj.length - 1 : 0);
    const arr: unknown[] = [];
    for (let i = 0; i < obj.length; i += 1) {
      const desc = Object.getOwnPropertyDescriptor(obj, i);
      if (!desc || !("value" in desc)) rejectJson("unsupported_value");
      arr.push(clonePlainJsonValue(desc.value, depth + 1, limits, ancestors, budget));
    }
    out = arr;
  } else {
    if (proto !== Object.prototype && proto !== null) rejectJson("not_plain_object");
    if (Object.getOwnPropertySymbols(obj).length > 0) rejectJson("unsupported_value");
    const keys = Object.keys(obj);
    if (depth === 1 && keys.length > limits.maxKeys) rejectJson("too_many_keys");
    // Lower bound: {} is 2 bytes; each entry ("":0) is >= 4 bytes plus commas.
    const minObjectBytes = 2 + (keys.length > 0 ? keys.length * 5 - 1 : 0);
    if (minObjectBytes > budget.bytes) rejectJson("too_large");
    budget.bytes -= 2 + (keys.length > 0 ? keys.length - 1 : 0);
    const rec: Record<string, unknown> = Object.create(null) as Record<string, unknown>;
    for (const key of keys) {
      if (FORBIDDEN_JSON_KEYS.has(key)) rejectJson("forbidden_key");
      budget.bytes -= key.length + 3;
      if (budget.bytes < 1) rejectJson("too_large");
      const desc = Object.getOwnPropertyDescriptor(obj, key);
      if (!desc || !("value" in desc)) rejectJson("unsupported_value");
      rec[key] = clonePlainJsonValue(desc.value, depth + 1, limits, ancestors, budget);
    }
    out = Object.assign({}, rec);
  }
  ancestors.pop();
  return out;
}

/** Outcome returned by {@link sanitizePlainJsonObject} with serialized UTF-8 byte size on success. */
export type PlainJsonResult =
  | { readonly ok: true; readonly value: Record<string, unknown>; readonly bytes: number }
  | { readonly ok: false; readonly reason: string };

/**
 * Deep-clone an untrusted value as a plain JSON object within strict depth,
 * top-level key, and UTF-8 byte budgets (OS1 `a23c7c1a` + `acf8aedb`).
 * Enforces mathematical lower-bound byte charges before recursing so shared-ref
 * DAGs and multi-million-element arrays fail immediately in constant time.
 */
export function sanitizePlainJsonObject(
  value: unknown,
  limits: PlainJsonLimits,
): PlainJsonResult {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    return { ok: false, reason: "not_plain_object" };
  }
  const budget = { bytes: Math.max(0, Math.floor(limits.maxBytes)) };
  try {
    const cloned = clonePlainJsonValue(value, 1, limits, [], budget) as Record<string, unknown>;
    const bytes = utf8ByteLength(JSON.stringify(cloned));
    if (bytes > limits.maxBytes) return { ok: false, reason: "too_large" };
    return { ok: true, value: cloned, bytes };
  } catch (err) {
    if (err instanceof PlainJsonRejection) {
      return { ok: false, reason: err.message };
    }
    return { ok: false, reason: "invalid_json" };
  }
}

function formatSummaryKey(key: string): string {
  const clean = key.replace(SUMMARY_UNSAFE_RE, "").replace(/\s+/g, " ").trim();
  const short = clean.length > SUMMARY_KEY_MAX ? `${clean.slice(0, SUMMARY_KEY_MAX - 1)}\u2026` : clean;
  return SUMMARY_PLAIN_KEY_RE.test(short) ? short : JSON.stringify(short).replace(SUMMARY_UNSAFE_RE, "");
}

function formatSummaryType(value: unknown): string {
  if (value === null) return "null";
  if (Array.isArray(value)) return `[${value.length} ${value.length === 1 ? "item" : "items"}]`;
  if (typeof value === "object") {
    const n = Object.keys(value).length;
    return `{${n} ${n === 1 ? "key" : "keys"}}`;
  }
  return typeof value === "string" || typeof value === "number" || typeof value === "boolean"
    ? typeof value
    : "unknown";
}

/**
 * One-line agent graph state summary: emits keys, types, and counts ONLY
 * (never raw string values), strips control and Unicode Bidi/format chars, and
 * caps output at `maxChars` (`300` by default; ADR 0360 D6).
 */
export function summarizeArtifactState(
  state: Record<string, unknown> | undefined | null,
  maxChars = 300,
): string {
  if (!state || typeof state !== "object" || Array.isArray(state)) return "";
  const keys = Object.keys(state);
  if (keys.length === 0) return "";
  const prefix = "State: {";
  const more = ", ...}";
  let body = "";
  let truncated = false;
  for (const key of keys) {
    const entry = `${body ? ", " : ""}${formatSummaryKey(key)}: ${formatSummaryType(state[key])}`;
    if (prefix.length + body.length + entry.length + more.length > maxChars) {
      truncated = true;
      break;
    }
    body += entry;
  }
  const line = truncated ? `${prefix}${body}${body ? more : "...}"}` : `${prefix}${body}}`;
  return line.length > maxChars ? line.slice(0, Math.max(0, maxChars)) : line;
}

/* -------------------------------------------------------------------------- */
/* 3. Bridge message policy, channel lifecycle, wheel relay & rate limiter    */
/* -------------------------------------------------------------------------- */

/** Host handling verdict for a `postMessage` emitted by a sandboxed HTML item (`accept | confirm | drop`). */
export type IframeBridgeDecision = "accept" | "confirm" | "drop";

/** Canvas role, gesture, and channel-health inputs evaluated by {@link classifyIframeBridgeMessage}. */
export interface IframeBridgeContext {
  readonly canEdit: boolean;
  readonly isSharedCanvas: boolean;
  readonly isCareful?: boolean;
  readonly userInitiated?: boolean;
  readonly channelDead?: boolean;
  readonly payload?: unknown;
}

const SNAPSHOT_REQUEST_ID_RE = /^[A-Za-z0-9_-]{8,80}$/;

/**
 * Explicit allowlist policy for `postMessage` frames from sandboxed HTML items
 * (ADR 0360 D5 & Wave 3 audit amendments). Strips optional `isocan:` or
 * `openstitch:` namespace prefixes.
 */
export function classifyIframeBridgeMessage(
  kind: string,
  ctx: IframeBridgeContext,
): IframeBridgeDecision {
  if (ctx.channelDead === true) return "drop";
  const normalized = kind.startsWith("isocan:")
    ? kind.slice("isocan:".length)
    : kind.startsWith("openstitch:")
      ? kind.slice("openstitch:".length)
      : kind;
  switch (normalized) {
    case "snapshot_result": {
      const reqId =
        ctx.payload && typeof ctx.payload === "object"
          ? (ctx.payload as { requestId?: unknown }).requestId
          : undefined;
      return typeof reqId === "string" && SNAPSHOT_REQUEST_ID_RE.test(reqId) ? "accept" : "drop";
    }
    case "widget-action":
      if (ctx.isSharedCanvas || !ctx.canEdit) return "drop";
      return ctx.isCareful === true || ctx.userInitiated !== true ? "confirm" : "accept";
    case "open_link":
      if (ctx.isSharedCanvas || ctx.userInitiated !== true) return "drop";
      return ctx.isCareful === true ? "confirm" : "accept";
    case "action":
      return ctx.isSharedCanvas || ctx.isCareful === true || !ctx.canEdit ? "drop" : "accept";
    case "control_change":
    case "control_batch":
      return ctx.canEdit ? "accept" : "drop";
    case "state_update":
      return ctx.canEdit && !ctx.isSharedCanvas ? "accept" : "drop";
    case "hold_pointer":
    case "tool_key":
    case "wheel_zoom":
    case "frame_unload":
      return "accept";
    default:
      return "drop";
  }
}

/** Single-`load` / `pagehide` latch preventing navigated iframes from reviving host `postMessage` channels. */
export interface IframeChannelLifecycle {
  readonly isDead: () => boolean;
  readonly loadCount: () => number;
  readonly onLoad: () => { readonly dead: boolean };
  readonly onUnload: () => void;
  readonly resetForNewSrcDoc: () => void;
}

/**
 * Self-navigation hardening (ADR 0360 audit amendment 5): permits strictly ONE
 * `load` per `srcDoc` assignment. Any second `load` or `frame_unload`/`pagehide`
 * permanently latches `channelDead = true` until explicit `resetForNewSrcDoc()`.
 */
export function createIframeChannelLifecycle(): IframeChannelLifecycle {
  let loads = 0;
  let dead = false;
  return {
    isDead: () => dead,
    loadCount: () => loads,
    onLoad() {
      loads += 1;
      if (loads > 1) dead = true;
      return { dead };
    },
    onUnload() {
      dead = true;
    },
    resetForNewSrcDoc() {
      loads = 0;
      dead = false;
    },
  };
}

/**
 * Scale an iframe-local `Ctrl/Cmd+wheel` zoom message into viewport coordinates,
 * compensating for CSS transforms (`rect / layout`). Returns `null` when no zoom
 * modifier is held or inputs are non-finite so plain scrolling never zooms.
 */
export function scaleIframeWheelZoom(
  msg: {
    readonly clientX: number;
    readonly clientY: number;
    readonly deltaY: number;
    readonly deltaMode?: number;
    readonly ctrlKey?: boolean;
    readonly metaKey?: boolean;
  },
  rect: { readonly left: number; readonly top: number; readonly width: number; readonly height: number },
  layout: { readonly width: number; readonly height: number },
): { readonly clientX: number; readonly clientY: number; readonly deltaY: number; readonly deltaMode: number } | null {
  if (!msg.ctrlKey && !msg.metaKey) return null;
  if (
    !Number.isFinite(msg.clientX) ||
    !Number.isFinite(msg.clientY) ||
    !Number.isFinite(msg.deltaY) ||
    !Number.isFinite(rect.left) ||
    !Number.isFinite(rect.top) ||
    !Number.isFinite(rect.width) ||
    !Number.isFinite(rect.height) ||
    layout.width <= 0 ||
    layout.height <= 0
  ) {
    return null;
  }
  const scaleX = rect.width / layout.width;
  const scaleY = rect.height / layout.height;
  return {
    clientX: rect.left + msg.clientX * scaleX,
    clientY: rect.top + msg.clientY * scaleY,
    deltaY: msg.deltaY,
    deltaMode: msg.deltaMode === 1 || msg.deltaMode === 2 ? msg.deltaMode : 0,
  };
}

/** Decision returned by {@link createWidgetActionRateLimiter} before charging either quota. */
export type WidgetActionRateLimitResult =
  | { readonly allowed: true }
  | {
      readonly allowed: false;
      readonly reason: "node_rate_limit" | "canvas_rate_limit";
      readonly retryAfterMs: number;
      readonly droppedCount: number;
    };

/**
 * Dual-bucket widget-action limiter (ADR 0360 D5): per-node token bucket
 * (`burst = 2`, refill `1 / 2_000 ms`) + per-canvas sliding window
 * (`10 / 60_000 ms`). Checks both BEFORE charging either so a drop never
 * spends the other quota.
 */
export function createWidgetActionRateLimiter(opts: {
  now?: () => number;
  nodeIntervalMs?: number;
  nodeBurst?: number;
  canvasLimit?: number;
  canvasWindowMs?: number;
} = {}): {
  tryConsume: (canvasId: string, itemId: string) => WidgetActionRateLimitResult;
  getDroppedCount: (itemId?: string) => number;
  reset: (canvasId?: string) => void;
} {
  const now = opts.now ?? Date.now;
  const nodeIntervalMs = Math.max(1, opts.nodeIntervalMs ?? 2_000);
  const nodeBurst = Math.max(1, opts.nodeBurst ?? 2);
  const canvasLimit = Math.max(1, opts.canvasLimit ?? 10);
  const canvasWindowMs = Math.max(1, opts.canvasWindowMs ?? 60_000);
  const buckets = new Map<string, { canvasId: string; itemId: string; tokens: number; last: number }>();
  const windows = new Map<string, number[]>();
  const droppedByItem = new Map<string, number>();
  let droppedTotal = 0;

  const drop = (itemId: string, reason: "node_rate_limit" | "canvas_rate_limit", retryAfterMs: number) => {
    const count = (droppedByItem.get(itemId) ?? 0) + 1;
    droppedByItem.set(itemId, count);
    droppedTotal += 1;
    return {
      allowed: false as const,
      reason,
      retryAfterMs: Math.max(0, Math.ceil(retryAfterMs)),
      droppedCount: count,
    };
  };

  return {
    tryConsume(canvasId, itemId) {
      const t = now();
      const key = `${canvasId}\u0000${itemId}`;
      const bucket = buckets.get(key) ?? { canvasId, itemId, tokens: nodeBurst, last: t };
      bucket.tokens = Math.min(nodeBurst, bucket.tokens + Math.max(0, t - bucket.last) / nodeIntervalMs);
      bucket.last = t;
      buckets.set(key, bucket);
      const stamps = (windows.get(canvasId) ?? []).filter((s) => s > t - canvasWindowMs);
      windows.set(canvasId, stamps);
      if (bucket.tokens < 1) return drop(itemId, "node_rate_limit", (1 - bucket.tokens) * nodeIntervalMs);
      if (stamps.length >= canvasLimit) return drop(itemId, "canvas_rate_limit", stamps[0]! + canvasWindowMs - t);
      bucket.tokens -= 1;
      stamps.push(t);
      return { allowed: true };
    },
    getDroppedCount(itemId) {
      return itemId === undefined ? droppedTotal : (droppedByItem.get(itemId) ?? 0);
    },
    reset(canvasId) {
      if (canvasId === undefined) {
        buckets.clear();
        windows.clear();
        droppedByItem.clear();
        droppedTotal = 0;
        return;
      }
      windows.delete(canvasId);
      for (const [key, b] of buckets) {
        if (b.canvasId === canvasId) buckets.delete(key);
      }
    },
  };
}

/* -------------------------------------------------------------------------- */
/* 4. OOPIF cross-origin embed press-latch & orphaned drag guard (`59957f94`) */
/* -------------------------------------------------------------------------- */

/**
 * Keep a cross-origin embed shield mounted (`pointer-events: none` on the iframe)
 * when unselected OR while a pointer press started on the shield is still held,
 * preventing mid-press OOPIF `mouseup` capture from leaving window drag handlers armed.
 */
export function shouldKeepEmbedShieldLatched(input: {
  readonly selected: boolean;
  readonly pressLatched: boolean;
}): boolean {
  return !input.selected || input.pressLatched;
}

/**
 * Cancel orphaned (`buttons === 0`) or hidden-canvas drags before reparenting
 * so transitioning a cross-origin embed to fullscreen never detaches it from an
 * auto-layout group (OS1 `59957f94`).
 */
export function isOrphanedCanvasDrag(input: {
  readonly canvasVisible: boolean;
  readonly buttons: number;
}): boolean {
  return !input.canvasVisible || input.buttons === 0;
}
