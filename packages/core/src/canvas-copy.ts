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

import { isArea } from "./area.ts";
import { FILE_PROP, VISUAL_FILE_PROP } from "./backing.ts";
import { groupCopyAction } from "./canvas-group-copy.ts";
import { groupFootprint, isGroupItem } from "./canvas-group-kit.ts";
import type { GroupAction } from "./canvas-group-types.ts";
import { groupSelectionRoots } from "./canvas-groups.ts";
import { copyProperties } from "./duplicate.ts";
import { edgeLabelProperty, isEdgeReferenceProperty } from "./edges.ts";
import { OpValidationError } from "./errors.ts";
import { CREDENTIAL_REF_PROP } from "./keys.ts";
import { PARENT_PROP } from "./lineage.ts";
import { MEMORY_PERSONAL, MEMORY_PROP, memoryOf } from "./memory-link.ts";
import type { Canvas, CanvasContents, Item } from "./model.ts";
import { emptyCanvas, visualFaceOf } from "./model.ts";
import { modules } from "./modules.ts";
import type { Operation } from "./ops.ts";
import { SHELVED_PROP } from "./shelf.ts";
import { DESK_OF_PROP } from "./sprint.ts";
import { CURSOR_PROP, GROUND_PROP, THEME_ANCHOR_PROP, groundOf } from "./theme.ts";

const SHA256 = /^[0-9a-f]{64}$/;

/** Why an item on the source canvas was left out of a canvas copy. */
export type SkippedCopyReason =
  | "personal-link"
  | "inaccessible-linked-canvas"
  | "inaccessible-blob"
  | "missing-version";

/** One item left out of a canvas copy, with a plain-language reason. */
export interface SkippedCopyItem {
  itemId: string;
  title: string;
  reason: SkippedCopyReason;
  detail: string;
}

/** One content-addressed blob a canvas copy needs to carry over. */
export interface CanvasCopyBlobRef {
  blobHash: string;
  mimeType: string;
  filename: string;
  /** True when the hash came from a property rather than a version face. */
  fromProperty?: boolean;
}

/** The surviving items, root ids, and skipped items for a whole-canvas copy. */
export interface CanvasCopyPlan {
  items: Item[];
  rootIds: string[];
  skipped: SkippedCopyItem[];
}

/** Suggested default name when copying a canvas. */
export function defaultCanvasCopyTitle(sourceTitle: string): string {
  const base = sourceTitle.trim() || "Untitled";
  return `Copy of ${base}`;
}

/**
 * Copy canvas-level properties (background theme, custom ground, cursor,
 * deck transition, UI tweaks, custom properties), stripping instance-only
 * state that should never transfer to a fresh copy.
 */
export function copyCanvasProperties(
  properties: Record<string, string> | undefined,
  options: { dropGround?: boolean } = {},
): Record<string, string> {
  const carried = { ...(properties ?? {}) };
  // A copy starts live, not archived, and is not another sprint's desk.
  delete carried[SHELVED_PROP];
  delete carried[DESK_OF_PROP];
  if (options.dropGround) {
    delete carried[GROUND_PROP];
    delete carried[CURSOR_PROP];
    delete carried[THEME_ANCHOR_PROP];
  }
  return carried;
}

/** Strip item properties that bind to a local file or secret credential. */
function stripNonTransferableItemProps(properties: Record<string, string>): Record<string, string> {
  const next = { ...properties };
  delete next[FILE_PROP];
  delete next[VISUAL_FILE_PROP];
  delete next[CREDENTIAL_REF_PROP];
  return next;
}

/**
 * Choose which live items can be copied and keep group membership valid when
 * any item (such as a personal memory link or an unreadable blob) is skipped.
 */
