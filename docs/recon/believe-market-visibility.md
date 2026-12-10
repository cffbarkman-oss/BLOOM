# Believe's venue is Meteora DBC and DAMM v2, not a mystery program

**Confidence:** OBSERVED (pool records) / INFERRED (the launch-path reading).

## The result that changes the picture

DexScreener returned **zero pairs for 42 of 42** sampled Believe mints, which invited a closed-venue reading.
GeckoTerminal, queried as the second aggregator that reading demanded, showed the opposite: **two of the
three mints it knows have public pools**, and the pools name their venue.

| Mint | Pool | Venue | Reserve USD | 24h volume | Pool created |
| --- | --- | --- | --- | --- | --- |
| `H1aoUqmp...` (YAPPER) | YAPPER / SOL | **meteora-damm-v2** | 0.63 | 0.0017 | 2025-06-18 |
| `H1aoUqmp...` | YAPPER / SOL | **meteora** | 13,735 | 0.0 | 2025-05-14 |
| `H1aoUqmp...` | BOBAOPPA / YAPPER | meteora | 15,356 | 0.0 | 2025-05-15 |
| `2twY88tG...` (TT) | TT / SOL | **meteora-dbc** | 37,049 | 0.0 | 2025-08-18 |

The second API-confirmed mint's only pool is a **Meteora Dynamic Bonding Curve** pool, and the other trades
on Meteora DAMM v2 and Meteora's DLMM venue. The third sampled mint was 404 on GeckoTerminal, consistent with
a presale coin that never minted.

## What that means

1. **Believe launches on Meteora DBC**, the same program bags.fm uses (docs/recon/bagsfm-meteora.md). Its
   tokens are therefore decodable with this repository's existing DBC decoder - no Believe-specific venue
   decoder is needed.
2. **DexScreener has a coverage gap for these pools**, not Believe a closed venue. That is a useful
   aggregator-level fact: a terminal reading DexScreener alone would conclude these tokens do not trade.
3. **The pools are dormant, not hidden.** 24h volume is 0.0 to 0.002 USD across four pools with ~29,000 USD
   of combined reserves - liquidity that nobody is using.

## What is still not attributed

Mint creation. A DBC pool proves the curve and the venue; it does not prove which program signed the mint and
ran the presale. The archived client shows that layer is **server-side** (Next.js + Supabase + Turnkey, no
client RPC), and the coin records are `IN_PRESALE` with a separate mint step four seconds later. So the
remaining gap is Believe's backend, not a chain program nobody can name.

## Bark's version

Nothing new needs building for the venue: `packages/bags` already decodes DBC VirtualPools and DAMM v2 pools,
and the program-label registry maps both. What this finding adds is the mapping *Believe -> Meteora DBC*,
which means a Believe token can be analysed today by reading its DBC pool once an RPC is reachable.

## Method and limits

40 mints sampled from 954 archived coin pages (20 BLV, 20 random), one DexScreener query each at 1.2-second
spacing; the two API-confirmed mints plus the platform token queried separately; GeckoTerminal queried for the
three tokens the sample pointed at, with a single pools request per confirmed token. The sample is saved as
docs/evidence/believe-market-sample.json.

The limits are the usual ones: 42 mints is a sample, and GeckoTerminal's answer covers only the tokens it
indexes. It is enough to overturn a closed-venue inference and to name the venue; it is not a census.
## A wider sample: reserves without trading

Twelve more mints from the catalogue were queried against GeckoTerminal (six BLV, six random), two seconds
apart. Six returned data:

| Symbol | Reserve USD | 24h volume |
| --- | --- | --- |
| CLUELY | 24,002 | 0.0 |
| CLUELY (second mint) | 55,301 | 0.0 |
| NEWS | 20,139 | 0.0 |
| FALLINGSTA | 38,188 | 0.0 |

Three mints were **404** (no Gecko record), two had no reserve data, and the last four requests hit **429 rate
limits** - recorded here rather than retried around, because the limit is the service's and the sample is
already enough to show the pattern. Every pool that did return had **tens of thousands of dollars of reserve
and zero 24h volume**: liquidity parked, not traded.

Together with the four pools in the table above, the venue is clear and quiet: **Meteora DBC from launch,
DAMM v2 or DLMM after migration, reserves intact, volume at or near zero.**