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
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  analyzeActions,
  analyzeFlakes,
  analyzeGit,
  evaluateBuildLoop,
  extractLessonRefs,
  isPhaseCommit,
  parseCostUsd,
  parseDurationMinutes,
  parseTrailers,
  previousPage,
  readPage,
  renderBuildLoop,
// @ts-expect-error — plain .mjs script module shared with scripts/build-loop.mjs.
} from "../scripts/lib/build-loop.mjs";

const repo = fileURLToPath(new URL("..", import.meta.url));
const script = path.join(repo, "scripts/build-loop.mjs");

function withTempDir(fn: (dir: string) => void): void {
  const dir = mkdtempSync(path.join(os.tmpdir(), "acme-build-loop-"));
  try {
    fn(dir);
  } finally {
    rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  }
}

describe("conductor commit trailer parsing", () => {
  it("parses valid duration and cost formats and rejects invalid values", () => {
    expect(parseDurationMinutes("18m")).toBe(18);
    expect(parseDurationMinutes("18.5 min")).toBe(18.5);
    expect(parseDurationMinutes("1h 12m")).toBe(72);
    expect(parseDurationMinutes("1h15m")).toBe(75);
    expect(parseDurationMinutes("90s")).toBe(1.5);
    expect(parseDurationMinutes("0m")).toBeNull();
    expect(parseDurationMinutes("fast")).toBeNull();

    expect(parseCostUsd("$1.42")).toBe(1.42);
    expect(parseCostUsd("$0.00")).toBe(0);
    expect(parseCostUsd("2.50 USD")).toBe(2.5);
    expect(parseCostUsd("USD 0.85")).toBe(0.85);
    expect(parseCostUsd("$1.42 (42k tokens)")).toBe(1.42);
    expect(parseCostUsd("-$1")).toBeNull();
    expect(parseCostUsd("free")).toBeNull();
  });

  it("extracts all four conductor trailers even above trailing attribution or Scout blocks", () => {
    const body = [
      "Built the synthetic Acme widget phase.",
      "",
      "Verify-Rounds: 2",
      "Claims-Held: 5/6",
      "Wall: 24m",
      "Cost: $1.85",
      "",
      "TAG=agy",
      "CONV=conv-acme-1",
      "",
      "Committed by Scout for antigravity.",
      "Antigravity model: synthetic",
    ].join("\n");

    const parsed = parseTrailers(body);
    expect(parsed.verifyRounds).toBe(2);
    expect(parsed.claimsHeld).toEqual({ held: 5, total: 6 });
    expect(parsed.wallMinutes).toBe(24);
    expect(parsed.costUsd).toBe(1.85);
    expect(parsed.invalid).toEqual([]);
    expect(parsed.hasAny).toBe(true);
    expect(parsed.complete).toBe(true);
  });

  it("ignores trailer-shaped text inside body prose or fenced examples", () => {
    const body = [
      "Documents the proposed format:",
      "",
      "Verify-Rounds: 1",
      "Claims-Held: 4/4",
      "",
      "This trailing prose paragraph means the lines above are not trailers.",
    ].join("\n");

    const parsed = parseTrailers(body);
    expect(parsed.hasAny).toBe(false);
    expect(parsed.complete).toBe(false);
    expect(parsed.verifyRounds).toBeNull();
    expect(parsed.claimsHeld).toBeNull();
  });

  it("flags malformed trailers rather than silently zeroing them (lesson #8)", () => {
    const body = [
      "Acme phase commit with bad values.",
      "",
      "Verify-Rounds: 0",
      "Claims-Held: 7/5",
      "Wall: quick",
      "Cost: approx",
    ].join("\n");

    const parsed = parseTrailers(body);
    expect(parsed.hasAny).toBe(false);
    expect(parsed.complete).toBe(false);
    expect(parsed.verifyRounds).toBeNull();
    expect(parsed.claimsHeld).toBeNull();
    expect(parsed.wallMinutes).toBeNull();
    expect(parsed.costUsd).toBeNull();
    expect(parsed.invalid).toEqual([
      "Verify-Rounds: 0",
      "Claims-Held: 7/5",
      "Wall: quick",
      "Cost: approx",
    ]);
  });
});

