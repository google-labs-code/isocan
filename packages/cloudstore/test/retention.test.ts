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
import { FieldValue, type Firestore } from "@google-cloud/firestore";
import type { CanvasState } from "@isocan/core";
import { CloudStore } from "../src/cloud-store.ts";
import { PURGE_HORIZONS, exportRetentionDaysFromEnv, hostedPurgeHorizons } from "../src/purge-horizons.ts";
import { MemoryObjects } from "./memory-objects.ts";

function fakeFirestore() {
  const docs = new Map<string, Record<string, unknown>>();
  const isDeleteSentinel = (v: unknown) =>
    v === FieldValue.delete() ||
    (typeof v === "object" && v !== null && v.constructor?.name === "DeleteTransform");

  const applySet = (path: string, patch: Record<string, unknown>, opts?: { merge?: boolean }) => {
    const next = opts?.merge && docs.has(path) ? { ...docs.get(path)! } : {};
    for (const [k, v] of Object.entries(patch)) {
      if (isDeleteSentinel(v)) delete next[k];
      else next[k] = v;
    }
    docs.set(path, next);
  };

  const makeDocRef = (path: string) => ({
    id: path.split("/").at(-1)!,
    path,
    async get() {
      const data = docs.get(path);
      return { exists: data !== undefined, id: path.split("/").at(-1)!, data: () => (data ? { ...data } : undefined) };
    },
    async set(patch: Record<string, unknown>, opts?: { merge?: boolean }) {
      applySet(path, patch, opts);
    },
  });

  const makeCollection = (prefix: string) => ({
    where(field: string, _op: string, value: unknown) {
      return {
        async get() {
          const matched = [...docs.entries()]
            .filter(([p, d]) => p.startsWith(`${prefix}/`) && !p.slice(prefix.length + 1).includes("/") && d[field] === value)
            .map(([p, d]) => ({ id: p.split("/").at(-1)!, data: () => ({ ...d }) }));
          return { docs: matched, empty: matched.length === 0, size: matched.length };
        },
      };
    },
    orderBy(field: string, dir: "asc" | "desc") {
      return {
        limit(n: number) {
          return {
            async get() {
              const matched = [...docs.entries()]
                .filter(([p]) => p.startsWith(`${prefix}/`) && !p.slice(prefix.length + 1).includes("/"))
                .sort((a, b) => (Number(a[1][field]) - Number(b[1][field])) * (dir === "desc" ? -1 : 1))
                .slice(0, n)
                .map(([p, d]) => ({ id: p.split("/").at(-1)!, data: () => ({ ...d }) }));
              return { docs: matched, empty: matched.length === 0, size: matched.length };
            },
          };
        },
      };
    },
    async get() {
      const matched = [...docs.entries()]
        .filter(([p]) => p.startsWith(`${prefix}/`) && !p.slice(prefix.length + 1).includes("/"))
        .map(([p, d]) => ({ id: p.split("/").at(-1)!, data: () => ({ ...d }) }));
      return { docs: matched, empty: matched.length === 0, size: matched.length };
    },
    async listDocuments() {
      return [...docs.keys()]
        .filter((p) => p.startsWith(`${prefix}/`) && !p.slice(prefix.length + 1).includes("/"))
        .map((p) => makeDocRef(p));
    },
  });

  const db = {
    doc: (path: string) => makeDocRef(path),
    collection: (prefix: string) => makeCollection(prefix),
    async runTransaction<T>(fn: (tx: { get: (target: { get: () => Promise<unknown> }) => Promise<unknown>; set: (ref: { path: string }, patch: Record<string, unknown>, opts?: { merge?: boolean }) => void }) => Promise<T>): Promise<T> {
      const writes: Array<() => void> = [];
      const tx = {
        get: (target: { get: () => Promise<unknown> }) => target.get(),
        set: (ref: { path: string }, patch: Record<string, unknown>, opts?: { merge?: boolean }) => {
          writes.push(() => applySet(ref.path, patch, opts));
        },
      };
      const result = await fn(tx);
      for (const write of writes) write();
      return result;
    },
    batch() {
      const toDelete: string[] = [];
      return {
        delete(ref: { path: string }) {
          toDelete.push(ref.path);
        },
        async commit() {
          for (const p of toDelete) docs.delete(p);
        },
      };
    },
  } as unknown as Firestore;

  return { db, docs };
}

