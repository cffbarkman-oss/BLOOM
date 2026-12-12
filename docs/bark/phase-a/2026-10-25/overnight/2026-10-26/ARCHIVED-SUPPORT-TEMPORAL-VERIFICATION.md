# N27 temporal source verification

The P3 preview correction changed current support UI bytes. The original N27 receipt correctly retained its original hashes, but its advertised checker incorrectly treated those historical runtime hashes as current. This artifact-only correction preserves all old receipts and distinguishes the two facts.

`node phase-a/launchpad/overnight/interface/archived-support-source-check.mjs` now verifies original N27 files from frozen candidate `b25d310`, original pinned source blobs, immutable current historical artifacts, and the corrected current support UI against the frozen `afb32c21` correction receipt. The new temporal receipt pins the checker/tests/documentation as an explicit successor. No old hash is overwritten or exempted. Corruption controls reject changed corrected-support Git reference bytes, the frozen original receipt and falsified original Git source bytes. The default workspace command additionally checks the actual current files.

A later admitted runtime must supply its own committed receipt explicitly:

```sh
node phase-a/launchpad/overnight/interface/archived-support-source-check.mjs --runtime-commit EXACT_COMMIT --runtime-receipt REPOSITORY_RELATIVE_RECEIPT.json
```

The checker loads that successor receipt from the named Git commit, requires the local receipt bytes to match, and layers its recorded current file/source hashes over the historical runtime expectations. The old candidate and immutable artifacts remain verified independently. This verifies the stated receipt contract, not every file in an arbitrary Git tree. Omitting a required successor fails when current runtime files have changed; it does not silently declare historical code current.

For historical verification under a later runtime, `node phase-a/launchpad/overnight/interface/archived-support-source-check.mjs --reference-only` checks the original and corrected frozen Git references, immutable artifacts and this verification addendum. Its output explicitly says `FROZEN_N27_REFERENCE_ONLY`; it makes no current application-runtime claim. Regression tests use this mode so an admitted later runtime does not invalidate the historical proof.

The original N27 report and original correction receipt remain dated history. Current N27 verification uses the command above without successor flags; later N30/N32 integration uses its new committed receipt with the flags. Three Node groups verify the frozen references and reject three independent corruption cases. An additional actual-workspace control first passes the default command, then injects corrupted current support UI bytes and requires the exact current-runtime hash failure; `SUPPORT-TEMPORAL-CURRENT-CONTROL.json` preserves that separate result. No UI, server format, journal, financial or authority behavior changes in this follow-up. Independent closure pending.
