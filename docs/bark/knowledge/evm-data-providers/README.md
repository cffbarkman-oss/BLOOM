# EVM data providers: dated sheet of 2026-12-15 (addendum to the 2026-10-25 supplier comparison)

- **Item:** `docs-evm-provider-sheet-1215`. Docs only. Source report: `res-evm-data-followups` of 2026-12-15 (findings F5 and F7, Tables A to C), on netcup under `~/code/bark-queue/reports/2026-12-15/` and not in this repo. Its 9 Dec predecessor is `res-evm-data-costs` (`~/code/bark-queue/reports/2026-12-09/`).
- **What it adds to:** [`SUPPLIER-COMPARISON.md`](../../production-plan/2026-10-25/baseline/SUPPLIER-COMPARISON.md) of 2026-10-25. That baseline is sha-pinned in [`SHA256.json`](../../production-plan/2026-10-25/SHA256.json) (`baseline/SUPPLIER-COMPARISON.md`), so this item does **not** edit it. Where this sheet and the baseline differ, read each with its own date. This sheet does not replace the baseline.
- **Status:** desk research by a same-model AI session, copied from that report without any new reads. It is not an audit, not legal advice and not a provider qualification.

## Read this first

- **List prices, not quotes.** Every price here is a public list price, as printed on the provider's own page on the read date. Nobody asked a provider for a quote, signed up, used a key or paid. Contract, volume or sales terms can differ, and none of them were seen.
- **No provider is chosen.** No sign-ups are made (K8, 9 Dec). Base and BNB data are qualified on free sources first (B7, 8 Dec evening). BNB event data is measured on free third-party endpoints first, and a paid plan comes back to Charlie with a price only if free paths fail (P9, 9 Dec). Nothing on this sheet changes that.
- **Data costs, not user fees.** These are costs Bark would pay to read chain data. Bark's own fee to users stays **0 bps** (F1, F2, C3). No fee amount, rate or split is changed or proposed here.
- **Units are not comparable.** Providers sell compute units (CU), API credits, requests or calls, and weight methods differently. The derived figures in Table C use a single method (`eth_getLogs`), and even so they are not truly like-for-like.
- **Missing is never zero.** "not stated", "not found" and **unverified** mean the page read did not say. They never mean "no cap", "none" or "free".
- **URLs** are written without a scheme, as the report recorded them. Each one was read with `curl -sL` on the date given in its row.

## Alchemy against the baseline

| Date read | Alchemy PAYG price | `eth_getLogs` cost | Per 1M `eth_getLogs` calls | Source |
| --- | --- | --- | --- | --- |
| 2026-10-25 (baseline) | "PAYG starts $0.525 per million compute units" | not stated | $39.38 at 75 CU (39.375, rounded to the cent); $31.50 at 60 CU (both derived here) | `SUPPLIER-COMPARISON.md:24` |
| 2026-12-09 | "as low as $0.45/1M CUs" | 75 CU | $33.75 (75 × $0.45) | alchemy.com/pricing; Alchemy CU docs |
| 2026-12-15 | $0.50/1M CU for the first 300M CU of each month, then $0.45/1M CU | **60 CU** (down from 75) | $30.00 (60 × $0.50) for the first 300M CU, then $27.00 (60 × $0.45) | alchemy.com/pricing (FAQ); alchemy.com/docs/reference/compute-unit-costs |

In short: the baseline's **$0.525** per 1M CU was read as **$0.45** ("as low as") on 2026-12-09 and as **$0.50, then $0.45 above 300M CU** on 2026-12-15. At 60 CU per call, the first 300M CU of a month cover 5,000,000 `eth_getLogs` calls, if no other method uses them. Whether the baseline figure came from another plan or from sales terms is **unverified**.

## Table A: `eth_getLogs` caps per provider (Base and BSC, read 2026-12-15)

