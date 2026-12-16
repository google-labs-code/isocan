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
 * **Output Mode, `outputRole` metadata, `outputs_only` share filtering, and
 * inverted semantic zoom detent** (`@isocan/core/output-mode`, OS1 ADR 0374).
 *
 * Pure, dependency-free rules using `properties.outputRole` and standard
 * `item.update` ops (zero new operations, zero React Flow, zero Postgres).
 */

import { isAgentStation, isAgentTrace } from "./agent-station.ts";
import { isGroupItem } from "./canvas-groups.ts";
import { contextMark } from "./contextmark.ts";
import { itemKind } from "./kinds.ts";
import type { CanvasContents, Item } from "./model.ts";
import type { Operation } from "./ops.ts";

/** Exhaustive output-lens role tags stored on `item.properties.outputRole` (ADR 0374 C2). */
export const OUTPUT_ROLES = ["primary", "deliverable", "work"] as const;

/** Union of valid `outputRole` values. */
export type OutputRole = (typeof OUTPUT_ROLES)[number];

/** Canonical item property key carrying an item's {@link OutputRole}. */
const OUTPUT_ROLE_PROP = "outputRole";

/** Supported share visibility scopes (ADR 0374 C6; new shares default to `"outputs_only"`). */
const SHARE_SCOPES = ["outputs_only", "full_canvas"] as const;

/** Union of supported share scopes. */
type ShareScope = (typeof SHARE_SCOPES)[number];

/** Default share scope so private proof-of-work items never leak unintentionally. */
export const DEFAULT_SHARE_SCOPE: ShareScope = "outputs_only";

/**
 * Item kinds unconditionally treated as private/scaffolding work items and
 * excluded from inferred outputs and `"outputs_only"` shares (ADR 0374 C2/C6).
 */
const PRIVATE_WORK_ITEM_KINDS: ReadonlySet<string> = new Set([
  "gmail",
  "chat",
  "admin",
  "session",
  "terminal",
  "pointer",
  "character",
  "ink",
]);

const OUTPUT_ROLE_SET: ReadonlySet<string> = new Set(OUTPUT_ROLES);

/** Normalize an untrusted string to a valid {@link OutputRole}, or `null`. */
export function normalizeOutputRole(raw: string | null | undefined): OutputRole | null {
  if (typeof raw !== "string") return null;
  const trimmed = raw.trim().toLowerCase();
  return OUTPUT_ROLE_SET.has(trimmed) ? (trimmed as OutputRole) : null;
}

/** Read the explicit {@link OutputRole} stored on an item, or `null` when untagged. */
export function readOutputRole(item: Pick<Item, "properties">): OutputRole | null {
  return normalizeOutputRole(item.properties?.[OUTPUT_ROLE_PROP]);
}

/** Property patch setting `outputRole` via standard `item.update` (zero new ops). */
function outputRolePatch(role: OutputRole): { properties: Record<string, string> } {
  return { properties: { [OUTPUT_ROLE_PROP]: role } };
}

/** Property patch clearing `outputRole` cleanly via `removeProperties`. */
function clearOutputRolePatch(): { removeProperties: string[] } {
  return { removeProperties: [OUTPUT_ROLE_PROP] };
}

/** Planned `item.update` op list produced by {@link planOutputRoleUpdate}. */
interface OutputRoleUpdatePlan {
  readonly ops: Operation[];
  readonly role: OutputRole | null;
  readonly demotedIds: string[];
  readonly note?: string;
}

/**
 * Plan the `item.update` op(s) to assign or clear an item's `outputRole`
 * (ADR 0374 C2): promoting an item to `"primary"` atomically demotes any prior
 * explicit `"primary"` item to `"deliverable"` so single-primary Output Mode
 * remains unambiguous.
 */
