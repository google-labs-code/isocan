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
import type { Engine } from "./engine.js";
import type { Store } from "./store.js";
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
/**
 * Read canvas-lifecycle retention thresholds from environment variables.
 * Both default to `0` (disabled) so local file homes and unconfigured
 * self-hosted deployments keep canvases until deleted explicitly.
 */
export declare function retentionPolicyFromEnv(env?: NodeJS.ProcessEnv, warn?: (message: string) => void): RetentionPolicy;
/**
 * Enforce configured canvas-lifecycle retention windows using whole-canvas
 * purging rather than raw per-record TTLs, preserving oplog and blob integrity
 * for every active canvas.
 */
export declare function sweepRetention(options: {
    engine: Pick<Engine, "drop"> & Partial<Pick<Engine, "runExclusive">>;
    store: Store;
    policy: RetentionPolicy;
    onPurged?: (canvasId: string) => void;
    now?: () => number;
    keepGoing?: () => boolean;
}): Promise<RetentionReport>;
