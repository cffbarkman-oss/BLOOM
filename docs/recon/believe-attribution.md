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

## Round 102: the archived API, and two real Believe mints

A CDX query for `believe.app/api/*` returned **11 captures**: one `/api/auth/status` and ten chart calls for
**two mints**:

| Mint | Evidence |
| --- | --- |
| `H1aoUqmp2vJu5o8w3o8LjrN6jKyWErS69PtYxGhfoXxf` | chart captured 10 times, 2025-08-18 |
| `2twY88tGFchfPXpEMwJh7iLzYtUWx53EJLvQ2XanrBLV` | chart captured once, 2025-08-18 |

These are the first tokens positively tied to the product rather than to its name, which makes them the
attribution targets to use when an RPC is reachable.

The chart response shape is minimal:

```json
{ "timeFrom": 1755451798925,
  "points": [ { "price": 0.0007159577552056285, "unixTime": 1755243900 }, ... ] }
```

Buckets were roughly one to three hours apart across two days, and the response carries **no addresses, no
program id, no liquidity or volume fields**. So the endpoint confirms the product served price history from
its own backend, and tells us nothing about which program created the token. That is a data-pipeline finding,
not an attribution.

## Round 103: 954 catalogued mints, and a suffix that dates them

The archive also keeps the product's coin pages. A CDX query for the coin route returned **954 unique mint
pages** across snapshots from 2025-05 to 2026-04; they are saved as
docs/evidence/believe-coin-pages.json (mints and snapshot dates only, no URLs). One page was fetched and
parsed: it is client-rendered, mentions a creator and a launch, links out to Photon, and contains **no program
id** - the single 32-byte candidate on the page was the mint itself.

A suffix pattern appeared while counting:

| Suffix | Mints |
| --- | --- |
| BLV | **64** |
| AGS | 16 |
| oon | 12 |
| everything else | 862, mostly unique |

The BLV mints are not spread evenly. By snapshot month: **0 of 781** May pages, **34 of 35** July, 6 of 8
August, 14 of 64 September, 10 of 60 October, and 0 in the 2026-04 pages. So BLV is a **deliberate mint
suffix used for a period in mid-2025**, not a universal marker - and one of the two API-confirmed mints ends in
it, which makes the suffix corroborating evidence for a Believe launch and never proof on its own.

## Round 105: the venue is Meteora DBC

A second aggregator, queried because DexScreener returned zero pairs for 42 of 42 mints, names the venue: the
API-confirmed mint `2twY88tG...` has a **Meteora Dynamic Bonding Curve** pool, and `H1aoUqmp...` trades on
**Meteora DAMM v2** and Meteora's DLMM venue. Believe therefore launches on the same DBC program as bags.fm,
which this repository already decodes - so the on-chain venue is not a mystery, and the earlier absence was a
DexScreener coverage gap. What remains unattributed is the **mint creation and presale layer**, which the
archived client shows is server-side. Details and numbers: docs/recon/believe-market-visibility.md.

## Round 109: the launch flow is not in the archive

The archive holds **300 launch-route captures**: 298 are `/launch/confirm/<uuid>` stubs, and the two `/launch`
form pages are a **6.6 KB client shell** with no mention of presale, supply, fee, creator, tweet, deposit,
wallet, price or curve. Only the word launch appears. So the presale mechanics are not recoverable from the
archived frontend either - the record with `IN_PRESALE`, `dateCreated` and `dateMinted` remains the only
observed evidence of that step, and the rest is server-side.

## What would settle it

1. **The two archived mints.** `H1aoUqmp...` and `2twY88tG...` are documented Believe tokens; their
   creation transactions name the launch stack. They are old and busy, so the walk may need many pages - but
   they are better targets than a symbol search.
2. **A young token.** Pick a Believe token launched minutes ago; its creation transaction is within the
   first page, and the programs it invokes name the launch stack.
3. **The product's own API or docs.** The archived API exposes chart data only; a launches endpoint whose
   response includes a curve address would settle it, and none was captured.
4. **A settlement transaction decoded field by field**, as was done for bags.fm's Meteora programs.

None of these is a guess dressed as evidence, which is why no decoder and no attribution claim shipped
in this round.

## Status in the repo

Believe is no longer "the launchpad with no decoded program". Its venue is **Meteora DBC for the curve and
DAMM v2 or DLMM after it**, all decoded here, and its coin record, badges, page, CLI command and demo card are
built from observed data. What was never attributable is narrower than it used to be: the **mint creation and
presale layer**, which every route points at being server-side.

What remains unknowable from public sources, stated as such:

| Question | Why it is unanswered |
| --- | --- |
| Who signs mint creation | the client never talks to a chain; no archived backend or API |
| Presale mechanics | `/launch` is a client shell; no launch API captured |
| Fee wallet and revenue split | not published, and fee flows need on-chain attribution |
| Mobile app internals | App Store listing exists (`id6737437664`); no binary analysis attempted |
| Backend data model | only the coin record in a rendered page, schema version 4 |

The old note that coverage stays at Medium is still right for the product's feature surface - it is documented
by third parties, not by itself - but the execution-stack claim it used to carry is out of date and this
section replaces it rather than standing beside it.
