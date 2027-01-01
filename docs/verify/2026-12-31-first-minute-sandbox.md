---
status: unverified
since: 2026-12-31
owed_since: 2026-09-30
issue: 332
never: "first-minute journeys 1–3 walked in dglazkov/isocannery's hosted sandbox against the release branch without hand-written identity.json, config.json, or NODE_USE_ENV_PROXY"
needs: "access to dglazkov/isocannery's sandbox environment, a fresh canvas, and twenty minutes to time a cold first reply and a 'make it blue' turn"
---

# First minute — journeys 1–3 in isocannery's sandbox

**What you need:** access to `dglazkov/isocannery`'s sandbox, a scratch canvas
on a hosted home, and about twenty minutes.

**Why this page exists.** First-minute phases 0–5 cut local container install
time from 14.2 s / 227 packages to 4.1 s / 3 packages, shrank `--version` to
0.10 s, tiered `--agent-help`, wired `SummonsContext`, and added
`ISOCAN_BADGE_UPSTREAM=1` plus `EnvHttpProxyAgent`. Phase 6 — proving journeys
1–3 inside the real `isocannery` sandbox against `#release` — has not been run
yet.

---

1. In `dglazkov/isocannery`, remove the hand-written `identity.json`,
   `config.json`, and `NODE_USE_ENV_PROXY` workarounds so the sandbox relies on
   `ISOCAN_BADGE_UPSTREAM=1`, `ISOCAN_ACTOR_ID`, `ISOCAN_ACTOR_NAME`, and
   `HTTPS_PROXY`.
2. Start a cold sandbox installing `isocan` from `#release` and summon the agent
   on a scratch canvas.
   **You should see** a cold first reply land in **under one minute** on
   isocannery's timeline.
3. Ask the agent to perform the "make it blue" turn from
   [`docs/projects/first-minute/journey.md`](../projects/first-minute/journey.md).
   **You should see** it complete in **three shell calls or fewer**.
4. Record the measured timings beside `#332`'s baseline in
   [`docs/projects/first-minute/phases.md`](../projects/first-minute/phases.md),
   close `#332` with the numbers, and mark this walk `works` (or `broken` with
   an issue).
