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
import { EXPERIMENTS } from "../src/lib/experiments.ts";
import {
  PACK_FOR,
  migrateExperimentIds,
  readExperiments,
  toggleExperimentId,
} from "../src/stores/uiPrefs.ts";

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("legacy experiment id migration to capability packs", () => {
  it("folds old per-module ids into their owning pack and writes back once", () => {
    const bag = new Map<string, string>([
      ["isocan.experiments", JSON.stringify(["modules.image", "moodboard", "critique", "lens"])],
    ]);
    vi.stubGlobal("localStorage", {
      getItem: (k: string) => bag.get(k) ?? null,
      setItem: (k: string, v: string) => {
        bag.set(k, v);
      },
    });

    expect(readExperiments("isocan.experiments")).toEqual(["pack.media", "pack.design", "lens"]);
    expect(JSON.parse(bag.get("isocan.experiments")!)).toEqual([
      "pack.media",
      "pack.design",
      "lens",
    ]);

    // Second pass reports unchanged.
    expect(migrateExperimentIds(["pack.media", "lens"])).toEqual({
      next: ["pack.media", "lens"],
      changed: false,
    });
  });

  it("clears both the pack and any remaining legacy ids when turning a pack off", () => {
    const next = toggleExperimentId(
      ["pack.media", "modules.image", "moodboard", "modules.research", "lens"],
      "pack.media",
      false,
    );
    expect(next).toEqual(["modules.research", "lens"]);
    expect(next.some((id) => PACK_FOR[id] === "pack.media")).toBe(false);
  });

  it("exposes Voice (modules.talk) in Settings so it can be toggled on and off", () => {
    expect(EXPERIMENTS.some((e) => e.id === "modules.talk")).toBe(true);
  });
});
