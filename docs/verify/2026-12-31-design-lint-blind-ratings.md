---
status: unverified
since: 2026-12-31
owed_since: 2026-09-14
issue: 302
never: "blind human intent and preference ratings across the 18 completed model-output pairs from the approved design-lint phase 5 pilot"
needs: "a desktop browser, the extracted phase-5 model-pilot archive (docs/research/shadcn-lint/phase5-model-pilot-2026-09-14.tar.gz), and about thirty minutes of blind side-by-side judging"
---

# Design lint — blind human intent ratings

**What you need:** a desktop browser, this repository checked out so you can
open the review UI inside `docs/research/shadcn-lint/phase5-model-pilot-2026-09-14.tar.gz`,
and about thirty minutes. No model calls and no spend.

**Why this page exists.** Design-lint phase 5 completed all 36 approved pilot
runs (14/18 tasks in each condition) and verified every stored byte, audit, and
screenshot. Objective round/cost metrics did not clear the preregistered lift
threshold on their own, so whether diagnostic-guided repairs better preserve
human visual intent across the 18 blind pairs can only be answered by a person.

---

1. Extract `docs/research/shadcn-lint/phase5-model-pilot-2026-09-14.tar.gz` into
   a scratch directory outside the repo (for example `/tmp/design-lint-review`).
   **You should see** the review directory with 18 blind pairs and no condition
   labels exposed in the UI.
2. Serve or open the review HTML from the extracted directory in a desktop
   browser.
   **You should see** 18 pairs (54 pending choices) comparing rendered screens
   side by side without revealing which arm used rules-only versus diagnostics.
3. For each pair, judge intent preservation, visual craft, and overall
   preference, and complete all 54 choices.
4. Download the completed ratings JSON from the review UI and record the
   unblinded summary in
   [`docs/research/2026-09-14-design-lint-evaluation.md`](../research/2026-09-14-design-lint-evaluation.md)
   and [`docs/projects/design-lint/phases.md`](../projects/design-lint/phases.md).
5. Update this walk's front matter to `works` (with the date) once the ratings
   are recorded, or `broken` with an issue if the review packet cannot be
   completed.
