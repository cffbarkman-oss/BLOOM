# @bark/series

## Purpose

Parse time-stamped sampled metrics, summarize finite observations and show gaps in coverage. See [derived-metrics.md](../../docs/derived-metrics.md).

## Public API

The package root resolves to the [public source index](src/index.ts). Representative exports: `parseSeries`, `summarize`, `detectGaps`, `detectMetric` and `sampleFor`.

## Stability

Private 0.1.0 workspace; General measurement helper, not inference of missing observations; sample summaries are not a service SLO or financial truth. Code and tests do not establish independent review or production readiness.

## Frontier markers

No literal markers registered for this package at this handoff; that does not imply frontier clearance. Consult the [checked registry](../../docs/frontier-todos.md) for exact source/test sites and the [design index](../../docs/frontier/README.md) for unresolved qualifications.

## Tests

From the repository root, with the locked dev tools installed:

```sh
npm run build && node --test packages/series/dist/test/*.test.js
```

Offline reference/synthetic tests, including any registered TODOs; no network or real keys required.
