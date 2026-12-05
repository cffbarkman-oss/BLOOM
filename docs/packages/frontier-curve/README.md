# @bark/frontier-curve

## Purpose

Replays synthetic final-fill, migration and refusal vectors for the two candidate paths. All amounts use bigint base units. The model covers one fee-free DBC segment and a fee-free virtual constant product for LaunchLab.

## Public API

The root exposes the ProviderFillAdapter and F1 EngineAdapter types. The F1 test engine supports both reserve policies and exposes a per-state finishing projection. Enabling F01 or F02 or loading a non-test profile requires Q01. Offline test composition uses internal modules and named assumptions.

## Stability

Research fixtures only. Each path reports its own synthetic verdict. The recorded lane requires pinned deployment, coherent state and instruction evidence, independent predictions and review. S80 wrappers contain only a subset.

## Frontier markers

G7 is open. The per-trade report compares both F1 reserve policies with the fixture’s venue adapter. It preserves the continuous reference at the consumed debit and reports policy-specific rounding residuals. [Worked F2 comparison](../../frontier/F1-POLICY-COMPARISON.md#f2-per-trade-parity) Q01/O3 and G2 remain open.

## Tests

After the workspace build, run `node --test packages/frontier-curve/dist/test/*.test.js`. Run `node scripts/frontier/f2-parity.synthetic.mjs` to print the full per-trade JSON and recorded deficits. To regenerate the SDK vectors, put the two A08 pinned tarballs and bn.js-5.2.2.tgz in one directory and run `node scripts/frontier/sdk-quotes.synthetic.mjs DIRECTORY`. The generator verifies the archives and runs selected MIT arithmetic declarations in isolation. Workspace tests replay the committed results offline.

Run `node scripts/frontier/f15-calibration.synthetic.mjs` to fit the synthetic A10b training windows and measure held-out error by route and direction. The command also checks S80 candidate manifests. The public paper model remains `reference-naive`.

Use `BARK_LONG_PROPERTIES=1 node --test packages/frontier-curve/dist/test/*.test.js` for the 10,000-case F1 run per policy. The [F1 comparison](../../frontier/F1-POLICY-COMPARISON.md) records the synthetic A02 endpoints and per-trade gaps.
