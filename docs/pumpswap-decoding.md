# PumpSwap transaction decoding, and continuity across a migration

PumpSwap's event carries a **pool and a user, but not a mint** - the pool account is the only link,
and only the caller knows which mint a pool holds. So the decoder takes a pool resolver rather than
inventing one: guessing a mint attaches a trade to the wrong token, an error that reads as a price
crash.

~~~ts
decodePumpswapTransaction(tx, { mintForPool }) ->
  { trades, reverted, unreadable, unattributed, unpriceable, unknownPools, ... }
~~~

Same rules as pump.fun: a reverted transaction's logs never happened, and a log line can be
truncated, so decoding is per line and failures are counted. Only logs inside the active
PumpSwap invocation frame are decoded; others count as `unattributed`. The context establishes
attribution within the provided trace, not independent verification of chain provenance.

---

## The continuity claim, tested

The map's stated differentiator is that a token changes venue at graduation and most tools lose it
there. That is now executable rather than asserted:

~~~text
curve trade (pumpfun)  ─┐
                        ├→ one store → one candle series → 2 candles, time increasing
AMM trade (pumpswap)   ─┘
~~~

The integration test indexes a curve buy and an AMM buy for the same mint and asserts:

| Assertion | Meaning |
| --- | --- |
| 2 events stored | both venues' trades survive indexing |
| sources are pumpfun and pumpswap | the venue is recorded, not flattened |
| 2 candles | one per minute bucket across the change |
| open 2, close 3 | the series does not restart at graduation |
| continuous | the second candle is later, not a new history |

This is what "one history across two programs" means in code: not a merged UI, but a series that
never resets.

---

## What it does not do

- **No pool registry.** The resolver is supplied; a deployment needs a pool→mint table maintained
  from create-pool events (which the AMM decoder also exposes).
- **No migration linkage.** The series is continuous because the mint is the same; nothing yet marks
  the graduation boundary as an event on the chart.
- **No fee attribution per venue.** The candles show price, not which program's fees produced it.

---

## Tests

Decoder tests cover sell, buy, unknown pool, revert, truncation, missing metadata and missing
invocation context, with an integration test for continuity.

---

## Why the pool registry survives v1, and an instruction parser would not

The PumpSwap swap event names a **pool address**, never a mint. Bark resolves it through a caller
registry keyed on that address, which has a property worth stating: **an address is an address in every
transaction format.**

| Approach | legacy | v0 | v1 |
| --- | --- | --- | --- |
| event pool address + registry | works | works | works |
| account keys from the message | works | **needs lookup tables resolved** | works (inline) |
| instruction parser over account indices | works | **needs the table state** | works (inline) |

v0 is the awkward one, not v1: its account list is compressed through tables that may no longer
exist (F68). A registry keyed on resolved addresses sidesteps that entirely - which is why this
decoder reports the version and **keeps decoding regardless of it**.

The same is true of the pump.fun decoder: log events read the same in every envelope. What the
version field buys is not a behaviour change but an **operational fact** - a stream that turns out to
be mostly v1 tells an operator that the account-parsing path, if one is ever added, needs a v1 reader.