export function planOutputRoleUpdate(
  canvas: CanvasContents,
  itemId: string,
  role: OutputRole | null,
): OutputRoleUpdatePlan {
  const target = canvas.items[itemId];
  if (!target) {
    throw new Error(`Item "${itemId}" does not exist on this canvas.`);
  }
  if (role === null) {
    return {
      ops: [{ type: "item.update", itemId, patch: clearOutputRolePatch() }],
      role: null,
      demotedIds: [],
    };
  }
  const ops: Operation[] = [];
  const demotedIds: string[] = [];
  if (role === "primary") {
    for (const other of Object.values(canvas.items)) {
      if (other.id === itemId) continue;
      if (readOutputRole(other) === "primary") {
        demotedIds.push(other.id);
        ops.push({
          type: "item.update",
          itemId: other.id,
          patch: outputRolePatch("deliverable"),
        });
      }
    }
  }
  ops.push({
    type: "item.update",
    itemId,
    patch: outputRolePatch(role),
  });
  return {
    ops,
    role,
    demotedIds,
    ...(demotedIds.length > 0
      ? { note: `Primary output moved to "${target.title}"` }
      : {}),
  };
}

/**
 * True when an item is private source material or agent scaffolding that must
 * never appear in inferred outputs or `"outputs_only"` shares (ADR 0374 C2/C6).
 */
function isPrivateWorkItem(item: Item): boolean {
  if (isAgentStation(item) || isAgentTrace(item)) return true;
  const propKind = item.properties?.kind?.trim().toLowerCase() ?? "";
  if (propKind && PRIVATE_WORK_ITEM_KINDS.has(propKind)) return true;
  const resolvedKind = itemKind(item).toLowerCase();
  if (PRIVATE_WORK_ITEM_KINDS.has(resolvedKind)) return true;
  if (item.properties?.emptyFrame === "true") return true;
  const role = item.properties?.role?.trim().toLowerCase() ?? "";
  if (role === "welcome" || role === "reflection") return true;
  return false;
}

function itemUpdatedMs(item: Item): number {
  const latest = item.versions.find((v) => v.id === item.currentVersionId) ?? item.versions.at(-1);
  const raw = latest?.createdAt ?? "";
  const parsed = raw ? Date.parse(raw) : 0;
  return Number.isFinite(parsed) ? parsed : 0;
}

function kindOutputWeight(item: Item): number {
  const propKind = item.properties?.kind?.trim().toLowerCase() ?? "";
  const kind = itemKind(item).toLowerCase();
  if (kind === "screen" || kind === "site" || propKind === "prototype" || propKind === "presentation") {
    return 50;
  }
  if (kind === "document") return 40;
  if (kind === "image" || kind === "video" || kind === "audio" || kind === "glb") return 30;
  return 15;
}

function compareOutputPriority(a: Item, b: Item): number {
  const scoreA = kindOutputWeight(a) + (contextMark(a) === "pinned" ? 20 : 0);
  const scoreB = kindOutputWeight(b) + (contextMark(b) === "pinned" ? 20 : 0);
  if (scoreA !== scoreB) return scoreB - scoreA;
  const timeDiff = itemUpdatedMs(b) - itemUpdatedMs(a);
  if (timeDiff !== 0) return timeDiff;
  return a.id.localeCompare(b.id);
}

/** Adaptive Output Mode layout selection resolved from canvas items (ADR 0374 C1). */
type OutputViewLayout = "single" | "grid" | "empty";

/** Resolved output set and adaptive layout for a canvas (ADR 0374 C1/C2). */
interface ResolvedCanvasOutputs {
  readonly mode: OutputViewLayout;
  readonly primary: Item | null;
  readonly deliverables: readonly Item[];
  readonly allOutputs: readonly Item[];
  readonly inferred: boolean;
  readonly excludedIds: readonly string[];
}

/**
 * Deterministically resolve a canvas's Output Mode set (ADR 0374 C1/C2).
 *
 * Uses explicit `"primary"` / `"deliverable"` tags when present, and falls back
 * to cycle-safe provenance sink inference on untagged canvases while always
 * excluding `"work"` items and private/scaffolding item kinds.
 */