describe("exportRetentionDaysFromEnv / hostedPurgeHorizons", () => {
  it("falls back to PURGE_HORIZONS.exportRetentionDays and warns on invalid or overflowing values", () => {
    const warn = vi.fn();
    expect(exportRetentionDaysFromEnv({}, warn)).toBe(PURGE_HORIZONS.exportRetentionDays);
    expect(warn).not.toHaveBeenCalled();
    expect(exportRetentionDaysFromEnv({ ISOCAN_EXPORT_RETENTION_DAYS: "abc" }, warn)).toBe(
      PURGE_HORIZONS.exportRetentionDays,
    );
    expect(exportRetentionDaysFromEnv({ ISOCAN_EXPORT_RETENTION_DAYS: "-1" }, warn)).toBe(
      PURGE_HORIZONS.exportRetentionDays,
    );
    expect(exportRetentionDaysFromEnv({ ISOCAN_EXPORT_RETENTION_DAYS: "9".repeat(309) }, warn)).toBe(
      PURGE_HORIZONS.exportRetentionDays,
    );
    expect(warn).toHaveBeenCalledTimes(3);
  });

  it("omits the export sentence when exportRetentionDays is 0", () => {
    expect(exportRetentionDaysFromEnv({ ISOCAN_EXPORT_RETENTION_DAYS: "0" })).toBe(0);
    expect(hostedPurgeHorizons(0).map((h) => h.kind)).toEqual(["bucket", "database"]);
  });

  it("renders a custom positive export horizon", () => {
    const lines = hostedPurgeHorizons(30);
    expect(lines.map((h) => h.kind)).toEqual(["bucket", "database", "exports"]);
    expect(lines[2]!.days).toBe(30);
    expect(lines[2]!.sentence).toContain("30 days");
  });
});

