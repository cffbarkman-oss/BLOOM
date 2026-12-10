# @bark/telemetry

## Purpose

Measure order timing and track redacted logs, bounded operational metrics and privacy-preserving product events. See [observability.md](../../docs/observability.md).

## Public API

The package root resolves to the [public source index](src/index.ts). Representative exports: `createLogger`, `withRequestId`, `createObservabilityMetrics`, `ProductAnalyticsPipeline`, `countProductAnalyticsMetrics` and sink interfaces.

## Stability

Private 0.1.0 workspace; Local/in-process operational evidence and synthetic product analytics only; export, legal basis, retention and production SLOs remain unqualified. Code and tests do not establish independent review or production readiness.

## Frontier markers

Registered items: F14. Consult the [checked registry](../../docs/frontier-todos.md) for exact source/test sites and the [design index](../../docs/frontier/README.md) for unresolved qualifications.

## Tests

From the repository root, with the locked dev tools installed:

```sh
npm run build && node --test packages/telemetry/dist/test/*.test.js
```

Offline reference/synthetic tests, including any registered TODOs; no network or real keys required.