export function resolveCanvasOutputs(canvas: CanvasContents): ResolvedCanvasOutputs {
  const allItems = Object.values(canvas.items);
  const excludedIds: string[] = [];
  const eligible: Item[] = [];
  const explicitPrimaries: Item[] = [];
  const explicitDeliverables: Item[] = [];

  for (const item of allItems) {
    if (isGroupItem(item)) continue;
    const role = readOutputRole(item);
    if (isPrivateWorkItem(item) || role === "work") {
      excludedIds.push(item.id);
      continue;
    }
    eligible.push(item);
    if (role === "primary") explicitPrimaries.push(item);
    else if (role === "deliverable") explicitDeliverables.push(item);
  }

  if (explicitPrimaries.length > 0 || explicitDeliverables.length > 0) {
    explicitPrimaries.sort(compareOutputPriority);
    explicitDeliverables.sort(compareOutputPriority);
    if (explicitPrimaries.length > 0) {
      const [primary, ...restPrimaries] = explicitPrimaries;
      const secondary = [...restPrimaries, ...explicitDeliverables];
      return {
        mode: "single",
        primary: primary!,
        deliverables: secondary,
        allOutputs: [primary!, ...secondary],
        inferred: false,
        excludedIds: excludedIds.sort(),
      };
    }
    if (explicitDeliverables.length === 1) {
      const only = explicitDeliverables[0]!;
      return {
        mode: "single",
        primary: only,
        deliverables: [],
        allOutputs: [only],
        inferred: false,
        excludedIds: excludedIds.sort(),
      };
    }
    return {
      mode: "grid",
      primary: null,
      deliverables: explicitDeliverables,
      allOutputs: explicitDeliverables,
      inferred: false,
      excludedIds: excludedIds.sort(),
    };
  }

  if (eligible.length === 0) {
    return {
      mode: "empty",
      primary: null,
      deliverables: [],
      allOutputs: [],
      inferred: true,
      excludedIds: excludedIds.sort(),
    };
  }

  // Build provenance out-degree among eligible candidates to locate terminal sinks.
  const eligibleSet = new Set(eligible.map((item) => item.id));
  const outDegree = new Map<string, number>();
  for (const id of eligibleSet) outDegree.set(id, 0);

  const addOutEdge = (from: string, to: string) => {
    if (!from || !to || from === to) return;
    if (!eligibleSet.has(from) || !eligibleSet.has(to)) return;
    outDegree.set(from, (outDegree.get(from) ?? 0) + 1);
  };

  for (const item of eligible) {
    const parentProp =
      item.properties?.["derived-from"] ??
      item.properties?.derivedFrom ??
      item.properties?.parent ??
      "";
    for (const rawFrom of parentProp.split(",")) {
      const from = rawFrom.trim();
      if (from) addOutEdge(from, item.id);
    }
    for (const [k, v] of Object.entries(item.properties ?? {})) {
      if (!k.startsWith("edge:")) continue;
      for (const rawTarget of v.split(",")) {
        const to = rawTarget.trim();
        if (to) addOutEdge(item.id, to);
      }
    }
  }

  const sinks = eligible.filter((item) => (outDegree.get(item.id) ?? 0) === 0);
  // Cycle-safe fallback: if every candidate has out-degree > 0, rank all eligible items.
  const chosen = (sinks.length > 0 ? sinks : eligible).sort(compareOutputPriority);
  if (chosen.length === 1) {
    const only = chosen[0]!;
    return {
      mode: "single",
      primary: only,
      deliverables: [],
      allOutputs: [only],
      inferred: true,
      excludedIds: excludedIds.sort(),
    };
  }
  return {
    mode: "grid",
    primary: null,
    deliverables: chosen,
    allOutputs: chosen,
    inferred: true,
    excludedIds: excludedIds.sort(),
  };
}

const SCRUBBED_SHARE_PROP_KEYS: ReadonlySet<string> = new Set([
  "agentDescription",
  "reasoningTrace",
  "jobReasoning",
  "taskRun",
  "prompt",
]);

