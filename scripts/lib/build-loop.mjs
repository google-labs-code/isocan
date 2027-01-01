/**
 * **Evals of the build loop, as pure functions** — practice phase 6
 * (`docs/projects/practice/phases.md`, `docs/projects/practice/design.md`).
 *
 * `scripts/build-loop.mjs` gathers — git history, GitHub Actions runs via
 * `gh`, optional `scripts/flakes.mjs --json` output, and optional local
 * timings — and hands plain values here. Everything that parses trailers,
 * computes rework, aggregates CI and flake numbers, compares with *was*, and
 * renders the dated page lives here with zero I/O so `test/build-loop.test.ts`
 * can hold every rule against synthetic inputs without a network or a clock.
 *
 * Rules held here:
 * - **Deterministic, no model.** Plain counts and medians over git and CI.
 * - **Unknown is not zero (lesson #8).** A signal that was not collected
 *   (`--offline`, no trailer commits yet, no flake report) stays `null`,
 *   renders as `—`, and is omitted from front matter.
 * - **Every number has a *was*.** Read from the newest earlier page's front
 *   matter.
 * - **Worst first, and actionable.** Worsening and leaking rows sort to the
 *   top, each naming the commit, phase, test, or command that moves it.
 */

const DAY_MS = 86_400_000;

/** The four conductor commit trailers proposed in practice phase 6. */
export const CONDUCTOR_TRAILER_KEYS = Object.freeze([
  "Verify-Rounds",
  "Claims-Held",
  "Wall",
  "Cost",
]);

/**
 * Generated or repo-wide index files that unrelated phases routinely update
 * together. Excluding them from 7-day phase rework keeps a later phase
 * regenerating `docs/ROADMAP.md` from counting as rework of an earlier phase.
 */
export const SHARED_CHURN_FILES = Object.freeze(
  new Set([
    "AGENTS.md",
    "README.md",
    "WHATSNEW.md",
    "docs/ROADMAP.md",
    "docs/changelog/README.md",
    "docs/decisions.md",
    "docs/projects/README.md",
    "docs/research/README.md",
    "docs/reviews/lessons.md",
    "package.json",
    "package-lock.json",
    "packages/cli/src/agent-guide.md",
    "test/deep.ts",
  ]),
);

/** True for repo-wide registries or daily changelogs touched by unrelated work. */
export function isSharedChurnFile(file) {
  return SHARED_CHURN_FILES.has(file) || String(file ?? "").startsWith("docs/changelog/");
}

const KNOWN_KEY_BY_LOWER = new Map(CONDUCTOR_TRAILER_KEYS.map((k) => [k.toLowerCase(), k]));

/** Shift a `YYYY-MM-DD` calendar day by `n` days (negative goes back). */
export function addDays(day, n) {
  return new Date(Date.parse(`${day}T00:00:00Z`) + n * DAY_MS).toISOString().slice(0, 10);
}

/** Whole calendar days from `from` to `to`, both `YYYY-MM-DD` (or ISO timestamps). */
export function daysBetween(from, to) {
  if (!/^\d{4}-\d{2}-\d{2}/.test(from ?? "") || !/^\d{4}-\d{2}-\d{2}/.test(to ?? "")) return null;
  return Math.round((Date.parse(`${to.slice(0, 10)}T00:00:00Z`) - Date.parse(`${from.slice(0, 10)}T00:00:00Z`)) / DAY_MS);
}

const round1 = (n) => Math.round(n * 10) / 10;
const round2 = (n) => Math.round(n * 100) / 100;
const pct = (n, total) => (total > 0 ? round1((n / total) * 100) : null);

function median(values) {
  if (!values.length) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
}

function mean(values) {
  if (!values.length) return null;
  return values.reduce((a, b) => a + b, 0) / values.length;
}

// ── trailer parsing ──────────────────────────────────────────────────────

/**
 * Parse a `Wall:` trailer value into positive minutes.
 * Accepts `18m`, `18 min`, `18.5 minutes`, `1h 12m`, `1h12m`, `1.5h`, `90s`,
 * or a plain positive number (treated as minutes). Rejects `<= 0` or garbage.
 */
export function parseDurationMinutes(raw) {
  const s = String(raw ?? "").trim().toLowerCase();
  if (!s) return null;
  const hm = /^(\d+(?:\.\d+)?)\s*h(?:ours?|rs?)?\s*(?:(\d+(?:\.\d+)?)\s*m(?:ins?|inutes?)?)?$/.exec(s);
  if (hm) {
    const mins = Number(hm[1]) * 60 + (hm[2] ? Number(hm[2]) : 0);
    return mins > 0 ? round1(mins) : null;
  }
  const m = /^(\d+(?:\.\d+)?)\s*(?:m|min|mins|minute|minutes)?$/.exec(s);
  if (m) {
    const mins = Number(m[1]);
    return mins > 0 ? round1(mins) : null;
  }
  const sec = /^(\d+(?:\.\d+)?)\s*(?:s|sec|secs|second|seconds)$/.exec(s);
  if (sec) {
    const mins = Number(sec[1]) / 60;
    return mins > 0 ? round1(mins) : null;
  }
  return null;
}

