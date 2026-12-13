# @bark/indexer

## Purpose

Translate caller-supplied RPC transaction observations into stream events using an injected decoder.

## Public API

The [package manifest](package.json) identifies the [public source entry](src/index.ts).
`RpcTransaction`, `TradeDecoder`, `DecodeOutcome`, `IndexerOptions`, `IndexResult` and `indexTransactions` describe the input and result contract.

## Stability

Single-process reference transformation, not a complete observation source or finalized settlement proof. Confirmed and finalized tracks, unknown coverage and decode failures are distinct; host source wiring is separate from this package.

`stats.extendedUnknown` counts unknown-layout events and accounts per venue on every network. On the mainnet read path (only an explicit `network: "mainnet"`; an unstated or unknown network is never mainnet and is only counted and flagged) one pauses the venue: none of its trades is indexed, and `venue` reports "unavailable: venue program changed" (owner pick A8; see [layout drift](../../docs/pumpfun-layouts.md)).

Code written and tests passing are distinct from independent review and
production readiness.

## Frontier markers

No package-specific markers are recorded in the [Frontier TODO registry](../../docs/frontier-todos.md).
This is not frontier closure or release approval; see the [frontier design index](../../docs/frontier/README.md)
for upstream and related review obligations.

## Tests

Offline decoding, ordering and index result tests with synthetic transactions.

From the repository root, with the locked development dependencies installed:

```sh
npm run build
node --test packages/indexer/dist/test/*.test.js
```

## Further reading

- [indexer](../../docs/indexer.md)
- [indexer invariants](../../docs/indexer-invariants.md)
- [live indexing](../../docs/live-indexing.md)
- [event contract](../../docs/event-contract.md)