export function planCanvasCopyItems(
  canvas: CanvasContents,
  options: {
    extraSkipped?: ReadonlyMap<string, { reason: SkippedCopyReason; detail: string }>;
  } = {},
): CanvasCopyPlan {
  const all = Object.values(canvas.items).sort(
    (a, b) => a.y - b.y || a.x - b.x || a.id.localeCompare(b.id),
  );
  const skipped: SkippedCopyItem[] = [];
  const skippedIds = new Set<string>();

  for (const item of all) {
    if (memoryOf(item) === MEMORY_PERSONAL || item.properties?.[MEMORY_PROP] === MEMORY_PERSONAL) {
      skippedIds.add(item.id);
      skipped.push({
        itemId: item.id,
        title: item.title || "Personal canvas link",
        reason: "personal-link",
        detail: "Personal canvas links do not transfer to a copy.",
      });
      continue;
    }
    const extra = options.extraSkipped?.get(item.id);
    if (extra) {
      skippedIds.add(item.id);
      skipped.push({
        itemId: item.id,
        title: item.title || item.id,
        reason: extra.reason,
        detail: extra.detail,
      });
      continue;
    }
    const current = item.versions.find((v) => v.id === item.currentVersionId);
    if (!current) {
      skippedIds.add(item.id);
      skipped.push({
        itemId: item.id,
        title: item.title || item.id,
        reason: "missing-version",
        detail: "Item has no readable current version.",
      });
    }
  }

  // Repair containerId when an ancestor group was skipped so the copied forest
  // never references a missing group.
  const survivingContainer = (containerId: string | undefined): string | undefined => {
    let cur = containerId;
    const seen = new Set<string>();
    while (cur && !seen.has(cur)) {
      seen.add(cur);
      if (!skippedIds.has(cur) && canvas.items[cur] && isGroupItem(canvas.items[cur]!)) {
        return cur;
      }
      cur = canvas.items[cur]?.containerId;
    }
    return undefined;
  };

  const items: Item[] = [];
  for (const item of all) {
    if (skippedIds.has(item.id)) continue;
    const cloned = structuredClone(item);
    const parent = survivingContainer(cloned.containerId);
    if (parent) cloned.containerId = parent;
    else delete cloned.containerId;
    items.push(cloned);
  }

  const plannedCanvas: CanvasContents = {
    ...emptyCanvas(),
    items: Object.fromEntries(items.map((item) => [item.id, item])),
  };
  const rootIds = items.length > 0 ? groupSelectionRoots(plannedCanvas, items.map((item) => item.id)) : [];
  return { items, rootIds, skipped };
}

/**
 * Every blob hash an individual item needs: its current version's source face,
 * visual face, named fidelity faces, and any sha256 referenced by its properties.
 */
export function itemCopyBlobRefs(item: Item): CanvasCopyBlobRef[] {
  const refs = new Map<string, CanvasCopyBlobRef>();
  const version = item.versions.find((entry) => entry.id === item.currentVersionId);
  if (version) {
    refs.set(version.blobHash, {
      blobHash: version.blobHash,
      mimeType: version.mimeType,
      filename: version.filename,
    });
    const visual = visualFaceOf(version);
    if (visual.blobHash && !refs.has(visual.blobHash)) {
      refs.set(visual.blobHash, {
        blobHash: visual.blobHash,
        mimeType: visual.mimeType,
        filename: visual.filename,
      });
    }
    if (version.faces) {
      for (const named of Object.values(version.faces)) {
        if (!named || !named.blobHash || refs.has(named.blobHash)) continue;
        refs.set(named.blobHash, {
          blobHash: named.blobHash,
          mimeType: named.mimeType,
          filename: named.filename ?? version.filename,
        });
      }
    }
  }
  for (const value of Object.values(item.properties ?? {})) {
    if (SHA256.test(value) && !refs.has(value)) {
      refs.set(value, {
        blobHash: value,
        mimeType: "application/octet-stream",
        filename: `${value.slice(0, 12)}.bin`,
        fromProperty: true,
      });
    }
  }
  return [...refs.values()];
}

/**
 * Every deduplicated blob hash a canvas copy needs across its surviving items
 * and its custom background image (`ground`), if any.
 */
export function canvasCopyBlobs(
  project: Pick<Canvas, "properties">,
  items: readonly Item[],
): { itemBlobs: CanvasCopyBlobRef[]; groundHash: string | null } {
  const byHash = new Map<string, CanvasCopyBlobRef>();
  for (const item of items) {
    for (const ref of itemCopyBlobRefs(item)) {
      const existing = byHash.get(ref.blobHash);
      // Prefer a typed version face over a property-only fallback so mimeType/filename stay exact.
      if (!existing || (existing.fromProperty && !ref.fromProperty)) {
        byHash.set(ref.blobHash, ref);
      }
    }
  }
  const ground = groundOf(project);
  return {
    itemBlobs: [...byHash.values()],
    groundHash: ground && SHA256.test(ground) ? ground : null,
  };
}

/**
 * Build one atomic `group.change` copy action that reproduces every surviving
 * item and group at its exact original world coordinates.
 */
