/**
 * **Queues with ages — pure queue ordering and age calculations.**
 *
 * Shared by `scripts/roadmap.mjs` (both the static `docs/ROADMAP.md` view and
 * the live `--queues` report) and tested directly in `test/roadmap.test.ts` /
 * `test/records.test.ts`.
 *
 * Static committed reports keep absolute dates (`YYYY-MM-DD`, lessons.md #49)
 * so `roadmap.mjs --check` never drifts with the wall clock; live `--queues`
 * calls compute relative day ages against `day` when asked.
 */

const DAY_MS = 86_400_000;

const MONTHS = Object.freeze({
  jan: "01",
  january: "01",
  feb: "02",
  february: "02",
  mar: "03",
  march: "03",
  apr: "04",
  april: "04",
  may: "05",
  jun: "06",
  june: "06",
  jul: "07",
  july: "07",
  aug: "08",
  august: "08",
  sep: "09",
  sept: "09",
  september: "09",
  oct: "10",
  october: "10",
  nov: "11",
  november: "11",
  dec: "12",
  december: "12",
});

/** Whole days from `from` to `to`, both `YYYY-MM-DD`; null when either is not a day. */
export function daysBetween(from, to) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(from ?? "") || !/^\d{4}-\d{2}-\d{2}$/.test(to ?? "")) return null;
  return Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / DAY_MS);
}

/**
 * Latest calendar date written in a document (`YYYY-MM-DD` or `D Mon(th) YYYY`),
 * or null when none appears. Derived purely from file text so the date never
 * shifts on commit or squash-merge.
 */
export function latestDateInText(text) {
  const s = String(text ?? "");
  let latest = null;
  const consider = (iso) => {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(iso)) return;
    if (latest === null || iso > latest) latest = iso;
  };
  for (const m of s.matchAll(/\b(20\d{2}-\d{2}-\d{2})\b/g)) {
    consider(m[1]);
  }
  for (const m of s.matchAll(
    /\b(\d{1,2})\s+(Jan(?:uary)?|Feb(?:ruary)?|Mar(?:ch)?|Apr(?:il)?|May|Jun(?:e)?|Jul(?:y)?|Aug(?:ust)?|Sep(?:t(?:ember)?)?|Oct(?:ober)?|Nov(?:ember)?|Dec(?:ember)?)\s+(20\d{2})\b/gi,
  )) {
    const day = m[1].padStart(2, "0");
    const mon = MONTHS[m[2].toLowerCase()];
    if (mon) consider(`${m[3]}-${mon}-${day}`);
  }
  return latest;
}

/** Compare two optional ISO dates oldest-first (missing dates sort last). */
function compareOldestDate(a, b) {
  if (a && b) return a.localeCompare(b);
  if (a) return -1;
  if (b) return 1;
  return 0;
}

/**
 * Unverified or broken walks ordered `broken` first, then oldest `owed_since ?? since`
 * first, then by relative path.
 */
export function verifyQueue(walks) {
  return walks
    .filter((w) => w.status !== "works")
    .map((w) => ({ ...w, owedSince: w.owed_since ?? w.since ?? null }))
    .sort((a, b) => {
      if (a.status !== b.status) return a.status === "broken" ? -1 : 1;
      const byDate = compareOldestDate(a.owedSince, b.owedSince);
      if (byDate !== 0) return byDate;
      return String(a.rel ?? "").localeCompare(String(b.rel ?? ""));
    });
}

/**
 * Untriaged Loop findings ordered oldest `since ?? added` first, then by slug.
 */
export function loopUntriagedQueue(findings) {
  return findings
    .filter((f) => f.decision === "untriaged")
    .map((f) => ({ ...f, filedSince: f.since ?? f.added ?? null }))
    .sort((a, b) => {
      const byDate = compareOldestDate(a.filedSince, b.filedSince);
      if (byDate !== 0) return byDate;
      return String(a.slug ?? "").localeCompare(String(b.slug ?? ""));
    });
}

/**
 * Projects with open (`NOT STARTED` or `PART-DONE`) phases in `phases.md`,
 * ordered oldest `lastUpdated` first, then by project name.
 */
export function openPhasesQueue(projects) {
  const out = [];
  for (const p of projects) {
    if (!p.phases?.length || !p.phasesPath) continue;
    const notStarted = p.phases.filter((x) => x.word === "NOT STARTED").length;
    const partDone = p.phases.filter((x) => x.word === "PART-DONE").length;
    const openCount = notStarted + partDone;
    if (openCount === 0) continue;
    const inPhases = latestDateInText(p.phasesText ?? "");
    const primarySince = /^\d{4}-\d{2}-\d{2}$/.test(p.since ?? "") ? p.since : null;
    const lastUpdated =
      inPhases && primarySince ? (inPhases > primarySince ? inPhases : primarySince) : (inPhases ?? primarySince);
    out.push({
      name: p.name,
      phasesPath: p.phasesPath,
      openCount,
      notStarted,
      partDone,
      lastUpdated,
    });
  }
  return out.sort((a, b) => {
    const byDate = compareOldestDate(a.lastUpdated, b.lastUpdated);
    if (byDate !== 0) return byDate;
    return a.name.localeCompare(b.name);
  });
}

/**
 * Live queue summary with relative day ages as of `day` (`YYYY-MM-DD`).
 */
export function summarizeQueues({ walks, findings, projects, day, staleDays = 14 }) {
  const verify = verifyQueue(walks);
  // Oldest owed walk across all open walks regardless of broken/unverified priority.
  const oldestWalk = [...verify].sort(
    (a, b) => compareOldestDate(a.owedSince, b.owedSince) || String(a.rel ?? "").localeCompare(String(b.rel ?? "")),
  )[0] ?? null;

  const loop = loopUntriagedQueue(findings);
  const oldestLoop = loop[0] ?? null;

  const openPhases = openPhasesQueue(projects);
  const stalePhases = openPhases.filter((p) => {
    const age = daysBetween(p.lastUpdated, day);
    return age !== null && age > staleDays;
  });
  const oldestPhase = openPhases[0] ?? null;

  return {
    day,
    staleDays,
    verify: {
      count: verify.length,
      oldestDate: oldestWalk?.owedSince ?? null,
      oldestAgeDays: oldestWalk ? daysBetween(oldestWalk.owedSince, day) : null,
      oldestItem: oldestWalk ? { title: oldestWalk.title, path: oldestWalk.rel } : null,
    },
    loop: {
      count: loop.length,
      oldestDate: oldestLoop?.filedSince ?? null,
      oldestAgeDays: oldestLoop ? daysBetween(oldestLoop.filedSince, day) : null,
      oldestItem: oldestLoop ? { title: oldestLoop.title, path: `docs/loop/${oldestLoop.slug}.md` } : null,
    },
    phases: {
      openProjects: openPhases.length,
      openCount: openPhases.reduce((n, p) => n + p.openCount, 0),
      staleProjects: stalePhases.length,
      staleCount: stalePhases.reduce((n, p) => n + p.openCount, 0),
      oldestDate: oldestPhase?.lastUpdated ?? null,
      oldestAgeDays: oldestPhase ? daysBetween(oldestPhase.lastUpdated, day) : null,
      oldestItem: oldestPhase ? { title: oldestPhase.name, path: oldestPhase.phasesPath } : null,
    },
  };
}
