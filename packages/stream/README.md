# @bark/stream

## Purpose

Represent event identity, ordering, validation, replay merges and bounded backfill planning. See [event-contract.md](../../docs/event-contract.md).

## Public API

The package root resolves to the [public source index](src/index.ts). Representative exports: `EventEnvelope`, `validateEvent`, `canonicalEventId`, `mergeReplayOccurrence`, `planBackfill` and `runBackfill`.

The entry also exports three live-stream modules:

- `createGapDetector` (per-source slot and sequence gap detection while a feed runs; a skipped slot, a skipped sequence number or a reconnect becomes a typed `StreamGap` with its `SlotRange`, and open gaps feed `planBackfill` and `runBackfill` unchanged). A gap is a request to check, not proof of lost data; only a completed backfill closes it, never a late or reordered event.
- `applyRollback` (fork rollback for events observed at `processed` or `confirmed`, typed by `StreamCommitment`; non-finalized events above the rollback slot are removed, finalized events are never removed, and a finalized event above the slot is kept and reported as a contradiction).
- `stepCommitment`, `expireCommitment` and `applyCommitmentNotice` (per-signature promotion `processed` -> `confirmed` -> `finalized`; demotions are refused, finalized is terminal, and `dropped` means "not finalized within the bound", never "did not execute").

None of them reads the network or signs: each is a pure function or state machine over the observations and notices the host supplies.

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
