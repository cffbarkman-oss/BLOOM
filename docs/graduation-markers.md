# Graduation markers

A token that graduates from a bonding curve into PumpSwap emits a **create-pool event**, and unlike
the swap event it carries **both mints**. That makes the boundary derivable rather than inferred: the
chart can say *"this is the minute the venue changed"* instead of leaving a discontinuity for a user
to guess at.

~~~ts
decodePumpswapMarkers(tx, { quoteMints? }) ->
  { markers: [{ time, kind: "graduation", label, mint, pool, initialLiquidity }], reverted, unreadable, unattributed }
~~~

---

## Decisions

1. **The mint is chosen by excluding the quote asset.** SOL and USDC are known quote mints; the other
   side is the token. If neither is recognised, base is preferred and the choice is documented rather
   than silent.
2. **The marker is structural, not a chart dependency.** It matches `@bark/chart`'s `Marker` shape
   without importing it, so describing a point in time does not pull a renderer into a decoder.
3. **A reverted transaction yields no marker.** Same rule as trades: logs from a failed instruction
   never happened, and a graduation that did not happen is worse than a missing one.
4. **A marker requires PumpSwap invocation context.** Unattributed data is counted, not decoded
   as a graduation marker. A matching payload alone does not establish program provenance.

---

## Why it is not inferred from price

A marker placed where the price jumps would be a guess: prices move for many reasons, and only the
create-pool event proves the venue changed. That distinction is the whole finding - a chart that
marks graduations by heuristics is drawing a story, not history.

---

## The seam it completes

| Piece | Where it is proven |
| --- | --- |
| the boundary is decodable from a real capture | `pumpswap/test/markers.test.ts` |
| the marker travels with a continuous series | `integration/test/migration.test.ts` |

The integration scenario indexes a curve trade and an AMM trade for one mint and asserts two candles
across the change plus one graduation marker at the AMM trade's minute.

---

## What it does not do

- **No rendering.** The SVG renderer draws candles, not markers; a marker layer is next.
- **No markers endpoint.** `/tokens/:mint/markers` is still registered and unimplemented.
- **No graduation for other venues.** Raydium and Meteora have their own create events; this is
  PumpSwap's.

---

## Tests

Five marker tests - a captured create-pool event, quote-side selection, revert, empty logs, truncation
- plus one integration assertion that the marker travels with the series.
