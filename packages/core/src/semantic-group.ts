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
 * **Collapsible semantic groups (`@isocan/core/semantic-group`)**
 * (OS1 ADR 0361, `9b3be475`..`3959574a`).
 *
 * Pure, zero-DOM rules for folding a canvas group in place into a compact
 * 360 px editorial card while keeping member `containerId`, edges, comments,
 * canon pins, and layout order intact (zero new ops; stored as canonical JSON
 * on `item.properties[SEMANTIC_COLLAPSE_PROP]`).
 *
 * Kept strictly separate from `group-stack.ts` (`groupLayout.display === "stack"`,
 * the 420×320 fanned card pile): stacked groups are ineligible for semantic
 * collapse so the two presentation modes never collide.
 */

import type { CanvasContents, Item } from "./model.ts";
import { groupChildren, isGroupItem } from "./canvas-groups.ts";
import { isAnnotation } from "./annotation.ts";

/** Item property holding serialized {@link SemanticCollapseState} JSON. */
export const SEMANTIC_COLLAPSE_PROP = "group.semanticCollapse";

/** Fixed editorial card width when semantically collapsed (OS1 ADR 0361). */
export const SEMANTIC_CARD_WIDTH = 360;

/** Max concurrently mounted panels in the sliding accordion strip (ADR 0361 SG-2). */
export const SEMANTIC_ACCORDION_MAX_VISIBLE = 5;

/** Content-aware visual slot kinds for a collapsed group card (ADR 0361 SG-1). */
export type SemanticSlotKind = "visual" | "audio" | "status" | "typographic";

/** Persisted in-place semantic collapse state on a group item. */
export interface SemanticCollapseState {
  readonly collapsed: boolean;
  readonly expandedSize: { readonly width: number; readonly height: number };
  readonly collapsedAt: number;
  readonly headline: string | null;
  readonly summary: string | null;
  readonly summarySource: "auto" | "user";
  readonly summaryStatus: "pending" | "ready" | "error";
  readonly summaryFingerprint: string;
  readonly summaryModel: string | null;
  readonly coverItemId: string | null;
  readonly suggestedCoverItemId: string | null;
}

const STATUS_SLOT_KINDS = new Set(["agent", "session", "terminal", "goal"]);
const VISUAL_SLOT_KINDS = new Set(["image", "video", "sketch", "glb", "model3d", "web"]);
const FORBIDDEN_KEYS = new Set(["__proto__", "constructor", "prototype"]);

const CARD_HEIGHT_BY_SLOT: Readonly<Record<SemanticSlotKind, number>> = {
  visual: 320,
  audio: 196,
  status: 240,
  typographic: 148,
};

function hasOwn(obj: object, key: string): boolean {
  return Object.prototype.hasOwnProperty.call(obj, key);
}

function readNonEmptyString(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : null;
}

function isPrivatePlaceholderItem(item: Pick<Item, "properties">): boolean {
  const props = item.properties ?? {};
  return (
    props.kind === "pointer" ||
    props["pointer.locked"] === "true" ||
    props.sharedPlaceholder === "true"
  );
}

