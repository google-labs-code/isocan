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

import { spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
// @ts-expect-error — a .mjs script with no types, shared with scripts/product-evals.mjs.
import { corpusNumbers, goldenNumbers, previousPage, readPage, renderCorpus, renderGolden } from "../scripts/lib/product-evals.mjs";

const script = fileURLToPath(new URL("../scripts/product-evals.mjs", import.meta.url));

const ask = (category: string, outcome: string) => ({
  category,
  outcome,
  body: "SECRET words",
  askedBy: { id: "usr_secret", name: "SECRET person" },
});
const pair = (chosenByKind: string) => ({ chosenByKind, title: "SECRET title", chosenBy: "SECRET person" });
const reading = (over: Record<string, unknown> = {}) => ({
  corpus: {
    summary: { agentOps: 40, agentOpsUndone: 3, broadcastUnfiltered: false },
    asks: [ask("revise", "answered"), ask("revise", "silent"), ask("create", "cancelled")],
  },
  pairs: [pair("person"), pair("agent")],
  grades: [
    { file: "SECRET title (itm_secret)", checks: { renders: true, "images have alt": false } },
    { file: "SECRET title (itm_secret)", checks: { renders: true, "images have alt": true } },
  ],
  ...over,
});

describe("the nightly corpus page", () => {
  it("adds up asks, undo, pairs and grades over the canvases", () => {
    expect(corpusNumbers([reading(), reading()], 1)).toMatchObject({
      canvases: 2,
      unread: 1,
      "agent-ops": 80,
      "agent-ops-undone": 6,
      "agent-undo-rate": 7.5,
      asks: 6,
      answered: 2,
      cancelled: 2,
      silent: 2,
      "pairs-person": 2,
      "pairs-agent": 2,
      screens: 4,
      "screens-failing": 2,
      categories: [
        { name: "revise", asks: 4, answered: 2, cancelled: 0, silent: 2 },
        { name: "create", asks: 2, answered: 0, cancelled: 2, silent: 0 },
      ],
      checks: [{ name: "images have alt", count: 2 }],
    });
  });

  it("shows two nights: the second carries the first as *was*", () => {
    const first = renderCorpus({ day: "2026-08-01", numbers: corpusNumbers([reading()]) });
    expect(first).toContain("The first page, so there is no *was* yet.");
    expect(first).toContain("| agent ops undone, % | 7.5 | — | — |");

    const second = renderCorpus({
      day: "2026-08-02",
      was: readPage(first),
      numbers: corpusNumbers([
        reading({
          corpus: { summary: { agentOps: 50, agentOpsUndone: 3, broadcastUnfiltered: false }, asks: [ask("revise", "silent"), ask("revise", "silent")] },
          pairs: [pair("person"), pair("person")],
        }),
      ]),
    });
    expect(second).toContain("[2026-08-01](2026-08-01.md)");
    expect(second).toContain("| agent ops undone, % | 6 | 7.5 | -1.5 better |");
    expect(second).toContain("| asks met with silence | 2 | 1 | +1 worse |");
    expect(second).toContain("| preference pairs a person chose | 2 | 1 | +1 better |");
    expect(second).not.toContain("Not the same number of canvases");
  });

  it("says when the set of canvases moved under the numbers", () => {
    const was = readPage(renderCorpus({ day: "2026-08-01", numbers: corpusNumbers([reading()]) }));
    const page = renderCorpus({ day: "2026-08-02", was, numbers: corpusNumbers([reading()], 1) });
    expect(page).toContain("**1 could not be read**");
    expect(page).toContain("Not the same number of canvases");
  });

  it("prints unknown as unknown, never as zero", () => {
    const unknown = reading({
      corpus: { summary: { agentOps: 0, agentOpsUndone: 0, broadcastUnfiltered: true }, asks: [] },
      grades: null,
    });
    const page = renderCorpus({ day: "2026-08-01", numbers: corpusNumbers([unknown]) });
    expect(page).toContain("| agent ops undone, % | — | — | — |");
    expect(page).toContain("| screens failing a check | — | — | — |");
    expect(page).toContain("No agent is known on 1 of them");
    expect(readPage(page)).not.toHaveProperty("agent-undo-rate");
    expect(readPage(page)).not.toHaveProperty("screens");
    const old = reading({ corpus: { summary: { broadcastUnfiltered: false }, asks: [] } });
    expect(() => corpusNumbers([old])).toThrow(/no agentOps/);
  });

  it("carries no title, name, id or words off the canvas", () => {
    expect(renderCorpus({ day: "2026-08-01", numbers: corpusNumbers([reading()]) })).not.toMatch(/SECRET|secret|usr_|itm_/);
  });

  it("compares with the newest earlier page, never the same day or a later one", () => {
    expect(previousPage(["README.md", "2026-08-01.md", "2026-08-03.md", "2026-08-04.md", "2026-08-05.md"], "2026-08-04")).toBe("2026-08-03.md");
    expect(previousPage(["2026-08-04.md"], "2026-08-04")).toBeNull();
  });
});

const suite = { version: 2, tasks: [{ type: "html" }, { type: "html" }, { type: "markdown" }] };
const run = (task: string, pass: boolean, over: Record<string, unknown> = {}) => ({
  task,
  kind: "revise",
  cond: "with",
  fires: true,
  canvas: { pass, failed: pass ? [] : ['says "Hello"'] },
  turns: 10,
  usd: 1,
  model: "m-1",
  stop: "completed",
  error: null,
  ...over,
});
const lift = (results: unknown[], over = {}) => ({ skill: "isocan-collab", dry: false, maxTurns: 25, capped: false, results, ...over });

describe("the weekly golden page", () => {
  it("is a pass rate with its cost, its failures and last week beside it", () => {
    const first = renderGolden({ day: "2026-08-01", numbers: goldenNumbers(lift([run("a", true), run("b", false)]), suite) });
    expect(first).toContain("2 of 2 tasks run");
    expect(first).toContain("| golden tasks passed, % | 50 | — | — |");
    expect(first).toContain('- `b`: says "Hello"');

    const second = renderGolden({ day: "2026-08-08", was: readPage(first), numbers: goldenNumbers(lift([run("a", true), run("b", true)]), suite) });
    expect(second).toContain("| golden tasks passed, % | 100 | 50 | +50 better |");
    expect(second).not.toContain("Not like for like");

    const capped = renderGolden({ day: "2026-08-15", was: readPage(second), numbers: goldenNumbers(lift([run("a", true, { model: "m-2" })], { capped: true }), suite) });
    expect(capped).toContain("Stopped at the dollar cap");
    expect(capped).toContain("Not like for like with last time** (model, runs changed)");
  });

  it("refuses to call a broken run a bad week", () => {
    const silent = { turns: null, usd: null, model: null, error: "spawn claude ENOENT", fires: false, canvas: { pass: false } };
    expect(() => goldenNumbers(lift([run("a", false, silent)]), suite)).toThrow(/did not start/);
    expect(() => goldenNumbers(lift([run("a", false)], { dry: true }), suite)).toThrow(/dry run/);
    expect(() => goldenNumbers(lift([run("a", false, { canvas: { pass: false, error: "no Chrome" } })]), suite)).toThrow(/could not be graded/);
    expect(() => goldenNumbers(lift([run("a", true, { cond: "without" })]), suite)).toThrow(/with the skill/);
    // One timeout among real runs is a failure, and is counted as one.
    expect(goldenNumbers(lift([run("a", true), run("b", false, silent)]), suite)).toMatchObject({ passed: 1, runs: 2, unreported: 1 });
  });
});

describe("the script, against a made-up home", () => {
  let dir: string;
  beforeEach(() => { dir = mkdtempSync(path.join(os.tmpdir(), "acme-evals-")); });
  afterEach(() => rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }));

  const go = (...args: string[]) =>
    spawnSync("node", [script, ...args, "--out", path.join(dir, "pages")], {
      encoding: "utf8",
      env: { ...process.env, ISOCAN_EVALS_CLI: path.join(dir, "home.mjs") },
    });
  const home = (undone: number) =>
    writeFileSync(
      path.join(dir, "home.mjs"),
      `const a = process.argv.slice(2);
       if (a.includes("prj_gone")) { console.error("no such canvas"); process.exit(1); }
       const { corpus, pairs } = ${JSON.stringify(reading({ corpus: { ...reading().corpus, summary: { agentOps: 40, agentOpsUndone: undone, broadcastUnfiltered: false } } }))};
       console.log(JSON.stringify(a[0] === "canvas" ? [{ id: "prj_a" }, { id: "prj_gone" }] : a[1] === "pairs" ? pairs : corpus));`,
    );

  it("writes two nights, the second with *was*, and counts the canvas it could not read", () => {
    home(4);
    expect(go("corpus", "--all", "--no-grades", "--day", "2026-08-01").status).toBe(0);
    home(2);
    const second = go("corpus", "--all", "--no-grades", "--day", "2026-08-02");
    expect(second.status, second.stderr).toBe(0);
    const page = readFileSync(path.join(dir, "pages/2026-08-02.md"), "utf8");
    expect(page).toContain("| agent ops undone, % | 5 | 10 | -5 better |");
    expect(page).toContain("**1 could not be read**");
    expect(page).not.toContain("prj_");
  });

  it("writes nothing when nothing could be read, or only to be looked at", () => {
    home(1);
    expect(go("corpus", "--canvas", "prj_gone", "--no-grades").status).toBe(1);
    expect(go("corpus", "--canvas", "prj_a", "--no-grades", "--print").status).toBe(0);
    expect(existsSync(path.join(dir, "pages"))).toBe(false);
  });

  it("will not spend without a cap, and pages a run already paid for", () => {
    const uncapped = go("golden");
    expect(uncapped.status).toBe(2);
    expect(uncapped.stderr).toContain("--max-usd");
    const from = path.join(dir, "lift.json");
    writeFileSync(from, JSON.stringify(lift([run("a", true)])));
    expect(go("golden", "--from", from, "--day", "2026-08-01").status).toBe(0);
    expect(readdirSync(path.join(dir, "pages"))).toEqual(["2026-08-01.md"]);
  });
});
