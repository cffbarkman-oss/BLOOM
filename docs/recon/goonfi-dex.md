# GoonFi: a venue lead with two program ids

**Confidence:** OBSERVED (public API docs and explorer listings) / NOT chain-verified in this environment.

## Why it is here

It appeared in Bitquery's API catalogue next to StonkFun and LetsBonk while this project was reading that
catalogue for another target. It is not one of the twenty-one named products and it is **not a launchpad** from
what the public sources show - it is a trading venue - but it is a Solana program with volume that Bark does not
decode, so it is recorded as a lead rather than ignored.

## What the public sources say

| Source | Claim |
| --- | --- |
| Bitquery's GoonFi API page | queries DEX trades filtered by program address `goonuddtQRrWqqn5nFyczVKaie28f3kDkHWkHtURSLE`, described as the GoonFi DEX program |
| Orb Markets explorer listing | labels `goonERTdGsjnkZqWuVjs73BZ3Pb9qoCUdBUL17BnS5j` as **GoonFi Program** |
| Token Terminal | tracks a GoonFi project with trading volume |
| A Solscan market page | a **Raydium Launchpad** market named GoonFi-WSOL - which is a token on that launchpad, not evidence that GoonFi runs one |

Two program ids are not a contradiction: a venue commonly has a router or order program and a separate pool or
vault program. **Which is which is unresolved**, and this page does not guess.

## What is not known

- The account layouts, pool model and fee schedule.
- Whether the two ids are router and pool, or an old and a new deployment.
- Whether trades settle against an AMM curve, an order book or a vault.

All of these need an RPC: account reads or a transaction sample. The public endpoint refused on the day this
lead was recorded.

## Bark's position

No decoder and no capability-matrix column. Adding one on the strength of an API query example would be
inference dressed as a decode. If the RPC window returns, the first step is one transaction from the Bitquery
program id: the account list will show which other program it calls, and that is the difference between a lead
and a layout.
