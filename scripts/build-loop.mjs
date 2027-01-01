#!/usr/bin/env node
/**
 * **Evals of the build loop, read back as numbers** — practice phase 6
 * (`docs/projects/practice/phases.md`).
 *
 *   npm run evals:build-loop                       # write docs/build-loop/<day>.md
 *   npm run evals:build-loop -- --offline --print  # git + local inputs only, print to stdout
 *   npm run evals:build-loop -- --days 7 --json    # one-week JSON summary (phase 6 Proof window)
 *   npm run evals:build-loop -- --flakes report.json
 *
 * Reads:
 * - Git commits over `[day - (days - 1), day]` (plus `reworkDays` earlier for
 *   7-day phase rework): conductor trailers (`Verify-Rounds`, `Claims-Held`,
 *   `Wall`, `Cost`), rework, fix/left-behind/revert commits, flake mentions,
 *   and `lessons.md` recurrence.
 * - GitHub Actions `release.yml` runs on `main` (unless `--offline`): red-main
 *   rate, re-run greens, median push → `green` minutes (via `ciTiming`), and
 *   median run wall minutes.
 * - Optional `scripts/flakes.mjs --json` output (`--flakes <file>`), and
 *   optional `.isocan/timings.jsonl` (`--timings <file>`).
 * - The newest earlier page in `--out` (`docs/build-loop/`), for *was*.
 *
 * Deterministic, no model, and outward-safe: writes only inside `--out` (or
 * nothing with `--print` / `--json`). Never edits `.claude/`.
 */
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { ciTiming } from "./lib/ci-timings.mjs";
import { addDays, evaluateBuildLoop, previousPage, readPage, renderBuildLoop } from "./lib/build-loop.mjs";

const defaultRepo = fileURLToPath(new URL("..", import.meta.url));
const argv = process.argv.slice(2);
const arg = (name) => {
  const i = argv.indexOf(name);
  return i >= 0 ? argv[i + 1] : undefined;
};
const flag = (name) => argv.includes(name);

if (flag("--help") || flag("-h")) {
  console.log(
    [
      "usage: node scripts/build-loop.mjs [options]",
      "  --day YYYY-MM-DD    reference date (default: today, America/Los_Angeles)",
      "  --days N            window in calendar days (default: 14)",
      "  --rework-days N     follow-up rework window after a phase commit (default: 7)",
      "  --out <dir>         output directory for dated pages (default: docs/build-loop)",
      "  --repo <dir>        git repository root (default: this checkout)",
      "  --flakes <file>     path to `node scripts/flakes.mjs --json` output",
      "  --timings <file>    path to `.isocan/timings.jsonl` (auto-read if present)",
      "  --offline           skip GitHub Actions queries",
      "  --print             print the Markdown page to stdout and write nothing",
      "  --json              print structured JSON to stdout and write nothing",
    ].join("\n"),
  );
  process.exit(0);
}

