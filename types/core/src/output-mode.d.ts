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
import type { CanvasContents, Item } from "./model.js";
import type { Operation } from "./ops.js";
/** Exhaustive output-lens role tags stored on `item.properties.outputRole` (ADR 0374 C2). */
export declare const OUTPUT_ROLES: readonly ["primary", "deliverable", "work"];
/** Union of valid `outputRole` values. */
export type OutputRole = (typeof OUTPUT_ROLES)[number];
/** Supported share visibility scopes (ADR 0374 C6; new shares default to `"outputs_only"`). */
declare const SHARE_SCOPES: readonly ["outputs_only", "full_canvas"];
/** Union of supported share scopes. */
type ShareScope = (typeof SHARE_SCOPES)[number];
/** Default share scope so private proof-of-work items never leak unintentionally. */
export declare const DEFAULT_SHARE_SCOPE: ShareScope;
/** Normalize an untrusted string to a valid {@link OutputRole}, or `null`. */
export declare function normalizeOutputRole(raw: string | null | undefined): OutputRole | null;
/** Read the explicit {@link OutputRole} stored on an item, or `null` when untagged. */
export declare function readOutputRole(item: Pick<Item, "properties">): OutputRole | null;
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
export declare function planOutputRoleUpdate(canvas: CanvasContents, itemId: string, role: OutputRole | null): OutputRoleUpdatePlan;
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
export declare function resolveCanvasOutputs(canvas: CanvasContents): ResolvedCanvasOutputs;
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
export declare function filterOutputOnlyCanvas(canvas: CanvasContents): FilteredOutputShare;
/** Cooldown after a committed transition to prevent accidental bounce. */
export declare const SEMANTIC_ZOOM_COOLDOWN_MS = 650;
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
export declare function createSemanticZoomDetentState(): SemanticZoomDetentState;
/**
 * Advance the inverted semantic zoom detent state machine (ADR 0374 C3).
 *
 * - In `"work"` view: never hijacks normal zoom above `fitAllZoom`; accumulates
 *   overscroll pressure only once already at or within epsilon of `fitAllZoom`.
 * - In `"output"` view: never intercepts normal vertical/horizontal scroll
 *   (`!isZoomGesture`); only explicit zoom-in gestures dive back into `"work"`.
 */
export declare function stepSemanticZoomDetent(prev: SemanticZoomDetentState, input: SemanticZoomDetentInput): SemanticZoomDetentStep;
export {};