describe("git build-loop analysis", () => {
  it("recognizes conductor and Scout phase commits while excluding reverts and left-behind follow-ups", () => {
    expect(isPhaseCommit("acme phase 1: synthetic widget")).toBe(true);
    expect(isPhaseCommit("acme phase 2.5 (web): synthetic polish")).toBe(true);
    expect(isPhaseCommit("acme phase 2 + beta phase 1: paired work")).toBe(true);
    expect(isPhaseCommit("Phase acme/3: synthetic feature (#123)")).toBe(true);
    expect(isPhaseCommit("acme phase 2 (the rest): files left behind")).toBe(false);
    expect(isPhaseCommit('Revert "acme phase 1: synthetic widget"')).toBe(false);
    expect(isPhaseCommit("fix(web): synthetic button alignment")).toBe(false);
  });

  it("aggregates a week of phases with trailers, 7-day rework, shared churn exclusion, and lesson recurrence", () => {
    const commits = [
      // Phase before the 7-day window that receives rework inside the window.
      {
        sha: "aaaa111111",
        isMerge: false,
        at: "2026-10-06T12:00:00Z",
        subject: "acme phase 0: seed",
        body: "",
        files: ["packages/core/src/acme-seed.ts", "docs/ROADMAP.md"],
      },
      // Rework of acme phase 0 landing 3 days later (inside 7d window 2026-10-08..2026-10-14).
      {
        sha: "bbbb222222",
        isMerge: false,
        at: "2026-10-09T12:00:00Z",
        subject: "fix(core): guard acme seed empty case",
        body: "Avoids the silent-zero shape in lessons.md #8 and lessons.md #42.",
        files: ["packages/core/src/acme-seed.ts"],
      },
      // Phase 1 inside window with complete trailers.
      {
        sha: "cccc333333",
        isMerge: false,
        at: "2026-10-10T10:00:00Z",
        subject: "acme phase 1: core flow",
        body: "Verify-Rounds: 1\nClaims-Held: 4/4\nWall: 20m\nCost: $1.20",
        files: ["packages/core/src/acme-flow.ts", "docs/ROADMAP.md", "docs/changelog/2026-10-10.md"],
      },
      // Unrelated commit touching ONLY shared churn files must NOT count as rework.
      {
        sha: "dddd444444",
        isMerge: false,
        at: "2026-10-11T10:00:00Z",
        subject: "docs: regenerate roadmap and changelog",
        body: "",
        files: ["docs/ROADMAP.md", "docs/changelog/2026-10-10.md", "packages/cli/src/agent-guide.md"],
      },
      // Phase 2 inside window with complete trailers.
      {
        sha: "eeee555555",
        isMerge: false,
        at: "2026-10-12T10:00:00Z",
        subject: "acme phase 2: web view",
        body: "Verify-Rounds: 3\nClaims-Held: 4/6\nWall: 40m\nCost: $2.80",
        files: ["packages/web/src/acme-view.tsx"],
      },
      // Fix rework of Phase 2 mentioning a flake and citing lessons.md #8 again.
      {
        sha: "ffff666666",
        isMerge: false,
        at: "2026-10-13T10:00:00Z",
        subject: "fix(web): stop acme view flake on unmount",
        body: "Same shape as lessons.md #8.",
        files: ["packages/web/src/acme-view.tsx"],
      },
      // Left-behind commit.
      {
        sha: "7777777777",
        isMerge: false,
        at: "2026-10-14T08:00:00Z",
        subject: "acme phase 2 (the rest): missed export",
        body: "",
        files: ["packages/web/src/acme-view.tsx"],
      },
    ];

    const git = analyzeGit(commits, { day: "2026-10-14", windowDays: 7, reworkDays: 7 });
    expect(git.phasesCount).toBe(2);
    expect(git.phasesCompleteTrailers).toBe(2);
    expect(git.phasesMissingTrailers).toHaveLength(0);
    expect(git.verifyRoundsMean).toBe(2);
    expect(git.verifyRoundsMax).toBe(3);
    expect(git.claimsHeldSum).toBe(8);
    expect(git.claimsTotalSum).toBe(10);
    expect(git.claimsHeldPct).toBe(80);
    expect(git.wallMeanMinutes).toBe(30);
    expect(git.costMeanUsd).toBe(2);
    expect(git.costTotalUsd).toBe(4);
    expect(git.fixes).toHaveLength(2);
    expect(git.leftBehind).toHaveLength(1);
    expect(git.flakeMentions).toHaveLength(1);
    // 3 rework commits: bbbb222222 (for phase 0), ffff666666 (for phase 2), 7777777777 (for phase 2); dddd444444 excluded.
    expect(git.rework.map((r: { sha: string }) => r.sha)).toEqual(["7777777777", "ffff666666", "bbbb222222"]);
    expect(git.lessonRecurrence).toEqual([
      { lesson: 8, count: 2, commits: expect.any(Array) },
      { lesson: 42, count: 1, commits: expect.any(Array) },
    ]);
    expect(extractLessonRefs("see lessons.md #42 and lessons.md #8 and lessons.md #42")).toEqual([8, 42]);
  });
});

