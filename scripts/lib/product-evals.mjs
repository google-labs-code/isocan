/**
 * **The product's evals as dated pages** — practice phase 5's pure half.
 *
 * `scripts/product-evals.mjs` gathers; this counts, compares and renders, so
 * every rule below is held by `test/product-evals.test.ts` with no home, no
 * browser and no model.
 *
 * - **Counts only.** A page is committed to a public repository and the
 *   corpus holds people's words. No title, name, id or comment text may reach
 *   a page, so nothing here ever copies a string out of the input except an
 *   ask's category and a check's name.
 * - **Every number has a *was*,** read from the front matter of the newest
 *   earlier page.
 * - **Unknown is not zero.** A reading nobody took is `null`, prints as an
 *   em dash and stays out of the front matter (lesson #8).
 */

/** A page's front matter: `key: value` lines, numbers as numbers. */
export function readPage(text) {
  const block = /^---\n([\s\S]*?)\n---/.exec(text ?? "");
  if (!block) return null;
  const out = {};
  for (const line of block[1].split("\n")) {
    const at = line.indexOf(": ");
    if (at < 0) continue;
    const value = line.slice(at + 2).trim();
    out[line.slice(0, at)] = /^-?\d+(\.\d+)?$/.test(value) ? Number(value) : value;
  }
  return out;
}

/** The newest `YYYY-MM-DD.md` strictly before `day`; a rerun never compares with itself. */
export function previousPage(names, day) {
  return names.filter((n) => /^\d{4}-\d{2}-\d{2}\.md$/.test(n) && n.slice(0, 10) < day).sort().at(-1) ?? null;
}

const sum = (xs) => xs.reduce((a, b) => a + b, 0);
const pct = (n, of) => (of > 0 ? Math.round((n / of) * 1000) / 10 : null);

// ---- the nightly corpus ----

/**
 * One night's numbers over the canvases that were read. Each reading is
 * `{ corpus, pairs, grades }`: `isocan evals corpus --json`, `evals pairs
 * --json`, and `grade.mjs --json`, or `grades: null` when grading was skipped
 * or failed.
 */
export function corpusNumbers(readings, unread = 0) {
  const summaries = readings.map((r) => r.corpus.summary);
  for (const s of summaries) {
    // A CLI older than the field would make every rate a confident 0.
    if (typeof s.agentOps !== "number") throw new Error("this isocan's corpus has no agentOps: update the CLI");
  }
  const asks = readings.flatMap((r) => r.corpus.asks);
  const pairs = readings.flatMap((r) => r.pairs);
  const known = summaries.filter((s) => !s.broadcastUnfiltered);
  const agentOps = known.length ? sum(known.map((s) => s.agentOps)) : null;
  const agentUndone = known.length ? sum(known.map((s) => s.agentOpsUndone)) : null;
  const graded = readings.filter((r) => r.grades !== null);
  const screens = graded.flatMap((r) => r.grades);
  const outcome = (rows, name) => rows.filter((a) => a.outcome === name).length;

  const categories = {};
  for (const ask of asks) (categories[ask.category] ??= []).push(ask);
  const checks = {};
  for (const screen of screens)
    for (const [name, ok] of Object.entries(screen.checks)) if (!ok) checks[name] = (checks[name] ?? 0) + 1;

  return {
    canvases: readings.length,
    unread,
    "agents-unknown": summaries.length - known.length,
    "agent-ops": agentOps,
    "agent-ops-undone": agentUndone,
    "agent-undo-rate": agentOps === null ? null : pct(agentUndone, agentOps),
    asks: asks.length,
    answered: outcome(asks, "answered"),
    cancelled: outcome(asks, "cancelled"),
    silent: outcome(asks, "silent"),
    "pairs-person": pairs.filter((p) => p.chosenByKind === "person").length,
    "pairs-agent": pairs.filter((p) => p.chosenByKind === "agent").length,
    "graded-canvases": graded.length,
    screens: graded.length ? screens.length : null,
    "screens-failing": graded.length ? screens.filter((s) => Object.values(s.checks).includes(false)).length : null,
    categories: Object.entries(categories)
      .map(([name, rows]) => ({
        name,
        asks: rows.length,
        answered: outcome(rows, "answered"),
        cancelled: outcome(rows, "cancelled"),
        silent: outcome(rows, "silent"),
      }))
      .sort((a, b) => b.silent - a.silent || b.asks - a.asks || a.name.localeCompare(b.name)),
    checks: Object.entries(checks)
      .map(([name, count]) => ({ name, count }))
      .sort((a, b) => b.count - a.count || a.name.localeCompare(b.name)),
  };
}

