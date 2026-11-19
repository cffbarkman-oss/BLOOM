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
| quote-stale | the quote is older than the configured age |
| blockhash-expired | block height passed the last valid height |
| slippage | quoted output is below the floor the user accepted |
| fee-above-limit | the fee exceeds the user's ceiling |
| size-above-limit | the size exceeds the user's ceiling |
| insufficient-balance | balance covers size but **not size plus fee** |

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
- **No retry policy.** `expired` means safe to rebuild, but rebuilding is the caller's decision.
- **No venue knowledge.** Slippage and fee limits are supplied, not inferred from a venue.

---

## Tests

Seven tests: a healthy order passing, a stale quote, an expired blockhash, four gates failing at once,
balance covering size but not size plus fee, a zero size, and the error carrying every rejection.
