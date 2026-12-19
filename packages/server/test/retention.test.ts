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

import { describe, expect, it, vi } from "vitest";
import type { Canvas } from "@isocan/core";
import { stampHtmlShell } from "../src/http.ts";
import { retentionPolicyFromEnv, sweepRetention } from "../src/retention.ts";
import type { PurgeReport, Store } from "../src/store.ts";

const NOW = Date.parse("2026-12-10T00:00:00.000Z");
const daysAgo = (days: number) => new Date(NOW - days * 24 * 60 * 60 * 1000).toISOString();

function makeCanvas(id: string, createdAt: string, updatedAt?: string): Canvas {
  return {
    id,
    title: `Title for ${id}`,
    description: "",
    properties: {},
    createdAt,
    createdBy: { id: "act_1", name: "Alice" },
    updatedAt: updatedAt ?? createdAt,
    updatedBy: { id: "act_1", name: "Alice" },
  };
}

function emptyReport(ops = 3): PurgeReport {
  return { files: 1, bytes: 128, ops, objects: 2, keeps: [] };
}

describe("retentionPolicyFromEnv", () => {
  it("defaults both windows to 0 (disabled) when unset or blank", () => {
    const warn = vi.fn();
    expect(retentionPolicyFromEnv({}, warn)).toEqual({ inactiveDays: 0, deletedDays: 0 });
    expect(
      retentionPolicyFromEnv(
        { ISOCAN_INACTIVE_RETENTION_DAYS: "  ", ISOCAN_DELETED_RETENTION_DAYS: "" },
        warn,
      ),
    ).toEqual({ inactiveDays: 0, deletedDays: 0 });
    expect(warn).not.toHaveBeenCalled();
  });

  it("parses non-negative integer days", () => {
    const warn = vi.fn();
    expect(
      retentionPolicyFromEnv(
        { ISOCAN_INACTIVE_RETENTION_DAYS: "180", ISOCAN_DELETED_RETENTION_DAYS: "30" },
        warn,
      ),
    ).toEqual({ inactiveDays: 180, deletedDays: 30 });
    expect(warn).not.toHaveBeenCalled();
  });

  it("disables and warns on malformed or overflowing values instead of purging eagerly", () => {
    const warn = vi.fn();
    expect(
      retentionPolicyFromEnv(
        { ISOCAN_INACTIVE_RETENTION_DAYS: "180d", ISOCAN_DELETED_RETENTION_DAYS: "-5" },
        warn,
      ),
    ).toEqual({ inactiveDays: 0, deletedDays: 0 });
    expect(
      retentionPolicyFromEnv(
        { ISOCAN_INACTIVE_RETENTION_DAYS: "999999999", ISOCAN_DELETED_RETENTION_DAYS: "9".repeat(309) },
        warn,
      ),
    ).toEqual({ inactiveDays: 0, deletedDays: 0 });
    expect(warn).toHaveBeenCalledTimes(4);
  });
});

