# Believe: public routes exhausted, no attributable launch program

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
| Archived frontend (round 100) | Turnkey auth and App Store app found; **no program id, no RPC host** in 16 of 20 chunks |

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

## Round 100: the archived frontend

believe.app itself does not answer from this environment, but the Wayback Machine has a snapshot from
**2026-07-10**. Its 23 script tags yield **20 Next.js chunks**; 16 downloaded, four returned 404 from the
archive. What the 1.4 MB of JavaScript showed:

| Finding | Evidence |
| --- | --- |
| Embedded-wallet signing via **Turnkey** | the Turnkey auth host appears in the bundle |
| A shipped mobile app | App Store link `id6737437664` |
| Backend codegen endpoints | `/api/v1/noop-codegen-anchor`, `/api/v1/test_rate_limits` |
| **No Solana RPC host** | zero occurrences of helius, yellowstone, birdeye, dexscreener, jupiter or an RPC URL |
| **No program id** | the 24 base58-shaped strings are hex hashes and ASN.1 fragments, not Solana keys |

**Inference, marked as such:** the browser never talks to a Solana RPC. Signing is delegated to Turnkey and
chain access goes through Believe's own API, so a launch program id would live server-side or in the four
chunks the archive did not keep.

A follow-up recovered **seven of the missing chunks** from later captures (largest 262 KB), after the archive
began resetting connections and the fetch had to be paced. The result was negative and now better evidenced:
**no program id, no RPC host, no launch-related identifier** (`launchpad`, `bonding`, `meteora`, `programId`)
in any of the 23 chunks retrieved. Four strings decode to 32 bytes, but they are hex constants (`ffff...`,
`45c8...`) with no code context, not program addresses. Fifteen minutes of archive work produced architecture,
not attribution, and the honest end state is the same as the start: **Believe's program is not public in its
client.** That is a finding about the frontend architecture, not an attribution, and
it does not justify a decoder.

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