/**
 * Parse a `Cost:` trailer value into non-negative USD.
 * Accepts `$1.42`, `$0`, `1.42 USD`, `USD 1.42`, or `$1.42 (42k tokens)`.
 */
export function parseCostUsd(raw) {
  const s = String(raw ?? "").trim();
  if (!s) return null;
  // Strip optional parenthetical detail such as "(42k tokens)".
  const head = s.replace(/\s*\([^)]*\)\s*$/, "").trim();
  const dollar = /^\$\s*(\d+(?:\.\d+)?)$/.exec(head);
  if (dollar) return round2(Number(dollar[1]));
  const usdSuffix = /^(\d+(?:\.\d+)?)\s*usd$/i.exec(head);
  if (usdSuffix) return round2(Number(usdSuffix[1]));
  const usdPrefix = /^usd\s*(\d+(?:\.\d+)?)$/i.exec(head);
  if (usdPrefix) return round2(Number(usdPrefix[1]));
  return null;
}

const TRAILER_LINE = /^(?:[A-Za-z][A-Za-z0-9-]*:\s*\S.*|[A-Z][A-Z0-9_]*=\S.*)$/;
const SCOUT_FOOTER_LINE = /^(?:Committed by Scout\b|Antigravity model:)/;

function isTrailerParagraph(lines) {
  return lines.length > 0 && lines.every((l) => TRAILER_LINE.test(l) || SCOUT_FOOTER_LINE.test(l));
}

/**
 * Extract conductor commit trailers from the trailing trailer paragraph(s) of
 * a commit message body. Prose and fenced code blocks earlier in the message
 * are never read as trailers, while trailing attribution blocks (`TAG=`,
 * `CONV=`, `Co-authored-by:`, Scout footers) separated by a blank line are
 * walked past so trailers placed above them still parse.
 */
export function parseTrailers(body) {
  const rawLines = String(body ?? "")
    .replace(/\r\n/g, "\n")
    .split("\n");

  // Drop trailing blank lines.
  let end = rawLines.length;
  while (end > 0 && rawLines[end - 1].trim() === "") end -= 1;

  // Walk paragraphs backwards while each paragraph consists strictly of trailer
  // or Scout footer lines.
  const collected = [];
  let cursor = end;
  while (cursor > 0) {
    let start = cursor;
    while (start > 0 && rawLines[start - 1].trim() !== "") start -= 1;
    const para = rawLines.slice(start, cursor).map((l) => l.trim());
    if (!isTrailerParagraph(para)) break;
    collected.unshift(...para);
    cursor = start;
    while (cursor > 0 && rawLines[cursor - 1].trim() === "") cursor -= 1;
  }

  let verifyRounds = null;
  let claimsHeld = null;
  let wallMinutes = null;
  let costUsd = null;
  const invalid = [];
  const present = new Set();

  for (const line of collected) {
    const colon = line.indexOf(":");
    if (colon <= 0) continue;
    const key = KNOWN_KEY_BY_LOWER.get(line.slice(0, colon).trim().toLowerCase());
    if (!key) continue;
    const value = line.slice(colon + 1).trim();

    if (key === "Verify-Rounds") {
      if (/^[1-9]\d*$/.test(value)) {
        verifyRounds = Number(value);
        present.add(key);
      } else {
        invalid.push(`${key}: ${value}`);
      }
    } else if (key === "Claims-Held") {
      const m = /^(\d+)\s*\/\s*(\d+)$/.exec(value);
      const held = m ? Number(m[1]) : NaN;
      const total = m ? Number(m[2]) : NaN;
      if (m && total >= 1 && held >= 0 && held <= total) {
        claimsHeld = { held, total };
        present.add(key);
      } else {
        invalid.push(`${key}: ${value}`);
      }
    } else if (key === "Wall") {
      const mins = parseDurationMinutes(value);
      if (mins !== null) {
        wallMinutes = mins;
        present.add(key);
      } else {
        invalid.push(`${key}: ${value}`);
      }
    } else if (key === "Cost") {
      const usd = parseCostUsd(value);
      if (usd !== null) {
        costUsd = usd;
        present.add(key);
      } else {
        invalid.push(`${key}: ${value}`);
      }
    }
  }

  const orderedPresent = CONDUCTOR_TRAILER_KEYS.filter((k) => present.has(k));
  return {
    verifyRounds,
    claimsHeld,
    wallMinutes,
    costUsd,
    invalid,
    present: orderedPresent,
    hasAny: orderedPresent.length > 0,
    complete: orderedPresent.length === CONDUCTOR_TRAILER_KEYS.length && invalid.length === 0,
  };
}

// ── git classification & rework ──────────────────────────────────────────

export const isFixCommit = (subject) => /^fix(?:\([^)]*\))?:/i.test(String(subject ?? "").trim());
export const isLeftBehindCommit = (subject) =>
  /\b(the rest|left behind|missed|forgot)\b/i.test(String(subject ?? ""));
export const isRevertCommit = (subject) => /^Revert\b/i.test(String(subject ?? "").trim());
export const mentionsFlake = (subject, body = "") =>
  /\bflak(?:e|es|y|iness|ed)\b/i.test(`${subject ?? ""}\n${body ?? ""}`);

