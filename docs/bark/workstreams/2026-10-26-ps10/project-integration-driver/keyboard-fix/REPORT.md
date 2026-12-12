# I02 keyboard driver correction on the actual combined launcher

Root's original `project-01` integration retained21 passing Node checks but its browser stage failed before finding a project card; the screen remained Create. The exact original `BROWSER-RESULTS.json` is copied here with its raw error/stack, source hash and cleanup evidence. It is not relabelled as success.

Diagnosis against the unchanged combined runtime at `1a0f774` established a **driver fault**, not a runtime selector or product-navigation fault. Native CDP Enter without `text:'\r'` produced trusted keydown/keyup on the Explore button, no keypress/click, and no lane change. The same target with the text payload produced trusted keypress/click, Explore and all three actual project buttons. The accepted older I01 helper already used that payload. `DIAGNOSIS.json` retains the actual event sequences. The first diagnostic wait itself referenced an unset global and was corrected; its raw driver-only error is retained separately.

Only the new I02 driver's Enter event payload was corrected, plus an explicit observed Explore-active condition before searching project cards. No selector was bypassed, link destination manually injected, assertion weakened, runtime/launcher/source checker changed or financial action performed.

## Actual run

The corrected driver ran the real combined `startWorkspace` at `1a0f774` with the admitted existing bundle. It passed all four selected integration groups: desktop Orchard index→Explore→actual bound chart→unmatched order card,390px Lantern equivalent path, Echo missing/no fallback, and combined read-only invariants. All OHLC/volume values still match the accepted context projection. No manual setter or substitute harness was used.

Every launched journal/manifest hash, creator/manual-book state and observed per-origin browser storage remained unchanged. Audits were GET-only and browser traffic stayed on started origins. Five screenshots and exact output are in `actual-browser/`; browser/workspace/temp-data cleanup all succeeded. Native index/Explore/project keyboard behavior is actual; targetblank component links were followed by their real href in the controlled browser, as originally scoped. This is neither a new full-layout/performance campaign nor independent/native/human-AT/production acceptance.

`RECEIPT.json` binds the corrected driver and unchanged actual runtime files to the precise source commit. Root must now update its existing wrapper/assembly source pin and rerun the necessary explicit `--boundary project` integration stage against the final integrated commit. This author run is not a replacement for that exact-commit check. Original ff384 driver/source/not-run receipt and root's first failure remain preserved in history.
