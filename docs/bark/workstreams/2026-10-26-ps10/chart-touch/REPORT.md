# PS10-P07 finite mobile chart-touch proof

**The supported-emulation chart-pan path works; no touch runtime defect or touch code repair was established.** Existing accepted mobile tests exercised touch BUTTON taps. P06's embedded touch attempt enabled capability after chart startup and did not establish a pan. This task closes the missing chart-pan test boundary using the actual existing renderer with supported touch capability enabled before navigation/library initialization.

## Source and setup

The first proof is preserved at `5b2638a467bf7bf836fd95b8189828c1304dcaca`, using frozen P06 app83a. While P06's independent latest-wheel finding was corrected in its original worktree, this test was paused without changing its source. The corrected P06 dependency `19bb626ba93c972a4a5ebcdf982c423b0feec778` was incorporated locally as `0d01b7c`; one new three-scenario run then used exact app `6aecf1656d5aec6a32d98dedeef56607ce9e7e121bc111e57bb1769480aed3f9`. The touch driver bytes are identical in the old/new proofs. P06's runtime correction is a separate task, not a P07 touch implementation.

The existing installed Chromium/CDP helper and pinned Lightweight Charts5.2.1 bundle are unchanged. The driver enables `Emulation.setTouchEmulationEnabled({enabled:true,maxTouchPoints:1})` **before each navigation**. A document-start observation records actual `navigator.maxTouchPoints` and touch-event capability before the library loads; both parent and selected-project frame use genuine browser capabilities, with no navigator override or scripted event spoof.

The requested supplied scenarios are standalone Moss390px, selected Night Orchard390px and selected Night Orchard320px. Configured width/clientWidth bounds are checked after load. The document-start innerWidth can precede viewport-meta parsing and is retained only as diagnostic data; it is not the final reflow oracle.

## Actual proof

Every scenario on corrected6aec passes:

- Startup and current `maxTouchPoints` are1 and the touch-event property is present.
- Measured root/iframe hit targets resolve to the actual price canvas and the selected project's exact instrument/dataset, with no Moss relabelling.
- Trusted pointerType=touch and one-point touchstart/move/end events reach the canvas through native `Input.dispatchTouchEvent`. No JavaScript `dispatchEvent` substitutes for the touch stream.
- The actual horizontal logical range changes by more than0.1bar while its span stays equal within1e-6: a pan, not a pinch/zoom.
- Candles, volume, source binding, markers, study values, exact drawing/presentation state and localStorage bytes remain unchanged. The harness observes GET only and no external request, browser exception or console error.

Drawing creation and two existing zoom-button clicks are explicitly separate synthetic fixture setup, not claimed touch actions. No Save, financial API, account, journal, order or permission is involved. Screenshots retain the exact tested local state. Browser and harness cleanup succeed.

## Classification and limits

The result is a **test-harness setup/proof gap closed**, with no runtime touch changes. Early supported setup succeeds on both supplied app snapshots. A late-activation comparator was not run after root prioritised the P06 correction, so this report does not claim timing alone causally explains every earlier failed gesture probe. The optional late-control runner path makes no acceptance claim and remains unexecuted here.

This is finite browser-emulated horizontal single-touch pan evidence only. It is not a physical/native-device, native-app, pinch/long-press/all-gesture, full WCAG, human screen-reader, battery/thermal, user-pilot or production verdict. Data remain synthetic and no financial qualification follows.

## Reproduce and integrate

```sh
node phase-a/launchpad/overnight/chart-study/chart-touch-browser-check.mjs \
  --activation early \
  --output /absolute/new-empty-owned-evidence \
  --bundle /absolute/existing/admitted/lightweight-charts.standalone.production.js
```

Only the new touch-check file and `chart-touch/` documents/evidence belong to P07. At integration take its two test/doc commits, skipping the intervening duplicate P06 dependency cherry-pick. Root source guards/launcher/CSS/I02 and all frozen previous source receipts were untouched. Independent review remains required; root retains canonical usage/integration accounting. No extra model worker, package, renderer, tool/resource setting, spend, SDK, provider/chain call, signing, funds, deployment, publication, merge or protected-project action was added.
