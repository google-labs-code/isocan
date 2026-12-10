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

import { describe, expect, it } from "vitest";
import { FieldValue, type Firestore } from "@google-cloud/firestore";
import { CloudStore } from "../src/cloud-store.ts";
import { PURGE_HORIZONS, exportRetentionDaysFromEnv, hostedPurgeHorizons } from "../src/purge-horizons.ts";
import { MemoryObjects } from "./memory-objects.ts";

function fakeFirestore() {
  const docs = new Map<string, Record<string, unknown>>();
  const isDeleteSentinel = (v: unknown) =>
    v === FieldValue.delete() ||
    (typeof v === "object" && v !== null && v.constructor?.name === "DeleteTransform");

  const makeDocRef = (path: string) => ({
    id: path.split("/").at(-1)!,
    path,
    async get() {
      const data = docs.get(path);
      return { exists: data !== undefined, id: path.split("/").at(-1)!, data: () => (data ? { ...data } : undefined) };
    },
    async set(patch: Record<string, unknown>, opts?: { merge?: boolean }) {
      const next = opts?.merge && docs.has(path) ? { ...docs.get(path)! } : {};
      for (const [k, v] of Object.entries(patch)) {
        if (isDeleteSentinel(v)) delete next[k];
        else next[k] = v;
      }
      docs.set(path, next);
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
  it("falls back to PURGE_HORIZONS.exportRetentionDays when unset or invalid", () => {
    expect(exportRetentionDaysFromEnv({})).toBe(PURGE_HORIZONS.exportRetentionDays);
    expect(exportRetentionDaysFromEnv({ ISOCAN_EXPORT_RETENTION_DAYS: "abc" })).toBe(
      PURGE_HORIZONS.exportRetentionDays,
    );
    expect(exportRetentionDaysFromEnv({ ISOCAN_EXPORT_RETENTION_DAYS: "-1" })).toBe(
      PURGE_HORIZONS.exportRetentionDays,
    );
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

  it("returns the newest op timestamp from lastActivityAt", async () => {
    const { db, docs } = fakeFirestore();
    docs.set("canvases/c1/ops/000000000001", { seq: 1, ts: "2026-01-01T00:00:00.000Z" });
    docs.set("canvases/c1/ops/000000000002", { seq: 2, ts: "2026-11-15T12:00:00.000Z" });
    const store = new CloudStore({ firestore: db, objects: new MemoryObjects() });
    expect(await store.lastActivityAt("c1")).toBe("2026-11-15T12:00:00.000Z");
    expect(await store.lastActivityAt("empty")).toBeNull();
  });

  it("scrubs project metadata, deletes objects and subcollections, and keeps a purgedAt tombstone", async () => {
    const { db, docs } = fakeFirestore();
    const objects = new MemoryObjects();
    docs.set("canvases/c1", {
      deleted: false,
      project: { id: "c1", title: "Sensitive board title" },
    });
    docs.set("canvases/c1/ops/000000000001", { seq: 1, ts: "2026-01-01T00:00:00.000Z" });
    docs.set("canvases/c1/blobmeta/abc", { size: 42 });
    await objects.put("canvases/c1/snapshot.json", Buffer.from("{}"), { contentType: "application/json" });
    await objects.put("canvases/c1/blobs/abc.png", Buffer.from("img"), { contentType: "image/png" });
    await objects.put("canvases/c10/snapshot.json", Buffer.from("{}"), { contentType: "application/json" });

    const store = new CloudStore({ firestore: db, objects });
    await expect(store.purgeExpiredCanvas("c1", "deleted")).rejects.toThrow("not soft-deleted");

    const report = await store.purgeExpiredCanvas("c1", "inactive");
    expect(report.files).toBe(1);
    expect(report.bytes).toBe(42);
    expect(report.ops).toBe(1);
    expect(report.objects).toBe(2);

    expect(await store.canvasExists("c1")).toBe(true);
    expect(await store.canvasLifecycle("c1")).toBe("purged");
    expect(docs.get("canvases/c1")?.["project"]).toBeUndefined();
    expect(docs.get("canvases/c1")?.["purgeReason"]).toBe("inactive");
    expect(typeof docs.get("canvases/c1")?.["purgedAt"]).toBe("string");
    expect(await objects.list("canvases/c1/")).toEqual([]);
    expect(await objects.list("canvases/c10/")).toEqual(["canvases/c10/snapshot.json"]);

    // Subsequent call is idempotent.
    const repeat = await store.purgeExpiredCanvas("c1", "inactive");
    expect(repeat.ops).toBe(0);
    expect(repeat.objects).toBe(0);
  });
});