| Provider | Block-range cap | Result cap | Cost per `eth_getLogs` | Source (read 2026-12-15) |
| --- | --- | --- | --- | --- |
| QuickNode | Free trial 5 blocks; paid plans 10,000 (same text on the Ethereum, BSC and Base method pages) | not stated | 20 API credits (Base and BSC: "All methods 20") | quicknode.com/docs/ethereum/eth_getLogs, quicknode.com/docs/bnb-smart-chain/eth_getLogs, quicknode.com/docs/base/eth_getLogs; quicknode.com/api-credits/bsc, quicknode.com/api-credits/base |
| Alchemy | Free tier 10 blocks; PAYG and Enterprise unlimited for "Ethereum, Base, … BNB" | 150 MB per response | 60 CU (9 Dec: 75) | alchemy.com/docs/chains/ethereum/ethereum-api-endpoints/eth-get-logs ("CUs 60", block-range table); alchemy.com/docs/reference/compute-unit-costs |
| Chainstack | Developer 100; Growth and Pro 10,000; Business, Enterprise and PAYG 10,000 (100,000 with a filter, on Ethereum Mainnet only). Too wide a range returns `-32602 Block range limit exceeded` | not stated | 1 request (Ethereum Mainnet bills by range width) | docs.chainstack.com/docs/limits ("EVM Range limits") |
| Ankr | Public 1,000; Freemium 3,000; Premium 10,000. BNB Smart Chain Freemium has a temporary cap of 1,000 blocks | 200,000 logs per response (all tiers) | 200 credits = $0.00002 | ankr.com/docs/rpc-service/service-plans/ (page says "Last updated on Dec 8, 2026") |
| dRPC | Paid: not documented (**unverified**). Free: measured at 100 blocks on the keyless dRPC Base endpoint on 2026-12-09 (see `res-evm-free-log-sources` §A2) | Free tier: "log limit is capped at 10,000 entries"; batch at most 3 items; 2 s timeout. Paid: not stated | 20 CU | drpc.org/docs/howitworks/ratelimiting; drpc.org/docs/pricing/compute-units. The method pages drpc.org/docs/base-api/eventlogs/eth_getLogs and drpc.org/docs/bsc-api/eventlogs/eth_getLogs state no cap |
| NodeReal (MegaNode) | not found in the docs read (**unverified**) | not found (**unverified**) | 50 CU | docs.nodereal.io/docs/compute-units-cus; docs.nodereal.io/docs/pricing-plan |
| Etherscan v2 (`logs` module) | n/a (paging by `page` and `offset`) | record cap per call not stated on the page read (**unverified**) | 1 call. Chains 56, 97, 8453 and 84532 are "Paid tier only". Source and ABI endpoints are free on every chain listed | docs.etherscan.io/api-reference/endpoint/getlogs-address-topics.md; docs.etherscan.io/supported-chains.md |
| Birdeye | no `eth_getLogs`; not a log API | n/a | n/a | data.birdeye.so/docs/guides/what-is-compute-unit-cost |

### Reading the result caps (F7, F6)

- Result-size caps differ from provider to provider: Alchemy 150 MB per response, Ankr 200,000 logs, dRPC free tier 10,000 entries. QuickNode and Chainstack publish none. A cap that is "not stated" is unknown, not unlimited.
- dRPC's docs do not say whether a reply at its 10,000-entry cap is an error or a silent truncation (**unverified**). A reply that reaches a provider's result cap is therefore never proof that no more events exist. A truncated page that is read as complete would hide events (VISION: missing evidence is never safe).
- The measured range bounds of keyless public hosts (PublicNode, Sentio, Tenderly, Pocket and others) are in `res-evm-free-log-sources` §A (9 Dec) and are already used in [`evm-authority-watch.md`](../../../venues/evm-authority-watch.md). This sheet covers documented caps only. No provider was measured with a key (K8).

## Table B: price sheet changes from 2026-12-09 to 2026-12-15

The "2026-12-09" column is the sheet in `res-evm-data-costs`. The "2026-12-15" column was read on 2026-12-15 from the sources named in each row.

