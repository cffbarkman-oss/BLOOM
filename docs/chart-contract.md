# The chart data contract

Three surfaces will render Bark's charts: the terminal, the token page, and the embeddable widget.
If each invents its own bar-building logic they will disagree about what a minute is, and the
disagreement will surface as a support ticket about a "wrong candle". packages/chart is the single
contract they all read.

---

## Candles are built from trades, never from a price feed

~~~ts
buildCandles(trades: Trade[], interval: Interval): Candle[]
~~~

A price feed has no volume, and a chart without volume is decoration. Deriving OHLC from trades
means every bar can be audited back to the swaps that produced it.

Two consequences worth stating explicitly, because both were wrong in my first draft of the tests:

1. **Buckets with no trades produce no candle.** No synthetic empty bars - an empty bar draws
   liquidity that did not exist, which is the chart equivalent of inventing volume.
2. **Trades may arrive unsorted.** The builder buckets and sorts; callers do not need to.

The builder refuses non-positive prices and negative timestamps rather than charting them.

---

## Merging is for complementary sources, not conflicting feeds

mergeCandles() sums volume per bucket and reconciles prices by taking the extremes. That is correct
when combining an archive source for early history with a live source for the present, and it is
**not** a reconciliation algorithm: if two sources genuinely disagree about trade ordering, the
merge cannot recover the truth and should not be trusted to.

---

## Markers are derived from the launch config

~~~ts
feeChangeMarkers(startTime, schedule, periodSeconds)
reserveMarkers(reserved)
~~~

A chart that shows only price hides the events that explain it. Bark already knows four:

| Marker | Source | Why it matters |
| --- | --- | --- |
| launch | config start time | the only honest "zero" for a token chart |
| fee-change | the decaying fee schedule | shows when sniping stopped being cheap |
| reserve-release | staged unlock rounds | shows supply arriving before it does |
| graduation | curve completion | the moment the venue changed |

Because they are computed from the same configuration the launch was created with, **a marker
cannot disagree with the contract**. That is the difference between a chart annotation and a claim.

---

## Validation before rendering

assertCandles() throws on unordered series, a high below its low, or an open/close outside the
range. A renderer that receives a broken series draws nonsense confidently, so the check happens at
the boundary rather than in a screenshot.

---

## What this does not do

- **Indicators.** No moving averages, RSI or anything else. Those are presentation choices and
  belong to whoever is rendering; putting them in the data contract would freeze one opinion into
  every surface.
- **Real-time subscription.** The contract is a function of trades; streaming those trades is the
  indexer's job.
- **Cross-venue aggregation.** One token on two venues is two series until a canonical price is
  defined, and that decision belongs with the execution layer's settlement work, not here.

---

## Tests

Nine tests cover bucket alignment, OHLC and volume correctness, unsorted input, refusal of
non-positive prices, the absence of synthetic bars, merge volume summing, series validation, marker
generation from fee schedules and reserve rounds, and window filtering.
