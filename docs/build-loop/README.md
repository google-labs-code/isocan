# Build loop evals

Dated pages (`YYYY-MM-DD.md`) written by `scripts/build-loop.mjs` (`npm run evals:build-loop`) for [practice phase 6](../projects/practice/phases.md#phase-6--evals-of-the-build-loop).

Each page is deterministic (no model) and reads:

1. **Conductor commit trailers** on commits in the window (`Verify-Rounds`, `Claims-Held`, `Wall`, `Cost`).
2. **Rework and git churn**: follow-up commits touching a phase commit's non-index files within 7 days, fix commits, left-behind commits (`"the rest"`, `"missed"`, `"forgot"`), reverts, and `lessons.md` citations recurring in fix commits.
3. **CI (`release.yml` on `main`)**: red-main rate, runs green only on re-run, median push → `green` minutes (via `scripts/lib/ci-timings.mjs`), and median run wall minutes. Omitted (never zeroed) when `--offline` or unavailable.
4. **Flakes**: `scripts/flakes.mjs --json` output (passed via `--flakes <file>`, or collected weekly by `.github/workflows/flakes.yml`), commit flake mentions, and local `.isocan/timings.jsonl` medians when present.
5. ***Was***: the previous dated page in this directory.

## Commands

```sh
npm run evals:build-loop                              # write docs/build-loop/<day>.md (online Actions)
npm run evals:build-loop -- --offline --print         # git + local inputs only, print to stdout
npm run evals:build-loop -- --days 7 --print          # one-week window (phase 6 Proof window)
npm run evals:build-loop -- --flakes flakes.json      # include a scripts/flakes.mjs --json report
```

## Proposed conductor commit trailers

Waiting on Dion's approval to add to `.claude/skills/spin/SKILL.md` (`## 4. Commit`):

```text
Verify-Rounds: <integer >= 1>
Claims-Held: <held>/<total>
Wall: <minutes>m
Cost: $<usd>
```

Example:

```text
Verify-Rounds: 2
Claims-Held: 5/6
Wall: 24m
Cost: $1.85
```
