# Execution gates

A gate is the stage between a quote the user approved and a transaction the cluster may accept.
Bark's state machine already had `rejected` as a terminal state; what it lacked was a place to decide
that **before** signing, as data.

The framing is borrowed from the `landed` crate (F64): a gate rejection is *"the fail-closed path
working as designed, not an infrastructure fault"*. The same documentation warns that a pipeline
without gates *"submits everything it can sign"*.

---

## Seven gates

| Gate | Refuses when |
| --- | --- |
| amount-not-positive | the order size is zero |
| quote-stale | the quote exceeds the configured age or the clock evidence is invalid |
| blockhash-expired | block height passed the last valid height or either height is unavailable |
| slippage | quoted output is below the floor the user accepted |
| fee-above-limit | the fee exceeds the user's ceiling |
| size-above-limit | the size exceeds the user's ceiling |
| insufficient-balance | balance covers size but **not size plus fee** |

The caller supplies Unix seconds from a consistent clock and ledger heights from the same cluster and blockhash context. Each observation and the age limit must be a nonnegative safe integer. A clock earlier than quote receipt makes the age unknown. These local checks cannot authenticate a provider.

Each rejection names its gate, so a message can be specific rather than "invalid order".

---

## Two decisions

1. **Every failing gate is returned, not the first.** A user told about one problem, who fixes it and
   is then told about another, learns to distrust the check.
2. **Balance is checked against size plus fee.** That is the difference between a transaction that
   fails at simulation and one that fails at the cluster - and the second costs a signature fee to
   learn.

---

## What it does not do

- **No simulation.** A gate is arithmetic over what the caller knows; the honeypot classifier (item
  19) is the simulation path and needs a funded account.
- **Submitted orders stay under reconciliation.** Block height closes only an unsigned quote never handed to a wallet, as `expired`. A signed order past its height, a quote handed to a wallet with no answer by its height, a signed order a sender refused and an order whose chain status is missing are held as `unknown-pending-reconciliation` and never become replaceable; a missing status records "Outcome unknown. Don't retry.". A held order with a signature stays pollable, and a status below finalized leaves it open. Only a finalized landing or revert, or both absence proofs of owner pick B2, close it: the block height read at finality is past the order's height, so it cannot land, and finalized history over its validity window shows no matching debit or credit, so it did not execute. A new order then needs a fresh priced review of the remaining quantity and current cost, and fresh consent. Open: the proofs and the consent run only in the synthetic test profile (elsewhere owner decision N1 is required); the consent records a receipt and creates no order; a held wallet hand-off with no signature has no release path; a height or refusal hold records its own note, not "Outcome unknown. Don't retry.".
- **No venue knowledge.** Slippage and fee limits are supplied, not inferred from a venue.

---

## Tests

Seven tests: a healthy order passing, a stale quote, an expired blockhash, four gates failing at once,
balance covering size but not size plus fee, a zero size, and the error carrying every rejection.