function shouldScrubShareProperty(key: string): boolean {
  if (SCRUBBED_SHARE_PROP_KEYS.has(key)) return true;
  if (key.startsWith("job.") || key.startsWith("station.") || key.startsWith("workbench.")) return true;
  return false;
}

/** Result of server-side fail-closed `"outputs_only"` share filtering (ADR 0374 C6). */
interface FilteredOutputShare {
  readonly canvas: CanvasContents;
  readonly retainedIds: readonly string[];
  readonly omittedIds: readonly string[];
  readonly inferred: boolean;
}

/**
 * Fail-closed `"outputs_only"` snapshot filter (ADR 0374 C6): strips all
 * `"work"` items, private/scaffolding kinds, internal agent metadata, and
 * dangling provenance edges before snapshot persistence or share hydration.
 */
export function filterOutputOnlyCanvas(canvas: CanvasContents): FilteredOutputShare {
  const resolved = resolveCanvasOutputs(canvas);
  const retainedSet = new Set(
    resolved.allOutputs
      .filter((item) => readOutputRole(item) !== "work" && !isPrivateWorkItem(item))
      .map((item) => item.id),
  );

  const nextItems: Record<string, Item> = {};
  const retainedIds: string[] = [];
  const omittedIds: string[] = [];

  for (const [id, item] of Object.entries(canvas.items)) {
    if (!retainedSet.has(id)) {
      omittedIds.push(id);
      continue;
    }
    const cleanProps: Record<string, string> = {};
    for (const [k, v] of Object.entries(item.properties ?? {})) {
      if (shouldScrubShareProperty(k)) continue;
      if (k === "derived-from" || k === "derivedFrom" || k === "parent" || k.startsWith("edge:")) {
        const keptRefs = v
          .split(",")
          .map((s) => s.trim())
          .filter((ref) => ref.length > 0 && retainedSet.has(ref));
        if (keptRefs.length > 0) cleanProps[k] = keptRefs.join(",");
        continue;
      }
      cleanProps[k] = v;
    }
    if (item.containerId && !retainedSet.has(item.containerId)) {
      const { containerId: _dropped, ...rest } = item;
      nextItems[id] = { ...rest, properties: cleanProps };
    } else {
      nextItems[id] = { ...item, properties: cleanProps };
    }
    retainedIds.push(id);
  }

  return {
    canvas: {
      ...canvas,
      items: nextItems,
      threads: {},
      trash: [],
    },
    retainedIds: retainedIds.sort(),
    omittedIds: omittedIds.sort(),
    inferred: resolved.inferred,
  };
}

/* -------------------------------------------------------------------------- */
/* Inverted semantic zoom detent state machine (OS1 ADR 0374 C3)              */
/* -------------------------------------------------------------------------- */

/** Detent progress threshold where the non-blocking cue pill appears. */
const SEMANTIC_ZOOM_CUE_THRESHOLD = 0.45;
/** Detent progress threshold where the view commits a Work <-> Output transition. */
const SEMANTIC_ZOOM_COMMIT_THRESHOLD = 1.0;
/** Cooldown after a committed transition to prevent accidental bounce. */
export const SEMANTIC_ZOOM_COOLDOWN_MS = 650;

/** Active canvas surface view targeted by the semantic zoom detent. */
type SemanticZoomView = "work" | "output";

/** Pure state carried across wheel/pinch events for the semantic zoom detent. */
interface SemanticZoomDetentState {
  readonly progress: number;
  readonly cooldownUntilMs: number;
}

/** One wheel or pinch input sample evaluated by {@link stepSemanticZoomDetent}. */
interface SemanticZoomDetentInput {
  readonly view: SemanticZoomView;
  readonly currentZoom: number;
  readonly fitAllZoom: number;
  /** Positive when zooming out (towards Output), negative when zooming in (towards Work). */
  readonly deltaOut: number;
  /** True for explicit pinch or Ctrl/Cmd+wheel zoom gestures (false for plain scroll). */
  readonly isZoomGesture: boolean;
  readonly nowMs: number;
}

