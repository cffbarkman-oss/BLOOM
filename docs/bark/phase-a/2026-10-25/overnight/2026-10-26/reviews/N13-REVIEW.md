# N13 independent review — corrected chart presentation accepted

26 October 2026. Final exact candidate **00064cca443184b2064dc1ecd98d1b6d2a64e036**, after initial `cbd2b3b13ea153e8e6980d7ef72673464098c084` and correction `ca2a113811735a79eb3bb50b1e17dbe71253e626`. Disposable checkouts/private fixture copies only. This accepts the bounded local drawings/presentation subset, not the full chart catalogue or a financial feature.

Three independently reproduced findings are closed:

- **P2, asynchronous import:** holding file A's read, completing newer import B, then releasing A originally replaced B with A. `ca2a113` fences obsolete imports across newer imports, edits, restore/save and interactions. Latest settlement excludes obsolete reads. The unchanged import reproduction now preserves B.
- **P3, exact price formatting:** valid safe-integer anchor `9007199254739002` displayed as `900719925473.9001`; clicking Update without edits lost one atom. Shared integer quotient/remainder formatting now displays `900719925473.9002` in both editor/list and preserves the unchanged canonical value. This concerns annotation representation outside the fixture's visible scale, not financial pricing.
- **P2, startup restoration:** at `ca2a113`, hold initial renderer frames, create `NEW_USER_DRAWING` using native Enter, then release frames. Automatic saved restore replaced it with `OLDER_SAVED_PRESENTATION`. Final `00064cca` captures the startup intent before the first await and skips obsolete restoration. The unchanged native-key reproduction now retains the new drawing.

Read changed source, strict versioned schema, coordinate adapter, renderer integration, persistence, source mapping, notices and corrected receipts. Actual final commands:

```sh
node --test phase-a/launchpad/overnight/chart-study/data.test.mjs phase-a/launchpad/overnight/chart-study/presentation.test.mjs
node phase-a/launchpad/overnight/chart-study/drawings-browser-check.mjs /workspace/BARK-a02-evaluation/phase-a/evaluation/a02/.package-review/lightweight-charts/package/dist/lightweight-charts.standalone.production.js --capture
node docs/bark/phase-a/2026-10-25/overnight/2026-10-26/reviews/n13-import-race-repro.mjs /tmp/bark-n13-review.IjBGSQ /workspace/BARK-a02-evaluation/phase-a/evaluation/a02/.package-review/lightweight-charts/package/dist/lightweight-charts.standalone.production.js --require-newest
node docs/bark/phase-a/2026-10-25/overnight/2026-10-26/reviews/n13-price-repro.mjs /tmp/bark-n13-review.IjBGSQ /workspace/BARK-a02-evaluation/phase-a/evaluation/a02/.package-review/lightweight-charts/package/dist/lightweight-charts.standalone.production.js --require-exact
node docs/bark/phase-a/2026-10-25/overnight/2026-10-26/reviews/n13-startup-repro.mjs /tmp/bark-n13-review.IjBGSQ /workspace/BARK-a02-evaluation/phase-a/evaluation/a02/.package-review/lightweight-charts/package/dist/lightweight-charts.standalone.production.js --require-preserved
node docs/bark/phase-a/2026-10-25/overnight/2026-10-26/reviews/n13-independent.mjs /tmp/bark-n13-review.IjBGSQ /workspace/BARK-a02-evaluation/phase-a/evaluation/a02/.package-review/lightweight-charts/package/dist/lightweight-charts.standalone.production.js
```

All **17** Node tests, **16** corrected browser groups, the three original reproductions and **8** additional independent groups pass. Independent checks include **5,005** exact safe-integer format values and **42,846** complete/full-gap UTC/whole-index interpolation cases; actual `America/Los_Angeles` browser inputs retaining UTC second anchors; 12 interval/linear-log/resize views; retained canonical anchors and candle data; held older imports after edit/save and explicit restore; quota failure, corrupt saved data, four invalid/unsupported imports and file-read failure preserving current and saved bytes; and valid import leaving browser save untouched until explicit Save.

