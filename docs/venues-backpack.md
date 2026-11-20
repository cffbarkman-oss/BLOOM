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


---

## The chain leg: `basis SOL/USDC --chain`

A venue ticker and an on-chain quote are **different objects**, so comparing them is a spread at one
size, not a price:

~~~text
venue vs chain SOL_USDC

  venue      75.19  (Backpack ticker)
  chain      75.08  (Jupiter route, 1 SOL in, slippage 50 bps)
  basis      +15.0 bps  (venue-premium)

  source     Backpack public ticker and Jupiter lite-api, 2026-11-19T13:57:57.518Z
  reading    a quote is size and route dependent: this is a spread at one size, not a price
~~~

The renderer prints the **size and slippage** because they are part of the claim: a 1 SOL quote and
a 100 SOL quote are different observations of the same market. `--chain` currently supports
SOL/USDC and says so for anything else rather than guessing a route.

---

## What this round found about Pyth

While building the chain leg, the Pyth adapter was tried first and Hermes returned **401** - the
public endpoint is now gated. Getting to that answer exposed a real bug: the adapter appended
`?parsed=true` to a path that already had `?ids[]=...`, producing a malformed URL. Fixed, so a
future key holder gets a working request.

That is why the chain leg is Jupiter rather than Pyth: a 401 is a fact about access, not about
priority, and the quote endpoint answers without one.


---

## A series instead of a snapshot: `--watch`

~~~text
$ bark-recon basis SOL/USDC --chain --watch 20 --out /tmp/basis.jsonl
2026-11-19T13:59:30.374Z  75.09 vs 75.09  +0.4 bps
2026-11-19T13:59:35.377Z  75.09 vs 75.09  +0.4 bps
2026-11-19T13:59:40.382Z  75.09 vs 75.09  +0.4 bps
2026-11-19T13:59:45.394Z  75.09 vs 75.09  +0.4 bps

series 4 samples over 15s
  median  +0.4 bps
  mean    +0.4 bps
  range   0.4 .. 0.4 bps
  raw     /tmp/basis.jsonl (one JSON object per line)
  reading four samples are arithmetic, not evidence; the span is printed so nobody reads it as a day
~~~

Each line is one JSON object with the timestamp, both legs, the basis, the size and the slippage -
so the file can be plotted, re-summarised or audited later without re-parsing console output.

| Decision | Why |
| --- | --- |
| median **and** range | a mean alone hides whether the spread moved or never moved |
| span printed | 15 seconds is not a day, and the output says so |
| raw JSONL | a summary is a claim; the samples are the evidence |

Four offline tests: median over odd and even counts, empty series returns `null` rather than zeros,
and the render prints span, median, range and the caveat.

**Limits, stated:** 5-second sampling, no persistence beyond the file, no backfill, and one size
(1 SOL). A spread series is only as meaningful as its sampling rate, and this one is a demonstration.


---

## Reading the series back: `basis --summary <file>`

~~~text
$ bark-recon basis --summary /tmp/basis.jsonl
series report /tmp/basis.jsonl

  samples   4 over 15s (expected every 5s)
  median    +0.4 bps
  mean      +0.4 bps
  range     0.4 .. 0.4 bps
  malformed 0 line(s)
  gaps      none: no interval exceeded twice the expected sampling period
~~~

With a deliberate 325-second hole in the file:

~~~text
  gaps      1 (nobody was watching):
              2026-11-19T13:59:35.377Z -> 2026-11-19T14:05:00.000Z  325s
~~~

| Rule | Why |
| --- | --- |
| samples sorted by time, not file order | a concatenated file is not necessarily ordered |
| malformed lines **counted** | a silently skipped line is a lie by omission |
| gap = interval **> 2x expected** | the threshold is stated and printed |
| gaps called "nobody was watching" | a gap is not missing data; it is unwatched time |

The report runs **offline** - no fetch, no network - so a recorded file can be re-summarised,
audited or plotted later without touching either venue.

Five offline tests: parsing with malformed lines, time sorting, the 2x gap boundary (11s is a gap at
5s sampling, 5s is not), the rendered report, and an empty file reporting "no usable samples" rather
than a zero summary.

**Still not done, and deliberately:** no percentile beyond the median, no persistence beyond files, no
timezone normalisation beyond UTC, and no protection against a file edited by hand. It reads what is
there and says what it found.


---

## The cross-chain registry, resolved

    const { assets, skipped } = await venue.assets();          // 7,403 assets, 0 skipped, 30 chains
    resolveToken(assets, "USDC", "base")                       // found   0x833589fC...
    resolveToken(assets, "SOL", "ethereum")                    // missing symbol exists, but not on that chain
    resolveToken(assets, "TWO", "solana")                      // ambiguous ["aaa","bbb"]

