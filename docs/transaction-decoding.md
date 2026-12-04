# Transaction decoding

The pipeline's last synthetic joint. Every layer below it operated on objects a test built by hand;
`decodePumpfunTransaction` reads what an RPC actually returns.

~~~ts
decodePumpfunTransaction(tx)          -> IndexableTrade[]
decodePumpfunTransactionDetailed(tx)  -> { trades, unreadable, unattributed, unpriceable, reverted, reason, ... }
~~~

---

## Two facts learned from a real transaction

**A reverted transaction carries logs too.** An event emitted by a failed instruction never happened.
Indexing it would invent a trade nobody made, so `err` short-circuits to an empty result - and
`reverted: true` lets a caller tell a revert from an empty batch.

**A log line can be truncated.** The captured mainnet sell's `Program data:` line is 108 base64
characters - 81 bytes - where a trade event needs over 150 (F67). Decoding it throws a buffer
underflow. Bark decodes **per line**, counts the failure as `unreadable`, and keeps going: a complete
line in the same transaction still decodes if its invocation context is established.

**A matching layout is not program attribution.** The log decoders track the active invocation
frame (including nested CPI), not merely any mention of the program. Data without a matching
active program is counted as `unattributed` and is not decoded as a trade or marker. This is
attribution within the supplied trace, not proof of RPC or transaction authenticity. Bare
payload captures remain suitable for raw byte-decoder tests; synthetic invocation context in
tests is not observed chain provenance. The protected live launch watcher remains a separate
[F16 review item](handoff/wave3-46-decoder-ws-transport-lows.md).

---

## Why the diagnostics are mandatory, not nice

"No trades" has several causes, and they need different fixes:

| Cause | Field |
| --- | --- |
| the transaction reverted | `reverted` |
| the node truncated the log | `unreadable` |
| program context missing or different | `unattributed` |
| the event moved nothing | `unpriceable` |
| the transaction has no pump.fun event | `reason: "no-trade-event"` or `"no-program-data"` |
| RPC metadata is unavailable | `reason: "missing-metadata"` |

A decoder that returns only an array collapses those outcomes into "nothing happened here", which is how a
truncation bug survives for months.

---

## What it does not do

- **No instruction parsing.** If logs are truncated, the durable source is the instruction data or the
  account state; this decodes events only.
- **No ordering guarantee across transactions.** Within one transaction, log order is preserved.
- **No other programs.** PumpSwap has its own decoder path; this is pump.fun's.

---

## Tests

Tests cover a truncated capture counted rather than thrown, fixture event decoding within
synthetic invocation context, revert short-circuiting, missing meta and logs, malformed and
short payloads, preservation of complete attributed events beside truncated ones, multiple
events in a transaction, and ordinary interleaved CPI invocation contexts.