const repo = path.resolve(arg("--repo") ?? defaultRepo);
const day =
  arg("--day") ??
  new Intl.DateTimeFormat("en-CA", {
    timeZone: "America/Los_Angeles",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(new Date());
const windowDays = Number(arg("--days") ?? "14");
const reworkDays = Number(arg("--rework-days") ?? "7");
const outDir = path.resolve(arg("--out") ?? path.join(repo, "docs/build-loop"));
const offline = flag("--offline");
const printOnly = flag("--print");
const asJson = flag("--json");

if (!/^\d{4}-\d{2}-\d{2}$/.test(day)) {
  console.error("build-loop: --day must be YYYY-MM-DD");
  process.exit(2);
}
if (!Number.isInteger(windowDays) || windowDays < 1 || windowDays > 365) {
  console.error("build-loop: --days must be an integer between 1 and 365");
  process.exit(2);
}
if (!Number.isInteger(reworkDays) || reworkDays < 1 || reworkDays > 90) {
  console.error("build-loop: --rework-days must be an integer between 1 and 90");
  process.exit(2);
}

const RECORD_SEP = "\x1e";
const FIELD_SEP = "\x1f";

/** Read git commits covering `[day - windowDays - reworkDays, day]` with changed file lists. */
function readGitCommits(repoRoot, refDay, days, rwDays) {
  const since = `${addDays(refDay, -(days + rwDays))}T00:00:00Z`;
  const until = `${refDay}T23:59:59Z`;
  const format = `${RECORD_SEP}%H${FIELD_SEP}%P${FIELD_SEP}%aI${FIELD_SEP}%s${FIELD_SEP}%b${FIELD_SEP}`;
  const raw = execFileSync(
    "git",
    ["log", `--since=${since}`, `--until=${until}`, "--name-only", `--format=${format}`],
    { cwd: repoRoot, encoding: "utf8", timeout: 30_000, maxBuffer: 64 * 1024 * 1024 },
  );

  const commits = [];
  for (const chunk of raw.split(RECORD_SEP)) {
    if (!chunk.trim()) continue;
    const parts = chunk.split(FIELD_SEP);
    if (parts.length < 6) continue;
    const [sha, parents, at, subject, body, filesBlock] = parts;
    const files = filesBlock
      .split("\n")
      .map((l) => l.trim())
      .filter(Boolean);
    commits.push({
      sha: sha.trim(),
      isMerge: parents.trim().split(/\s+/).filter(Boolean).length > 1,
      at: at.trim(),
      subject: subject.trim(),
      body: body.trimEnd(),
      files,
    });
  }
  return commits;
}

function readHead(repoRoot) {
  try {
    return execFileSync("git", ["rev-parse", "--short=9", "HEAD"], {
      cwd: repoRoot,
      encoding: "utf8",
      timeout: 5_000,
    }).trim();
  } catch {
    return null;
  }
}

/** Read the last 40 completed `release.yml` runs on `main` and their job timings. */
function readActionsRuns(repoRoot) {
  try {
    const raw = execFileSync(
      "gh",
      [
        "run",
        "list",
        "--workflow",
        "release.yml",
        "--branch",
        "main",
        "--status",
        "completed",
        "--limit",
        "40",
        "--json",
        "databaseId,conclusion,createdAt,updatedAt,attempt,displayTitle,url",
      ],
      { cwd: repoRoot, encoding: "utf8", timeout: 30_000, maxBuffer: 16 * 1024 * 1024 },
    );
    const runs = JSON.parse(raw);
    if (!Array.isArray(runs) || runs.length === 0) {
      return { runs: null, why: "GitHub returned no completed `release.yml` runs on `main`." };
    }
    // Fetch step-level `green` timings for up to 15 newest successful runs to stay quick and light on API calls.
    let fetched = 0;
    for (const run of runs) {
      if (run.conclusion !== "success" || fetched >= 15 || !run.databaseId) continue;
      fetched += 1;
      try {
        const pages = JSON.parse(
          execFileSync(
            "gh",
            ["api", "--paginate", "--slurp", `repos/{owner}/{repo}/actions/runs/${run.databaseId}/jobs?per_page=100`],
            { cwd: repoRoot, encoding: "utf8", timeout: 30_000, maxBuffer: 16 * 1024 * 1024 },
          ),
        );
        const jobs = pages.flatMap((p) => p.jobs ?? []);
        run.timing = ciTiming(run, jobs);
      } catch {
        // Aged-out logs or transient API error: keep run conclusion and wall time.
      }
    }
    return { runs, why: null };
  } catch (err) {
    const msg = String(err?.stderr || err?.message || err).trim().split("\n")[0];
    return { runs: null, why: `GitHub Actions could not be read (${msg}).` };
  }
}

function readFlakesFile(filePath) {
  if (!filePath) return { report: null, why: null };
  const resolved = path.resolve(filePath);
  if (!existsSync(resolved)) {
    console.error(`build-loop: --flakes file not found: ${resolved}`);
    process.exit(1);
  }
  try {
    return { report: JSON.parse(readFileSync(resolved, "utf8")), why: null };
  } catch (err) {
    console.error(`build-loop: could not parse --flakes JSON (${err.message})`);
    process.exit(1);
  }
}

function readLocalTimings(repoRoot, explicitPath) {
  const target = explicitPath ? path.resolve(explicitPath) : path.join(repoRoot, ".isocan", "timings.jsonl");
  if (!existsSync(target)) return null;
  try {
    return readFileSync(target, "utf8")
      .split("\n")
      .filter(Boolean)
      .flatMap((line) => {
        try {
          return [JSON.parse(line)];
        } catch {
          return [];
        }
      });
  } catch {
    return null;
  }
}

const commits = readGitCommits(repo, day, windowDays, reworkDays);
const head = readHead(repo);
const actionsResult = offline
  ? { runs: null, why: "GitHub Actions skipped (`--offline`)." }
  : readActionsRuns(repo);
const flakesResult = readFlakesFile(arg("--flakes"));
const localTimings = readLocalTimings(repo, arg("--timings"));

const prevName = existsSync(outDir) ? previousPage(readdirSync(outDir), day) : null;
const was = prevName ? readPage(readFileSync(path.join(outDir, prevName), "utf8")) : null;

const result = evaluateBuildLoop({
  day,
  windowDays,
  reworkDays,
  head,
  commits,
  actions: actionsResult.runs,
  actionsWhy: actionsResult.why,
  flakesReport: flakesResult.report,
  flakesWhy: flakesResult.why,
  localTimings,
  was,
});

if (asJson) {
  console.log(JSON.stringify(result, null, 2));
} else {
  const md = renderBuildLoop(result);
  if (printOnly) {
    process.stdout.write(md);
  } else {
    mkdirSync(outDir, { recursive: true });
    const pagePath = path.join(outDir, `${day}.md`);
    writeFileSync(pagePath, md);
    console.log(`page: ${path.relative(process.cwd(), pagePath)}`);
  }
}
