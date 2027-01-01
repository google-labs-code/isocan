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
// @ts-expect-error — a .mjs script with no types
import { page, tally, trend, weekOf } from "../scripts/red-main.mjs";

const run = (createdAt: string, conclusion: string, attempt = 1) => ({
  createdAt,
  conclusion,
  attempt,
  displayTitle: "acme: a [change] | of ours",
  url: "https://example.com/run",
});
const now = Date.parse("2026-12-16T12:00:00Z"); // a Wednesday

describe("the red-main trend", () => {
  it("starts a week on Monday, UTC", () => {
    expect(weekOf("2026-12-14T00:00:00Z")).toBe("2026-12-14");
    expect(weekOf("2026-12-20T23:59:59Z")).toBe("2026-12-14");
    expect(weekOf("2026-12-13T23:59:59Z")).toBe("2026-12-07");
  });

  it("counts every red verdict, and leaves out runs that gave none", () => {
    const runs = ["success", "failure", "timed_out", "startup_failure", "cancelled", "skipped"].map((c) => run("2026-12-15T00:00:00Z", c));
    expect(tally(runs)).toEqual({ runs: 4, red: 3, rerun: 0, rate: 75 });
  });

  it("names a green that took a second attempt, which GitHub reports as green", () => {
    expect(tally([run("2026-12-15T00:00:00Z", "success", 2), run("2026-12-15T00:00:00Z", "failure", 2)])).toMatchObject({ red: 1, rerun: 1 });
  });

  it("gives a week with no runs a row without a rate, never a 0%", () => {
    const rows = trend([run("2026-12-01T00:00:00Z", "failure")], now, 3);
    expect(rows.map((r: { week: string; rate: number | null }) => [r.week, r.rate])).toEqual([
      ["2026-12-14", null],
      ["2026-12-07", null],
      ["2026-11-30", 100],
    ]);
  });

  it("prints each week beside what it was, and the last forty beside the forty before", () => {
    const at = (i: number) => new Date(now - i * 3_600_000).toISOString();
    const runs = Array.from({ length: 80 }, (_, i) => run(at(i), i < 4 || (i >= 40 && i < 50) ? "failure" : "success"));
    const text = page(runs, now);
    expect(text).toContain("**4 of the last 40 decided `release.yml` runs on main were red** (10%)");
    expect(text).toContain("in the 40 before them it was 10 (25%)");
    expect(text).toMatch(/\| 2026-12-14 \(so far\) \| 61 \| 14 \| 23% \| 0% \| 0 \|/);
    // A commit title cannot break the link it is printed in.
    expect(text).toContain("[acme: a change of ours](https://example.com/run)");
  });
});
