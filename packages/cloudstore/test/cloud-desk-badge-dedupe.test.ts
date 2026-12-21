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

import type { Firestore } from "@google-cloud/firestore";
import { describe, expect, it } from "vitest";
import type { BadgeRecord } from "@isocan/server";
import { CloudDesk } from "../src/cloud-desk.ts";

function sampleBadge(badgeId = "bdg_acme_1"): BadgeRecord {
  return {
    badgeId,
    secretHash: "0".repeat(64),
    kind: "cookie",
    createdAt: "2026-12-20T00:00:00.000Z",
    lastSeen: "2026-12-20T00:00:00.000Z",
    claims: [],
    admissions: [],
  };
}

function makeDeferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (err: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

function makeFakeFirestore() {
  const docs = new Map<string, Record<string, unknown>>();
  const pendingGets: Array<{ key: string; deferred: ReturnType<typeof makeDeferred<{ exists: boolean; data: () => Record<string, unknown> | undefined }>> }> = [];
  let getCount = 0;

  const docRef = (key: string) => ({
    key,
    get: () => {
      getCount += 1;
      const deferred = makeDeferred<{ exists: boolean; data: () => Record<string, unknown> | undefined }>();
      pendingGets.push({ key, deferred });
      return deferred.promise;
    },
    set: async (data: Record<string, unknown>) => {
      docs.set(key, structuredClone(data));
    },
  });

  const firestore = {
    collection: (name: string) => ({
      doc: (id: string) => docRef(`${name}/${id}`),
    }),
    doc: (path: string) => docRef(path),
    runTransaction: async <T>(fn: (tx: { get: (ref: { key: string }) => Promise<{ exists: boolean; data: () => Record<string, unknown> | undefined }>; set: (ref: { key: string }, data: Record<string, unknown>) => void }) => Promise<T>) => {
      const tx = {
        get: async (ref: { key: string }) => {
          const val = docs.get(ref.key);
          return { exists: val !== undefined, data: () => (val ? structuredClone(val) : undefined) };
        },
        set: (ref: { key: string }, data: Record<string, unknown>) => {
          docs.set(ref.key, structuredClone(data));
        },
      };
      return fn(tx);
    },
  } as unknown as Firestore;

  const flushGet = (index = 0) => {
    const entry = pendingGets[index]!;
    const val = docs.get(entry.key);
    entry.deferred.resolve({ exists: val !== undefined, data: () => (val ? structuredClone(val) : undefined) });
  };

  return { firestore, docs, pendingGets, flushGet, getCount: () => getCount };
}

describe("CloudDesk.badge single-flight deduplication", () => {
  it("coalesces concurrent reads for the same badge into one Firestore get, then reads fresh once settled", async () => {
    const fake = makeFakeFirestore();
    const desk = new CloudDesk({ firestore: fake.firestore });
    await desk.put(sampleBadge("bdg_1"));

    const [p1, p2, p3] = [desk.badge("bdg_1"), desk.badge("bdg_1"), desk.badge("bdg_1")];
    expect(fake.getCount()).toBe(1);

    fake.flushGet(0);
    const results = await Promise.all([p1, p2, p3]);
    expect(results.map((r) => r?.badgeId)).toEqual(["bdg_1", "bdg_1", "bdg_1"]);

    // Subsequent read after settlement starts a fresh Firestore get (no stale TTL).
    const p4 = desk.badge("bdg_1");
    expect(fake.getCount()).toBe(2);
    fake.flushGet(1);
    expect((await p4)?.badgeId).toBe("bdg_1");
  });

  it("does not reuse an in-flight read started before killBadge or put", async () => {
    const fake = makeFakeFirestore();
    const desk = new CloudDesk({ firestore: fake.firestore });
    await desk.put(sampleBadge("bdg_2"));

    const staleRead = desk.badge("bdg_2");
    expect(fake.getCount()).toBe(1);

    await desk.killBadge("bdg_2", "2026-12-20T00:01:00.000Z", "operator");

    const postKillRead = desk.badge("bdg_2");
    expect(fake.getCount()).toBe(2);

    // Resolve the old read with a pre-kill snapshot; the post-kill read must still return null.
    fake.pendingGets[0]!.deferred.resolve({
      exists: true,
      data: () => sampleBadge("bdg_2") as unknown as Record<string, unknown>,
    });
    fake.flushGet(1);

    expect((await staleRead)?.badgeId).toBe("bdg_2");
    expect(await postKillRead).toBeNull();
  });

  it("clears the in-flight entry when Firestore rejects so the next read retries", async () => {
    const fake = makeFakeFirestore();
    const desk = new CloudDesk({ firestore: fake.firestore });
    await desk.put(sampleBadge("bdg_3"));

    const p1 = desk.badge("bdg_3");
    expect(fake.getCount()).toBe(1);
    fake.pendingGets[0]!.deferred.reject(new Error("transient boom"));
    await expect(p1).rejects.toThrow("transient boom");

    const p2 = desk.badge("bdg_3");
    expect(fake.getCount()).toBe(2);
    fake.flushGet(1);
    expect((await p2)?.badgeId).toBe("bdg_3");
  });
});
