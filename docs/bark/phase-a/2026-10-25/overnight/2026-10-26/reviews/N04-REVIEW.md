# N04 independent review — bounded model accepted

26 October 2026. Reviewed final source **5553fc18bf6f5c55f55c19d83c89331abeb5ba9c**, exercised in disposable assembly **e68bd76422a595c6ec8838fdeb9bce9fdcad534d**. The orders subtree is identical. No implementation/evidence/cache files were changed in an owned worktree.

Two findings are closed by actual reproductions:

- **P2, shared parent exposure:** initial `5a0b6ce0d54395e4eb2727b5df56b817a48b966a` allowed two groups backed by one confirmed ten-unit parent to reserve twenty exit units when unrelated inventory masked the global holding limit. `32d8fdf060777cf783846e7bf5a69b609fc6bd95` aggregates filled and unresolved exposure across all groups sharing that parent. Independent checks cover simultaneous groups, sequential reuse after a completed exit, late fills across 6/4 allocations, unrelated existing inventory and distinct-parent separation.
- **P3, detached presentation:** `inspect` formerly returned nested aliases from a mutable JSON-restored valid book despite its detached-view contract. Final `5553fc1` clones the entire presentation. Mutating nested conditions, receipts, last tick and the order array now leaves the restored input and subsequent view unchanged.

Commands actually run:

```sh
node --test phase-a/launchpad/overnight/orders/orders.test.mjs
node docs/bark/phase-a/2026-10-25/overnight/2026-10-26/reviews/n04-independent.mjs /tmp/bark-n05-review.g8rfcc
```

All **29** source tests and **9** independent groups pass. The latter also verify unknown proceeds cannot fund a buy, cancellation/revocation retains exposure until reconciliation, cross-intent receipt collision rejects atomically, and each scaled incremental fill meets its limit rather than hiding behind a cumulative average. The original source suite includes 100 varied-quantity conservation sequences. Source contracts and four recorded source excerpts/hashes were inspected, including partial-cancel semantics, qualified observations, saved reference/supply basis and parent-limited exits.

Final `orders/index.mjs` SHA-256: `6b29441e2b266747868853c842f063d15119ffb2d385d4375f132060f060c34d`.

Independent script: [n04-independent.mjs](n04-independent.mjs), SHA-256 `4096f1bc8e4a3affd5077de92d858c4df707b6ebaf469dd3a2cfd44a917630fc`. Result: [N04-INDEPENDENT-CHECKS.json](N04-INDEPENDENT-CHECKS.json), SHA-256 `710fc9586dab2a8e960a9fac51ce11ebc38131ef0281afe1e207d0b30663f024`.

No remaining material finding in this bounded pure model. Acceptance covers manual, synthetic integer order/trigger/fill/exposure transitions only. It establishes no live price/market-cap source, real order submission, custody, fees, slippage, finality, durable storage by itself, production capacity, malicious-storage security, holder/settlement or full order-system qualification. No customer cap, paid priority or economic/permission change is selected. Inherited configuration was unchanged; effective model, effort and speed are not observable.