export function buildCanvasCopyGroupAction(
  sourceCanvasId: string,
  plan: CanvasCopyPlan,
  destinationCanvasId: string,
  options: { newItemId: () => string; newVersionId: () => string },
): Extract<GroupAction, { kind: "copy" }> | null {
  if (plan.items.length === 0) return null;
  const plannedCanvas: CanvasContents = {
    ...emptyCanvas(),
    items: Object.fromEntries(plan.items.map((item) => [item.id, item])),
  };
  const footprints = plan.rootIds.map((id) => groupFootprint(plannedCanvas.items[id]!, plannedCanvas));
  const left = Math.min(...footprints.map((box) => box.x));
  const top = Math.min(...footprints.map((box) => box.y));

  const idMap = new Map<string, string>();
  const allocId = () => options.newItemId();
  const mappedIds = plan.items.map((item) => {
    const nextId = allocId();
    idMap.set(item.id, nextId);
    return nextId;
  });
  let cursor = 0;

  return groupCopyAction(
    { canvasId: sourceCanvasId, rootIds: plan.rootIds, items: plan.items },
    destinationCanvasId,
    {
      newItemId: () => (cursor < mappedIds.length ? mappedIds[cursor++]! : allocId()),
      newVersionId: options.newVersionId,
      at: { x: left, y: top },
      groupPlacement: "exact",
      decorate: (properties, source) => {
        const cleaned = stripNonTransferableItemProps(properties);
        const origParent = source.properties[PARENT_PROP];
        if (origParent && idMap.has(origParent)) {
          cleaned[PARENT_PROP] = idMap.get(origParent)!;
        }
        return cleaned;
      },
    },
  );
}

/**
 * Build ordered `item.add` operations for copying a legacy (non-group) canvas,
 * preserving exact positions, areas, and internal references.
 */
export function buildCanvasCopyLegacyItems(
  plan: CanvasCopyPlan,
  options: { newItemId: () => string; newVersionId: () => string },
): Array<Extract<Operation, { type: "item.add" }>> {
  if (plan.items.length === 0) return [];
  const remap = new Map(plan.items.map((item) => [item.id, options.newItemId()]));
  if (new Set(remap.values()).size !== remap.size) {
    throw new OpValidationError("bad-op", "copy needs distinct new item IDs");
  }
  const references = new Set([
    "parent",
    "annotates",
    "noteFor",
    ...modules().flatMap((module) => module.itemReferenceProperties ?? []),
  ]);
  const families = new Set(modules().flatMap((module) => module.groupIdentityProperties ?? []));
  const familyIds = new Map<string, string>();

  // Areas first so items inside them render on top, annotations/notes last so targets exist first.
  const ordered = [...plan.items].sort((a, b) => {
    const rank = (item: Item) => (isArea(item) ? 0 : item.properties.annotates || item.properties.noteFor ? 2 : 1);
    return rank(a) - rank(b) || a.y - b.y || a.x - b.x || a.id.localeCompare(b.id);
  });

  return ordered.map((item) => {
    const current = item.versions.find((v) => v.id === item.currentVersionId);
    if (!current) {
      throw new OpValidationError("bad-op", `copy cannot read the current version of ${item.id}`);
    }
    const properties = stripNonTransferableItemProps(copyProperties(item, { sameCanvas: false }));
    for (const [key, value] of Object.entries(properties)) {
      const isRef = references.has(key) || isEdgeReferenceProperty(key);
      if (isRef && remap.has(value)) {
        properties[key] = remap.get(value)!;
      } else if (families.has(key)) {
        const identity = `${key}:${value}`;
        if (!familyIds.has(identity)) familyIds.set(identity, options.newItemId());
        properties[key] = familyIds.get(identity)!;
      } else if (isRef) {
        delete properties[key];
        if (isEdgeReferenceProperty(key)) delete properties[edgeLabelProperty(key)];
      }
    }
    const origParent = item.properties[PARENT_PROP];
    if (origParent && remap.has(origParent)) {
      properties[PARENT_PROP] = remap.get(origParent)!;
    }
    if (!properties.annotates) delete properties.region;

    return {
      type: "item.add" as const,
      itemId: remap.get(item.id)!,
      title: item.title,
      description: item.description,
      properties,
      width: item.width,
      height: item.height,
      placement: { x: item.x, y: item.y, chosen: true },
      version: {
        id: options.newVersionId(),
        blobHash: current.blobHash,
        mimeType: current.mimeType,
        filename: current.filename,
        size: current.size,
        ...(current.visual ? { visual: structuredClone(current.visual) } : {}),
        ...(current.faces ? { faces: structuredClone(current.faces) } : {}),
      },
    };
  });
}

/** Shared human-readable summary for both web notices and CLI output. */
export function formatCanvasCopySummary(summary: {
  title: string;
  copiedCount: number;
  skipped: readonly SkippedCopyItem[];
  groundSkipped?: boolean;
}): string {
  const itemWord = summary.copiedCount === 1 ? "item" : "items";
  const parts: string[] = [`Copied “${summary.title}” (${summary.copiedCount} ${itemWord})`];
  if (summary.skipped.length > 0) {
    parts.push(`${summary.skipped.length} skipped`);
  }
  if (summary.groundSkipped) {
    parts.push("custom background unavailable");
  }
  return parts.join(" — ");
}
