# StonkFun: stock-paired launches on Raydium LaunchLab

**Confidence:** OBSERVED (third-party documentation and one sampled pool) / NOT chain-verified in this
environment.

## Why it is here

It is not one of the twenty-one named targets. It appeared in GeckoTerminal's new-pools feed with the venue id
`stonkfun`, and the brief asked for any new launchpad found. This page records what was established about it and
what was not.

## What it is

A Solana launchpad that **pairs a new token with a tokenized stock, a pre-IPO token, a crypto asset or SOL**.
The pairing is the product's twist: the quote side is an xStock-style asset rather than only SOL, which is what
its "stock-paired" branding means.

## Mechanics, as documented

| Element | Documented behaviour |
| --- | --- |
| Launch venue | **Raydium LaunchLab** - the program this repository already decodes |
| Graduation | **Raydium CPMM**; older launches opened **CLMM** pools directly |
| Pairing | tokenized stock, pre-IPO token, crypto asset or SOL |
| Indexing | Bitquery documents a StonkFun API alongside its Raydium LaunchLab and xStocks pages, and says it indexes all three programs |

The important consequence: **StonkFun is a front end and a pairing layer over LaunchLab**, not an unknown
bonding-curve program. A launch can be read with the decoder that already exists; what cannot be read yet is the
stock-pairing layer.

## What was observed directly

One stonkfun pool appeared in the public feed - named **SC / AAPLx**, quoted in an xStock - and its base token
was labelled **rug** by the same rule as every other capture (no pair or under 500 USD liquidity). That is one
token, not a sample of the product.

The same first page carried two **pump.fun** pools quoted in **NVDAx** ("sex / NVDAx", "CINO / NVDAx"). So
stock pairing is not exclusive to StonkFun: it is a **token-level quote-asset pattern** that appears on at least
two venues. That is a stronger finding than the branding, and it changes where Bark would look for it - at the
mint's quote side, not at a named launchpad.

## The quote mints, observed

An eight-page sweep of the new-pools feed found **21 pools quoted in non-SOL assets**, every one on **pump.fun**:

| Quote symbol | Quote mint (truncated) | Pools |
| --- | --- | --- |
| NVDAx | `Xsc9qvGR...` | 15 |
| SPCX | `SPCXxcqX...` | 2 |
| FRONTIER | `58QyXQ1U...` | 2 |
| NVDA | `NVDAVuiB...` | 1 |
| sexcoin | `42uiGgCh...` | 1 |

The mints come from pool relationships, not from the names, so the pairing is confirmed in the feed's own data
rather than inferred from a label. Three of the five follow the xStock naming convention; FRONTIER and NVDA do
not, and **sexcoin is a memecoin quote** - which is the useful negative: not every non-SOL quote is a stock, and a
classifier that assumed so would misfile it. Evidence: docs/evidence/gecko-quote-assets.json.

When the RPC came back for a moment, one account read confirmed the quote mint's shape: `NVDAx` is owned by the
Token-2022 program, has eight decimals, and carries **metadata pointer, permanent delegate, default account state,
scaled UI amount, pausable, confidential transfer, transfer hook and token metadata** extensions - the
heavy-extension Token-2022 profile that tokenized-equity issuers use. That is evidence of what the mint *is*, not
proof of who issued it; the issuer authority was not resolved. Evidence: docs/evidence/nvdax-quote-mint.json.

## What is still unknown

- Whether StonkFun deploys any program of its own, and its address. Confirming it needs the pool's owner account,
  which needs an RPC call this environment cannot make.
- How the stock leg is represented on chain (which xStocks program and mint), and whether it is a plain token
  pair or a more structured position.
- Fees, and whether the platform or the stock issuer takes them.

## Bark's version

The launch venue is covered: @bark/venues decodes LaunchLab and its graduation, so a StonkFun token can be
followed from curve to CPMM pool today. The missing piece is the **pairing layer**, and building it on a name
from a feed would repeat the mistake this project keeps warning about. It is a lead with a documented venue, not
a decoded product.

What was built is smaller and honest: `parsePoolName(name)` in @bark/market-intel recognises the observed naming
convention - a quote symbol of one to six capitals ending in a lowercase x - and returns base, quote and a
`stockPaired` flag. Three tests cover the observed names, SOL/USDC as negatives, malformed names, and the ticker
rule, which rejects `x` alone, all-caps and lowercase variants. **The flag is a naming convention, not a chain
fact:** a token may be a real xStock or a copy, so a caller must verify the mint before treating it as the asset
it claims.

## Evidence

- GeckoTerminal new-pools feed: venue id `stonkfun`, one pool, base token labelled rug; evidence saved as
  docs/evidence/gecko-new-pools.json.
- Bitquery's StonkFun API documentation: LaunchLab launches, CPMM graduation, older CLMM pools, stock pairing.
- Gate Learn and BTSE explainers describe the same launch-and-pair flow for a general audience.
