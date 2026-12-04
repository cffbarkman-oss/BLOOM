# Backlog (BLOOM pipeline)

Ranked for the netcup T3 volume pipeline as of **4 Dec 2026, 14:15 Europe/Stockholm**. Only work in `cffbarkman-oss/BLOOM`. Research EOB items and bark-recon prompts are **not** automatically in this queue.

Priority key: P0 = next, P1 = soon, P2 = later this campaign, Hold = do not start.

## Start now (safe, no money path)

| Rank | ID | Priority | Task | Notes / independence |
| --- | --- | --- | --- | --- |
| 1 | CH03-SUBSECOND | P0 | Remaining AC-CH03 clause: **no invented subsecond history**. Intervals and the renderer must not fabricate sub-second bars or prices. Tests for downsample/aggregate honesty. | Chart-study (`app.js` and/or a pure module). Will need a new chained RUNTIME-ASSEMBLY if `app.js` changes. **Conflicts with other app.js tasks — run serially.** |
| 2 | DOCS-RESTORE | P0 | Operator note + a focused regression pointer for `python3 scripts/restore_bark_source_objects.py --destination <dir>` (flag is required) and `GIT_ALTERNATE_OBJECT_DIRECTORIES` before `workspace-index/index.test.mjs`. | Docs (and maybe a test comment). **Independent of chart-study.** Good pair with #1. |
| 3 | CH03-DST | P1 | Explicit tests that daylight-saving changes **display**, not event order (third AC-CH03 clause). First check coverage already landed with #45; only add tests or a narrow fix if a gap remains. | Prefer tests in `display-clock.test.mjs` without changing `app.js`. If `app.js` must change, serialize after other chart PRs. |
| 4 | CH46-A11Y | P1 | #46 non-blocking nits: keep the log-scale live region unhidden and empty (so screen readers announce), and align `snapshot().logScale` requested/applied vocabulary. | Touches `app.js`. Serialize after CH03-SUBSECOND (or stack and re-target after that base merges). |
| 5 | CH03-PCT | P1 | Percentage price scale in CH03 “Time and scales”, with honest behaviour when the basis is missing or non-positive (no silent invented baseline). | Chart-study. Serialize. New manifest if pins change. |
| 6 | CH01-BARS | P1 | Canonical bar identity (asset/venue/quote/time interval/data version); **missing bars stay missing**. Recompute OHLCV honesty tests. No execution path. | Chart-study. Serialize. |
| 7 | CH02-SYNTHETIC | P2 | Synthetic-price badge for derived views (Heikin Ashi and similar); parameters and method visible; record that real order triggers must not use synthetic bricks (do **not** add an order path). | Chart-study display only. Serialize. |
| 8 | CH04-COMPARE | P2 | Comparison views: different history start dates and quote currencies are explicit; net performance is shown separately from raw price. | Chart-study. Serialize. |
| 9 | CH05-STUDIES | P2 | Trend studies: pin formula version, period, seed, warm-up, source field and rounding; unknown input yields an **unavailable** span, not zero. | Chart-study. Serialize. Start with one study (SMA or EMA) if the full list is too large. |
| 10 | CH11-PRIVACY | P2 | Private trading activity cannot enter public chart annotations. Audience checked on retrieval and render. | Chart-study + tests. No money path. Serialize if it shares files with other chart PRs. |
| 11 | CH12-DRAWINGS | P2 | Geometric drawings: anchors use time/price; undo/redo is local; **drawings do not place orders**. Add tests for the boundary; do not add order placement. | Chart-study. Serialize. |
| 12 | STATE-REFRESH | P2 | After each owner merge, refresh live and git `STATE.md` / `QUEUE.md`. | Docs only. Can run any time, but prefer a bundled context-pack update rather than a PR spam. |

## Owner hygiene (do not execute as merges or closes)

| ID | Action for Charlie, not for agents |
| --- | --- |
| PR-12 | #12 is a superseded CP-C03 candidate; safe to close now that #45+#46 landed. Agents will not close it. |
| PR-23-29 | Hold #23 (conflicting, large), #26, and #28/#29 (wait for T008). |
| PR-10 | Living stack; do not merge to `main`. |
| PR-5-9 | Historical docs stack; leave. |

## Held — do not queue

| ID | Why |
| --- | --- |
| Task 004 / #34 | Money path (buy/sell recovery). |
| T008 / #39 | HIGH-risk frozen CI repair. |
| AUT-1 / #40 | Paused (r16). |
| A-11a | Not in this repo. |
| Frontier F1–F16 | Money, signing, on-chain, UI, audit remediation — bark-recon frontier. |
| EOB-* / recon prompts | Different repo; do not touch bark-recon. |
| CH15, CH16 (order/alert permission), CH18 paper/live, CH19 live-returns | Money-adjacent or execution-adjacent until narrowly scoped as display-only by PROMPTS. |

## Already landed (do not re-open)

- Docs pilots #43, #44 (merged 4 Dec).
- CP-C02 on integration.
- CP-C03 display clock #45 (merged 4 Dec 14:09:48 Europe/Stockholm).
- CH03 log-scale guard #46 (merged into the clock branch 14:07:22, carried onto integration with #45).