function fnv1a32Hex(input: string): string {
  let hash = 0x811c9dc5;
  for (let i = 0; i < input.length; i += 1) {
    hash ^= input.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  return (hash >>> 0).toString(16).padStart(8, "0");
}

/** Parse and validate serialized {@link SemanticCollapseState} from JSON or an item's properties. */
export function parseSemanticCollapse(
  raw: string | Pick<Item, "properties"> | null | undefined,
): SemanticCollapseState | null {
  const text = typeof raw === "string" ? raw : raw?.properties?.[SEMANTIC_COLLAPSE_PROP];
  if (typeof text !== "string" || !text.trim()) return null;
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    return null;
  }
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return null;
  const rec = parsed as Record<string, unknown>;
  for (const key of Object.keys(rec)) {
    if (FORBIDDEN_KEYS.has(key)) return null;
  }
  if (typeof rec.collapsed !== "boolean") return null;
  const size = rec.expandedSize;
  if (!size || typeof size !== "object" || Array.isArray(size)) return null;
  const width = (size as Record<string, unknown>).width;
  const height = (size as Record<string, unknown>).height;
  if (
    typeof width !== "number" ||
    typeof height !== "number" ||
    !Number.isFinite(width) ||
    !Number.isFinite(height) ||
    width <= 0 ||
    height <= 0
  ) {
    return null;
  }
  if (typeof rec.collapsedAt !== "number" || !Number.isFinite(rec.collapsedAt)) return null;
  const summarySource = rec.summarySource === "user" ? "user" : rec.summarySource === "auto" ? "auto" : null;
  const summaryStatus =
    rec.summaryStatus === "pending" || rec.summaryStatus === "ready" || rec.summaryStatus === "error"
      ? rec.summaryStatus
      : null;
  if (!summarySource || !summaryStatus) return null;
  if (typeof rec.summaryFingerprint !== "string" || !rec.summaryFingerprint) return null;
  return {
    collapsed: rec.collapsed,
    expandedSize: { width, height },
    collapsedAt: rec.collapsedAt,
    headline: hasOwn(rec, "headline") ? readNonEmptyString(rec.headline) : null,
    summary: hasOwn(rec, "summary") ? readNonEmptyString(rec.summary) : null,
    summarySource,
    summaryStatus,
    summaryFingerprint: rec.summaryFingerprint,
    summaryModel: hasOwn(rec, "summaryModel") ? readNonEmptyString(rec.summaryModel) : null,
    coverItemId: hasOwn(rec, "coverItemId") ? readNonEmptyString(rec.coverItemId) : null,
    suggestedCoverItemId: hasOwn(rec, "suggestedCoverItemId")
      ? readNonEmptyString(rec.suggestedCoverItemId)
      : null,
  };
}

/** Serialize {@link SemanticCollapseState} for `item.properties[SEMANTIC_COLLAPSE_PROP]`. */
export function serializeSemanticCollapse(state: SemanticCollapseState): string {
  return JSON.stringify(state);
}

/** True when a group item currently renders in semantically collapsed editorial card mode. */
export function isSemanticCollapsed(item: Pick<Item, "properties"> | null | undefined): boolean {
  return parseSemanticCollapse(item)?.collapsed === true;
}

/**
 * True when a group may enter semantic collapse (ADR 0361):
 * must be a real group with at least one non-annotation child, and must NOT be
 * a stacked card pile (`groupLayout.display === "stack"`).
 */
export function isSemanticCollapseEligible(
  canvas: CanvasContents,
  group: Item | null | undefined,
): boolean {
  if (!group || !isGroupItem(group)) return false;
  if (group.groupLayout?.display === "stack") return false;
  return groupChildren(canvas, group.id).some((child) => !isAnnotation(child));
}

/**
 * Deterministic FNV-1a member fingerprint for cached summary reuse (ADR 0361).
 * Excludes private/locked pointer content so shared canvases never leak hidden
 * member titles or URLs into summary invalidation hashes.
 */
export function memberFingerprint(
  members: readonly Pick<Item, "id" | "title" | "currentVersionId" | "properties">[],
): string {
  const sorted = [...members]
    .filter((m) => !isAnnotation(m as unknown as Item))
    .sort((a, b) => a.id.localeCompare(b.id));
  const lines: string[] = [];
  for (const member of sorted) {
    if (isPrivatePlaceholderItem(member)) {
      lines.push(`${member.id}\0placeholder`);
      continue;
    }
    const props = member.properties ?? {};
    const kind = props.kind ?? "";
    const status = props.status ?? props["job.status"] ?? "";
    const version = member.currentVersionId ?? "";
    lines.push(`${member.id}\0${kind}\0${version}\0${member.title}\0${status}`);
  }
  return `fnv1a-${fnv1a32Hex(lines.join("\n"))}`;
}

