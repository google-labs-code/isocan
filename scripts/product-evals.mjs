#!/usr/bin/env node
/**
 * **Evals of the product, on a schedule** — practice phase 5
 * (`docs/projects/practice/phases.md`).
 *
 *   node scripts/product-evals.mjs corpus --canvas <ref> [--canvas <ref>…] [--no-grades]
 *   node scripts/product-evals.mjs corpus --all
 *   node scripts/product-evals.mjs golden --max-usd 25 [--model m]
 *   node scripts/product-evals.mjs golden --from <dir>/lift.json     # a run already paid for
 *
 * `corpus` is nightly and free: each canvas's asks, agent undo rate and
 * preference pairs through `isocan evals`, and its screens through
 * `grade.mjs`, to `docs/corpus/<day>.md`. `golden` is weekly and SPENDS
 * MONEY: golden v1 through `lift.mjs`, to `docs/golden/<day>.md`. It refuses
 * to start without a cap.
 *
 * `--day`, `--out <dir>` and `--print` (write no page) work on both. Both run
 * on the machine where the canvases are, like `night.mjs`; CI has none.
 *
 * It exits 1 and writes no page when there is no honest number to write. A
 * canvas that cannot be read, or graded, is counted on the page instead.
 */
import { execFileSync, spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { loadSuite, repo } from "./lib/golden.mjs";
import { corpusNumbers, goldenNumbers, previousPage, readPage, renderCorpus, renderGolden } from "./lib/product-evals.mjs";

const [mode, ...argv] = process.argv.slice(2);
const arg = (name) => { const i = argv.indexOf(name); return i >= 0 ? argv[i + 1] : undefined; };
const day = arg("--day") ?? new Intl.DateTimeFormat("en-CA", { timeZone: "America/Los_Angeles", year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date());
// Overridable so the test can stand a fake home behind the real script.
const cli = process.env.ISOCAN_EVALS_CLI ?? path.join(repo, "packages/cli/bin/isocan.js");

function usage(why) {
  console.error(`${why}\nusage: product-evals.mjs corpus (--all | --canvas <ref>…) [--no-grades] | golden (--max-usd <n> [--model m] | --from <lift.json>)  [--day YYYY-MM-DD] [--out dir] [--print]`);
  process.exit(2);
}
function stop(why) {
  console.error(`product-evals: ${why}; no page written`);
  process.exit(1);
}
if (!/^\d{4}-\d{2}-\d{2}$/.test(day)) usage("--day is YYYY-MM-DD");

const json = (args) => JSON.parse(execFileSync("node", args, { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"], maxBuffer: 1 << 28 }));
const iso = (...args) => json([cli, ...args, "--json"]);

function write(dir, numbers, render) {
  const previous = existsSync(dir) ? previousPage(readdirSync(dir), day) : null;
  const was = previous ? readPage(readFileSync(path.join(dir, previous), "utf8")) : null;
  const md = render({ day, numbers, was });
  console.log(md);
  if (argv.includes("--print")) return;
  mkdirSync(dir, { recursive: true });
  const page = path.join(dir, `${day}.md`);
  writeFileSync(page, md);
  console.log(`page: ${path.relative(process.cwd(), page)}`);
}

if (mode === "corpus") {
  let refs = argv.flatMap((a, i) => (a === "--canvas" && argv[i + 1] ? [argv[i + 1]] : []));
  if (argv.includes("--all")) {
    try { refs = iso("canvas", "list", "--all").map((c) => c.id); } catch (err) { stop(`could not list the canvases (${String(err.message).split("\n")[0]})`); }
  }
  if (refs.length === 0) usage("name a canvas, or --all");
  const readings = [];
  let unread = 0;
  for (const ref of refs) {
    let reading;
    try {
      reading = { corpus: iso("evals", "corpus", "--canvas", ref), pairs: iso("evals", "pairs", "--canvas", ref), grades: null };
    } catch (err) {
      // Said here and not on the page: the reason can name a canvas.
      console.error(`${ref}: not read — ${String(err.stderr || err.message).trim().split("\n")[0]}`);
      unread += 1;
      continue;
    }
    if (!argv.includes("--no-grades")) {
      try { reading.grades = json([path.join(repo, "scripts/grade.mjs"), "--project", ref, "--json"]); }
      catch (err) { console.error(`${ref}: read, not graded — ${String(err.stderr || err.message).trim().split("\n")[0]}`); }
    }
    readings.push(reading);
  }
  if (readings.length === 0) stop("no canvas could be read");
  let numbers;
  try { numbers = corpusNumbers(readings, unread); } catch (err) { stop(err.message); }
  write(path.resolve(arg("--out") ?? path.join(repo, "docs/corpus")), numbers, renderCorpus);
} else if (mode === "golden") {
  let from = arg("--from");
  if (!from) {
    const cap = Number(arg("--max-usd"));
    if (!(cap > 0)) usage("golden asks a model twenty times: say what it may spend with --max-usd");
    const scratch = mkdtempSync(path.join(tmpdir(), "golden-"));
    const args = [path.join(repo, "scripts/lift.mjs"), "--skill", "isocan-collab", "--tasks", "all", "--only", "with", "--max-usd", String(cap), "--out", scratch];
    if (arg("--model")) args.push("--model", arg("--model"));
    const res = spawnSync("node", args, { stdio: ["ignore", "inherit", "inherit"] });
    if (res.status !== 0) stop(`lift.mjs exited ${res.status}`);
    from = path.join(scratch, "lift.json");
  }
  let numbers;
  try { numbers = goldenNumbers(JSON.parse(readFileSync(from, "utf8")), loadSuite()); } catch (err) { stop(err.message); }
  write(path.resolve(arg("--out") ?? path.join(repo, "docs/golden")), numbers, renderGolden);
} else usage("corpus or golden?");
