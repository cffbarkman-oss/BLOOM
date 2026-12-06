# @bark/frontier-curve

## Purpose

Replays synthetic final-fill, migration and refusal vectors for the two candidate paths. All amounts use bigint base units. The model covers one fee-free DBC segment and a fee-free virtual constant product for LaunchLab.

## Public API

The root exposes the ProviderFillAdapter and F1 EngineAdapter types. The F1 test engine supports both reserve policies and exposes a per-state finishing projection. Enabling F01 or F02 or loading a non-test profile requires Q01. Offline test composition uses internal modules and named assumptions.

The internal test engine quotes both reserve policies in bigint base units. A preview retains the original side, mode and requested amount. For exact-in partial fills, `amountIn` is the consumed input and `unusedInput` is the unconsumed balance. A zero-output preview has `dust: true`. All quotes are provisional.

`reserveStage` is the exact constant-product output at the consumed buy principal or sell token input. `rawFloor` floors that stage before inventory caps, exact-output limits or sell fees. `exactAmountOut` retains the separate fee-unrounded entitlement witness. For buys, `incrementalPrincipalExcess` subtracts the continuous cost of the delivered tokens from the consumed principal. For sells it is null.

In Sol's capped integer example the stage is 25/2, the raw floor is 12 and the delivered amount is 10. The incremental excess is 2/3 quote unit. The cumulative terminal backing exceeds the target by 1. Both are disclosures under the test profile. Surplus disposition and production policy await Q01 and Q03.

## Stability

Research fixtures only. Each path reports its own synthetic verdict. The recorded lane requires pinned deployment, coherent state and instruction evidence, independent predictions and review. S80 wrappers contain only a subset.

## Frontier markers

G7 is open. The per-trade report compares both F1 reserve policies with the fixture’s venue adapter. It preserves the continuous reference at the consumed debit and reports policy-specific rounding residuals. [Worked F2 comparison](../../frontier/F1-POLICY-COMPARISON.md#f2-per-trade-parity) Q01/O3 and G2 remain open.

## Tests

After the workspace build, run `node --test packages/frontier-curve/dist/test/*.test.js`. Run `node scripts/frontier/f2-parity.synthetic.mjs` to print the full per-trade JSON and recorded deficits. To regenerate the SDK vectors, put the two A08 pinned tarballs and bn.js-5.2.2.tgz in one directory and run `node scripts/frontier/sdk-quotes.synthetic.mjs DIRECTORY`. The generator verifies the archives and runs selected MIT arithmetic declarations in isolation. Workspace tests replay the committed results offline.

Run `node scripts/frontier/f15-calibration.synthetic.mjs` to fit the synthetic A10b training windows and measure held-out error by route and direction. Both report commands accept `--corpus-root DEVNET_DIRECTORY` for offline replay of four manifest-bound S80 program directories. The recorded output contains one reconstruction disposition per member and a separate F15 coverage table. The in-tree empty-corpus fallback decodes two recorded A09b trades. [Recorded coverage and evidence limits](../../recorded-corpus.md#a33-f2-parity-and-f15-calibration-coverage) The public paper model remains `reference-naive`.

Use `BARK_LONG_PROPERTIES=1 node --test packages/frontier-curve/dist/test/*.test.js` for the 12,000-case F1 run per policy (2,000 per seed). The [F1 comparison](../../frontier/F1-POLICY-COMPARISON.md) records the synthetic A02 endpoints and per-trade gaps.

In both default F2 cohorts, the ten-base exact-output fixture costs 11 quote units with the venue adapter and 3 under either F1 policy. The signed ceiling residuals are +51/101 and +1/2 quote unit. Recorded discovery reports a count only when every expected program directory has a verified manifest. Partial or absent inventories leave that count null. Native F2 admission remains empty.

F15's test-only calibration separates buy receipts in synthetic base units from sell receipts in synthetic quote units. Each cohort checks the output asset and its zero-decimal fixture precision before fitting. Coverage and error statistics describe only the generated samples. Empirical calibration needs independently matched historical quotes, state and outcomes.
