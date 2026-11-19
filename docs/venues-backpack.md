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
