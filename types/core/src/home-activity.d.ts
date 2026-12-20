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
 * **Home filtering, session activity ranking, inbox caps, and switcher
 * disclosure helpers (`@isocan/core/home-activity`).**
 *
 * Pure, dependency-free projection rules ported from OS1 ADR 0338 (Home
 * filtering & session activity) and ADR 0333 amendment (dynamic ordering,
 * collapsible sections, preview caps) with zero new ops and zero Postgres.
 */
import type { Canvas } from "./model.js";
/** Initial visible rows in the Home waiting Inbox before expanding (OS1 `cbce6d3d`). */
export declare const HOME_INBOX_INITIAL_CAP = 3;
/** Maximum rows shown without scrolling once the Home Inbox is expanded (OS1 `cbce6d3d`). */
export declare const HOME_INBOX_EXPANDED_CAP = 10;
/** Maximum cards in the cross-space Recent row at the top of Home (OS1 ADR 0338). */
export declare const HOME_RECENT_CAP = 6;
/** Initial cards per open space section in grid view before `Show N more` (OS1 ADR 0338). */
export declare const HOME_SPACE_GRID_CAP = 6;
/** Initial rows per open space section in list view before `Show N more` (OS1 ADR 0338). */
export declare const HOME_SPACE_LIST_CAP = 15;
/** Initial items shown per open group in switcher dropdowns (OS1 ADR 0333 amendment). */
export declare const SWITCHER_PREVIEW_CAP = 3;
/** Maximum persisted collapsed-group ids to bound local storage size. */
export declare const MAX_COLLAPSED_GROUP_IDS = 200;
/** Supported Home quick-filter chips (OS1 ADR 0338). */
export declare const HOME_FILTERS: readonly ["all", "working", "needs-you", "shared", "archived"];
/** Union of supported Home quick-filter chip identifiers. */
export type HomeFilter = (typeof HOME_FILTERS)[number];
/** Display label for each Home quick-filter chip. */
export declare const HOME_FILTER_LABEL: Record<HomeFilter, string>;
/** Parse a `?filter=` URL parameter into a valid `HomeFilter` (defaults to `"all"`). */
export declare function parseHomeFilter(raw: string | null | undefined): HomeFilter;
/** Serialize a `HomeFilter` for `?filter=` URL state (`null` removes the param for `"all"`). */
export declare function homeFilterQueryParam(filter: HomeFilter): string | null;
/** Live cross-canvas activity signal merged from home inbox, presence, and local open history. */
export interface CanvasActivitySignal {
    readonly working?: boolean;
    readonly needsYou?: boolean;
    /** Epoch milliseconds when this viewer last opened the canvas. */
    readonly lastOpenedAt?: number;
    /** True when the canvas belongs to another owner and was shared with the viewer. */
    readonly shared?: boolean;
}
/** Map from canvas id to its merged cross-canvas activity signal. */
export type CanvasActivityMap = Readonly<Record<string, CanvasActivitySignal | undefined>>;
/** Safe own-property lookup against an activity map (immune to prototype keys). */
export declare function activityFor(signals: CanvasActivityMap | null | undefined, canvasId: string): CanvasActivitySignal | undefined;
/**
 * Effective recency score in epoch ms: the newer of when the canvas changed
 * (`updatedAt`) and when this person last opened it (`lastOpenedAt`).
 */
export declare function effectiveActivityMs(canvas: Pick<Canvas, "updatedAt">, signal?: CanvasActivitySignal): number;
/**
 * Order canvases for Recent rows, flat filter results, and switchers (OS1 ADR 0338 / 0333):
 * 1. Optional `activeId` promoted to #1 (switcher mode)
 * 2. Working canvases first (`signal.working === true`)
 * 3. `effectiveActivityMs` descending
 * 4. `updatedAt` descending, `createdAt` descending, `id` ascending
 */
export declare function sortCanvasesByActivity<T extends Pick<Canvas, "id" | "updatedAt" | "createdAt">>(canvases: readonly T[], signals?: CanvasActivityMap, activeId?: string | null): T[];
/** Minimal space shape needed for activity ranking. */
export interface RankableSpace {
    readonly id: string;
    readonly name: string;
    readonly canvasIds: readonly string[];
}
/**
 * Rank space sections by most recent activity across their live canvases
 * (busy spaces first, then highest `effectiveActivityMs`, falling back to
 * alphabetical name order and id tie-breaker).
 */