| # | Provider | 2026-12-09 sheet | 2026-12-15 (read 2026-12-15) | Source | Kind |
| --- | --- | --- | --- | --- | --- |
| C1 | Alchemy | `eth_getLogs` = 75 CU | **60 CU** (method page "CUs 60"; CU table) | alchemy.com/docs/chains/ethereum/ethereum-api-endpoints/eth-get-logs; alchemy.com/docs/reference/compute-unit-costs | changed |
| C2 | Alchemy | PAYG "as low as $0.45/1M CUs" | $0.50/1M CU for the first 300M CU each month, then $0.45. PAYG includes 300 RPS (10,000 CU/s), and each extra 5,000 CU/s costs $160/mo. Free: 30M CU, 300 CU/s (15 RPS), 5 apps | alchemy.com/pricing (FAQ) | changed or clarified |
| C3 | Chainstack | `eth_getLogs` range "capped by your subscription plan", no number | 100 / 10,000 / 10,000 (Table A) | docs.chainstack.com/docs/limits | gap closed |
| C4 | Chainstack | no PAYG line | "Pay As You Go: $2.5 per 1M requests" ("for qualified teams"). Unchanged plans: Developer free (3M requests, 25 RPS); Growth $49 ($40 billed yearly; 20M, 250 RPS, archive); Pro $199 ($166); Business $499 ($416) | chainstack.com/pricing/ | **new** |
| C5 | CoinGecko | pricing page returned 403; figures from a repo capture | Basic $35/mo ($29 billed yearly), 100k credits, 300/min, labelled both "For personal use cases" and "Commercial license" (which of the two governs is a legal question, F8). Analyst $129 ($103.20), 500k credits, 500/min. Lite $499 ($399.20), 2M credits. Pro $999 ($799.20), 5M to 15M credits, 1,000 to 2,500/min | coingecko.com/en/api/pricing | gap closed; the repo capture ($35 / $129) is confirmed |
| C6 | QuickNode | credits per method not captured | 20 credits per call on Base and BSC (all methods). Card rates: Build $0.43/M, Accelerate $0.47/M, Scale $0.45/M (the 9 Dec report read Build's $0.43 as an effective annual rate, which is **unverified**). Overage per 1M credits unchanged: $0.62 (Build). Plans unchanged | quicknode.com/api-credits/base; quicknode.com/api-credits/bsc; quicknode.com/pricing | gap closed |
| C7 | Birdeye | per-endpoint CU not read; no monthly usage caps | CU per endpoint: `/defi/price` 3, `/defi/multi_price` ceil(3·√n), OHLCV 25/30/40 CU by result size (up to 100 for v3), `/blockchain/v1/transaction/detail` 10. Monthly usage caps: Lite 7.5M CU, Starter 24M, Premium 100M, Business 40B CU. Lite and Starter 15 rps. WebSocket on Starter is now a "Starter Plus add-on". Multi-month discounts 10% (3 months), 20% (6 months), 30% (annual). Plan prices unchanged ($39 / $99 / $199 / $499) | birdeye.so/data-api/pricing; data.birdeye.so/docs/guides/what-is-compute-unit-cost | gap closed; new caps |
| C8 | Etherscan | yearly prices unverified | Yearly: Lite $499.80/yr ($41.65/mo), Standard $2,029.80/yr ($169.15/mo), Advanced $3,049.80/yr. Quarterly: Lite $132.30. Monthly unchanged ($0 / $49 / $199 / $299 / $399 / $899) | etherscan.io/api/pricing | gap closed |
| C9 | dRPC | CU per method not read | `eth_getLogs` and `eth_call` 20 CU each. Pool price "$0.30/1M CU" (20 × $0.30 = $6 per 1M requests, which matches the $6 overage). Free tier: 10,000-log cap, batch of 3, 2 s timeout, filter methods disabled. PAYG 100 RPS for accounts created after 19 Oct 2026. Plans unchanged | drpc.org/docs/pricing/compute-units; drpc.org/docs/howitworks/ratelimiting | gap closed |
| C10 | NodeReal | not on the sheet | Free 10M CU/mo (150 CUPS, 3 keys); Growth 500M (700 CUPS); Team 2B (1,500); Business 5B (3,000). Standard CU pack $1 per 5M CU, so `eth_getLogs` (50 CU) costs about $10 per 1M calls. Standard plan prices say "see the pricing page" (**unverified**) | docs.nodereal.io/docs/pricing-plan; docs.nodereal.io/docs/compute-units-cus | **new row** |

**Unchanged from 2026-12-09 (re-read 2026-12-15):**

| Provider | What was re-read | Source |
| --- | --- | --- |
| Ankr | Service-plans page (updated 8 Dec 2026); plans and caps as in Table A | ankr.com/docs/rpc-service/service-plans/ |
| QuickNode | Plan prices | quicknode.com/pricing |
| DexScreener | 60 rpm on the profile, boost and meta endpoints. The 300 rpm for pairs is not on the reference page today (**unverified**) | docs.dexscreener.com/api/reference.md |
| GeckoTerminal | Keyless 10 calls/min; paid 250 calls/min | geckoterminal.com/dex-api |

## Terms dates (read 2026-12-15 unless marked)

| Provider | Terms date or state | Source |
| --- | --- | --- |
| CoinGecko | API Terms "Latest Version: 5 Sept 2025". Products that incorporate the API may be charged for; access may not be sold, rented, leased, sub-licensed, re-distributed or syndicated; attribution is required | coingecko.com/en/api_terms |
| Etherscan | "Last updated: 1 October 2026" (unchanged) | etherscan.io/apiterms |
| QuickNode | Last updated 1 Dec 2025 (unchanged from 2026-12-09) | quicknode.com/terms (read 2026-12-09; the 2026-12-15 report lists it as unchanged) |
| dRPC | Last updated 14 Jan 2025 (unchanged from 2026-12-09) | drpc.org/terms-of-use (read 2026-12-09; the 2026-12-15 report lists it as unchanged) |
| Birdeye | Wings Lab terms, last updated 11 Apr 2025 (unchanged from 2026-12-09) | data.birdeye.so/docs/resources/terms.md (read 2026-12-09; the 2026-12-15 report lists it as unchanged) |
| DexScreener | Last updated 18 Aug 2023 (unchanged from 2026-12-09) | DexScreener API terms; its URL is in neither report (**unverified**) |
| Alchemy | **unverified**: the legal hub renders no clause text to `curl` | legal.alchemy.com |
| Chainstack | **unverified**: the legal hub renders no clause text to `curl` | chainstack.com/legal/ |
| Ankr | **unverified**: the terms page returned 403 | ankr.com/terms-of-use/ |
| NodeReal | not read (**unverified**) | none |

Reading or quoting a term here is not a licence decision. Which terms allow a commercial product is a question that belongs in the legal pack (B9, D3).

## Table C: derived headline price per 1M `eth_getLogs` calls (list prices, not like-for-like)

| Provider | 2026-12-09 | 2026-12-15 | Arithmetic and source rows |
| --- | --- | --- | --- |
| Alchemy PAYG | $33.75 | **$30.00** for the first 300M CU of a month, then $27.00 | 75 × $0.45 (9 Dec); 60 × $0.50 and 60 × $0.45 (C1, C2) |
| QuickNode Build overage | not computable | **$12.40** ($8.60 at the $0.43/M card rate) | 20 credits × $0.62 per 1M credits; 20 × $0.43 (C6) |
| NodeReal CU pack | not on the sheet | **$10.00** | 50 CU × $0.20 per 1M CU, from $1 per 5M CU (C10) |
| dRPC | $6.00 per 1M requests | $6.00 (unchanged) | 20 CU × $0.30 per 1M CU (C9) |
| Ankr PAYG | $20.00 | $20.00 (unchanged) | 200 credits × $0.10 per 1M credits = $0.00002 per call (Table A) |
| Chainstack | $2.45 to $2.50 (plan list ÷ included requests) | PAYG **$2.50** (unchanged in effect) | 1 request per call × $2.5 per 1M requests (C4) |

These figures ignore plan minimums, rate limits, range caps, result caps, archive access and free allowances. A provider with a 10-block range cap needs many more calls for the same history than one with a 10,000-block cap, so the cheapest line here is not the cheapest indexer. The real cost of an indexer has not been measured.

## Still unverified (2026-12-15)

- Alchemy and Chainstack service clauses; Ankr terms (403).
- dRPC's paid block-range cap, and whether a dRPC reply at the 10,000-entry cap errors or truncates.
- NodeReal block-range and result caps; NodeReal standard plan prices.
- Etherscan v2 `logs` record cap per call.
- QuickNode's "Logs" plan row, which reads –, 1 hour, 1 day, 1 day, 1 day, 14 days. Its placement suggests log retention, but that is not confirmed.
- DexScreener's 300 rpm for pairs.
- Where the baseline's Alchemy $0.525 came from.
