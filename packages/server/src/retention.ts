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

import type { Canvas } from "@isocan/core";
import type { Engine } from "./engine.ts";
import type { Store } from "./store.ts";

const DAY_MS = 24 * 60 * 60 * 1000;
const NON_NEGATIVE_INT = /^\d+$/;

/** Lifecycle trigger recorded on a retention tombstone to distinguish automatic expiry from manual takedowns. */
export type RetentionPurgeReason = "inactive" | "deleted";

/** Operator-configured day cutoffs governing when hosted canvases age out under `sweepRetention`. */
export interface RetentionPolicy {
  /** Purge live canvases with no persisted ops or metadata updates for at least this many days (read-only views are not tracked; `0` disables). */
  inactiveDays: number;
  /** Purge soft-deleted canvases whose `deletedAt` is at least this many days old (`0` disables). */
  deletedDays: number;
}

/** Per-canvas accounting entry emitted after an expired canvas is erased, for sweep logging and tests. */
export interface RetentionPurgedRow {
  canvasId: string;
  reason: RetentionPurgeReason;
  bytes: number;
  ops: number;
  objects: number;
}

/** Per-canvas failure captured so one failing canvas cannot abort the remainder of a sweep pass. */
export interface RetentionErrorRow {
  canvasId: string;
  reason: RetentionPurgeReason;
  error: string;
}

/** Outcome returned by a single `sweepRetention` pass so callers can report counts and isolated errors. */
export interface RetentionReport {
  purged: RetentionPurgedRow[];
  errors: RetentionErrorRow[];
}

function parseRetentionDays(
  raw: string | undefined,
  envName: string,
  warn: (message: string) => void,
): number {
  const trimmed = raw?.trim() ?? "";
  if (trimmed === "") return 0;
  const parsed = NON_NEGATIVE_INT.test(trimmed) ? Number(trimmed) : NaN;
  if (!Number.isSafeInteger(parsed) || !Number.isSafeInteger(parsed * DAY_MS)) {
    warn(`isocan: ignoring invalid ${envName}=${JSON.stringify(raw)} (expected safe non-negative integer days)`);
    return 0;
  }
  return parsed;
}

/**
 * Read canvas-lifecycle retention thresholds from environment variables.
 * Both default to `0` (disabled) so local file homes and unconfigured
 * self-hosted deployments keep canvases until deleted explicitly.
 */
export function retentionPolicyFromEnv(
  env: NodeJS.ProcessEnv = process.env,
  warn: (message: string) => void = (message) => console.warn(message),
): RetentionPolicy {
  return {
    inactiveDays: parseRetentionDays(env["ISOCAN_INACTIVE_RETENTION_DAYS"], "ISOCAN_INACTIVE_RETENTION_DAYS", warn),
    deletedDays: parseRetentionDays(env["ISOCAN_DELETED_RETENTION_DAYS"], "ISOCAN_DELETED_RETENTION_DAYS", warn),
  };
}

function parseTimestampMs(value: unknown): number | null {
  if (typeof value !== "string" || value === "") return null;
  const ms = Date.parse(value);
  return Number.isFinite(ms) ? ms : null;
}

function latestTimestampMs(...values: unknown[]): number | null {
  let latest: number | null = null;
  for (const value of values) {
    const ms = parseTimestampMs(value);
    if (ms !== null && (latest === null || ms > latest)) latest = ms;
  }
  return latest;
}

function canvasUpdatedAt(canvas: Canvas): string | undefined {
  return (canvas as Canvas & { updatedAt?: string }).updatedAt;
}

/**
 * Enforce configured canvas-lifecycle retention windows using whole-canvas
 * purging rather than raw per-record TTLs, preserving oplog and blob integrity
 * for every active canvas.
 */
