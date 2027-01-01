---
status: unverified
since: 2026-12-31
owed_since: 2026-09-24
issue: 334
never: "collecting real /wire user decisions via `isocan judge corpus` and running the reliability calibration curve against real rows (~470 labelled Jev rows); judge phases 1–2"
needs: "a machine holding real canvases where people have used `/wire` and kept or removed screens, a terminal with this repo, and fifteen minutes"
---

# Judge — real wireframe corpus and calibration reading

**What you need:** a machine whose home holds real canvases with `/wire`
flows curated by a person (ideally ~470 labelled Jev rows so every 0.1 bucket
reaches the 20-verdict floor), a terminal in this repo, and fifteen minutes.

**Why this page exists.** Judge phases 1 and 2 built `isocan judge corpus` and
`packages/modules/judge/scripts/calibrate.ts`, both proved on synthetic rows
and committed fixtures. Real calibration depends on real human keep/delete
decisions on canvases that live on the owner's machine.

---

1. Collect the canvas IDs holding real `/wire` sessions and run:
   `node packages/cli/bin/isocan.js judge corpus <prj_… ids> --out ~/judge-corpus`
   **You should see** a count of extracted Jev rows (confirming replica logs
   retained op groups rather than reporting "not drawn by a flow on that canvas").
2. Generate the calibration page from those rows:
   `node --import tsx packages/modules/judge/scripts/calibrate.ts --rows ~/judge-corpus`
   **You should see** `docs/calibration/<day>-need.md` written with counts,
   explicit vs agreement labels, ECE, and a first line stating whether N met
   the floor to conclude (and containing no private titles or prompts).
3. Record the reading in
   [`docs/projects/judge/phases.md`](../projects/judge/phases.md) and update
   this walk's front matter to `works` (or `broken` with an issue).
