# F17 keeper-facing review of 571d010

**Verdict: keep.** Retain the shared comparator for replay. For transactions with known positions, the previous sort could select an earlier trade simply because its decoder emitted more events. The change fixes that selection. Approval to use a replay price to trigger an order remains open under AUD-047 and G1b.

At `f9dd04d`, the comparator orders by slot, transaction position (unknown last), signature, numeric occurrence index and canonical ID. Distinct valid occurrences with the same slot and position therefore replay deterministically. Signature order cannot establish the chain order of transactions with missing or conflicting positions. Identical sort keys also cannot resolve conflicting payloads for one occurrence. [Comparator](../../packages/stream/src/events.ts) · [Audit fix review](2026-12-FIX-REVIEW.md)

An offline check passed two same-slot trades through `marketFromStore` and the resulting snapshot through `evaluate`. Both trades had block time 100. The synthetic price trigger was “above 2”, evaluated at 86,500. Each row was evaluated in both delivery orders.

| Position of z, occurrence 10, price 1.5 | Position of a, occurrence 0, price 2.2 | Selected price | Decision |
| --- | --- | --- | --- |
| 1 | 2 | 2.2 | fire |
| unknown | 2 | 1.5 | wait |

Before the commit, the same-slot occurrence sort selected 1.5 in both cases. The first row shows a justified change in the trigger input. The second shows how an unknown position can override a known position in a replay snapshot. Both returned snapshots contained only evaluation time and price. An order consumer cannot determine that the price was a day old. A trailing keeper can also persist the selected price as a high-water mark, affecting later ticks. These were model evaluations with no sender. [Adapter](../../packages/runner/src/market.ts) · [Keeper](../../packages/orders/src/keeper.ts)

The existing runner regression covers known transaction positions and agreement with the store. Qualification for order use still needs price observation time and slot, compatible quote units, established ordering and explicit freshness limits. Missing evidence must keep the order waiting and preserve its previous trailing state. Independent security and owner approval remain outstanding. [Market tests](../../packages/runner/test/market.test.ts) · [AUD-016 and AUD-047](2026-12-AUDIT.md)