export declare function rankSpacesByActivity<S extends RankableSpace>(spaces: readonly S[], canvases: readonly Pick<Canvas, "id" | "updatedAt" | "properties">[], signals?: CanvasActivityMap): S[];
/** Filter canvases according to the active Home quick-filter chip. */
export declare function filterCanvasesByChip<T extends Pick<Canvas, "id" | "properties">>(canvases: readonly T[], filter: HomeFilter, signals?: CanvasActivityMap): T[];
/** Per-chip canvas match counts for the Home filter bar. */
export interface HomeFilterCounts {
    readonly all: number;
    readonly working: number;
    readonly needsYou: number;
    readonly shared: number;
    readonly archived: number;
}
/** Count canvases matching each Home filter chip (a canvas can match both `working` and `needsYou`). */
export declare function countHomeFilterMatches(canvases: readonly Pick<Canvas, "id" | "properties">[], signals?: CanvasActivityMap): HomeFilterCounts;
/** Build the cross-space Recent row (live canvases, busy first, up to `limit`). */
export declare function buildRecentCanvases<T extends Pick<Canvas, "id" | "updatedAt" | "createdAt" | "properties">>(canvases: readonly T[], signals?: CanvasActivityMap, limit?: number): T[];
/** Sliced Home Inbox view applying the 3/10/scroll rule. */
export interface InboxSlice<T> {
    readonly visible: readonly T[];
    readonly hiddenCount: number;
    /** True when expanded beyond the 10-row visual cap and the list should scroll internally. */
    readonly scrollable: boolean;
    readonly total: number;
}
/**
 * Cap Home Inbox rows at 3 collapsed; when expanded, show all rows inside a
 * scrollable viewport capped to 10 visible rows (OS1 `cbce6d3d`).
 */
export declare function sliceInboxItems<T>(items: readonly T[], expanded: boolean, initialCap?: number, scrollThreshold?: number): InboxSlice<T>;
/** Sliced collapsible space/switcher section result. */
export interface PreviewGroupSlice<T> {
    readonly visible: readonly T[];
    readonly hiddenCount: number;
}
/**
 * Cap items in a collapsible space or switcher section unless expanded or
 * actively filtering/searching (OS1 ADR 0333 / 0338).
 */
export declare function slicePreviewGroup<T>(items: readonly T[], opts: {
    expanded: boolean;
    filtering?: boolean;
    limit?: number;
}): PreviewGroupSlice<T>;
/** Prototype-safe parser for persisted collapsed space/section IDs. */
export declare function parseCollapsedIds(raw: string | null | undefined): string[];
/** Serialize collapsed group IDs deterministically (bounded to `MAX_COLLAPSED_GROUP_IDS`). */
export declare function serializeCollapsedIds(ids: readonly string[]): string;
/** Toggle one group ID in an immutable collapsed-IDs list. */
export declare function toggleCollapsedId(ids: readonly string[], id: string): string[];
/** Hard cap of active proactive `"prepared"` canvases per account (OS1 ADR 0373 B3). */
export declare const MAX_PREPARED_CANVASES = 2;
/** Exhaustive autonomous proactive trigger kinds permitted in v1 (ADR 0373 B4). */
export declare const CHIEF_TRIGGER_KINDS: readonly ["morning_brief", "task_completion", "canvas_hygiene"];
/** Exhaustive Global Thread routing shapes (ADR 0373 B2). */
export declare const GLOBAL_TASK_ROUTES: readonly ["inline_qa", "foreground_canvas", "background_canvas"];
/** Actions that ALWAYS require explicit user click confirmation and fail closed in autonomous runs (ADR 0373 B6). */
export declare const AUTONOMY_CONFIRM_ACTIONS: readonly ["send_external_message", "share_canvas", "write_external_doc", "archive_canvas"];
/** Return active `"prepared"` canvases capped at {@link MAX_PREPARED_CANVASES} in recency order. */
export declare function selectPreparedShelfCanvases<T extends Pick<Canvas, "id" | "updatedAt" | "createdAt" | "properties">>(canvases: readonly T[]): T[];
/** True when a proactive job may create another `"prepared"` canvas without exceeding {@link MAX_PREPARED_CANVASES}. */
export declare function canAddPreparedCanvas(canvases: readonly Pick<Canvas, "id" | "properties">[]): boolean;
/** Deliverable target resolved by {@link resolveDeliverableLink}. */
interface DeliverableLinkResolution {
    readonly primaryUrl: string;
    readonly primaryLabel: string;
    readonly kind: "site" | "workspace" | "output" | "focus" | "canvas";
    readonly canvasUrl: string;
}
/**
 * Link-first deliverable resolver (OS1 ADR 0373 B5): prioritizes direct usable
 * outputs before the raw canvas so notifications and summaries open the finished
 * deliverable in one click:
 * 1. Published standalone site / prototype URL (`https:`)
 * 2. Primary linked Google Doc / Slides URL (`https:`)
 * 3. Canvas Output Mode URL (`?view=output`, when `outputModeEnabled` is true)
 * 4. Focused primary artifact deep link
 * 5. Canvas URL fallback
 */
