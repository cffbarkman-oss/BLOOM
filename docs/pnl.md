# Profit and loss

The map's rule (F17) is that PnL comes from **balance deltas**, never from a provider's number. A
provider computes against its own fee assumptions; the moment fees change, its number is wrong in a
way nobody can audit. This module takes the fills Bark indexed and computes the rest.

Method: **FIFO, integer arithmetic in quote units.** Floats are avoided on purpose - a PnL that
drifts by rounding is indistinguishable from a PnL that drifts because of a bug.

---

## What it computes

~~~ts
computePosition(fills, wallet, mint) -> { baseHeld, costBasis, realizedPnl, averageCost, oversold }
portfolio(fills, wallet, prices)     -> { positions, realizedPnl, unrealizedPnl, unvalued }
~~~

Three behaviours worth stating:

1. **Fills are sorted by time, then id.** An export that changes between runs is worse than a wrong
   one, because it looks like market movement.
2. **A sell larger than the recorded holdings sets oversold rather than inventing a cost basis.**
   Incomplete history is the normal case for a new indexer, and the honest output is a flag.
3. **A mint with no price is reported as unvalued, not valued at zero.** A portfolio that silently
   prices an asset at nothing will happily report a total loss.

---

## Why FIFO and not average cost

Average cost is simpler and, for a position that is never partially sold, identical. FIFO is chosen
because it makes each realized trade attributable to a specific lot, which is what a user needs when
they ask "which of these buys made money" - and because the pro-rata cost release for a partial lot
is exact when the remainder takes the leftover rather than a floored share.

---

## What it does not do

- **No fee attribution.** Fees are already inside quoteSize for a buy and outside it for a sell; how
  a venue reports them is the decoder's problem, and double-counting here would be silent.
- **No transfers.** A wallet that received tokens without a trade has no fills, so its position is
  incomplete by construction. The oversold flag catches the common case; a full solution needs
  transfer events, which the event contract supports but the indexer does not yet emit.
- **No tax lots or jurisdiction rules.** Out of scope deliberately.

---

## Tests

Ten tests cover a single buy, a full sell, a losing sell, a partial sell across two lots, oversell
flagging, ordering by time rather than array position, wallet and mint filtering, refusal of
impossible fills, rational valuation, and portfolio aggregation with an unvalued mint.

---

## Where the fills come from

fillsFromEvents() bridges the event contract into this module. It reads trades, requires a trader
and a side, and **counts what it cannot use** rather than dropping it:

~~~ts
{ fills, missingTrader, missingSide, malformed }
~~~

That counter is the coverage metric. A decoder that cannot say who traded is a real gap, and every
skipped trade is a position that will look complete and be wrong - which is the one failure mode in
PnL that costs money rather than trust.

The tests cover the whole path: index a trade event, extract the fill, compute the position, and
assert the realized profit.