describe("CloudStore retention helpers", () => {
  it("lists only unpurged soft-deleted canvases with deletedAt timestamps", async () => {
    const { db, docs } = fakeFirestore();
    docs.set("canvases/live", { deleted: false, project: { id: "live" } });
    docs.set("canvases/del_wait", { deleted: true, deletedAt: "2026-10-01T00:00:00.000Z" });
    docs.set("canvases/del_done", {
      deleted: true,
      deletedAt: "2026-09-01T00:00:00.000Z",
      purgedAt: "2026-10-05T00:00:00.000Z",
    });
    const store = new CloudStore({ firestore: db, objects: new MemoryObjects() });
    expect(await store.listSoftDeletedCanvases()).toEqual([
      { id: "del_wait", deletedAt: "2026-10-01T00:00:00.000Z" },
    ]);
  });

  it("returns the newest op timestamp, null when empty, and unknown when malformed", async () => {
    const { db, docs } = fakeFirestore();
    docs.set("canvases/c1/ops/000000000001", { seq: 1, ts: "2026-01-01T00:00:00.000Z" });
    docs.set("canvases/c1/ops/000000000002", { seq: 2, ts: "2026-11-15T12:00:00.000Z" });
    docs.set("canvases/bad/ops/000000000001", { seq: 1 });
    const store = new CloudStore({ firestore: db, objects: new MemoryObjects() });
    expect(await store.lastActivityAt("c1")).toBe("2026-11-15T12:00:00.000Z");
    expect(await store.lastActivityAt("empty")).toBeNull();
    expect(await store.lastActivityAt("bad")).toBe("unknown");
  });

  it("scrubs project metadata, deletes objects and subcollections, keeps a tombstone, and returns null from tipSeq", async () => {
    const { db, docs } = fakeFirestore();
    const objects = new MemoryObjects();
    docs.set("canvases/c1", {
      deleted: false,
      project: { id: "c1", title: "Canvas title", updatedAt: "2026-01-01T00:00:00.000Z" },
    });
    docs.set("canvases/c1/ops/000000000001", { seq: 1, ts: "2026-01-01T00:00:00.000Z" });
    docs.set("canvases/c1/blobmeta/abc", { size: 42 });
    await objects.put("canvases/c1/snapshot.json", Buffer.from("{}"), { contentType: "application/json" });
    await objects.put("canvases/c1/blobs/abc.png", Buffer.from("img"), { contentType: "image/png" });
    await objects.put("canvases/c10/snapshot.json", Buffer.from("{}"), { contentType: "application/json" });

    const store = new CloudStore({ firestore: db, objects });
    await expect(store.purgeExpiredCanvas("c1", "deleted")).rejects.toThrow("not soft-deleted");

    const report = await store.purgeExpiredCanvas("c1", "inactive", { cutoffIso: "2026-06-01T00:00:00.000Z" });
    expect(report).not.toBeNull();
    expect(report!.files).toBe(1);
    expect(report!.bytes).toBe(42);
    expect(report!.ops).toBe(1);
    expect(report!.objects).toBe(2);

    expect(await store.canvasExists("c1")).toBe(true);
    expect(await store.canvasLifecycle("c1")).toBe("purged");
    expect(await store.tipSeq("c1")).toBeNull();
    expect(docs.get("canvases/c1")?.["project"]).toBeUndefined();
    expect(docs.get("canvases/c1")?.["purgePending"]).toBeUndefined();
    expect(docs.get("canvases/c1")?.["purgeReason"]).toBe("inactive");
    expect(typeof docs.get("canvases/c1")?.["purgedAt"]).toBe("string");
    expect(await objects.list("canvases/c1/")).toEqual([]);
    expect(await objects.list("canvases/c10/")).toEqual(["canvases/c10/snapshot.json"]);

    // Subsequent call after clean completion is a no-op returning null.
    expect(await store.purgeExpiredCanvas("c1", "inactive")).toBeNull();
  });

  it("refuses inactive purge on taken-down canvases", async () => {
    const { db, docs } = fakeFirestore();
    docs.set("canvases/held", {
      deleted: false,
      takenDownAt: "2026-01-15T00:00:00.000Z",
      project: { id: "held", createdAt: "2026-01-01T00:00:00.000Z" },
    });
    const store = new CloudStore({ firestore: db, objects: new MemoryObjects() });
    await expect(
      store.purgeExpiredCanvas("held", "inactive", { cutoffIso: "2026-06-01T00:00:00.000Z" }),
    ).rejects.toThrow("taken down");
    expect(docs.get("canvases/held")?.["purgedAt"]).toBeUndefined();
  });

  it("re-checks cutoff and soft-delete state atomically inside the transaction", async () => {
    const { db, docs } = fakeFirestore();
    docs.set("canvases/active_op", {
      deleted: false,
      project: { id: "active_op", createdAt: "2026-01-01T00:00:00.000Z", updatedAt: "2026-01-01T00:00:00.000Z" },
    });
    docs.set("canvases/active_op/ops/000000000001", { seq: 1, ts: "2026-09-01T00:00:00.000Z" });
    docs.set("canvases/now_deleted", {
      deleted: true,
      deletedAt: "2026-11-25T00:00:00.000Z",
      project: { id: "now_deleted", createdAt: "2026-01-01T00:00:00.000Z" },
    });

    const store = new CloudStore({ firestore: db, objects: new MemoryObjects() });
    expect(
      await store.purgeExpiredCanvas("active_op", "inactive", { cutoffIso: "2026-06-01T00:00:00.000Z" }),
    ).toBeNull();
    expect(
      await store.purgeExpiredCanvas("now_deleted", "inactive", { cutoffIso: "2026-06-01T00:00:00.000Z" }),
    ).toBeNull();
    expect(
      await store.purgeExpiredCanvas("now_deleted", "deleted", { cutoffIso: "2026-11-01T00:00:00.000Z" }),
    ).toBeNull();
    expect(docs.get("canvases/active_op")?.["purgedAt"]).toBeUndefined();
    expect(docs.get("canvases/now_deleted")?.["purgedAt"]).toBeUndefined();
  });

  it("keeps purgePending set on mid-purge failure so listPendingPurges and retry finish erasure", async () => {
    const { db, docs } = fakeFirestore();
    const objects = new MemoryObjects();
    docs.set("canvases/c_retry", {
      deleted: true,
      deletedAt: "2026-01-01T00:00:00.000Z",
    });
    docs.set("canvases/c_retry/ops/000000000001", { seq: 1, ts: "2026-01-01T00:00:00.000Z" });
    await objects.put("canvases/c_retry/snapshot.json", Buffer.from("{}"), { contentType: "application/json" });

    const origDelete = objects.delete.bind(objects);
    let failOnce = true;
    objects.delete = async (key: string) => {
      if (failOnce) {
        failOnce = false;
        throw new Error("storage outage");
      }
      return origDelete(key);
    };

    const store = new CloudStore({ firestore: db, objects });
    await expect(
      store.purgeExpiredCanvas("c_retry", "deleted", { cutoffIso: "2026-06-01T00:00:00.000Z" }),
    ).rejects.toThrow("storage outage");
    expect(docs.get("canvases/c_retry")?.["purgePending"]).toBe(true);
    expect(await store.listPendingPurges()).toEqual([{ id: "c_retry", reason: "deleted" }]);

    const resumed = await store.purgeExpiredCanvas("c_retry", "deleted");
    expect(resumed).not.toBeNull();
    expect(resumed!.objects).toBe(1);
    expect(resumed!.ops).toBe(1);
    expect(docs.get("canvases/c_retry")?.["purgePending"]).toBeUndefined();
    expect(await store.listPendingPurges()).toEqual([]);
    expect(await objects.list("canvases/c_retry/")).toEqual([]);
  });

  it("waits for an in-flight snapshot flush before deleting objects", async () => {
    const { db, docs } = fakeFirestore();
    const objects = new MemoryObjects();
    docs.set("canvases/c_flush", {
      deleted: false,
      project: { id: "c_flush", title: "Old", createdAt: "2026-01-01T00:00:00.000Z" },
    });

    const origPut = objects.put.bind(objects);
    let releasePut!: () => void;
    let putStarted!: () => void;
    const started = new Promise<void>((resolve) => {
      putStarted = resolve;
    });
    objects.put = async (key, body, opts) => {
      putStarted();
      await new Promise<void>((resolve) => {
        releasePut = resolve;
      });
      return origPut(key, body, opts);
    };

    const store = new CloudStore({ firestore: db, objects, snapshotEveryOps: 1 });
    const state = {
      project: { id: "c_flush", title: "Old", createdAt: "2026-01-01T00:00:00.000Z" },
      canvas: { items: {}, threads: {}, trash: {} },
    } as unknown as CanvasState;
    const saving = store.saveSnapshot("c_flush", state, 1);
    await started;

    const purging = store.purgeExpiredCanvas("c_flush", "inactive", { cutoffIso: "2026-06-01T00:00:00.000Z" });
    await Promise.resolve();
    releasePut();
    await saving;
    await purging;

    expect(await objects.list("canvases/c_flush/")).toEqual([]);
  });
});
