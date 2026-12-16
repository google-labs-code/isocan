---
status: built
since: 2026-12-09
note: "Phase 113 CLOSED: bounded install watchdog, redacted diagnostics and read-only retry planner merged in PR #514 and proved in hosted PR/release CI."
---

# Validation efficiency

**Where we are: validation-efficiency phase 113 is CLOSED.** PR #514 merged to
`main` (`58f0f5434`, 23 October 2026), hosted PR and release CI run the
supervised install and retain all five redacted `install-*` diagnostic
artifacts, and the full local proof holds. [Local, hosted and review
evidence](evidence.md) are retained. This project is the isocan slice of a
22 October validation-efficiency spec; complete gate evidence/reuse belongs
to a later phase (114).

## Phase 113 — A stalled install leaves bounded evidence

**Status: CLOSED, 9 December 2026.** Watchdog, retained diagnostics and
read-only retry planning merged in PR #514 (Dion Almaer, 23 October 2026),
passed hosted PR CI (`39888839301`) and release CI (`39892476821`,
`48251060293`) with all five redacted `install-*` artifacts, and re-passed
all local gates.

**Done when:** A stalled shared suite installation fails within its configured
bound, leaves redacted lifecycle evidence, and any proposed targeted retry
requires matching immutable inputs and preserves attempt history.

**Scope:** Wrap the existing shared PR/release suite-setup install, preserving
`npm ci` and its lifecycle scripts. Use a provisional generous five-minute
deadline, heartbeat, pre-TERM diagnostics, TERM grace and process-group KILL.
The audit observed successful setup actions of 46–67 seconds and one 1,203-second
stall, not isolated npm spans or a cold/warm p95 or p99. Retain installer exit/signal and distinguish
watchdog timeout. Do not print environment values or arbitrary process arguments.
No added shards, changed cache policy, worker limits or removed tests.

**Retry strategy:** Explicit operator decision, never an automatic loop. A
read-only planner may propose at most one retry of a proven setup-only failure
when head, lock, actual runtime, setup flags and workflow/stage manifest match.
Missing evidence, product/harness failure, a changed setup, or a second retry
must refuse. Keep original successful sibling identities/timestamps and retry
parentage; this is not a complete-gate attestation or permission to reuse local
tests. The operator must retain the plan and original receipts with the run.

**Proof:** First `node --test scripts/install-watchdog.test.mjs`, with real
non-exiting children, TERM-resistant descendants, exit-status and redaction
controls, then focused workflow/convention tests. The conductor independently
runs `npm run test:deep`, `npm run typecheck`, and `node --test tests/loop.test.mjs`
on the integrated candidate; PR CI preserves the complete four-shard `test:ci`
union and checks. Run roadmap and lint, plus release graders/metrics as applicable.
An upstream `npm run check` is not an isocan script; it cannot substitute for
isocan's configured gate or its pre-push deep lane.
No heavy gate starts before coordination with the parent on this shared Mac.

**Trajectory:**

- **2026-10-23** — The canonical checkout contains unrelated motion work. This
  PR starts from fetched `origin/main` e59d061a02ae44bf02a45a02a3e47095ab2688f7
  in a separate worktree. The setup action is shared by both workflows; its
  unchanged lifecycle includes the web build.
- **2026-12-09** — Closed on hosted proof and owner merge. PR #514 passed all
  five hosted PR checks (`39888839301`) on `d40888dec`, Dion Almaer merged it
  (`58f0f5434`), and hosted `release.yml` (`39892476821`, `48251060293`)
  retains all five redacted `install-*` artifacts; local gates re-verified.

**Deliberately open:** Cold/warm p95/p99 and comparable hosted speed savings
remain unknown. Complete gate evidence/reuse and broader cross-repo adoption
belong to a later phase (114).
