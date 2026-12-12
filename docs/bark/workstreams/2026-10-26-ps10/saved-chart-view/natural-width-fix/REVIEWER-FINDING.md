# P10 — P2 final native window is clamped after accepted load

Candidate `714e1e0426f4db1c1e43c198b924a14b61977bfa` is **NOT_ACCEPTED**, pending correction. First review tool 2026-10-26T21:15:34Z. This finding uses a disposable exact Git worktree; no owned implementation/evidence changes or financial/native-model calls occurred.

`app.js` checks representability using the old price-scale gutter, applies the saved controls and window, flushes the pending native range, and checks its immediate readback before awaiting the alignment/render work. The later target gutter can narrow the actual native scale and clamp the range. `library-ui.js` then records the clamped rendered range as `active.observed` and reports both successful load and a saved match. The contract explicitly requires exact restoration or rejection with the current chart retained.

The independent **normal UI** reproduction makes no storage-body edits:

```sh
node p10-natural-width-repro.mjs /tmp/bark-ps10-p10-review /workspace/BARK-a02-evaluation/phase-a/evaluation/a02/.package-review/lightweight-charts/package/dist/lightweight-charts.standalone.production.js
```

1. At1452px, enable logarithmic scale, RSI and MACD, issue18 actual trusted keyboard Zoom-out activations, and Save a current view.
2. Reload at1452px. Select/review/confirm the saved view. Control restores the saved logical window `118..2645` exactly.
3. Reload at1440px. Select/review/confirm the **same unchanged saved bytes**. Final logical window is `118..2621`, while UI says `Loaded Wide native window explicitly` and `Current chart matches saved snapshot: Wide native window`. The former default controls/window were also replaced, so this is neither exact restoration nor safe rejection.

Actual exit1 and before/after evidence are retained as `NATURAL-WIDTH-REPRO.txt`. Browser errors/external blocked requests are empty; all temporary resources close in finally. The fault is presentation correctness and truthful acknowledgement, without a data/source/account/order/permission bypass or saved-byte loss claim.

Required correction: validate against the final target controls/layout constraints before committing the changed view, or retain/restore the prior chart on genuinely unrepresentable windows. Do not silently clamp or relabel a materially different range as the saved match. Preserve the synchronous flush/latest-native-input boundary, explicit Fit/legacy load semantics, source binding, all ten slots and old keys. Require a new frozen source SHA and this unchanged repro passing.

The38 selected Node checks and6 positive/8 adverse implementation browser groups pass, but do not cover this final-gutter boundary. A separate crafted-source-valid-envelope observation also reproduces late clamping; the normal UI reproduction above is the acceptance control. Remaining bounded source/evidence/visual audit continues independently while the author corrects this finding.