/** What moved and which way is good: 1 up, -1 down, 0 a plain reading. */
const CORPUS_ROWS = [
  ["agent-undo-rate", "agent ops undone, %", -1],
  ["agent-ops", "ops agents made", 0],
  ["agent-ops-undone", "of those, undone", -1],
  ["asks", "asks", 0],
  ["answered", "asks answered", 0],
  ["cancelled", "asks cancelled", 0],
  ["silent", "asks met with silence", -1],
  ["pairs-person", "preference pairs a person chose", 1],
  ["pairs-agent", "pairs an agent chose (not a label)", 0],
  ["screens", "screens graded", 0],
  ["screens-failing", "screens failing a check", -1],
];

const show = (v) => (v === null || v === undefined ? "—" : String(v));

function change(now, was, good) {
  if (typeof now !== "number" || typeof was !== "number") return "—";
  const by = Math.round((now - was) * 10) / 10;
  if (by === 0) return "0";
  const verdict = good === 0 ? "" : Math.sign(by) === good ? " better" : " worse";
  return `${by > 0 ? "+" : ""}${by}${verdict}`;
}

function table(rows, numbers, was) {
  return [
    "| | Now | Was | Change |",
    "| --- | --- | --- | --- |",
    ...rows.map(([key, label, good]) => `| ${label} | ${show(numbers[key])} | ${show(was?.[key])} | ${change(numbers[key], was?.[key], good)} |`),
  ];
}

function frontMatter(day, fields) {
  const lines = Object.entries(fields)
    .filter(([, v]) => ["number", "string"].includes(typeof v))
    .map(([k, v]) => `${k}: ${v}`);
  return ["---", `date: ${day}`, ...lines, "---", ""];
}

export function renderCorpus({ day, numbers, was = null }) {
  const lines = frontMatter(day, numbers);
  lines.push(`# Product evals, the corpus — ${day}`, "");
  lines.push(
    `${numbers.canvases} canvases read${numbers.unread ? `, **${numbers.unread} could not be read**` : ""}; ` +
      `${numbers["graded-canvases"]} graded. ` +
      (was ? `*Was* is [${was.date}](${was.date}.md).` : "The first page, so there is no *was* yet."),
    "",
  );
  if (was && ["canvases", "unread", "graded-canvases"].some((k) => was[k] !== numbers[k])) {
    lines.push("**Not the same number of canvases as last time**, so part of any change below is the set and not the product.", "");
  }
  if (numbers["agents-unknown"]) {
    lines.push(`No agent is known on ${numbers["agents-unknown"]} of them: their ops are left out of the undo rate, and agents' own replies may be counted as asks.`, "");
  }
  lines.push(...table(CORPUS_ROWS, numbers, was), "");
  lines.push("Totals over each canvas's whole history, so a change is what the time since *was* added. Undo is per-actor: the undo rate is agents taking their own work back, and a person bringing back an earlier version shows as a pair.", "");
  if (numbers.categories.length) {
    lines.push("## Ask outcomes", "", "The kind is a classifier's reading of the words, not a label.", "");
    lines.push("| Kind | Asks | Answered | Cancelled | Silent |", "| --- | --- | --- | --- | --- |");
    for (const c of numbers.categories) lines.push(`| ${c.name} | ${c.asks} | ${c.answered} | ${c.cancelled} | ${c.silent} |`);
    lines.push("");
  }
  if (numbers.checks.length) {
    lines.push("## Checks the screens fail", "", "| Check | Screens failing it |", "| --- | --- |");
    for (const c of numbers.checks) lines.push(`| ${c.name} | ${c.count} |`);
    lines.push("");
  }
  lines.push("---", "", "Written by `scripts/product-evals.mjs corpus`: counts only, no model, nothing written to a canvas.", "");
  return lines.join("\n");
}

// ---- the weekly golden run ----

/**
 * One week's numbers from `lift.json`. Throws rather than report a broken
 * run as a bad week: a dry run, or an agent that never answered, grades every
 * task as failed, and that page would be believed.
 */
