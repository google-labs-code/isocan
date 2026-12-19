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

import { afterEach, describe, expect, it, vi } from "vitest";
import { forgetReplica, saveReplica, setReplicaStore, type ReplicaStore, type StoredReplica } from "../src/lib/replica.ts";

function fakeReplica(canvasId: string): StoredReplica {
  return {
    canvasId,
    project: {
      id: canvasId,
      title: `Acme ${canvasId}`,
      description: "",
      properties: {},
      createdAt: "2026-12-18T00:00:00.000Z",
      createdBy: { id: "usr_a", name: "Ada" },
      updatedAt: "2026-12-18T00:00:00.000Z",
      updatedBy: { id: "usr_a", name: "Ada" },
    },
    canvas: { items: {}, threads: {}, trash: [] },
    lastSeq: 1,
    queue: [],
    savedAt: "2026-12-18T00:00:00.000Z",
  };
}

afterEach(() => {
  setReplicaStore(null);
});

describe("replica persistence bounds", () => {
  it("invokes prune once per canvas per session and again after forgetReplica", async () => {
    const prune = vi.fn<NonNullable<ReplicaStore["prune"]>>().mockResolvedValue(undefined);
    const put = vi.fn<ReplicaStore["put"]>().mockResolvedValue(undefined);
    const del = vi.fn<ReplicaStore["delete"]>().mockResolvedValue(undefined);
    setReplicaStore({ get: async () => null, put, delete: del, prune });

    saveReplica(fakeReplica("prj_a"), true);
    await Promise.resolve();
    await Promise.resolve();
    expect(put).toHaveBeenCalledTimes(1);
    expect(prune).toHaveBeenCalledTimes(1);
    expect(prune).toHaveBeenCalledWith("prj_a", 30);

    // Subsequent saves of the same canvas do not trigger another full-store prune scan.
    saveReplica(fakeReplica("prj_a"), true);
    await Promise.resolve();
    await Promise.resolve();
    expect(put).toHaveBeenCalledTimes(2);
    expect(prune).toHaveBeenCalledTimes(1);

    // A second canvas does trigger prune.
    saveReplica(fakeReplica("prj_b"), true);
    await Promise.resolve();
    await Promise.resolve();
    expect(prune).toHaveBeenCalledTimes(2);

    await forgetReplica("prj_a");
    saveReplica(fakeReplica("prj_a"), true);
    await Promise.resolve();
    await Promise.resolve();
    expect(prune).toHaveBeenCalledTimes(3);
  });
});