export async function sweepRetention(options: {
  engine: Pick<Engine, "drop"> & Partial<Pick<Engine, "runExclusive">>;
  store: Store;
  policy: RetentionPolicy;
  onPurged?: (canvasId: string) => void;
  now?: () => number;
  keepGoing?: () => boolean;
}): Promise<RetentionReport> {
  const report: RetentionReport = { purged: [], errors: [] };
  const { engine, store, policy } = options;
  if (policy.inactiveDays <= 0 && policy.deletedDays <= 0) return report;
  if (!store.purgeExpiredCanvas) return report;

  const nowMs = (options.now ?? Date.now)();
  const keepGoing = options.keepGoing ?? (() => true);
  const runSerialized = <T>(id: string, work: () => Promise<T>): Promise<T> =>
    engine.runExclusive ? engine.runExclusive(id, work) : work();
  const evict = (id: string) => {
    engine.drop(id);
    options.onPurged?.(id);
  };
  const attemptedPending = new Set<string>();

  const purgeOne = async (id: string, reason: RetentionPurgeReason, cutoffIso?: string) => {
    try {
      const result = await runSerialized(id, async () => {
        try {
          const erased = await store.purgeExpiredCanvas!(
            id,
            reason,
            cutoffIso !== undefined ? { cutoffIso } : undefined,
          );
          if (erased !== null) evict(id);
          return erased;
        } catch (err) {
          // If the tombstone committed before erasure threw, evict inside the
          // canvas queue so no subsequent request keeps serving it from memory.
          if (store.purgedAt && (await store.purgedAt(id).catch(() => null)) !== null) {
            evict(id);
          }
          throw err;
        }
      });
      if (result !== null) {
        report.purged.push({
          canvasId: id,
          reason,
          bytes: result.bytes,
          ops: result.ops,
          objects: result.objects,
        });
      }
    } catch (err) {
      report.errors.push({
        canvasId: id,
        reason,
        error: err instanceof Error ? err.message : String(err),
      });
    }
  };

  // Finish any tombstoned purges left incomplete by an earlier crash or transient storage failure.
  if (store.listPendingPurges) {
    const pending = await store.listPendingPurges();
    for (const entry of pending) {
      if (!keepGoing()) break;
      attemptedPending.add(entry.id);
      await purgeOne(entry.id, entry.reason);
    }
  }

  if (policy.inactiveDays > 0 && store.lastActivityAt) {
    const cutoffMs = nowMs - policy.inactiveDays * DAY_MS;
    const cutoffIso = new Date(cutoffMs).toISOString();
    const canvases = await store.listCanvases();
    for (const canvas of canvases) {
      if (!keepGoing()) break;
      if (attemptedPending.has(canvas.id)) continue;
      try {
        const metaMs = latestTimestampMs(canvasUpdatedAt(canvas), canvas.createdAt);
        if (metaMs === null || metaMs > cutoffMs) continue;
        if ((await store.purgedAt(canvas.id)) !== null) continue;
        if (store.takenDownAt && (await store.takenDownAt(canvas.id)) !== null) continue;
        // Double-check the newest op before purging so a canvas whose metadata
        // `updatedAt` lagged behind (or predates backfilling) is never dropped.
        const opStamp = await store.lastActivityAt(canvas.id);
        if (opStamp === "unknown") continue;
        const effectiveMs = latestTimestampMs(canvasUpdatedAt(canvas), canvas.createdAt, opStamp);
        if (effectiveMs === null || effectiveMs > cutoffMs) continue;
      } catch (err) {
        report.errors.push({
          canvasId: canvas.id,
          reason: "inactive",
          error: err instanceof Error ? err.message : String(err),
        });
        continue;
      }
      await purgeOne(canvas.id, "inactive", cutoffIso);
    }
  }

  if (policy.deletedDays > 0 && store.listSoftDeletedCanvases) {
    const cutoffMs = nowMs - policy.deletedDays * DAY_MS;
    const cutoffIso = new Date(cutoffMs).toISOString();
    const deleted = await store.listSoftDeletedCanvases();
    for (const entry of deleted) {
      if (!keepGoing()) break;
      if (attemptedPending.has(entry.id)) continue;
      const deletedMs = parseTimestampMs(entry.deletedAt);
      if (deletedMs === null || deletedMs > cutoffMs) continue;
      await purgeOne(entry.id, "deleted", cutoffIso);
    }
  }

  return report;
}
