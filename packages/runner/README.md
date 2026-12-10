# @bark/runner

## Purpose

Connect batch indexing, the file event journal, scheduling and token-page read models in one process. See [runner.md](../../docs/runner.md).

## Public API

The package root resolves to the [public source index](src/index.ts). Representative exports: `FileEventStore`, `runOnce`, `startScheduler`, `pageFromStore` and status/gap types.

## Stability

Private 0.1.0 workspace; Reference single-process storage only; do not infer distributed durability or launch readiness. The legacy market adapter is kept at F17 pending frontier review (AUD-016, retained commit `571d010`). Code and tests do not establish independent review or production readiness.

## Frontier markers

No literal markers registered for this package at this handoff; that does not imply frontier clearance. Consult the [checked registry](../../docs/frontier-todos.md) for exact source/test sites and the [design index](../../docs/frontier/README.md) for unresolved qualifications.

## Tests

From the repository root, with the locked dev tools installed:

```sh
npm run build && node --test packages/runner/dist/test/*.test.js
```

Offline reference/synthetic tests, including any registered TODOs; no network or real keys required.