describe("CI actions and flake analysis", () => {
  it("computes red-main rate, rerun greens, and median push -> green minutes while ignoring cancelled runs", () => {
    const ci = analyzeActions([
      {
        conclusion: "success",
        createdAt: "2026-10-14T10:00:00Z",
        updatedAt: "2026-10-14T10:10:00Z",
        attempt: 1,
        displayTitle: "acme green 1",
        url: "https://example.test/1",
        timing: { queue: 10, execution: 500, elapsed: 600, green: 480 },
      },
      {
        conclusion: "success",
        createdAt: "2026-10-13T10:00:00Z",
        updatedAt: "2026-10-13T10:14:00Z",
        attempt: 2,
        displayTitle: "acme green rerun",
        url: "https://example.test/2",
        timing: { queue: 20, execution: 700, elapsed: 840, green: 720 },
      },
      {
        conclusion: "failure",
        createdAt: "2026-10-12T10:00:00Z",
        updatedAt: "2026-10-12T10:12:00Z",
        attempt: 1,
        displayTitle: "acme red",
        url: "https://example.test/3",
      },
      {
        conclusion: "cancelled",
        createdAt: "2026-10-11T10:00:00Z",
        updatedAt: "2026-10-11T10:01:00Z",
        attempt: 1,
        displayTitle: "acme cancelled",
        url: "https://example.test/4",
      },
    ]);

    expect(ci.decidedCount).toBe(3);
    expect(ci.redCount).toBe(1);
    expect(ci.redRatePct).toBe(33.3);
    expect(ci.rerunGreenCount).toBe(1);
    expect(ci.greenMinutesMedian).toBe(10);
    expect(ci.wallMinutesMedian).toBe(12);
    expect(ci.redRuns).toHaveLength(1);
  });

  it("separates flaky tests from broken tests and reads local lane medians", () => {
    const out = analyzeFlakes(
      {
        runs: 6,
        greenRuns: 4,
        rate: 33.33,
        flaked: [
          { key: "test/acme-a.test.ts › flakes sometimes", runs: 2, of: 6, whys: ["timeout"] },
          { key: "test/acme-b.test.ts › always broken", runs: 6, of: 6, whys: ["assert"] },
        ],
      },
      [
        { lane: "fast", filtered: false, shard: null, ms: 40_000 },
        { lane: "fast", filtered: false, shard: null, ms: 50_000 },
        { lane: "fast", filtered: true, shard: null, ms: 1_000 },
        { lane: "deep", filtered: false, shard: null, ms: 180_000 },
      ],
    );

    expect(out.suite).toEqual({
      runs: 6,
      greenRuns: 4,
      ratePct: 33.3,
      flakyTests: 1,
      brokenTests: 1,
      flaky: [expect.objectContaining({ key: "test/acme-a.test.ts › flakes sometimes" })],
      broken: [expect.objectContaining({ key: "test/acme-b.test.ts › always broken" })],
    });
    expect(out.local).toEqual({ runs: 4, fastMedianSec: 45, deepMedianSec: 180 });
  });

  it("returns null rather than fake zero for invalid flake reports", () => {
    expect(analyzeFlakes({ runs: 1, greenRuns: 1, flaked: [] }).suite).toBeNull();
    expect(analyzeFlakes(null).suite).toBeNull();
  });
});

