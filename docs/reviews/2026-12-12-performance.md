# performance — 2026-12-12

Run by `scripts/persona-run.mjs` at `04698e9`. **Nothing was changed.**

| Goal | Target | Now | Verdict |
| --- | --- | --- | --- |
| the entry chunk a first visit downloads | at most 747000 | 755808 (was 600420 on 2026-09-02) | **MISSED** |
| bytes past the last size somebody agreed to | at most 0 of 754700 | 1108 (was 0 on 2026-09-07) | **MISSED** |
| main-thread time the costliest living ground adds to a frame, CPU throttled 4x | at most 2ms | 1.5ms | held |
| p90 frame time while panning and zooming a populated canvas | at most 25ms | 16.7ms (was 16.8ms on 2026-10-16) | held |
| blank or flickering frames while panning and zooming a canvas | at most 0 | 194 (was 0 on 2026-10-16) | **MISSED** |

## Findings

| Finding | Outcome |
| --- | --- |
| the entry chunk a first visit downloads is 755808, past 747000 | unanswered |
| bytes past the last size somebody agreed to is 1108, past 0 of 754700 | unanswered |
| blank or flickering frames while panning and zooming a canvas is 194, past 0 | unanswered |

`unanswered` until somebody writes `accepted` or `rejected`. **After 3 days
an unanswered row fails `npm test`** — the queue can fail, so a correct report
cannot be quietly ignored the way six nights of them were (#197).

---

Read `docs/reviews/README.md` before the next run: a finding that keeps
reappearing is a finding that needs a guard, not a third mention.