/**
 * Matches conductor phase commits (`<project> phase <N>: …`) and Scout phase
 * commits (`Phase <project>/<N>: …`), while excluding reverts and left-behind
 * follow-ups ("keys phase 2 (the rest): …").
 */
export function isPhaseCommit(subject) {
  const s = String(subject ?? "").trim();
  if (!s || isRevertCommit(s) || isLeftBehindCommit(s)) return false;
  return (
    /^[a-z0-9-]+ phase \d+(?:\.\d+)?(?:\s*(?:\([^)]+\)|,|and|\+)|:)/i.test(s) ||
    /^Phase [a-z0-9-]+\/\d+(?:\.\d+)?(?::|\s)/i.test(s)
  );
}

/** Unique sorted lesson numbers cited as `lessons.md #<N>` in text. */
export function extractLessonRefs(text) {
  const refs = new Set();
  for (const m of String(text ?? "").matchAll(/lessons\.md\s*#(\d+)\b/gi)) {
    refs.add(Number(m[1]));
  }
  return [...refs].sort((a, b) => a - b);
}

/**
 * Analyze git commits for conductor trailers, 7-day phase rework, fix/revert/
 * left-behind churn, flake mentions, and lesson recurrence.
 *
 * `commits` may include commits from up to `reworkDays` before the window so
 * rework landing early in the window against an earlier phase commit is still
 * detected. All headline counts cover `[from, day]` inclusive.
 */
export function analyzeGit(commits, { day, windowDays = 14, reworkDays = 7 }) {
  const from = addDays(day, -(windowDays - 1));
  const nonMerge = commits
    .filter((c) => !c.isMerge)
    .map((c) => ({
      ...c,
      date: String(c.at ?? "").slice(0, 10),
      ts: Date.parse(c.at ?? ""),
      files: [...new Set((c.files ?? []).filter(Boolean))],
      trailers: parseTrailers(c.body),
      isPhase: isPhaseCommit(c.subject),
    }))
    .filter((c) => Number.isFinite(c.ts) && c.date <= day)
    .sort((a, b) => a.ts - b.ts);

  const inWindow = nonMerge.filter((c) => c.date >= from && c.date <= day);
  const allPhases = nonMerge.filter((c) => c.isPhase);
  const windowPhases = inWindow.filter((c) => c.isPhase);

  // 7-day rework: non-merge commits inside the window landing within reworkDays
  // after a phase commit and touching at least one non-shared file of that
  // phase (excluding unrelated new phase commits).
  const rework = [];
  const reworkByPhase = new Map();
  for (const commit of inWindow) {
    if (commit.isPhase) continue;
    const ownFiles = commit.files.filter((f) => !isSharedChurnFile(f));
    if (ownFiles.length === 0) continue;
    const ownSet = new Set(ownFiles);

    // Attribute to the most recent matching phase commit within reworkDays.
    let matched = null;
    for (let i = allPhases.length - 1; i >= 0; i -= 1) {
      const phase = allPhases[i];
      if (phase.sha === commit.sha || phase.ts >= commit.ts) continue;
      const elapsedDays = (commit.ts - phase.ts) / DAY_MS;
      if (elapsedDays > reworkDays) continue;
      const overlap = phase.files.filter((f) => !isSharedChurnFile(f) && ownSet.has(f));
      if (overlap.length > 0) {
        matched = {
          sha: commit.sha,
          date: commit.date,
          subject: commit.subject,
          phaseSha: phase.sha,
          phaseSubject: phase.subject,
          daysAfter: round1(elapsedDays),
          files: overlap,
        };
        break;
      }
    }
    if (matched) {
      rework.push(matched);
      reworkByPhase.set(matched.phaseSha, (reworkByPhase.get(matched.phaseSha) ?? 0) + 1);
    }
  }

  // Trailer aggregation over all commits in window carrying conductor trailers.
  const trailerCommits = inWindow.filter((c) => c.trailers.hasAny);
  const invalidTrailers = inWindow.filter((c) => c.trailers.invalid.length > 0);
  const verifyRounds = trailerCommits.map((c) => c.trailers.verifyRounds).filter((v) => v !== null);
  const claims = trailerCommits.map((c) => c.trailers.claimsHeld).filter((v) => v !== null);
  const walls = trailerCommits.map((c) => c.trailers.wallMinutes).filter((v) => v !== null);
  const costs = trailerCommits.map((c) => c.trailers.costUsd).filter((v) => v !== null);

  const claimsHeldSum = claims.reduce((a, c) => a + c.held, 0);
  const claimsTotalSum = claims.reduce((a, c) => a + c.total, 0);

  const fixes = inWindow.filter((c) => isFixCommit(c.subject));
  const leftBehind = inWindow.filter((c) => isLeftBehindCommit(c.subject));
  const reverts = inWindow.filter((c) => isRevertCommit(c.subject));
  const flakeMentions = inWindow.filter((c) => mentionsFlake(c.subject, c.body));

  // Lesson recurrence across fix commits in the window.
  const byLesson = new Map();
  for (const fix of fixes) {
    for (const num of extractLessonRefs(`${fix.subject}\n${fix.body ?? ""}`)) {
      const list = byLesson.get(num) ?? [];
      list.push({ sha: fix.sha, date: fix.date, subject: fix.subject });
      byLesson.set(num, list);
    }
  }
  const lessonRecurrence = [...byLesson.entries()]
    .map(([lesson, list]) => ({ lesson, count: list.length, commits: list }))
    .sort((a, b) => b.count - a.count || a.lesson - b.lesson);

  const phases = windowPhases
    .map((p) => ({
      sha: p.sha,
      date: p.date,
      subject: p.subject,
      trailers: p.trailers,
      reworkCount: reworkByPhase.get(p.sha) ?? 0,
    }))
    .reverse(); // newest first for display

  return {
    from,
    day,
    windowDays,
    reworkDays,
    commitsCount: inWindow.length,
    phases,
    phasesCount: phases.length,
    phasesWithTrailers: phases.filter((p) => p.trailers.hasAny).length,
    phasesCompleteTrailers: phases.filter((p) => p.trailers.complete).length,
    phasesMissingTrailers: phases.filter((p) => !p.trailers.complete),
    trailerCommitsCount: trailerCommits.length,
    invalidTrailers,
    verifyRoundsMean: verifyRounds.length ? round2(mean(verifyRounds)) : null,
    verifyRoundsMax: verifyRounds.length ? Math.max(...verifyRounds) : null,
    claimsHeldSum,
    claimsTotalSum,
    claimsHeldPct: pct(claimsHeldSum, claimsTotalSum),
    wallMeanMinutes: walls.length ? round1(mean(walls)) : null,
    wallTotalMinutes: walls.length ? round1(walls.reduce((a, b) => a + b, 0)) : null,
    costMeanUsd: costs.length ? round2(mean(costs)) : null,
    costTotalUsd: costs.length ? round2(costs.reduce((a, b) => a + b, 0)) : null,
    rework: [...rework].reverse(),
    fixes: [...fixes].reverse(),
    leftBehind: [...leftBehind].reverse(),
    reverts: [...reverts].reverse(),
    flakeMentions: [...flakeMentions].reverse(),
    lessonRecurrence,
  };
}

// ── GitHub Actions: red main & push -> green ─────────────────────────────

const isGreenRun = (r) => r.conclusion === "success";
const isRedRun = (r) => ["failure", "timed_out", "startup_failure"].includes(r.conclusion);

/**
 * Summarize completed `release.yml` runs on `main`: red-main rate, green-on-
 * rerun count, median push -> `green` minutes (from `ciTiming` job steps when
 * available), and median run wall minutes.
 */
export function analyzeActions(runs) {
  if (!Array.isArray(runs)) return null;
  const newest = [...runs].sort((a, b) => String(b.createdAt ?? "").localeCompare(String(a.createdAt ?? "")));
  const decided = newest.filter((r) => isGreenRun(r) || isRedRun(r));
  const red = decided.filter(isRedRun);
  const rerunGreen = decided.filter((r) => isGreenRun(r) && (r.attempt ?? 1) > 1);

  const greenMins = decided
    .map((r) => (Number.isFinite(r.timing?.green) ? r.timing.green / 60 : null))
    .filter((v) => v !== null && v >= 0);

  const wallMins = decided
    .map((r) => {
      if (Number.isFinite(r.timing?.elapsed)) return r.timing.elapsed / 60;
      const start = Date.parse(r.createdAt ?? "");
      const end = Date.parse(r.updatedAt ?? "");
      return Number.isFinite(start) && Number.isFinite(end) && end >= start ? (end - start) / 60000 : null;
    })
    .filter((v) => v !== null);

  return {
    decidedCount: decided.length,
    redCount: red.length,
    redRatePct: pct(red.length, decided.length),
    rerunGreenCount: rerunGreen.length,
    greenMinutesMedian: greenMins.length ? round1(median(greenMins)) : null,
    wallMinutesMedian: wallMins.length ? round1(median(wallMins)) : null,
    redRuns: red.slice(0, 10),
  };
}

// ── Flakes & local timings ───────────────────────────────────────────────

/**
 * Summarize a `scripts/flakes.mjs --json` report and optional `.isocan/timings.jsonl`
 * entries. Returns `null` for any missing half rather than faking zeros.
 */
export function analyzeFlakes(report, localTimings = null) {
  let suite = null;
  if (report && typeof report === "object") {
    const runs = Number(report.runs);
    const greenRuns = Number(report.greenRuns);
    const flaked = Array.isArray(report.flaked) ? report.flaked : null;
    if (Number.isInteger(runs) && runs >= 2 && Number.isInteger(greenRuns) && greenRuns >= 0 && greenRuns <= runs && flaked) {
      const flaky = flaked.filter((f) => Number(f.runs) < Number(f.of));
      const broken = flaked.filter((f) => Number(f.runs) === Number(f.of));
      suite = {
        runs,
        greenRuns,
        ratePct: round1(((runs - greenRuns) / runs) * 100),
        flakyTests: flaky.length,
        brokenTests: broken.length,
        flaky,
        broken,
      };
    }
  }

  let local = null;
  if (Array.isArray(localTimings) && localTimings.length > 0) {
    const fast = localTimings.filter((r) => !r.filtered && !r.shard && r.lane === "fast" && Number.isFinite(r.ms)).map((r) => r.ms / 1000);
    const deep = localTimings.filter((r) => !r.filtered && !r.shard && r.lane === "deep" && Number.isFinite(r.ms)).map((r) => r.ms / 1000);
    if (fast.length || deep.length) {
      local = {
        runs: localTimings.length,
        fastMedianSec: fast.length ? round1(median(fast)) : null,
        deepMedianSec: deep.length ? round1(median(deep)) : null,
      };
    }
  }

  return { suite, local };
}

// ── *was* front-matter reader ────────────────────────────────────────────

/** Read YAML front matter `key: value` lines from an earlier build-loop page. */
export function readPage(text) {
  const block = /^---\n([\s\S]*?)\n---/.exec(String(text ?? ""));
  if (!block) return null;
  const out = {};
  for (const line of block[1].split("\n")) {
    const at = line.indexOf(": ");
    if (at < 0) continue;
    const key = line.slice(0, at).trim();
    const value = line.slice(at + 2).trim();
    out[key] = /^-?\d+(\.\d+)?$/.test(value) ? Number(value) : value;
  }
  return out;
}

/** The newest `YYYY-MM-DD.md` strictly before `day`; a rerun never compares with itself. */
export function previousPage(names, day) {
  return names.filter((n) => /^\d{4}-\d{2}-\d{2}\.md$/.test(n) && n.slice(0, 10) < day).sort().at(-1) ?? null;
}

// ── evaluation & rendering ───────────────────────────────────────────────

function rowDelta(value, prev, better) {
  if (value === null || typeof prev !== "number" || !Number.isFinite(prev)) {
    return { direction: "none", text: typeof prev === "number" ? String(prev) : "—" };
  }
  if (value === prev) return { direction: "same", text: String(prev) };
  if (better === "info") return { direction: "same", text: String(prev) };
  const improved = better === "higher" ? value > prev : value < prev;
  return {
    direction: improved ? "better" : "worse",
    text: `${prev} ${improved ? "▼ better" : "▲ worse"}`,
  };
}

function isLeaking(row) {
  if (row.better === "info" || row.value === null) return false;
  if (row.better === "higher") return row.value < 100;
  if (row.key === "verify-rounds-mean") return row.value > 1;
  return row.value > 0;
}

/**
 * Combine git, Actions, flake, and *was* readings into one structured build-
 * loop evaluation ready for JSON output or Markdown rendering.
 */
export function evaluateBuildLoop({
  day,
  windowDays = 14,
  reworkDays = 7,
  head = null,
  commits = [],
  actions = null,
  actionsWhy = null,
  flakesReport = null,
  flakesWhy = null,
  localTimings = null,
  was = null,
}) {
  const git = analyzeGit(commits, { day, windowDays, reworkDays });
  const ci = analyzeActions(actions);
  const flakes = analyzeFlakes(flakesReport, localTimings);
  const skipped = [];
  if (!ci) skipped.push({ group: "CI (release.yml)", why: actionsWhy ?? "GitHub Actions was not queried (`--offline`)." });
  if (!flakes.suite) skipped.push({ group: "Flakes (scripts/flakes.mjs)", why: flakesWhy ?? "No `flakes.mjs --json` report supplied (`--flakes <file>`)." });

  const clean = (s) => String(s ?? "").replace(/[[\]|<>]/g, " ").replace(/\s+/g, " ").trim();
  const commitOffender = (c) => (c ? `\`${c.sha.slice(0, 9)}\` — ${clean(c.subject)}` : "");

  const rawRows = [
    {
      key: "trailers-missing-phases",
      group: "Trailers",
      label: "phase commits missing complete trailers",
      value: git.phasesCount > 0 ? git.phasesMissingTrailers.length : 0,
      fmt: (v) => `${v} / ${git.phasesCount}`,
      better: "lower",
      offender: git.phasesMissingTrailers[0]
        ? commitOffender(git.phasesMissingTrailers[0])
        : git.phasesCount === 0
          ? "no phase commits in window"
          : "",
    },
    {
      key: "trailers-invalid",
      group: "Trailers",
      label: "commits with malformed conductor trailers",
      value: git.invalidTrailers.length,
      fmt: String,
      better: "lower",
      offender: git.invalidTrailers[0]
        ? `${commitOffender(git.invalidTrailers[0])} (${git.invalidTrailers[0].trailers.invalid.join(", ")})`
        : "",
    },
    {
      key: "verify-rounds-mean",
      group: "Trailers",
      label: "mean verify rounds per phase",
      value: git.verifyRoundsMean,
      fmt: (v) => `${v} (max ${git.verifyRoundsMax})`,
      better: "lower",
      offender: git.verifyRoundsMean === null ? "awaiting `.claude/skills/spin/SKILL.md` approval" : "",
    },
    {
      key: "claims-held-pct",
      group: "Trailers",
      label: "builder claims held, %",
      value: git.claimsHeldPct,
      fmt: (v) => `${v}% (${git.claimsHeldSum}/${git.claimsTotalSum})`,
      better: "higher",
      offender: git.claimsHeldPct === null ? "awaiting `.claude/skills/spin/SKILL.md` approval" : "",
    },
    {
      key: "wall-mean-min",
      group: "Trailers",
      label: "mean phase wall minutes",
      value: git.wallMeanMinutes,
      fmt: (v) => `${v} min`,
      better: "info",
      offender: git.wallMeanMinutes === null ? "no `Wall:` trailers in window" : "",
    },
    {
      key: "cost-mean-usd",
      group: "Trailers",
      label: "mean phase cost, USD",
      value: git.costMeanUsd,
      fmt: (v) => `$${v.toFixed(2)} (total $${git.costTotalUsd.toFixed(2)})`,
      better: "info",
      offender: git.costMeanUsd === null ? "no `Cost:` trailers in window" : "",
    },
    {
      key: "rework-7d",
      group: "Rework",
      label: `phase rework commits within ${reworkDays} days`,
      value: git.rework.length,
      fmt: String,
      better: "lower",
      offender: git.rework[0]
        ? `\`${git.rework[0].sha.slice(0, 9)}\` (${git.rework[0].daysAfter}d after \`${git.rework[0].phaseSha.slice(0, 9)}\`) — ${clean(git.rework[0].subject)}`
        : "",
    },
    {
      key: "fix-commits",
      group: "Rework",
      label: `fix commits, last ${windowDays} days`,
      value: git.fixes.length,
      fmt: String,
      better: "lower",
      offender: commitOffender(git.fixes[0]),
    },
    {
      key: "left-behind-commits",
      group: "Rework",
      label: `left-behind commits ("the rest", "missed", "forgot"), last ${windowDays} days (heuristic)`,
      value: git.leftBehind.length,
      fmt: String,
      better: "lower",
      offender: commitOffender(git.leftBehind[0]),
    },
    {
      key: "reverts",
      group: "Rework",
      label: `reverts, last ${windowDays} days`,
      value: git.reverts.length,
      fmt: String,
      better: "lower",
      offender: commitOffender(git.reverts[0]),
    },
    {
      key: "lesson-recurrence",
      group: "Rework",
      label: "fix commits citing a lessons.md entry",
      value: git.lessonRecurrence.reduce((a, r) => a + r.count, 0),
      fmt: String,
      better: "lower",
      offender: git.lessonRecurrence[0]
        ? `lessons.md #${git.lessonRecurrence[0].lesson} (${git.lessonRecurrence[0].count} fix commit${git.lessonRecurrence[0].count === 1 ? "" : "s"})`
        : "",
    },
    {
      key: "release-red-rate",
      group: "CI",
      label: "release.yml red-main rate, %",
      value: ci ? ci.redRatePct : null,
      fmt: (v) => `${v}% (${ci.redCount}/${ci.decidedCount})`,
      better: "lower",
      offender: ci?.redRuns[0]
        ? `${ci.redRuns[0].createdAt.slice(0, 10)} — ${clean(ci.redRuns[0].displayTitle)}`
        : ci
          ? ""
          : actionsWhy ?? "not queried",
    },
    {
      key: "release-rerun-green",
      group: "CI",
      label: "release.yml runs green only after re-run",
      value: ci ? ci.rerunGreenCount : null,
      fmt: String,
      better: "lower",
      offender: ci ? "" : actionsWhy ?? "not queried",
    },
    {
      key: "time-to-green-min",
      group: "CI",
      label: "median push → green minutes",
      value: ci ? ci.greenMinutesMedian : null,
      fmt: (v) => `${v} min`,
      better: "lower",
      offender: ci && ci.greenMinutesMedian === null ? "no job step timings read" : "",
    },
    {
      key: "release-wall-min",
      group: "CI",
      label: "median release.yml wall minutes",
      value: ci ? ci.wallMinutesMedian : null,
      fmt: (v) => `${v} min`,
      better: "lower",
      offender: "",
    },
    {
      key: "flake-rate-pct",
      group: "Flakes",
      label: "suite flake rate (scripts/flakes.mjs), %",
      value: flakes.suite ? flakes.suite.ratePct : null,
      fmt: (v) => `${v}% (${flakes.suite.runs - flakes.suite.greenRuns}/${flakes.suite.runs} runs)`,
      better: "lower",
      offender: flakes.suite?.flaky[0]
        ? `${flakes.suite.flaky[0].key} (${flakes.suite.flaky[0].runs}/${flakes.suite.flaky[0].of})`
        : flakes.suite?.broken[0]
          ? `BROKEN: ${flakes.suite.broken[0].key}`
          : "run `node scripts/flakes.mjs --json`",
    },
    {
      key: "flake-tests",
      group: "Flakes",
      label: "flaky tests named by scripts/flakes.mjs",
      value: flakes.suite ? flakes.suite.flakyTests : null,
      fmt: String,
      better: "lower",
      offender: flakes.suite?.flaky[0] ? flakes.suite.flaky[0].key : "",
    },
    {
      key: "flake-mentions",
      group: "Flakes",
      label: `commits mentioning a flake, last ${windowDays} days`,
      value: git.flakeMentions.length,
      fmt: String,
      better: "lower",
      offender: commitOffender(git.flakeMentions[0]),
    },
    {
      key: "commits",
      group: "Rework",
      label: `non-merge commits, last ${windowDays} days`,
      value: git.commitsCount,
      fmt: String,
      better: "info",
      offender: "",
    },
    {
      key: "phases",
      group: "Trailers",
      label: `phase commits, last ${windowDays} days`,
      value: git.phasesCount,
      fmt: String,
      better: "info",
      offender: "",
    },
  ];

  if (flakes.local?.fastMedianSec !== null && flakes.local?.fastMedianSec !== undefined) {
    rawRows.push({
      key: "local-fast-median-sec",
      group: "Flakes",
      label: "local fast-lane median seconds (.isocan/timings.jsonl)",
      value: flakes.local.fastMedianSec,
      fmt: (v) => `${v}s`,
      better: "info",
      offender: "",
    });
  }
  if (flakes.local?.deepMedianSec !== null && flakes.local?.deepMedianSec !== undefined) {
    rawRows.push({
      key: "local-deep-median-sec",
      group: "Flakes",
      label: "local deep-lane median seconds (.isocan/timings.jsonl)",
      value: flakes.local.deepMedianSec,
      fmt: (v) => `${v}s`,
      better: "info",
      offender: "",
    });
  }

  const rows = rawRows.map((r) => {
    const prev = was && typeof was[r.key] === "number" ? was[r.key] : null;
    const delta = rowDelta(r.value, prev, r.better);
    return {
      ...r,
      formatted: r.value === null ? "—" : r.fmt(r.value),
      was: prev,
      wasText: delta.text,
      direction: delta.direction,
      leaking: isLeaking(r),
    };
  });

  // Worst first: worsening rows first, then leaking rows by magnitude, then
  // clean/measured rows, then unknown rows, then info rows.
  const rank = (r) => {
    if (r.better === "info") return 4;
    if (r.direction === "worse") return 0;
    if (r.leaking) return 1;
    if (r.value !== null) return 2;
    return 3;
  };
  rows.sort((a, b) => rank(a) - rank(b) || (b.value ?? -1) - (a.value ?? -1) || a.key.localeCompare(b.key));

  const metrics = {};
  for (const r of rows) {
    if (r.value !== null) metrics[r.key] = r.value;
  }

  return {
    day,
    from: git.from,
    windowDays,
    reworkDays,
    head,
    wasDate: typeof was?.date === "string" ? was.date : null,
    metrics,
    rows,
    git,
    ci,
    flakes,
    actionsWhy: actionsWhy ?? null,
    flakesWhy: flakesWhy ?? null,
    skipped,
  };
}

/** Render a build-loop evaluation as a dated Markdown page with YAML front matter. */
export function renderBuildLoop(result) {
  const {
    day,
    from,
    windowDays,
    reworkDays,
    head,
    wasDate,
    metrics,
    rows,
    git,
    ci,
    flakes,
    actionsWhy,
    flakesWhy,
    skipped,
  } = result;
  const fm = ["---", `date: ${day}`, `window-days: ${windowDays}`];
  if (head) fm.push(`head: ${head}`);
  for (const [k, v] of Object.entries(metrics).sort(([a], [b]) => a.localeCompare(b))) {
    fm.push(`${k}: ${v}`);
  }
  fm.push("---", "");

  const worseCount = rows.filter((r) => r.direction === "worse").length;
  const leakingCount = rows.filter((r) => r.leaking).length;
  const measuredCount = rows.filter((r) => r.better !== "info" && r.value !== null).length;

  const lines = [
    ...fm,
    `# Build loop evals — ${day}`,
    "",
    `Window: ${from} to ${day} (${windowDays} days; rework within ${reworkDays} days of a phase commit). ` +
      (wasDate ? `*Was* is [${wasDate}](${wasDate}.md).` : "First page in this directory, so there is no *was* yet."),
    "",
    `**${leakingCount} of ${measuredCount} measured rows need attention**` +
      (wasDate ? `, ${worseCount} worse than ${wasDate}` : "") +
      `. ${git.phasesWithTrailers} of ${git.phasesCount} phase commits in the window carry conductor trailers.`,
    "",
  ];

  if (skipped.length > 0) {
    lines.push("**Not collected on this run (omitted from front matter, never counted as zero):**");
    for (const s of skipped) lines.push(`- ${s.group}: ${s.why}`);
    lines.push("");
  }

  lines.push(
    "| Group | Row | Now | Was | Top offender / Next action |",
    "| --- | --- | --- | --- | --- |",
    ...rows.map((r) => `| ${r.group} | ${r.label} | ${r.formatted} | ${r.wasText} | ${r.offender} |`),
    "",
  );

  // Section 1: Conductor trailers
  lines.push("## Conductor trailers", "");
  if (git.phasesCount === 0) {
    lines.push(`No phase commits landed between ${from} and ${day}.`, "");
  } else {
    lines.push(
      "| Date | Commit | Phase | Verify-Rounds | Claims-Held | Wall | Cost | 7d Rework |",
      "| --- | --- | --- | --- | --- | --- | --- | --- |",
    );
    for (const p of git.phases) {
      const t = p.trailers;
      const claims = t.claimsHeld ? `${t.claimsHeld.held}/${t.claimsHeld.total}` : "—";
      const wall = t.wallMinutes !== null ? `${t.wallMinutes}m` : "—";
      const cost = t.costUsd !== null ? `$${t.costUsd.toFixed(2)}` : "—";
      const subj = p.subject.replace(/[|]/g, " ");
      lines.push(
        `| ${p.date} | \`${p.sha.slice(0, 9)}\` | ${subj} | ${t.verifyRounds ?? "—"} | ${claims} | ${wall} | ${cost} | ${p.reworkCount} |`,
      );
    }
    lines.push("");
  }
  if (git.trailerCommitsCount === 0) {
    lines.push(
      "> No commits in this window carry conductor trailers yet. Once Dion approves adding `Verify-Rounds:`, `Claims-Held: n/m`, `Wall:`, and `Cost:` to `.claude/skills/spin/SKILL.md` (`## 4. Commit`), conducted phases will populate these rows.",
      "",
    );
  }
  if (git.invalidTrailers.length > 0) {
    lines.push("### Malformed trailers", "");
    for (const c of git.invalidTrailers) {
      lines.push(`- \`${c.sha.slice(0, 9)}\` (${c.date}): ${c.trailers.invalid.join("; ")}`);
    }
    lines.push("");
  }

  // Section 2: Rework & git churn
  lines.push("## Rework and git churn", "");
  if (git.rework.length === 0) {
    lines.push(`No follow-up commits touched a phase commit's non-index files within ${reworkDays} days.`, "");
  } else {
    lines.push(`### Follow-up commits within ${reworkDays} days of a phase commit`, "");
    for (const rw of git.rework.slice(0, 15)) {
      lines.push(
        `- ${rw.date} \`${rw.sha.slice(0, 9)}\` (${rw.daysAfter}d after \`${rw.phaseSha.slice(0, 9)}\`): ${rw.subject} — \`${rw.files.slice(0, 3).join("`, `")}\``,
      );
    }
    if (git.rework.length > 15) lines.push(`- …and ${git.rework.length - 15} more`);
    lines.push("");
  }

  if (git.lessonRecurrence.length > 0) {
    lines.push("### Lesson recurrence in fix commits", "");
    for (const lr of git.lessonRecurrence) {
      lines.push(
        `- \`lessons.md #${lr.lesson}\`: ${lr.count} fix commit${lr.count === 1 ? "" : "s"} (${lr.commits.slice(0, 5).map((c) => `\`${c.sha.slice(0, 9)}\``).join(", ")})`,
      );
    }
    lines.push("");
  }

  // Section 3: CI
  lines.push("## CI: red main and push to green", "");
  if (!ci) {
    lines.push(actionsWhy ?? "GitHub Actions was not queried on this run.", "");
  } else if (ci.redRuns.length === 0) {
    lines.push(
      `0 of ${ci.decidedCount} decided \`release.yml\` runs on \`main\` were red` +
        (ci.greenMinutesMedian !== null ? `; median push → \`green\` was ${ci.greenMinutesMedian} min.` : "."),
      "",
    );
  } else {
    lines.push(
      `${ci.redCount} of ${ci.decidedCount} decided \`release.yml\` runs on \`main\` were red (${ci.redRatePct}%).`,
      "",
    );
    for (const r of ci.redRuns) {
      const title = String(r.displayTitle ?? "").replace(/[[\]|<>]/g, " ").trim();
      lines.push(`- ${String(r.createdAt ?? "").slice(0, 10)} [${title}](${r.url})`);
    }
    lines.push("");
  }

  // Section 4: Flakes
  lines.push("## Flakes", "");
  if (!flakes.suite) {
    lines.push(
      flakesWhy ?? "No `scripts/flakes.mjs --json` report was supplied. Pass `--flakes <file>` or inspect the weekly `flakes.yml` artifact.",
      "",
    );
  } else if (flakes.suite.flaky.length === 0 && flakes.suite.broken.length === 0) {
    lines.push(`${flakes.suite.greenRuns}/${flakes.suite.runs} runs green (0% flake rate).`, "");
  } else {
    lines.push(
      `${flakes.suite.greenRuns}/${flakes.suite.runs} runs green — ${flakes.suite.ratePct}% flake rate (${flakes.suite.flakyTests} flaky, ${flakes.suite.brokenTests} broken).`,
      "",
    );
    for (const f of [...flakes.suite.broken, ...flakes.suite.flaky].slice(0, 15)) {
      const tag = f.runs === f.of ? "BROKEN" : `flaked ${f.runs}/${f.of}`;
      lines.push(`- ${tag}: \`${f.key}\``);
    }
    lines.push("");
  }

  lines.push(
    "---",
    "",
    "Written by `scripts/build-loop.mjs` (`npm run evals:build-loop`). Deterministic: git, optional GitHub Actions and `scripts/flakes.mjs --json`, no model.",
    "",
  );
  return lines.join("\n");
}