The registry is the first multi-chain capability in this repository, and it exists because a
competitor published it.

| Export | Behaviour |
| --- | --- |
| parseBackpackAssets | keeps symbol, displayName, coingeckoId and per-chain contracts; counts unusable entries |
| chainSlug | normalises "Bsc", "Solana", "0G" through a table; unknown labels become their own slug |
| resolveToken | returns found, ambiguous or missing - **never the first match** |

Ambiguity is a result rather than a failure: two contracts for one symbol on one chain exist in real
registries, and picking the first would be a coin flip presented as a lookup.

Live check on 2026-11-20: 7,403 assets in 1.2s, 30 chains, zero unusable entries, zero duplicate
symbols. The duplicate case is covered by fixtures because a registry without duplicates today is not
a registry without them tomorrow.

Evidence: docs/evidence/backpack-assets-2026-11-20.json.

---

## Which chain wins: a stated preference order

    preference: solana > base > ethereum > bsc > arbitrum > optimism > polygon > any other chain

    USDC  -> solana   chain solana is preferred at position 1 of the policy | alternatives: base,ethereum,arbitrum,...
    USDT  -> solana   ... 13 alternatives
    SOL   -> solana   only chain
    ETH   -> base     chain base is preferred at position 2 of the policy | alternatives: ethereum,arbitrum,optimism,robinhood

The policy is returned with every answer, and so is the reason and the list of alternatives. A caller
that disagrees can pass its own order; the default exists so that "which chain" is a decision written
down rather than an accident of iteration.

Seven tests cover the policy: Solana winning, a Base-only token resolving at position 2, a chain
outside the policy resolving with a different reason, same-chain ambiguity beating the policy, and an
empty policy being refused.

### The caveat the live run produced

**ETH resolves to Base**, because Base is second in the policy and the registry lists ETH there.
That is defensible for a Solana-first product looking at where a token trades, and it is wrong for
anyone asking for "ETH" meaning the canonical Ethereum asset. The output prints the chain and the
reason, so the resolution is auditable - but a per-symbol override (ETH -> ethereum, and whatever
else the product decides) is the honest next step rather than a longer global list.

Evidence: docs/evidence/backpack-policy-2026-11-20.json.

---

## Overrides: when the policy is right about trading and wrong about identity

    overrides: ETH > ethereum

    ETH (default override)       -> ethereum | chain ethereum chosen by override (policy would have said base)
    ETH (overrides disabled)     -> base     | chain base is preferred at position 2 of the policy
    USDC (no override)           -> solana   | position 1
    SOL with a forced override   -> solana   | ...; override SOL > ethereum not present, so the policy chose solana

The override table is one line per symbol, sits beside the policy, and **every reason string says when
it fired**. The third line matters as much as the first: an override that cannot be honoured does not
disappear - it reports that the chain was absent and that the policy choice was used instead. A rule
that fires invisibly is an assumption wearing a policy's clothes.

Five tests: the policy's ETH-on-Base result, the override winning with both chains in the reason, an
unhonourable override reported, overrides disabled, and an unoverridden symbol untouched.

Evidence: docs/evidence/backpack-overrides-2026-11-20.json.

---

## The command

    $ bark-recon resolve ETH
    token ETH

      mode      policy
      preference: solana > base > ethereum > bsc > arbitrum > optimism > polygon > any other chain
      overrides: ETH > ethereum

      chain     ethereum
      contract  0x...
      reason    chain ethereum chosen by override (policy would have said base)
      also on   base, arbitrum, optimism, robinhood

    $ bark-recon resolve USDC --chain base     # exact chain, no policy
    $ bark-recon resolve NOPE                  # exit 1: missing
    $ bark-recon resolve TWO                   # exit 2: ambiguous

Exit codes are part of the contract: 0 found, 1 missing, 2 ambiguous. An ambiguity that returned 0
would let a script act on a coin flip. --assets file runs against a fixture, which is how the command
is tested offline in the CLI harness.

---

## Caching the registry, with the age attached

    $ bark-recon resolve ETH --cache /tmp/assets.json            # first run
      assets    live (no usable cache)
    $ bark-recon resolve ETH --cache /tmp/assets.json --max-age 3600
      assets    cache (0s old, limit stated by --max-age)

7,403 assets take about a second to fetch; a loop that resolves ten symbols a minute does not need
ten fetches. The cache stores the registry with its fetchedAt time and refuses to serve it past
--max-age (default 3600 seconds).

| State | Behaviour |
| --- | --- |
| fresh | served, with its age printed |
| stale | refetched, rewritten, and the output says the old cache was N seconds old |
| missing | fetched live, cache written |
| corrupt | named as corrupt, then refetched |

Stale is never served and a corrupt file is never silently replaced - a file the tool did not
understand is information. Cached and current are different claims, and the output distinguishes
them on every run.