/** Result emitted by {@link stepSemanticZoomDetent}. */
interface SemanticZoomDetentStep {
  readonly state: SemanticZoomDetentState;
  readonly intercepted: boolean;
  readonly showCue: boolean;
  readonly transitionTo: SemanticZoomView | null;
}

/** Create the initial zeroed detent state. */
export function createSemanticZoomDetentState(): SemanticZoomDetentState {
  return { progress: 0, cooldownUntilMs: 0 };
}

/**
 * Advance the inverted semantic zoom detent state machine (ADR 0374 C3).
 *
 * - In `"work"` view: never hijacks normal zoom above `fitAllZoom`; accumulates
 *   overscroll pressure only once already at or within epsilon of `fitAllZoom`.
 * - In `"output"` view: never intercepts normal vertical/horizontal scroll
 *   (`!isZoomGesture`); only explicit zoom-in gestures dive back into `"work"`.
 */
export function stepSemanticZoomDetent(
  prev: SemanticZoomDetentState,
  input: SemanticZoomDetentInput,
): SemanticZoomDetentStep {
  if (input.nowMs < prev.cooldownUntilMs) {
    return {
      state: { progress: 0, cooldownUntilMs: prev.cooldownUntilMs },
      intercepted: false,
      showCue: false,
      transitionTo: null,
    };
  }

  if (input.view === "work") {
    const atFitAll = input.currentZoom <= input.fitAllZoom + 0.02;
    if (!input.isZoomGesture || !atFitAll || input.deltaOut <= 0) {
      const decayed = Math.max(0, prev.progress - 0.25);
      return {
        state: { progress: decayed, cooldownUntilMs: 0 },
        intercepted: false,
        showCue: decayed >= SEMANTIC_ZOOM_CUE_THRESHOLD,
        transitionTo: null,
      };
    }
    const nextProgress = Math.min(SEMANTIC_ZOOM_COMMIT_THRESHOLD, prev.progress + input.deltaOut);
    if (nextProgress >= SEMANTIC_ZOOM_COMMIT_THRESHOLD) {
      return {
        state: { progress: 0, cooldownUntilMs: input.nowMs + SEMANTIC_ZOOM_COOLDOWN_MS },
        intercepted: true,
        showCue: false,
        transitionTo: "output",
      };
    }
    return {
      state: { progress: nextProgress, cooldownUntilMs: 0 },
      intercepted: true,
      showCue: nextProgress >= SEMANTIC_ZOOM_CUE_THRESHOLD,
      transitionTo: null,
    };
  }

  // Output view: plain scroll ALWAYS passes straight through to the artifact.
  if (!input.isZoomGesture) {
    return {
      state: { progress: 0, cooldownUntilMs: 0 },
      intercepted: false,
      showCue: false,
      transitionTo: null,
    };
  }

  const deltaIn = -input.deltaOut;
  if (deltaIn <= 0) {
    const decayed = Math.max(0, prev.progress - 0.25);
    return {
      state: { progress: decayed, cooldownUntilMs: 0 },
      intercepted: false,
      showCue: decayed >= SEMANTIC_ZOOM_CUE_THRESHOLD,
      transitionTo: null,
    };
  }

  const nextProgress = Math.min(SEMANTIC_ZOOM_COMMIT_THRESHOLD, prev.progress + deltaIn);
  if (nextProgress >= SEMANTIC_ZOOM_COMMIT_THRESHOLD) {
    return {
      state: { progress: 0, cooldownUntilMs: input.nowMs + SEMANTIC_ZOOM_COOLDOWN_MS },
      intercepted: true,
      showCue: false,
      transitionTo: "work",
    };
  }
  return {
    state: { progress: nextProgress, cooldownUntilMs: 0 },
    intercepted: true,
    showCue: nextProgress >= SEMANTIC_ZOOM_CUE_THRESHOLD,
    transitionTo: null,
  };
}
