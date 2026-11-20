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
