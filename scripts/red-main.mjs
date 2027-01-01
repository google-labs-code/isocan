#!/usr/bin/env node
/**
 * **How often main is red, week by week.**
 *
 *   npm run red-main              # rewrite docs/practice/red-main.md
 *   npm run red-main -- --print   # print it, write nothing
 *
 * Practice phase 4's measure: the gates are telling the truth when what
 * passed on a laptop passes on main. The nightly practice page that carried
 * this row is retired, so the row has a page of its own. It reads
 * `release.yml`'s finished runs from GitHub through `gh`, with no model, and
 * changes nothing outside that one file.
 *
 * GitHub keeps a run's LATEST attempt, so a red run somebody re-ran to green
 * reads green. Those are counted in a column of their own rather than lost.
 */
import { execFileSync } from "node:child_process";
import { writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const repo = fileURLToPath(new URL("..", import.meta.url));
const PAGE = "docs/practice/red-main.md";
/** How many weeks the page shows, the unfinished one included. */
const WEEKS = 12;
/** The audit's own window (`docs/projects/practice/design.md`: "4 of its last 40 runs"). */
const LAST = 40;
/** The most runs GitHub returns for one filtered query. */
const LIMIT = 1000;
const DAY = 86_400_000;

/** The Monday (UTC) of the week `at` falls in, as `YYYY-MM-DD`. */
export function weekOf(at) {
  const d = new Date(at);
  return new Date(d.getTime() - ((d.getUTCDay() + 6) % 7) * DAY).toISOString().slice(0, 10);
}

const isGreen = (run) => run.conclusion === "success";
/** A verdict that is not green. Cancelled and skipped runs gave no verdict. */
const isRed = (run) => ["failure", "timed_out", "startup_failure"].includes(run.conclusion);

/** Red out of decided, and how many greens took a second attempt. */
export function tally(runs) {
  const decided = runs.filter((r) => isGreen(r) || isRed(r));
  const red = decided.filter(isRed).length;
  return {
    runs: decided.length,
    red,
    rerun: decided.filter((r) => isGreen(r) && r.attempt > 1).length,
    rate: decided.length === 0 ? null : Math.round((100 * red) / decided.length),
  };
}

/** One row per week, newest first. A week with no decided run is a row too: it is not a 0%. */
export function trend(runs, now, weeks = WEEKS) {
  const monday = Date.parse(`${weekOf(now)}T00:00:00Z`);
  return Array.from({ length: weeks }, (_, i) => {
    const week = new Date(monday - i * 7 * DAY).toISOString().slice(0, 10);
    return { week, ...tally(runs.filter((r) => weekOf(r.createdAt) === week)) };
  });
}

const percent = (rate) => (rate === null ? "—" : `${rate}%`);

/** The page, from the runs and the moment it was read. */
export function page(runs, now) {
  const newest = [...runs].sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  const decided = newest.filter((r) => isGreen(r) || isRed(r));
  const last = tally(decided.slice(0, LAST));
  const was = tally(decided.slice(LAST, 2 * LAST));
  const rows = trend(runs, now);
  const reds = decided.filter(isRed).slice(0, 10);
  const title = (r) => r.displayTitle.replace(/[[\]|<>]/g, " ").replace(/\s+/g, " ").trim();
  return [
    "# Red main",
    "",
    `Read ${new Date(now).toISOString().slice(0, 10)} by \`npm run red-main\`. Do not edit by hand.`,
    "",
    `**${last.red} of the last ${last.runs} decided \`release.yml\` runs on main were red** (${percent(last.rate)}); ` +
      `in the ${was.runs} before them it was ${was.red} (${percent(was.rate)}).`,
    "",
    "| Week from | Runs | Red | Rate | Was | Green on a re-run |",
    "| --- | --- | --- | --- | --- | --- |",
    ...rows.map(
      (r, i) =>
        `| ${r.week}${i === 0 ? " (so far)" : ""} | ${r.runs} | ${r.red} | ${percent(r.rate)} | ${i + 1 < rows.length ? percent(rows[i + 1].rate) : ""} | ${r.rerun} |`,
    ),
    "",
    "Weeks start on Monday, UTC. Cancelled runs gave no verdict and are left out. GitHub",
    "keeps only a run's latest attempt, so a red run that was re-run to green counts as",
    "green here and is named in the last column.",
    "",
    "## The newest red runs",
    "",
    ...(reds.length === 0 ? ["None in this window."] : reds.map((r) => `- ${r.createdAt.slice(0, 10)} [${title(r)}](${r.url})`)),
    "",
  ].join("\n");
}

function readRuns(now) {
  const since = new Date(Date.parse(`${weekOf(now)}T00:00:00Z`) - (WEEKS - 1) * 7 * DAY).toISOString().slice(0, 10);
  const out = execFileSync(
    "gh",
    ["run", "list", "--workflow", "release.yml", "--branch", "main", "--status", "completed", "--created", `>=${since}`,
      "--limit", String(LIMIT), "--json", "conclusion,createdAt,attempt,displayTitle,url"],
    { cwd: repo, encoding: "utf8", timeout: 60_000, maxBuffer: 64 * 1024 * 1024 },
  );
  const runs = JSON.parse(out);
  // A window cut short would read as quiet early weeks.
  if (runs.length >= LIMIT) throw new Error(`GitHub returned its maximum of ${LIMIT} runs, so the oldest weeks are incomplete; lower WEEKS`);
  if (runs.length === 0) throw new Error("GitHub returned no release.yml runs; nothing was written");
  return runs;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const now = Date.now();
  const text = page(readRuns(now), now);
  if (process.argv.includes("--print")) process.stdout.write(text);
  else {
    writeFileSync(path.join(repo, PAGE), text);
    console.log(`${PAGE} — ${text.split("\n")[4].replaceAll("**", "")}`);
  }
}
