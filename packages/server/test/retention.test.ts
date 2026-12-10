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

  it("disables and warns on malformed values instead of purging eagerly", () => {
    const warn = vi.fn();
    expect(
      retentionPolicyFromEnv(
        { ISOCAN_INACTIVE_RETENTION_DAYS: "180d", ISOCAN_DELETED_RETENTION_DAYS: "-5" },
        warn,
      ),
    ).toEqual({ inactiveDays: 0, deletedDays: 0 });
    expect(warn).toHaveBeenCalledTimes(2);
  });
});

describe("sweepRetention", () => {
  it("is a no-op with zero store reads when both thresholds are 0", async () => {
    const listCanvases = vi.fn();
    const listSoftDeletedCanvases = vi.fn();
    const store = { listCanvases, listSoftDeletedCanvases, purgeExpiredCanvas: vi.fn() } as unknown as Store;
    const report = await sweepRetention({
      engine: { drop: vi.fn() },
      store,
      policy: { inactiveDays: 0, deletedDays: 0 },
      now: () => NOW,
    });
    expect(report).toEqual({ purged: [], errors: [] });
    expect(listCanvases).not.toHaveBeenCalled();
    expect(listSoftDeletedCanvases).not.toHaveBeenCalled();
  });

  it("purges only canvases whose effective last activity exceeds inactiveDays", async () => {
    const dropped: string[] = [];
    const purged: Array<[string, string]> = [];
    const canvases = [
      makeCanvas("prj_fresh", daysAgo(10)),
      makeCanvas("prj_stale_meta_active_op", daysAgo(200), daysAgo(200)),
      makeCanvas("prj_expired", daysAgo(200), daysAgo(181)),
      makeCanvas("prj_already_purged", daysAgo(300)),
      makeCanvas("prj_bad_date", "not-a-timestamp"),
    ];
    const store = {
      listCanvases: async () => canvases,
      purgedAt: async (id: string) => (id === "prj_already_purged" ? daysAgo(5) : null),
      lastActivityAt: async (id: string) => (id === "prj_stale_meta_active_op" ? daysAgo(5) : daysAgo(190)),
      purgeExpiredCanvas: async (id: string, reason: "inactive" | "deleted") => {
        purged.push([id, reason]);
        return emptyReport();
      },
    } as unknown as Store;

    const report = await sweepRetention({
      engine: { drop: (id) => dropped.push(id) },
      store,
      policy: { inactiveDays: 180, deletedDays: 0 },
      now: () => NOW,
    });

    expect(dropped).toEqual(["prj_expired"]);
    expect(purged).toEqual([["prj_expired", "inactive"]]);
    expect(report.purged).toHaveLength(1);
    expect(report.errors).toEqual([]);
  });

  it("purges soft-deleted canvases past deletedDays and isolates per-canvas errors", async () => {
    const dropped: string[] = [];
    const store = {
      listCanvases: async () => [],
      listSoftDeletedCanvases: async () => [
        { id: "prj_recent_del", deletedAt: daysAgo(10) },
        { id: "prj_fail_del", deletedAt: daysAgo(40) },
        { id: "prj_old_del", deletedAt: daysAgo(31) },
      ],
      purgeExpiredCanvas: async (id: string) => {
        if (id === "prj_fail_del") throw new Error("transient storage error");
        return emptyReport(7);
      },
    } as unknown as Store;

    const report = await sweepRetention({
      engine: { drop: (id) => dropped.push(id) },
      store,
      policy: { inactiveDays: 0, deletedDays: 30 },
      now: () => NOW,
    });

    expect(dropped).toEqual(["prj_fail_del", "prj_old_del"]);
    expect(report.errors).toEqual([
      { canvasId: "prj_fail_del", reason: "deleted", error: "transient storage error" },
    ]);
    expect(report.purged).toEqual([
      { canvasId: "prj_old_del", reason: "deleted", bytes: 128, ops: 7, objects: 2 },
    ]);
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
});
