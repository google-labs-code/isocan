---
status: unverified
since: 2026-12-31
owed_since: 2026-09-15
never: "the prepared design-partner phase 7 smoke comparison, three independent blinded reviews, six-participant partnership study, and hosted rollout walk"
needs: "owner approval for the $40 API-equivalent smoke tranche, compatible isolated Claude authentication, three independent reviewers, six participants, and an authorized hosted canvas (see docs/projects/design-partner/provision.md)"
---

# Design partner — measured comparison and partnership study

**What you need:** owner authorization for the bounded $40 16-cell smoke
comparison in [`docs/projects/design-partner/provision.md`](../projects/design-partner/provision.md),
compatible isolated harness credentials, three independent blinded reviewers,
six study participants, and a hosted canvas on `dev.isocan.io`.

**Why this page exists.** Design-partner phases 0–6 are closed and phase 7's
zero-provider harness, manifest, assessment, and blinded review packet tools
(`scripts/design-partner-execute.mjs`) all pass locally. Neither generated
designs, independent human ratings, real partnership sessions, nor an
authenticated hosted rollout walk have been performed yet.

---

1. Review the bounds and stop rules in
   [`docs/projects/design-partner/provision.md`](../projects/design-partner/provision.md)
   and confirm explicit owner approval for the $40 API-equivalent smoke tranche.
2. Materialize and validate a fresh manifest with
   `node scripts/design-partner-execute.mjs --help`, then run the approved
   16-cell smoke comparison under an owned evidence root with compatible
   isolated authentication.
3. Run `collect`, `assess`, `evidence`, and `review` to produce the three
   neutral blinded review packets (keeping the condition key outside the served
   directory) and have three independent reviewers score them.
4. Run the six-participant partnership schedule (`partnership`) and record real
   consent and observation notes — never empty forms or synthetic checks.
5. Walk the full journey on an authorized hosted canvas (`dev.isocan.io`) on
   both canvas-chat and external-agent entrances, including opt-in rollback
   without lost work.
6. Record the results and go/no-go decision in
   [`docs/projects/design-partner/verification/phase-7.md`](../projects/design-partner/verification/phase-7.md)
   and [`docs/projects/design-partner/phases.md`](../projects/design-partner/phases.md),
   then mark this walk `works` (or `broken` with an issue).
