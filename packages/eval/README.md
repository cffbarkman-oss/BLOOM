# @bark/eval

## Purpose

Evaluate recorded detector outputs using temporal splits, activity-matched placebos, labelled datasets, calibration and held-out reporting.

## Public API

The [package manifest](package.json) identifies the [public source entry](src/index.ts).
`temporalSplit`, `assertNoLeakage`, `activityMatchedPlacebo`, `confusionMatrix`, `auditDataset`, `createHoldoutSplits` and `buildHoldoutResults` cover evaluation and record-processing contracts.
`precisionAtK`, `recallAtK`, `averagePrecision` and `rankingMetrics` score ranked alerts; tied scores give the expected value with worst and best tie orders, never one silently chosen order.
`reliabilityBins`, `expectedCalibrationError` and `calibrationSummary` report every calibration bin (empty bins as `null`, not zero), ECE, MCE and the base-rate Brier reference; an invalid label or score is refused, not dropped.
`bootstrapInterval` gives a seeded, deterministic percentile interval for any metric; too few rows is the refusal `insufficient-samples`, not a narrow interval. Its helpers `mulberry32Uint32`, `uniformBelow` and `percentileSorted` and the constants `DEFAULT_MIN_SAMPLES`, `DEFAULT_CONFIDENCE` and `MAX_RESAMPLES` are exported with it.

## Stability

Research tools only; labels, coverage, dataset joins and evaluation limitations matter. Synthetic or partial metrics do not establish live predictive validity, financial suitability or production readiness. The F16 boundary in dataset handling remains open.

Code written and tests passing are distinct from independent review and
production readiness.

## Frontier markers

Package-specific registered frontier item IDs: F16.
See the [Frontier TODO registry](../../docs/frontier-todos.md) for the exact source, test and fixture
sites and blocker questions, and the [frontier design index](../../docs/frontier/README.md) for acceptance limits.

## Tests

Offline splits, confusion metrics, calibration, held-out protocol, label audits, dataset joins and mocked provider tests.

From the repository root, with the locked development dependencies installed:

```sh
npm run build
node --test packages/eval/dist/test/*.test.js
```

## Further reading

- [evaluation](../../docs/evaluation.md)
- [labelling](../../docs/labelling.md)
- [state of the project](../../docs/state-of-the-project.md)
