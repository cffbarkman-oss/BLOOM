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