export declare function resolveDeliverableLink(opts: {
    readonly canvasUrl: string;
    readonly siteUrl?: string | null;
    readonly workspaceUrl?: string | null;
    readonly focusItemUrl?: string | null;
    readonly outputModeEnabled?: boolean;
}): DeliverableLinkResolution;
/**
 * Enforce the Chief-of-Staff autonomy boundary (OS1 ADR 0373 B6): external
 * non-owner messages, canvas sharing, external doc edits, and canvas archiving
 * fail closed in autonomous runs unless backed by an explicit user click
 * confirmation token bound to `(action, targetId, actorId)`.
 */
export declare function evaluateChiefAutonomyAction(opts: {
    readonly action: string;
    readonly autonomous: boolean;
    readonly targetId: string;
    readonly actorId: string;
    readonly confirmation?: {
        readonly action: string;
        readonly targetId: string;
        readonly actorId: string;
        readonly confirmedByClick: boolean;
    } | null;
}): {
    readonly allowed: true;
} | {
    readonly allowed: false;
    readonly reason: "confirmation_required" | "confirmation_mismatch";
};
/** Quiet-hours window configuration (OS1 ADR 0373 B6). */
interface QuietHoursWindow {
    readonly enabled: boolean;
    /** Hour of day `[0..23]` when quiet hours begin. */
    readonly startHour: number;
    /** Hour of day `[0..23]` when quiet hours end. */
    readonly endHour: number;
}
/** True when `localHour` (`0..23`) falls inside an enabled quiet-hours window (supports midnight wrap). */
export declare function isWithinQuietHours(window: QuietHoursWindow | null | undefined, localHour: number): boolean;
/**
 * Calm notification batching rule (OS1 ADR 0373 B6): immediate outbound pings
 * may fire only for `task_completion` and blocking `agent_question` events, and
 * non-blocking pings generated during quiet hours defer to the morning brief.
 */
export declare function shouldSendImmediatePing(opts: {
    readonly eventKind: "task_completion" | "agent_question" | "morning_brief" | "hygiene_digest" | "proactive_suggestion";
    readonly quietHours?: QuietHoursWindow | null;
    readonly localHour?: number;
    /** True when the user is already active on the target canvas (presence-mute). */
    readonly activeOnCanvas?: boolean;
}): {
    readonly sendNow: boolean;
    readonly reason: "deliver" | "batched_to_brief" | "deferred_quiet_hours" | "presence_muted";
};
/** Hard token budget for the compact Global Atlas injected into the Chief orchestrator (ADR 0378 D1). */
export declare const GLOBAL_ATLAS_TOKEN_BUDGET = 1500;
/** Input descriptor for one canvas inside {@link buildGlobalAtlas}. */
interface GlobalAtlasCanvasInput {
    readonly id: string;
    readonly title: string;
    readonly spaceId?: string | null;
    readonly spaceTitle?: string | null;
    readonly updatedAt: string;
    readonly running?: boolean;
    readonly needsYouCount?: number;
    readonly prepared?: boolean;
    readonly shared?: boolean;
}
/** Result of packing the bounded Global Atlas (ADR 0378 D1/D6A). */
interface GlobalAtlasResult {
    readonly text: string;
    readonly tokensEstimate: number;
    readonly includedCanvasIds: readonly string[];
    readonly truncated: boolean;
}
/**
 * Filter canvases to those with active/running background agent work for the
 * existing Workspace/Session switcher (zero new top-bar pills; ADR 0378 D7).
 */
export declare function filterActiveRunningCanvases<T extends {
    readonly id: string;
    readonly running?: boolean;
    readonly activeAgents?: number;
}>(canvases: readonly T[]): T[];
/**
 * Build a bounded (`<= GLOBAL_ATLAS_TOKEN_BUDGET` tokens) Global Atlas of
 * private canvases for cross-canvas orchestration (OS1 ADR 0378 D1/D6A):
 * - Ranks the active workspace first, then running / needs-you / recent canvases.
 * - Excludes shared canvases from private cross-workspace synthesis by default.
 */
export declare function buildGlobalAtlas(opts: {
    readonly canvases: readonly GlobalAtlasCanvasInput[];
    readonly activeSpaceId?: string | null;
    readonly activeCanvasId?: string | null;
    readonly tokenBudget?: number;
}): GlobalAtlasResult;
export {};
