# Believe: four public routes, no attributable launch program

**Confidence:** OBSERVED (every attempt below ran) / NOT ATTRIBUTED.

## What Believe is

Believe (believe.app) is a Solana launch product with its own token and research coverage. The brief
lists it among the launchpads to decode. No public program source, IDL or documentation naming an
on-chain program was found.

## What was tried, in order

| Route | Result |
| --- | --- |
| GitHub code search for Believe program ids | 61,440 hits of noise - guides, bots, unrelated repos; no program id |
| GitHub repository search | no official or plausible community Believe program repo |
| Web search | research articles, token pages and charts; no program address |
| Mint authority on three Believe tokens | **all revoked** (mintAuthorityOption 0), so the authority cannot name the launch program |
| Signature walk on one Believe token | 6 pages, **6,000 signatures, creation not reached** |
| Earliest transaction in that window | touched PumpSwap (pAMMBay...) and FLASHX8DrLbgeR8FcfNV1F5krxYcYMUdBkrP1EPBtxB9, not a creation |

## Why the signature walk failed

getSignaturesForAddress returns newest first with a 1,000 limit. The sampled token has thousands of
trades, so reaching its creation means walking every page - and the walk stops being cheap the moment a
token is popular. This is the same lesson as the LaunchLab enumeration: public RPC plus a busy token
makes the naive route expensive, not impossible.

## Round 53: four more routes, same answer

| Route | Result |
| --- | --- |
| believe.app and www.believe.app | **no response at all** (curl status 000) from this environment |
| DexScreener latest token profiles | 30 profiles, **zero** Believe mentions or links |
| DefiLlama Adapters repository | no adapter path for Believe, so no contract call to read |
| LAUNCHCOIN, Believe's own token | mint Ey59PH7Z4BFU4HjyKnyMdWt5GGN76KazTAwQihoUXRnk found with Raydium and Meteora pools; a Metaplex metadata query returned **0 accounts** (it is a Token-2022 mint, not a Metaplex one), so there is no update authority to name |
| origin on that mint, 3 pages | 3,000 signatures, **creation not reached**; the earliest reachable transaction invoked only the system program, the associated-token program, ComputeBudget and Token-2022 - no launch program |

The pattern is consistent: every route that could name the program is either absent, unreachable, or starved by a busy token's history. Nothing here justifies a decoder, and writing one from a guess would repeat the Moonshot mistake in a worse form.

## What would settle it

1. **A young token.** Pick a Believe token launched minutes ago; its creation transaction is within the
   first page, and the programs it invokes name the launch stack.
2. **The product's own API or docs.** Believe's site may expose a launches endpoint whose response
   includes the curve address; that address's owner is the program.
3. **A settlement transaction decoded field by field**, as was done for bags.fm's Meteora programs.

None of these is a guess dressed as evidence, which is why no decoder and no attribution claim shipped
in this round.

## Status in the repo

Believe remains the one named launchpad without a decoded program. The coverage audit keeps it at Medium
because the product is documented by third parties and its tokens are visible, while its execution stack
is not - the distinction this repository exists to keep.
