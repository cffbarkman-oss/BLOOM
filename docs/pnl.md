# Profit and loss

The map's rule (F17) is that PnL comes from **balance deltas**, never from a provider's number. A
provider computes against its own fee assumptions; the moment fees change, its number is wrong in a
way nobody can audit. This module takes the fills Bark indexed and computes the rest.

Existing indexed-read method: **FIFO, integer arithmetic in quote units.** Floats are avoided on purpose - a PnL that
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

## Why FIFO for the existing indexed-read path

Average cost is simpler and, for a position that is never partially sold, identical. FIFO is chosen
because it makes each realized trade attributable to a specific lot, which is what a user needs when
they ask "which of these buys made money" - and because the pro-rata cost release for a partial lot
is exact when the remainder takes the leftover rather than a floored share.

## Paper-account reporting-only analytics

These additional exports support synthetic paper-account reporting. Their results
carry `purpose: "reporting-only"`; they are not settlement, claim, quote, fee,
reconciliation, tax or live account PnL authority. The existing FIFO APIs and
their callers are unchanged.

- `weightedAverageCost(fills)` tracks moving weighted-average cost. A buy
  adds quantity and paid quote amount; a matched sell releases the exact
  proportional share of the pre-sale cost. Remaining basis, average cost per
  base unit, released basis and realized PnL are reduced bigint ratios
  (positive denominator); average cost is null for a flat position.
  For instance, buying 2 units for 3 quote units and 1 unit for 2 quote units
  gives average cost 5/3. Selling 1 for 4 leaves basis 10/3 and realizes
  profit 7/3. No rounding occurs inside the model.
- `roundTrips(fills)` matches each sell to earlier buy lots in FIFO order.
  Each matched buy/sell slice is one round trip; a sale across two buys is
  two matches, not two independent flat-to-flat position cycles. Cost and
  proceeds for a partial match are rational shares of the corresponding
  fills. Unmatched buy quantities and their cost remain in open lots.
- Both require explicit `ReportingFill` quote identity, precision and
  chronology. They group by wallet, base mint and exact quote denomination,
  never sum across currencies and never assume SOL when quote identity
  is missing. A known mint with unresolved precision is comparable only
  to the same mint with equally unresolved precision; conflicting metadata
  is not silently combined. The explicit sequence establishes paper append
  order even if timestamps tie. The source array need not already be
  sorted. Missing denomination or oversold/incomplete history yields
  unavailable rather than an invented cost or partial report.
- `roundReportingRatio(ratio, mode)` is an explicit display-only conversion
  to integer units, with floor, ceil, toward-zero and half-even modes.
  Do not round individual contributions before summing.
- `xirr(cashflows, guess?)` returns an annualized, numeric money-weighted
  return over signed investor cashflows: cash invested is negative,
  cash received is positive. Inputs are bigint amounts in one consistent
  quote denomination, with Unix millisecond timestamps. It uses actual
  elapsed time on a 365-day year and nets equal timestamps exactly before
  the numerical solve. The solver searches finite rates strictly above
  -100% in log-rate space, using scaled floating-point terms, up to 160
  safeguarded Newton/bisection iterations and a narrow sign-changing
  bracket. A small absolute NPV alone is not a convergence criterion.
  It certifies uniqueness for single-sign-transition histories and
  certain interleaved histories (via exact cumulative prefix/suffix
  sums). Other patterns may have multiple roots; without a uniqueness
  certificate the result is unavailable regardless of guess. Missing
  signs after netting, invalid inputs, ambiguity, precision limits and
  nonconvergence are explicit unavailable results. A finite result is
  a reporting estimate, not a promised yield.

The [paper performance adapter](paper.md#performance-reporting) carries the
simulated-results disclosure for these estimates. Live account PnL
presentation remains subject to F12/F5; the legacy denomination issues in
[prompt 21](denomination.md) are not resolved by this separate paper
contract. Tests pin exact rational conservation and FIFO match order with
synthetic inputs; an import-boundary test keeps ledger, quote and execution
implementations from importing either reporting package.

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