/**
 * Pure visual-source predicate (ADR 0361 SG-1): tool/control cards never claim
 * the visual slot unless explicitly overridden by caller logic, and private
 * placeholders/annotations are excluded.
 */
export function hasBasicVisualSource(
  item: Pick<Item, "properties"> & { readonly mimeType?: string | null },
): boolean {
  if (isAnnotation(item as unknown as Item) || isPrivatePlaceholderItem(item)) return false;
  const props = item.properties ?? {};
  if (props["prototype.surfaceMode"] === "magic_tool" || props["controlSurface"] === "true") {
    return false;
  }
  const kind = (props.kind ?? "").toLowerCase();
  if (VISUAL_SLOT_KINDS.has(kind)) {
    if (kind === "image" && props["frame.status"] === "empty") return false;
    return true;
  }
  if (kind === "screen" || kind === "site" || kind === "interface") {
    return Boolean(readNonEmptyString(props.previewUrl ?? props.posterUrl ?? props["prototype.tier"]));
  }
  const mime = (item.mimeType ?? props.mimeType ?? "").toLowerCase();
  return mime.startsWith("image/") || mime.startsWith("video/");
}

/** Classify the collapsed editorial card visual slot from group members (ADR 0361 SG-1). */
export function classifySemanticSlot<
  T extends Pick<Item, "properties"> & { readonly mimeType?: string | null },
>(members: readonly T[], hasVisual: (member: T) => boolean = hasBasicVisualSource): SemanticSlotKind {
  const safe = members.filter((m) => !isAnnotation(m as unknown as Item) && !isPrivatePlaceholderItem(m));
  if (safe.length === 0) return "typographic";
  if (safe.some(hasVisual)) return "visual";
  if (safe.every((m) => (m.properties?.kind ?? "").toLowerCase() === "audio")) return "audio";
  if (safe.every((m) => STATUS_SLOT_KINDS.has((m.properties?.kind ?? "").toLowerCase()))) {
    return "status";
  }
  return "typographic";
}

/** Suggested editorial card size for a given visual slot kind. */
export function semanticCardSizeHint(slot: SemanticSlotKind): { width: number; height: number } {
  return { width: SEMANTIC_CARD_WIDTH, height: CARD_HEIGHT_BY_SLOT[slot] };
}

/**
 * Select the active cover item ID for a collapsed visual group:
 * explicit `coverItemId` > pinned/canon member > `suggestedCoverItemId` > first visual member.
 */
export function pickSemanticCover(opts: {
  visualMembers: readonly Pick<Item, "id" | "properties">[];
  coverItemId?: string | null;
  suggestedCoverItemId?: string | null;
}): string | null {
  const { visualMembers, coverItemId, suggestedCoverItemId } = opts;
  if (visualMembers.length === 0) return null;
  const ids = new Set(visualMembers.map((m) => m.id));
  if (coverItemId && ids.has(coverItemId)) return coverItemId;
  const pinned = visualMembers.find(
    (m) => !isPrivatePlaceholderItem(m) && (m.properties?.pinned === "true" || m.properties?.canon === "true"),
  );
  if (pinned) return pinned.id;
  if (suggestedCoverItemId && ids.has(suggestedCoverItemId)) return suggestedCoverItemId;
  return visualMembers[0]!.id;
}

/** Sliding accordion window indices (at most `maxVisible` panels centered on `activeIndex`, ADR 0361 SG-2). */
export function accordionWindowIndices(
  total: number,
  activeIndex: number,
  maxVisible = SEMANTIC_ACCORDION_MAX_VISIBLE,
): number[] {
  if (total <= 0 || maxVisible <= 0) return [];
  const count = Math.min(total, maxVisible);
  const clamped = Math.max(0, Math.min(total - 1, activeIndex));
  const half = Math.floor(count / 2);
  let start = clamped - half;
  if (start < 0) start = 0;
  if (start + count > total) start = total - count;
  const out: number[] = [];
  for (let i = start; i < start + count; i += 1) out.push(i);
  return out;
}