describe("page rendering, *was* deltas, and end-to-end CLI on a synthetic git repo", () => {
  it("omits unknown metrics from front matter and tracks *was* direction arrows", () => {
    const day1 = evaluateBuildLoop({
      day: "2026-10-13",
      windowDays: 7,
      commits: [
        {
          sha: "111111111",
          isMerge: false,
          at: "2026-10-12T10:00:00Z",
          subject: "acme phase 1: first",
          body: "Verify-Rounds: 1\nClaims-Held: 5/5\nWall: 15m\nCost: $1.00",
          files: ["packages/core/src/acme.ts"],
        },
      ],
    });
    const md1 = renderBuildLoop(day1);
    const fm1 = readPage(md1);
    expect(fm1).not.toBeNull();
    expect(fm1["release-red-rate"]).toBeUndefined();
    expect(fm1["flake-rate-pct"]).toBeUndefined();
    expect(fm1["verify-rounds-mean"]).toBe(1);
    expect(fm1["claims-held-pct"]).toBe(100);

    const day2 = evaluateBuildLoop({
      day: "2026-10-14",
      windowDays: 7,
      commits: [
        {
          sha: "111111111",
          isMerge: false,
          at: "2026-10-12T10:00:00Z",
          subject: "acme phase 1: first",
          body: "Verify-Rounds: 1\nClaims-Held: 5/5\nWall: 15m\nCost: $1.00",
          files: ["packages/core/src/acme.ts"],
        },
        {
          sha: "222222222",
          isMerge: false,
          at: "2026-10-14T10:00:00Z",
          subject: "acme phase 2: second",
          body: "Verify-Rounds: 3\nClaims-Held: 3/5\nWall: 25m\nCost: $2.00",
          files: ["packages/core/src/acme-two.ts"],
        },
      ],
      was: fm1,
    });
    const md2 = renderBuildLoop(day2);
    expect(md2).toContain("*Was* is [2026-10-13](2026-10-13.md).");
    expect(md2).toContain("100 ▲ worse"); // claims-held-pct dropped from 100 to 80
    expect(md2).toContain("1 ▲ worse"); // verify-rounds-mean rose from 1 to 2
    expect(previousPage(["README.md", "2026-10-13.md", "2026-10-14.md"], "2026-10-14")).toBe("2026-10-13.md");
  });

  it("reads a real synthetic git repo of conducted phases with trailers and writes consecutive pages", () => {
    withTempDir((dir) => {
      const work = path.join(dir, "repo");
      const outDir = path.join(dir, "out");
      const flakesPath = path.join(dir, "flakes.json");
      mkdirSync(path.join(work, "packages/core/src"), { recursive: true });

      const gitEnv = (isoDate: string) => ({
        ...process.env,
        GIT_CONFIG_GLOBAL: "/dev/null",
        GIT_CONFIG_NOSYSTEM: "1",
        GIT_AUTHOR_NAME: "Acme Tester",
        GIT_AUTHOR_EMAIL: "acme@example.test",
        GIT_COMMITTER_NAME: "Acme Tester",
        GIT_COMMITTER_EMAIL: "acme@example.test",
        GIT_AUTHOR_DATE: isoDate,
        GIT_COMMITTER_DATE: isoDate,
      });
      const git = (args: string[], isoDate = "2026-10-10T10:00:00Z") =>
        execFileSync("git", args, {
          cwd: work,
          env: gitEnv(isoDate),
          encoding: "utf8",
          timeout: 30_000,
        });

      git(["init", "-q"]);
      writeFileSync(path.join(work, "packages/core/src/acme-a.ts"), "export const a = 1;\n");
      git(["add", "packages/core/src/acme-a.ts"]);
      git(
        [
          "commit",
          "-q",
          "-m",
          "acme phase 1: first synthetic slice\n\nVerify-Rounds: 1\nClaims-Held: 4/4\nWall: 15m\nCost: $0.90",
        ],
        "2026-10-10T10:00:00Z",
      );

      writeFileSync(path.join(work, "packages/core/src/acme-b.ts"), "export const b = 2;\n");
      git(["add", "packages/core/src/acme-b.ts"]);
      git(
        [
          "commit",
          "-q",
          "-m",
          "acme phase 2: second synthetic slice\n\nVerify-Rounds: 2\nClaims-Held: 5/6\nWall: 25m\nCost: $1.60",
        ],
        "2026-10-12T10:00:00Z",
      );

      writeFileSync(path.join(work, "packages/core/src/acme-b.ts"), "export const b = 3;\n");
      git(["add", "packages/core/src/acme-b.ts"]);
      git(
        [
          "commit",
          "-q",
          "-m",
          "fix(core): tighten acme-b boundary\n\nAvoids lessons.md #42.",
        ],
        "2026-10-13T10:00:00Z",
      );

      writeFileSync(
        flakesPath,
        JSON.stringify({
          runs: 6,
          greenRuns: 5,
          rate: 16.67,
          flaked: [{ key: "test/acme.test.ts › synthetic flake", runs: 1, of: 6, whys: ["timeout"] }],
        }),
      );

      // Day 1 page.
      execFileSync(
        process.execPath,
        [script, "--repo", work, "--out", outDir, "--day", "2026-10-12", "--days", "7", "--offline"],
        { cwd: repo, encoding: "utf8", timeout: 30_000 },
      );

      // Day 2 JSON & page with *was* and --flakes.
      const day2Args = [
        script, "--repo", work, "--out", outDir, "--day", "2026-10-14", "--days", "7",
        "--offline", "--flakes", flakesPath,
      ];
      const jsonOut = execFileSync(process.execPath, [...day2Args, "--json"], {
        cwd: repo, encoding: "utf8", timeout: 30_000,
      });
      const parsed = JSON.parse(jsonOut);
      expect(parsed.wasDate).toBe("2026-10-12");
      expect(parsed.metrics["phases"]).toBe(2);
      expect(parsed.metrics["trailers-missing-phases"]).toBe(0);
      expect(parsed.metrics["verify-rounds-mean"]).toBe(1.5);
      expect(parsed.metrics["claims-held-pct"]).toBe(90);
      expect(parsed.metrics["wall-mean-min"]).toBe(20);
      expect(parsed.metrics["cost-mean-usd"]).toBe(1.25);
      expect(parsed.metrics["rework-7d"]).toBe(1);
      expect(parsed.metrics["lesson-recurrence"]).toBe(1);
      expect(parsed.metrics["flake-rate-pct"]).toBe(16.7);
      expect(parsed.metrics["flake-tests"]).toBe(1);

      execFileSync(process.execPath, day2Args, { cwd: repo, encoding: "utf8", timeout: 30_000 });
      const page2 = readFileSync(path.join(outDir, "2026-10-14.md"), "utf8");
      expect(page2).toContain("*Was* is [2026-10-12](2026-10-12.md).");
      expect(page2).toContain("90% (9/10)");
      expect(page2).toContain("test/acme.test.ts › synthetic flake");
      expect(page2).toContain("`lessons.md #42`");
    });
  });
});
