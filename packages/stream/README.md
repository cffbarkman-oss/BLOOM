# @bark/stream

## Purpose

Represent event identity, ordering, validation, replay merges and bounded backfill planning. See [event-contract.md](../../docs/event-contract.md).

## Public API

The package root resolves to the [public source index](src/index.ts). Representative exports: `EventEnvelope`, `validateEvent`, `canonicalEventId`, `mergeReplayOccurrence`, `planBackfill` and `runBackfill`.

## Stability

Private 0.1.0 workspace; Contract/reference layer; duplicate handling and a checkpoint cannot prove complete source history or authoritative financial finality. Code and tests do not establish independent review or production readiness.

## Frontier markers

No literal markers registered for this package at this handoff; that does not imply frontier clearance. Consult the [checked registry](../../docs/frontier-todos.md) for exact source/test sites and the [design index](../../docs/frontier/README.md) for unresolved qualifications.

## Tests

From the repository root, with the locked dev tools installed:

```sh
npm run build && node --test packages/stream/dist/test/*.test.js
```

Offline reference/synthetic tests, including any registered TODOs; no network or real keys required.
