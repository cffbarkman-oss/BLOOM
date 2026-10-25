# Actual grid, React and chart synthetic slice

25 October 2026. This is a newly authored technical comparison harness, using the actual OpenTerminal-locked UI primitives. It is not a fork of either upstream application, an art direction or a production framework award.

## Reviewed dependency and source boundary

The coordinator acknowledged the exact package/version/license/script/dependency screen and independently verified all **267** quarantined member hashes before runtime execution. [GRID-PACKAGE-REVIEW.json](GRID-PACKAGE-REVIEW.json) records the 14 runtime packages plus two build packages, pinned to the original OpenTerminal lock integrities. Their combined tarballs are 6,601,588 bytes. All 14 runtime packages contain MIT license text. The esbuild wrapper carries MIT text; its matching platform-binary package has MIT metadata but no separate license text. Retain the companion license; no general production/distribution clearance is inferred.

The exact `esbuild@0.28.2` Linux x64 binary was invoked directly, starting with its version check. **No npm install, JS postinstall, upstream script or application startup ran.** Package lifecycle/build scripts are inspection data. `prepare-grid-package.py` explicitly retrieves/verifies archive bytes into a fresh directory; it does not execute them. The chosen build binary is the only additional build executable, and no global tool or dependency was installed.

The newly authored React fixture uses `react-grid-layout@1.5.4`, `react@19.3.0`, `react-dom@19.3.0`, actual Lightweight Charts `5.2.1` and Bark's existing shared synthetic kernel. The kernel source SHA-256 is recorded in [GRID-RUNTIME.json](GRID-RUNTIME.json), currently `4830b32d834780b4861470d1ff2ca9670b43521829ddd15c4ee27a4eca2b309a`, including the coordinator's reviewed canonical-UTC correction. This probe did not edit that source. No package bytes, native binaries or generated JS bundle are committed; they remain verified private local inputs and disposable build output.

## Observed runtime result

The generic three-panel slice passes these bounded checks:

- Actual React/grid render and actual chart with 30 synthetic OHLC points.
- Pointer resize through the library's handle, and Enter activation of an explicit keyboard alternative.
- Saved desktop layout restores after reload; mobile 390px focused layout has no horizontal overflow and DOM order follows visual panel order.
- Exact shared-kernel reservation, simulated receipt and duplicate replay retain one entry and `998999999` fixture base units. The one-base-unit test cost is labelled synthetic, not a selected product fee.
- Both synthetic profiles and all three modes remain separate; a MutationObserver saw no displayed account under mismatched profile/mode labels during the exercised switches. The fixture commits context identity, account and layout together.
- A denied local-storage write leaves no hidden reservation; a later receipt attempt is denied.
- All six evidence cards remain inspectable, attribution stays visible, and no uncaught page exception or external network request is observed.

The listener exposes only an allowlisted synthetic page, generated local JS/CSS and pinned chart bundle. CSP denies connections; page requests are intercepted. The ledger explicitly distinguishes loopback resources from the package CSS's embedded SVG image, which is data rather than external network traffic. Browser/profile/listener/build output are temporary and cleaned up. This is not a network/security audit of an upstream server or a proof about all browser-process background activity.

The report records one local build's duration, the emitted JS byte count and build-input count in the current report. These are descriptive artifact facts, **not framework or cold/warm performance comparisons**. Native/hardware, production authentication, durability and full financial accounting remain unqualified. The technical mobile screenshot is separate from the owner's existing six art previews, which remain unchanged.

## Rework and review status

Four early harness runs failed before the recorded passing candidate: two pointer attempts raced the library's CSS geometry transition, one Enter event omitted its normal text field, and one request assertion counted an embedded CSS SVG as external traffic. The final probe uses an explicit reduced-motion scenario, verifies the pointer target and dispatches a normal Enter event; its ledger labels embedded data accurately. No library patch, relaxed financial assertion or hidden external request was used to obtain a pass. A source self-review also strengthened context switching to commit the selected identity and its displayed fixture atomically.

`--write` intentionally froze the corrected evidence, followed by a separate passing `--verify` execution. Independent reviewer acceptance remains the coordinator's next gate; this file does not self-certify independent review.

## Reproduce

If package bytes are not already present, choose NEW directories and explicitly prepare them read-only (no installation):

```sh
python3 phase-a/evaluation/a02/prepare-grid-package.py --root /tmp/bark-grid-packages-new --download
python3 phase-a/evaluation/a02/prepare-chart-package.py --root /tmp/bark-chart-packages-new --download
node phase-a/evaluation/a02/grid-runtime.mjs /tmp/bark-grid-packages-new /tmp/bark-chart-packages-new phase-a/src/kernel.ts --verify
```

For existing verified directories use each preparation script's `--verify` option. The runtime command verifies every package file again before the build. `--verify` reruns all assertions and checks recorded source/package/bundle hashes without overwriting evidence; `--write` deliberately updates the report/screenshot after reviewing source drift. The direct build binary is copied into a fresh private build tree; only that copy receives executable permission, and supplied package files remain unchanged. No npm lifecycle hook is needed.

The subsequent [Blix display-only closure](BLIX-WORKFLOW-REVIEW.md) adds a newly authored pure receipt observation component using the same reviewed primitives; current runtime evidence includes its source hash and display-only assertions. No Blix module is executed. A full application startup, dependency award or transition beyond Phase A does not follow from this result. New spending remains $0; model/effort/Fast/token telemetry is not observable.

A coordinator cross-worktree rerun later found location-dependent esbuild output. The [reproducibility correction](BUILD-REPRODUCIBILITY.md) records the cause, hash-preserving private staging and three-root proof; current evidence is deliberately refreshed only after that proof passed. The bundle hash remains an enforced check.
