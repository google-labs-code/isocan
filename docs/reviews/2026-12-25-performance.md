# performance — 2026-12-25

Run by `scripts/persona-run.mjs` at `fbf3c1b`. **Nothing was changed.**

| Goal | Target | Now | Verdict |
| --- | --- | --- | --- |
| the entry chunk a first visit downloads | at most 747000 | 758583 (was 600420 on 2026-09-02) | **MISSED** |
| bytes past the last size somebody agreed to | at most 0 of 754700 | 3883 (was 0 on 2026-09-07) | **MISSED** |
| main-thread time the costliest living ground adds to a frame, CPU throttled 4x | at most 2ms | 1.5ms | held |
| p90 frame time while panning and zooming a populated canvas | at most 25ms | 16.7ms (was 16.8ms on 2026-10-16) | held |
| blank or flickering frames while panning and zooming a canvas | at most 0 | 192 (was 0 on 2026-10-16) | **MISSED** |

## Findings

| Finding | Outcome |
| --- | --- |
| the entry chunk a first visit downloads is 758583, past 747000 | unanswered |
| bytes past the last size somebody agreed to is 3883, past 0 of 754700 | unanswered |
| blank or flickering frames while panning and zooming a canvas is 192, past 0 | unanswered |

`unanswered` until somebody writes `accepted` or `rejected`. **After 3 days
an unanswered row fails `npm test`** — the queue can fail, so a correct report
cannot be quietly ignored the way six nights of them were (#197).

---

Read `docs/reviews/README.md` before the next run: a finding that keeps
reappearing is a finding that needs a guard, not a third mention.
