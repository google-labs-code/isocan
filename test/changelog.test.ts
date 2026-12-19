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
import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

/**
 * The changelog is a page per day and an index that points at every one of
 * them. Both halves are written by hand or by the nightly workflow, and both
 * halves are easy to half-do — a day written up and never linked is a day
 * nobody finds, which is the same as not writing it.
 */

const repo = fileURLToPath(new URL("..", import.meta.url));
const dir = path.join(repo, "docs/changelog");
const entries = async () =>
  (await fs.readdir(dir)).filter((name) => /^\d{4}-\d{2}-\d{2}\.md$/.test(name)).sort();

describe("the changelog", () => {
  it("links every day from the index", async () => {
    const index = await fs.readFile(path.join(dir, "README.md"), "utf8");
    for (const entry of await entries()) {
      expect(index, `${entry} is not linked from docs/changelog/README.md`).toContain(`(${entry})`);
    }
  });

  it("links nothing that is not there", async () => {
    const index = await fs.readFile(path.join(dir, "README.md"), "utf8");
    const linked = [...index.matchAll(/\((\d{4}-\d{2}-\d{2}\.md)\)/g)].map((m) => m[1]);
    expect(linked.length).toBeGreaterThan(0);
    expect([...new Set(linked)].sort()).toEqual(await entries());
  });

  // The generator's first duty is to leave written prose alone. It runs
  // unattended every night against a directory of finished pages, and a bug
  // here overwrites work with a commit dump.
  it("refuses to overwrite a day somebody wrote", async () => {
    const [first] = await entries();
    if (!first) throw new Error("docs/changelog/ has no entries to protect");
    const day = first.replace(".md", "");
    const before = await fs.readFile(path.join(dir, first), "utf8");
    const said = execFileSync("node", ["scripts/changelog-day.mjs", day], {
      cwd: repo,
      encoding: "utf8",
      // A sync exec blocks the worker, so vitest's deadline cannot fire —
      // the child carries its own. See `canvas-board.test.ts` for the
      // 42-minute measurement that made this a rule.
      timeout: 60_000,
    });
    expect(said).toContain("already written");
    expect(await fs.readFile(path.join(dir, first), "utf8")).toBe(before);
  });

  it("writes nothing for a day nothing landed on", async () => {
    const said = execFileSync("node", ["scripts/changelog-day.mjs", "2001-01-01"], {
      cwd: repo,
      encoding: "utf8",
      timeout: 60_000,
    });
    expect(said).toContain("nothing landed");
    expect(await entries()).not.toContain("2001-01-01.md");
  });

  // The day is the Pacific day whatever TZ the runner is in. Found when the
  // UTC runner put 718a76a (2026-12-03T00:01Z, 2 Dec 16:01 PST) on the 3 Dec
  // page: git read the bare `--since` in the runner's zone.
  it("puts a commit on the Pacific day it was made, whatever the runner's TZ", async () => {
    const scratch = await fs.mkdtemp(path.join(os.tmpdir(), "changelog-day-"));
    try {
      // A git hook running this suite sets GIT_DIR, which would point every
      // command below back at the real repo.
      const { GIT_DIR, GIT_WORK_TREE, GIT_INDEX_FILE, ...base } = process.env;
      const run = ([file, ...args]: [string, ...string[]], env: Record<string, string> = {}) =>
        execFileSync(file, args, {
          cwd: scratch,
          encoding: "utf8",
          timeout: 60_000,
          env: { ...base, ...env },
        }).trim();
      run(["git", "init", "-q"]);
      const commit = (iso: string, subject: string) => {
        const env = {
          GIT_AUTHOR_DATE: iso,
          GIT_COMMITTER_DATE: iso,
          GIT_AUTHOR_NAME: "Test",
          GIT_AUTHOR_EMAIL: "test@example.com",
          GIT_COMMITTER_NAME: "Test",
          GIT_COMMITTER_EMAIL: "test@example.com",
        };
        run(
          ["git", "-c", "commit.gpgsign=false", "commit", "-q", "--allow-empty", "--no-verify", "-m", subject],
          env,
        );
        return run(["git", "rev-parse", "HEAD"]);
      };
      // 1 Dec PST evening — 2 Dec in UTC.
      const lateFirst = commit("2026-12-02T07:30:00Z", "late on the first");
      // 2 Dec PST, both just after its midnight and just before its end.
      const earlySecond = commit("2026-12-02T08:05:00Z", "early on the second");
      const lateSecond = commit("2026-12-03T00:01:31Z", "16:01 PST on the second");
      // 3 Dec PST, just after midnight.
      commit("2026-12-03T08:00:30Z", "early on the third");

      const script = path.join(repo, "scripts/changelog-day.mjs");
      const list = (day: string, tz: string) =>
        run(["node", script, day, "--list"], { TZ: tz, CHANGELOG_TZ: "America/Los_Angeles" })
          .split("\n")
          .filter(Boolean)
          .sort();

      const second = [earlySecond, lateSecond].sort();
      expect(list("2026-12-02", "UTC")).toEqual(second);
      expect(list("2026-12-02", "America/Los_Angeles")).toEqual(second);
      expect(list("2026-12-02", "Asia/Tokyo")).toEqual(second);
      expect(list("2026-12-01", "UTC")).toEqual([lateFirst]);
    } finally {
      await fs.rm(scratch, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
    }
  });

  it("runs after midnight where the people are, not where the runner is", async () => {
    const workflow = await fs.readFile(path.join(repo, ".github/workflows/changelog.yml"), "utf8");
    expect(workflow).toContain("scripts/changelog-day.mjs");
    // 08:03 UTC is past midnight on the US west coast in both halves of the
    // year; an earlier hour is yesterday's evening for five months of it.
    expect(workflow).toContain('cron: "3 8 * * *"');
  });
});