The missing-bar runtime test removes a 15-minute range solely in a private app copy, supplies second-resolution anchors within that gap, and runs the unchanged admitted renderer through 1/5/15-minute, linear/log and mobile views. Original fixture/series source stays unchanged. Both independent browser sessions have seven loopback page requests plus one Chromium embedded date-input data image each; no external transport, unexpected block, runtime exception or console error. Initial independent snippets had JavaScript scoping/syntax errors; those driver issues were corrected before recording the successful result. All temporary profiles, servers and private copies were cleaned.

Directly inspected all three new PNGs: desktop logarithmic chart, narrow chart and narrow exact-input/object controls. Explicit UTC labels, literal text, object-list alternatives and attribution are visible; neutral/champagne drawings remain separate from positive-only financial green in the series. Final regeneration keeps all three PNG bytes identical. Browser result metadata changes with ephemeral ports and final group count; the dated candidate receipt was preserved, and a separate [actual final rerun](N13-BROWSER-RERUN.json) records 16 groups without refreshing source evidence. Its SHA-256 is `48cdfa391d6cc7e1f7795e9d8d6ac1cf7c1264c2536097b32f98d720d142d885`.

Verified both source pins, all **13** preserved original files, all **14** original owned-file hashes against initial frozen Git objects, four final source hashes through the two correction overlays, and nine correction-preserved receipt/PNG hashes. No vendor bytes, canonical fixture or notices changed. Caller-supplied Lightweight Charts 5.2.1 bundle remains SHA-256 `e21cc5caa0226ef30bd8549c50b9ef926615f2a4ee6b4e486353477a55f598cf`; no install/download/runtime redistribution. Existing embedded-notice/production licensing gaps remain open.

Final app SHA-256 `f9fe53a853482a7b35b75f86b337b0e0b1e439e292b4de58b50761087c4d3907`; presentation `54ccafbbdcfa93b46f8bccd300bcec9c11d3b952722483c13616047ae7431085`. Independent [script](n13-independent.mjs) SHA-256 `acc26d7008b9525aa0fd1a78ee6592bc79d0680f9f528034717f958a2abdb916`; [result](N13-INDEPENDENT-CHECKS.json) `64715d1e24ecbd9a4f3f343ff127479ee8e0291c34b80f41131965943e9f2edc`.

Reproduction receipts:

| Reproduction script SHA-256 | Initial result SHA-256 | Final result SHA-256 |
| --- | --- | --- |
| [import](n13-import-race-repro.mjs): `9a4e6c3000a60e93885fb0d64198eadcc717991696646adcd049f9d560dad30a` | [initial](N13-INITIAL-IMPORT-REPRO.json): `367e28ab79e208fced079acb199fc216f3e24f9e0611eaa9fd6cdd78199e944a` | [final](N13-FINAL-IMPORT-REPRO.json): `651b5a01529e3f1c1bcd678b21ba9e560149723cc26a4aae83e70bb67bf3f86f` |
| [price](n13-price-repro.mjs): `c34e0af2adcda87c77ce0414b4c747365ec6d8c2bd767cd42ccd3b9d7b546572` | [initial](N13-INITIAL-PRICE-REPRO.json): `4a97ae3d4963ce0fa27b2db6a5072f462eb827a3a1af0c405c93f2554f3b6bb2` | [final](N13-FINAL-PRICE-REPRO.json): `06e915199c9049d871317d29b8f20caa591f6653173402d8a321ae89e64f6466` |
| [startup](n13-startup-repro.mjs): `04173cdc1f8b83da7f50afccbce55fa0150fceff43ada91202585128d8af0221` | [initial](N13-INITIAL-STARTUP-REPRO.json): `b4ae3a6d89c4819c51ef70d0ae4f0420e7cda656fac8d614e03e41378a489563` | [final](N13-FINAL-STARTUP-REPRO.json): `d251f52cbd614dee94f7a033052f63ac27b41c50900eef8e9b2ac7539664085e` |

No remaining material finding in this bounded presentation scope. Same-origin local browser save and explicit cross-origin JSON import are distinct; no automatic new-origin recovery. Zoom/pan, selection and undo history are explicitly unsaved. No financial state, order, wallet, prediction, real market analytics, full drawing/layout catalogue, production performance/security/licensing, native-device/assistive-user/localization or participant acceptance. No new source fetch, spend, protected access, agent or model/configuration change; effective settings unobservable.