export function goldenNumbers(lift, suite) {
  const runs = lift.results.filter((r) => r.cond === "with");
  if (lift.dry) throw new Error("a dry run asked no model: nothing to report");
  if (lift.skill !== "isocan-collab" || runs.length === 0) throw new Error("no golden task ran with the skill");
  const reported = runs.filter((r) => !r.error && r.turns !== null);
  if (reported.length === 0) throw new Error("no run reported back: the agent did not start, so there is no pass rate");
  // A grader that could not run is not a task that failed.
  const ungraded = runs.filter((r) => r.canvas.error);
  if (ungraded.length) throw new Error(`${ungraded.length} task(s) could not be graded (is Chrome there?): ${ungraded.map((r) => r.task).join(", ")}`);

  const kinds = {};
  for (const r of runs) (kinds[r.kind] ??= []).push(r);
  const passed = runs.filter((r) => r.canvas.pass).length;
  return {
    suite: suite.version,
    model: [...new Set(reported.map((r) => r.model).filter(Boolean))].sort().join(" + ") || "unknown",
    "max-turns": lift.maxTurns,
    // A markdown task has no item to version, so lift.mjs skips it.
    tasks: suite.tasks.filter((t) => t.type !== "markdown").length,
    runs: runs.length,
    passed,
    "pass-rate": pct(passed, runs.length),
    landed: runs.filter((r) => r.fires).length,
    unreported: runs.length - reported.length,
    "mean-turns": Math.round((sum(reported.map((r) => r.turns)) / reported.length) * 10) / 10,
    usd: Math.round(sum(runs.map((r) => r.usd ?? 0)) * 100) / 100,
    capped: lift.capped ? 1 : 0,
    kinds: Object.entries(kinds)
      .map(([name, rows]) => ({ name, runs: rows.length, passed: rows.filter((r) => r.canvas.pass).length }))
      .sort((a, b) => a.passed / a.runs - b.passed / b.runs || b.runs - a.runs || a.name.localeCompare(b.name)),
    failed: runs.filter((r) => !r.canvas.pass).map((r) => ({ task: r.task, landed: r.fires, stop: r.stop, checks: r.canvas.failed ?? [] })),
  };
}

const GOLDEN_ROWS = [
  ["pass-rate", "golden tasks passed, %", 1],
  ["passed", "tasks passed", 0],
  ["runs", "tasks run", 0],
  ["landed", "landed a version on the canvas", 1],
  ["unreported", "runs that never reported back", -1],
  ["mean-turns", "mean turns", -1],
  ["usd", "dollars", -1],
];

export function renderGolden({ day, numbers, was = null }) {
  const lines = frontMatter(day, numbers);
  lines.push(`# Product evals, golden tasks — ${day}`, "");
  lines.push(
    `Golden v1 (suite version ${numbers.suite}) through \`lift.mjs\`, with the isocan-collab skill, on ${numbers.model}. ${numbers.runs} of ${numbers.tasks} tasks run, one run each. ` +
      (was ? `*Was* is [${was.date}](${was.date}.md).` : "The first page, so there is no *was* yet."),
    "",
  );
  if (numbers.capped) lines.push("**Stopped at the dollar cap**: the tasks after it were never started, and they are not counted as failures.", "");
  const moved = was ? ["suite", "model", "max-turns", "runs"].filter((k) => was[k] !== numbers[k]) : [];
  if (moved.length) lines.push(`**Not like for like with last time** (${moved.join(", ")} changed), so read the change with that in mind.`, "");
  lines.push(...table(GOLDEN_ROWS, numbers, was), "");
  lines.push("## By kind", "", "| Kind | Passed | Run |", "| --- | --- | --- |");
  for (const k of numbers.kinds) lines.push(`| ${k.name} | ${k.passed} | ${k.runs} |`);
  lines.push("");
  if (numbers.failed.length) {
    lines.push("## Failed", "");
    for (const f of numbers.failed) lines.push(`- \`${f.task}\`: ${f.landed ? f.checks.join("; ") || "failed" : `nothing landed (${f.stop})`}`);
    lines.push("");
  }
  lines.push("---", "", "Written by `scripts/product-evals.mjs golden`. One run a task is a trend over weeks, not a verdict on one.", "");
  return lines.join("\n");
}
