# Transaction decoding

The pipeline's last synthetic joint. Every layer below it operated on objects a test built by hand;
`decodePumpfunTransaction` reads what an RPC actually returns.

~~~ts
decodePumpfunTransaction(tx)          -> IndexableTrade[]
decodePumpfunTransactionDetailed(tx)  -> { trades, unreadable, unpriceable, reverted }
~~~

---

## Two facts learned from a real transaction

**A reverted transaction carries logs too.** An event emitted by a failed instruction never happened.
Indexing it would invent a trade nobody made, so `err` short-circuits to an empty result - and
`reverted: true` lets a caller tell a revert from an empty batch.

**A log line can be truncated.** The captured mainnet sell's `Program data:` line is 108 base64
characters - 81 bytes - where a trade event needs over 150 (F67). Decoding it throws a buffer
underflow. Bark decodes **per line**, counts the failure as `unreadable`, and keeps going: a complete
line in the same transaction still decodes.

---

## Why the diagnostics are mandatory, not nice

"No trades" has four causes, and they need different fixes:

| Cause | Field |
| --- | --- |
| the transaction reverted | `reverted` |
| the node truncated the log | `unreadable` |
| the event moved nothing | `unpriceable` |
| the transaction has no pump.fun event | all zero |

A decoder that returns only an array collapses all four into "nothing happened here", which is how a
truncation bug survives for months.

---

## What it does not do

- **No instruction parsing.** If logs are truncated, the durable source is the instruction data or the
  account state; this decodes events only.
- **No ordering guarantee across transactions.** Within one transaction, log order is preserved.
- **No other programs.** PumpSwap has its own decoder path; this is pump.fun's.

---

## Tests

Seven: a truncated capture counted rather than thrown, a fixture event encoded into a log line
decoding, a revert short-circuiting, missing meta and logs, malformed and short payloads, a truncated
line not discarding a complete one beside it, and several events in one transaction.