/** Midpoint-preserving position when collapsing a group into its editorial card (ADR 0361 SG-6). */
export function computeCollapsedCardPosition(
  groupPos: { readonly x: number; readonly y: number },
  expandedSize: { readonly width: number; readonly height: number },
  cardSize: { readonly width: number; readonly height: number },
): { x: number; y: number } {
  return {
    x: Math.round(groupPos.x + (expandedSize.width - cardSize.width) / 2),
    y: Math.round(groupPos.y + (expandedSize.height - cardSize.height) / 2),
  };
}

/** Midpoint-preserving position when expanding a collapsed editorial card back into a group (ADR 0361 SG-6). */
export function computeExpandedGroupPosition(
  cardPos: { readonly x: number; readonly y: number },
  cardSize: { readonly width: number; readonly height: number },
  expandedSize: { readonly width: number; readonly height: number },
): { x: number; y: number } {
  return {
    x: Math.round(cardPos.x + (cardSize.width - expandedSize.width) / 2),
    y: Math.round(cardPos.y + (cardSize.height - expandedSize.height) / 2),
  };
}

/**
 * Create the initial {@link SemanticCollapseState} for instant zero-network-wait
 * collapse (ADR 0361 SG-3 & SG-5):
 * 1. Explicit summary wins immediately (`ready`).
 * 2. User-edited summaries (`summarySource === "user"`) are locked across re-collapses.
 * 3. Matching `summaryFingerprint` reuses a previously cached auto summary.
 * 4. Otherwise enters `pending` for async summary fill.
 */
export function createInitialSemanticCollapse(opts: {
  expandedSize: { readonly width: number; readonly height: number };
  fingerprint: string;
  previous?: SemanticCollapseState | null;
  title?: string | null;
  summary?: string | null;
  summarySource?: "auto" | "user";
  now?: number;
}): SemanticCollapseState {
  const now = opts.now ?? Date.now();
  const prev = opts.previous ?? null;
  const explicitSummary = readNonEmptyString(opts.summary);
  const explicitTitle = readNonEmptyString(opts.title);
  const expandedSize = { width: opts.expandedSize.width, height: opts.expandedSize.height };

  if (explicitSummary !== null) {
    return {
      collapsed: true,
      expandedSize,
      collapsedAt: now,
      headline: explicitTitle ?? prev?.headline ?? null,
      summary: explicitSummary,
      summarySource: opts.summarySource ?? "auto",
      summaryStatus: "ready",
      summaryFingerprint: opts.fingerprint,
      summaryModel: null,
      coverItemId: prev?.coverItemId ?? null,
      suggestedCoverItemId: prev?.suggestedCoverItemId ?? null,
    };
  }

  if (prev && prev.summarySource === "user" && prev.summary !== null) {
    return {
      ...prev,
      collapsed: true,
      expandedSize,
      collapsedAt: now,
      headline: explicitTitle ?? prev.headline,
      summaryStatus: "ready",
      summaryFingerprint: opts.fingerprint,
    };
  }

  if (
    prev &&
    prev.summaryStatus === "ready" &&
    prev.summary !== null &&
    prev.summaryFingerprint === opts.fingerprint
  ) {
    return {
      ...prev,
      collapsed: true,
      expandedSize,
      collapsedAt: now,
      headline: explicitTitle ?? prev.headline,
    };
  }

  return {
    collapsed: true,
    expandedSize,
    collapsedAt: now,
    headline: explicitTitle ?? (prev?.summaryFingerprint === opts.fingerprint ? prev.headline : null),
    summary: null,
    summarySource: "auto",
    summaryStatus: "pending",
    summaryFingerprint: opts.fingerprint,
    summaryModel: null,
    coverItemId: prev?.coverItemId ?? null,
    suggestedCoverItemId: null,
  };
}