describe("sweepRetention", () => {
  it("is a no-op with zero store reads when both thresholds are 0", async () => {
    const listCanvases = vi.fn();
    const listSoftDeletedCanvases = vi.fn();
    const listPendingPurges = vi.fn();
    const store = {
      listCanvases,
      listSoftDeletedCanvases,
      listPendingPurges,
      purgeExpiredCanvas: vi.fn(),
    } as unknown as Store;
    const report = await sweepRetention({
      engine: { drop: vi.fn() },
      store,
      policy: { inactiveDays: 0, deletedDays: 0 },
      now: () => NOW,
    });
    expect(report).toEqual({ purged: [], errors: [] });
    expect(listCanvases).not.toHaveBeenCalled();
    expect(listSoftDeletedCanvases).not.toHaveBeenCalled();
    expect(listPendingPurges).not.toHaveBeenCalled();
  });

  it("purges only eligible inactive canvases (including exact boundary), avoids reads on fresh canvases, and serializes eviction after purge", async () => {
    const events: string[] = [];
    const purgedAtChecks: string[] = [];
    const canvases = [
      makeCanvas("prj_fresh", daysAgo(10)),
      makeCanvas("prj_stale_meta_active_op", daysAgo(200), daysAgo(200)),
      makeCanvas("prj_unknown_op", daysAgo(200), daysAgo(200)),
      makeCanvas("prj_taken_down", daysAgo(200), daysAgo(200)),
      makeCanvas("prj_boundary", daysAgo(200), daysAgo(180)),
      makeCanvas("prj_raced", daysAgo(200), daysAgo(185)),
      makeCanvas("prj_already_purged", daysAgo(300)),
      makeCanvas("prj_bad_date", "not-a-timestamp"),
      { ...makeCanvas("prj_num_date", daysAgo(200)), createdAt: 1234, updatedAt: 1234 } as unknown as Canvas,
    ];
    const store = {
      listCanvases: async () => canvases,
      purgedAt: async (id: string) => {
        purgedAtChecks.push(id);
        return id === "prj_already_purged" ? daysAgo(5) : null;
      },
      takenDownAt: async (id: string) => (id === "prj_taken_down" ? daysAgo(100) : null),
      lastActivityAt: async (id: string) => {
        if (id === "prj_stale_meta_active_op") return daysAgo(5);
        if (id === "prj_unknown_op") return "unknown";
        return daysAgo(190);
      },
      purgeExpiredCanvas: async (id: string, reason: "inactive" | "deleted", opts?: { cutoffIso?: string }) => {
        events.push(`purge:${id}:${reason}:${opts?.cutoffIso}`);
        return id === "prj_raced" ? null : emptyReport();
      },
    } as unknown as Store;

    const report = await sweepRetention({
      engine: {
        drop: (id) => events.push(`drop:${id}`),
        runExclusive: async (id, work) => {
          events.push(`lock:${id}`);
          try {
            return await work();
          } finally {
            events.push(`unlock:${id}`);
          }
        },
      },
      onPurged: (id) => events.push(`notify:${id}`),
      store,
      policy: { inactiveDays: 180, deletedDays: 0 },
      now: () => NOW,
    });

    const expectedCutoff = daysAgo(180);
    expect(purgedAtChecks).not.toContain("prj_fresh");
    expect(events).toEqual([
      "lock:prj_boundary",
      `purge:prj_boundary:inactive:${expectedCutoff}`,
      "drop:prj_boundary",
      "notify:prj_boundary",
      "unlock:prj_boundary",
      "lock:prj_raced",
      `purge:prj_raced:inactive:${expectedCutoff}`,
      "unlock:prj_raced",
    ]);
    expect(report.purged.map((r) => r.canvasId)).toEqual(["prj_boundary"]);
    expect(report.errors).toEqual([]);
  });

  it("skips inactive purging when the store does not implement lastActivityAt", async () => {
    const listCanvases = vi.fn();
    const store = { listCanvases, purgeExpiredCanvas: vi.fn() } as unknown as Store;
    const report = await sweepRetention({
      engine: { drop: vi.fn() },
      store,
      policy: { inactiveDays: 180, deletedDays: 0 },
      now: () => NOW,
    });
    expect(report).toEqual({ purged: [], errors: [] });
    expect(listCanvases).not.toHaveBeenCalled();
  });

  it("drains pending purges without duplicating work and evicts only when tombstoned on error", async () => {
    const dropped: string[] = [];
    const notified: string[] = [];
    const attempts: string[] = [];
    const tombstoned = new Set<string>(["prj_pending_ok"]);
    const store = {
      listCanvases: async () => [],
      listPendingPurges: async () => [
        { id: "prj_pending_ok", reason: "inactive" as const },
        { id: "prj_pending_fail", reason: "deleted" as const },
      ],
      listSoftDeletedCanvases: async () => [
        { id: "prj_pending_fail", deletedAt: daysAgo(50) },
        { id: "prj_recent_del", deletedAt: daysAgo(10) },
        { id: "prj_fail_pre_tombstone", deletedAt: daysAgo(40) },
        { id: "prj_fail_post_tombstone", deletedAt: daysAgo(40) },
        { id: "prj_old_del", deletedAt: daysAgo(31) },
      ],
      purgedAt: async (id: string) => (tombstoned.has(id) ? daysAgo(1) : null),
      purgeExpiredCanvas: async (id: string) => {
        attempts.push(id);
        if (id === "prj_pending_fail") throw new Error("still failing");
        if (id === "prj_fail_pre_tombstone") throw new Error("tx aborted");
        if (id === "prj_fail_post_tombstone") {
          tombstoned.add(id);
          throw new Error("storage outage");
        }
        return emptyReport(7);
      },
    } as unknown as Store;

    const report = await sweepRetention({
      engine: { drop: (id) => dropped.push(id) },
      onPurged: (id) => notified.push(id),
      store,
      policy: { inactiveDays: 0, deletedDays: 30 },
      now: () => NOW,
    });

    expect(attempts).toEqual([
      "prj_pending_ok",
      "prj_pending_fail",
      "prj_fail_pre_tombstone",
      "prj_fail_post_tombstone",
      "prj_old_del",
    ]);
    expect(dropped).toEqual(["prj_pending_ok", "prj_fail_post_tombstone", "prj_old_del"]);
    expect(notified).toEqual(["prj_pending_ok", "prj_fail_post_tombstone", "prj_old_del"]);
    expect(report.errors.map((e) => e.canvasId)).toEqual([
      "prj_pending_fail",
      "prj_fail_pre_tombstone",
      "prj_fail_post_tombstone",
    ]);
    expect(report.purged.map((r) => r.canvasId)).toEqual(["prj_pending_ok", "prj_old_del"]);
  });

  it("stops sweeping when keepGoing returns false", async () => {
    let calls = 0;
    const purged: string[] = [];
    const store = {
      listSoftDeletedCanvases: async () => [
        { id: "prj_1", deletedAt: daysAgo(40) },
        { id: "prj_2", deletedAt: daysAgo(40) },
      ],
      purgeExpiredCanvas: async (id: string) => {
        purged.push(id);
        return emptyReport();
      },
    } as unknown as Store;
    await sweepRetention({
      engine: { drop: vi.fn() },
      store,
      policy: { inactiveDays: 0, deletedDays: 30 },
      now: () => NOW,
      keepGoing: () => ++calls <= 1,
    });
    expect(purged).toEqual(["prj_1"]);
  });
});

describe("stampHtmlShell", () => {
  const base = '<!doctype html><html lang="en"><head></head><body></body></html>';

  it("leaves html untouched when neither sso nor noticeBanner is set", () => {
    expect(stampHtmlShell(base, { sso: false, noticeBanner: null })).toBe(base);
    expect(stampHtmlShell(base, { sso: false, noticeBanner: "   " })).toBe(base);
  });

  it("stamps data-sso and escapes HTML attributes and $ tokens in data-notice", () => {
    const out = stampHtmlShell(base, {
      sso: true,
      noticeBanner: 'Confidential & <internal> "$&" only\nNo external data.',
    });
    expect(out).toBe(
      '<!doctype html><html lang="en" data-sso="true" data-notice="Confidential &amp; &lt;internal&gt; &quot;$&amp;&quot; only No external data."><head></head><body></body></html>',
    );
  });

  it("stamps data-single-home when singleHome is true", () => {
    expect(stampHtmlShell(base, { sso: false, singleHome: true })).toBe(
      '<!doctype html><html lang="en" data-single-home="true"><head></head><body></body></html>',
    );
    expect(stampHtmlShell(base, { sso: false, singleHome: false })).toBe(base);
  });
});
