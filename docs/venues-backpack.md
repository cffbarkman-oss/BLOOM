# Backpack Exchange, as a public market-data source

Found in round 146 by a certificate sweep (F70), tested in round 147. It is the first usable
capability discovered behind a target that had been labelled shallow.

---

## What the endpoint does

~~~text
GET https://api.backpack.exchange/api/v1/markets
→ 192 markets, 297 ms, no credential
→ 88 SPOT, 104 PERP, 0 entries rejected
~~~

Fields that survive a parse: `symbol`, `baseSymbol`, `quoteSymbol`, `marketType`,
`fundingInterval`, `fundingRateLowerBound`/`UpperBound`, `imfFunction`, and `filters.price`.

Evidence: `docs/evidence/backpack-markets-2026-11-19.json`.

---

## The adapter

`packages/venues/src/backpack.ts`

| Export | Behaviour |
| --- | --- |
| `parseBackpackMarkets(payload)` | returns `{ markets, skipped }` - unusable entries are counted, never invented |
| `BackpackVenue.markets()` | one GET, same parse |
| `BackpackVenue.snapshot()` | **throws by design** |

Five tests, all offline against a trimmed copy of the live payload: a spot market reports
`fundingInterval: null`, a perpetual keeps its funding bounds, malformed entries are counted,
a non-array payload is refused, and the venue calls the documented path without a credential.

---

## Two deliberate omissions

1. **It does not implement `VenueAdapter`.** That interface needs `search` and `getToken`
   by mint; this API knows symbols, not mints. Implementing them would have meant inventing a
   mapping, which is exactly the kind of fabrication the rest of the package refuses.
2. **`snapshot()` throws.** A Backpack price is a **venue price on Backpack's own ledger**, not
   a Solana AMM price. Mixing the two without labelling them is how a PnL number becomes fiction.

---

## What it is for

- **Market breadth:** 192 instruments across spot and perpetuals, including funding bounds that
  no Solana DEX has.
- **Cross-venue sanity:** a second opinion on a price Bark already indexes from chain, in the
  same spirit as the Pyth reference check (#24).
- **Not trading.** The trading surface would need authentication, signing and a separate
  settlement model; nothing here pretends otherwise.

---

## The basis: a comparison that needs no chain price

Spot and perpetual are the same venue's own marks, so comparing them is **a funding signal, not an
arbitrage**. That is why the field is called `direction: premium | discount` and not "opportunity".

~~~text
$ node -e "new BackpackVenue().basis('SOL','USDC').then(console.log)"
spot 75.12  perp 75.13  basis +1.3 bps  premium   (170 ms, two public GETs)
~~~

Evidence: `docs/evidence/backpack-basis-2026-11-19.json`.

| Export | Behaviour |
| --- | --- |
| `parseBackpackTicker(payload)` | keeps `lastPrice` as a **string**; refuses a missing or zero price |
| `BackpackVenue.ticker(symbol)` | one GET, same parse |
| `perpBasis(spotSymbol, spot, perpSymbol, perp)` | `(perp - spot) / spot` in bps, sign as direction |
| `BackpackVenue.basis(base, quote)` | both tickers in parallel, then the calculation |

Five more offline tests. The one that matters: **a zero leg yields `reason: "one leg has no usable
price"` and a zero basis — not a fabricated number.** A ratio against zero is not infinity, it is a
bug, and the type says so.

### What it is not

It is not a chain price and it is not a cross-venue spread. Comparing a Backpack perp to a pump.fun
curve would need a mint-to-symbol map that does not exist, and inventing one is how a comparison
becomes a coincidence.


---

## Seeing it: `bark-recon basis SOL/USDC`

~~~text
backpack SOL_USDC / SOL_USDC_PERP

  spot       75.09
  perpetual  75.07
  basis      -2.7 bps  (discount)

  source     Backpack Exchange public ticker, 2026-11-19T13:55:59.620Z
  reading    both legs are one venue's marks: a funding signal, not an arbitrage
~~~

The command accepts `SOL/USDC`, `sol-usdc` or `SOL_USDC`, needs no RPC, and runs before any
endpoint is chosen. A malformed pair exits 2 with the shape it expected:

~~~text
$ bark-recon basis SOLUSDC
a pair looks like SOL/USDC, got: SOLUSDC
~~~

**Why the two trailing lines exist.** A number without its source is a rumour with more digits, and a
basis without the word "funding" invites someone to read it as free money. The renderer prints both
every time, including the timestamp, so a stale screenshot cannot pass for a live quote.

