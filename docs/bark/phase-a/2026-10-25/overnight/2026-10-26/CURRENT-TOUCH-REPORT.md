# Current assembly emulated-touch validation

26 October 2026. Validation only, using the unchanged N31 runner against exact runtime `b0fb813b904dc7d92ee78bdbd093caf75f9c7e5d`. No product/checker code or original N31 evidence changed. New results are isolated in `phase-a/launchpad/overnight/mobile-check/current-assembly-20261026/`.

Command completed successfully:

```sh
node phase-a/launchpad/overnight/mobile-check/check.mjs --runtime-commit b0fb813b904dc7d92ee78bdbd093caf75f9c7e5d --evidence-subdir current-assembly-20261026
```

All five existing flows pass: creator/trader review and unknown-outcome reconciliation; partial order cancellation; appearance-only save/load confirmation; unsent support preview/close; optional discovery filter/reset. The runner records 25 trusted touch taps and 19 trusted touch scrolls at 390×844, mobile emulation enabled, one emulated touch point. Target hit-testing and trusted touch/pointer/click events are asserted. Thirteen API/text/selector setup steps are explicitly marked as setup rather than touch interaction; typing, order setup and all broader feature behavior are not newly claimed as touch-tested.

The recorded 53 runtime paths match both local bytes and the pinned commit. Six new PNGs were visually inspected: unknown creator, unknown trader, pending partial cancellation, appearance-load dialog, unsent support and optional filters. Labels, retained reservations, explicit confirmation and unsent/fictional boundaries remain visible at the tested viewport. Browser focus/tap feedback remains in the captures. Screenshot hashes match the result manifest.

Unknown outcomes retain their balances/reservations until explicit existing mock reconciliation. Cancellation retains the unconfirmed remainder rather than reversing filled units. Appearance load leaves economic/permission context and five disclosures unchanged. Support touches do not submit a case, download, retry, pay or write the journal; filter/reset preserves pending financial state. No failure or repair occurred in this run.

`current-assembly-20261026/RESULTS.json` retains full event/setup/runtime evidence; `RECEIPT.json` pins the new files and confirms unchanged original scripts, baseline results and captures. Serial browser/profile and harness cleanup completed through the unchanged runner's `finally`; disposable synthetic directories were removed. No shared process cleanup or product change was performed.

This is finite Chromium touch-emulation evidence, with implementer status pending independent review. Physical devices, native applications and screen-reader users were not tested; participants=0 and pilot acceptance was not measured. It does not qualify production execution, protection, funding or a release, and it does not establish actual compute/billing cost. Existing authority and resource limits remain. The original N31 baseline evidence stays historical; these results describe only the explicitly pinned current assembly.

## N31 P3 source-inventory correction

Independent review found that the first current-run verifier omitted the actually imported `phase-a/src/kernel.ts`; its prior broad source-integrity wording exceeded the 53 recorded paths. The actual kernel matched the accepted source, so no product-code change or incorrect observed touch outcome was established. The original 53-file run, baseline results and screenshots remain byte-for-byte historical evidence.

The verifier now adds two explicitly reviewed shared dependencies outside the selected surface folders: the kernel imported by `local/primitives.mjs`, and the local orchard SVG served by the interface, creator-studio and order-study harnesses. A bounded inspection of the recorded modules found no further missing direct project import: the apparent interface `appearance.mjs` / `import-contract.mjs` paths are existing HTTP aliases to the already-pinned creator-studio files. The kernel has no further project imports. This is a named inventory with reviewed additions, not a general dependency scanner or complete repository/security claim.

Four source tests pass, including explicit reads and negative corruption controls for both newly pinned files. The retained independent review reproduction also passes against the corrected local verifier: kernel listed/read/rejected, ordinary app corruption rejected, and actual kernel hash still equal to the pinned source. The reproduction was rerun by the implementer; this is not independent acceptance. No kernel, artwork, product or financial model was edited or newly qualified.

The verifier reports its own source hash and candidate separately from the product runtime commit. A fresh result subdirectory will identify the strengthened-guard run; it cannot replace or relabel the earlier 53-file evidence. `mobile-check/kernel-guard-fix-20261026/` retains the bounded dependency review, test output, precommit reproduction and correction hashes. Independent closure remains pending.

## Strengthened-guard current run

The unchanged touch driver was rerun successfully against the same product runtime, after committing verifier correction `d5141785997cec9cc8c1446a04eb569aa6f7b536`:

```sh
node phase-a/launchpad/overnight/mobile-check/check.mjs --runtime-commit b0fb813b904dc7d92ee78bdbd093caf75f9c7e5d --evidence-subdir current-assembly-kernel-guard-20261026
```

The new run verifies 55 named runtime files, including the unchanged kernel and shared local SVG. It records verifier SHA-256 `bd68c91e391468d1b7dce205ada0471a650f158116e3e09ceadc1e46ce07e302`, candidate `d5141785997cec9cc8c1446a04eb569aa6f7b536`, and `matchesCandidate: true` separately from runtime `b0fb813b904dc7d92ee78bdbd093caf75f9c7e5d`.

All five flows pass again with 25 trusted touch taps, 19 touch scrolls and 13 explicitly non-touch setup steps. All six new screenshots were inspected. The existing outcome/reservation/appearance/support/filter invariants pass unchanged; the source-guard change does not alter product behavior. The retained reviewer reproduction was rerun against the frozen correction and reports kernel listed/read/rejected plus app-corruption rejection; this remains implementer rerun evidence, not independent closure.

The new `current-assembly-kernel-guard-20261026/RESULTS.json`, `RECEIPT.json` and `KERNEL-REPRO-RESULT.json` preserve this run. All prior baseline/current 53-file results and captures remain unchanged, as do the frozen guard/test sources. Serial browser/profile/harness cleanup completed and disposable directories were removed. Physical/native/participant/production qualification remains unperformed; independent acceptance of the correction remains pending.
