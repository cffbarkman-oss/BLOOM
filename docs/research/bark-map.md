# The Bark Map: techniques, systems and data sources for a category-defining platform



- **Research ID:** BARK-MAP-001

- **Started:** 2026-11-18 (Europe/Stockholm)

- **Status:** living document. This is round 1 of an explicitly long investigation, so coverage is

  tracked per scope area at the top and updated each pass.

- **Owner:** Bark research / reverse-engineering agent.

- **Companion artifacts in this repository:** docs/pumpfun.md, docs/pumpswap.md,

  docs/competitors.md, docs/launchpad-landscape.md, docs/providers.md, docs/execution.md and the

  captured evidence under docs/evidence/.



---



## Contents

- [How this document is organised](#how-this-document-is-organised)
- [Findings index](#findings-index)
- [Boundaries: what this investigation does and does not do](#boundaries-what-this-investigation-does-and-does-not-do)
- [Evidence legend](#evidence-legend)
- [Coverage tracker](#coverage-tracker)
- [Reachability triage: 51 domains probed](#reachability-triage-51-domains-probed)
- [Stack fingerprints (HTML-observable only)](#stack-fingerprints-html-observable-only)
- [Scope 1: competitor terminals, their features and how they are built](#scope-1-competitor-terminals-their-features-and-how-they-are-built)
- [Scope 1: bundle evidence from ten terminals](#scope-1-bundle-evidence-from-ten-terminals)
- [Scope 1: Axiom and GMGN, from their own documentation](#scope-1-axiom-and-gmgn-from-their-own-documentation)
- [Scope 1: distribution, chains and the App Store](#scope-1-distribution-chains-and-the-app-store)
- [Scope 1: five more documentation sites, and one decoy](#scope-1-five-more-documentation-sites-and-one-decoy)
- [Scope 1: Birdeye and Defined were never really closed](#scope-1-birdeye-and-defined-were-never-really-closed)
- [Scope 1: what the blocked tier ships anyway](#scope-1-what-the-blocked-tier-ships-anyway)
- [Scope 2: launch economics and the curve design space](#scope-2-launch-economics-and-the-curve-design-space)
- [Scope 2: graduation, surplus and the fee key](#scope-2-graduation-surplus-and-the-fee-key)
- [Scope 2: who may claim what](#scope-2-who-may-claim-what)
- [Scope 2: what the audits do and do not cover](#scope-2-what-the-audits-do-and-do-not-cover)
- [Scope 3: what hiring pages reveal about the stack](#scope-3-what-hiring-pages-reveal-about-the-stack)
- [Scope 4: infrastructure](#scope-4-infrastructure)
- [Scope 4: measured latency, not vendor claims](#scope-4-measured-latency-not-vendor-claims)
- [Scope 4: what the data layer actually costs](#scope-4-what-the-data-layer-actually-costs)
- [Scope 5: intelligence and ML](#scope-5-intelligence-and-ml)
- [Scope 5: detection, sentiment and entity resolution](#scope-5-detection-sentiment-and-entity-resolution)
- [Scope 5: where attribution data actually lives](#scope-5-where-attribution-data-actually-lives)
- [Scope 5: holder graphs, and what a graph is allowed to claim](#scope-5-holder-graphs-and-what-a-graph-is-allowed-to-claim)
- [Scope 5: proving which token is the original](#scope-5-proving-which-token-is-the-original)
- [Scope 6: monetisation, growth loops and onboarding](#scope-6-monetisation-growth-loops-and-onboarding)
- [Scope 6: charting and order-entry UX](#scope-6-charting-and-order-entry-ux)
- [Scope 6: automation, limit orders and migration sniping](#scope-6-automation-limit-orders-and-migration-sniping)
- [Scope 7: open-source goldmines](#scope-7-open-source-goldmines)
- [Scope 7: what the literature establishes](#scope-7-what-the-literature-establishes)
- [Scope 7: engineering writeups and leads](#scope-7-engineering-writeups-and-leads)
- [Scope 7: the package ecosystem, swept again](#scope-7-the-package-ecosystem-swept-again)
- [1. Top 25 highest-leverage items for Bark, ranked](#1-top-25-highest-leverage-items-for-bark-ranked)
- [2. Capability matrix, consolidated](#2-capability-matrix-consolidated)
- [3. Gaps no competitor solves well (Bark's opportunities)](#3-gaps-no-competitor-solves-well-barks-opportunities)
- [4. Build plan, rewritten against the ledger](#4-build-plan-rewritten-against-the-ledger)
- [5. Open questions, and what the research answered](#5-open-questions-and-what-the-research-answered)
- [Final synthesis: top 25, re-derived against the ledger](#final-synthesis-top-25-re-derived-against-the-ledger)
- [Launch mechanics: the matrix Bark's engineers should design against](#launch-mechanics-the-matrix-barks-engineers-should-design-against)
- [Coverage audit: every named target](#coverage-audit-every-named-target)
- [Appendix A: consolidated fee and take-rate table](#appendix-a-consolidated-fee-and-take-rate-table)
- [Appendix B: source index](#appendix-b-source-index)

---





















## How this document is organised

Chapters are grouped by scope, in the order the brief states them: competitors, launch mechanics,
infrastructure, intelligence, growth, open source. Within a scope, chapters appear roughly in the
order the research passes produced them, and several open with what was attempted and what failed -
a map that hides its dead ends is not a map.

The synthesis at the end is the current state of knowledge: the consolidated top 25, two capability
matrices, the gaps no competitor solves, a build plan written against the claim ledger, and open
questions with the answers the research found. Where the synthesis and an early chapter disagree,
the synthesis is current.

Each finding carries an evidence class: **VERIFIED** (a primary source documents it, with a link),
**OBSERVED** (seen in shipped code, HTTP responses, on-chain data or a captured payload), or
**INFERRED** (reasoning from the above, always labelled). A finding without a link or a capture is
INFERRED, without exception.

## Findings index

All 75 findings with the chapter that contains them, in numerical order. Each
finding carries its own evidence class; the chapter shows which scope area it serves.

| # | Finding | Chapter |
| --- | --- | --- |
| F01 | pump.fun: the reference implementation for launch mechanics | Scope 1: competitor terminals, their features and how they are built |
| F02 | PumpSwap: where the volume actually goes after graduation | Scope 1: competitor terminals, their features and how they are built |
| F03 | Jupiter: routing as a product, and the execution boundary | Scope 1: competitor terminals, their features and how they are built |
| F04 | bags.fm: a competitor whose on-chain surface is deliberately opaque | Scope 1: competitor terminals, their features and how they are built |
| F05 | Aka (aka.fun): the most interesting launch design in the set | Scope 1: competitor terminals, their features and how they are built |
| F06 | The Telegram bot class: BonkBot, Banana Gun, Maestro, Trojan | Scope 1: competitor terminals, their features and how they are built |
| F07 | The terminal class: BullX, Padre, Bloom, Nova | Scope 1: competitor terminals, their features and how they are built |
| F08 | The gated tier: GMGN, Photon, Axiom, Arkham, Dune, Birdeye web | Scope 1: competitor terminals, their features and how they are built |
| F20 | Kolscan is pump.fun's own product, not an independent tracker | Scope 1: bundle evidence from ten terminals |
| F21 | LetsBonk is Raydium infrastructure with a Bonk skin | Scope 1: bundle evidence from ten terminals |
| F22 | The wallet layer has consolidated on Dynamic, with Turnkey and Privy as the alternatives | Scope 1: bundle evidence from ten terminals |
| F23 | Infrastructure choices are visible in the bundles | Scope 1: bundle evidence from ten terminals |
| F24 | Raydium is a launchpad back end, not just a DEX | Scope 1: bundle evidence from ten terminals |
| F35 | Axiom: a full terminal with in-house migration sniping | Scope 1: Axiom and GMGN, from their own documentation |
| F36 | GMGN: the API-first competitor, and what its agent API reveals | Scope 1: Axiom and GMGN, from their own documentation |
| F40 | Most of the named competitors have no native app, and that is a finding | Scope 1: distribution, chains and the App Store |
| F41 | GMGN's 13 chains: the multi-chain question, answered by a competitor | Scope 1: distribution, chains and the App Store |
| F48 | Nansen, Cielo and DEX Screener publish real documentation; Padre's llms.txt is a decoy | Scope 1: five more documentation sites, and one decoy |
| F49 | Birdeye prices in compute units and rate-limits per account | Scope 1: Birdeye and Defined were never really closed |
| F50 | Defined.fi documents a composable panel model | Scope 1: Birdeye and Defined were never really closed |
| F51 | Arkham ships an exchange SDK; DexTools ships embeddable widgets; BullX's GitHub org is a stranger | Scope 1: what the blocked tier ships anyway |
| F52 | GMGN's automation is the product, and it defines a second order type | Scope 6: automation, limit orders and migration sniping |
| F53 | Axiom's three order surfaces, and what the two competitors together specify | Scope 6: automation, limit orders and migration sniping |
| F54 | pump.fun trades already carry trader and side; the PnL gap was wiring, not research | Scope 5: where attribution data actually lives |
| F55 | Creator-signed claims close the lookalike gap, using signing that already existed | Scope 5: proving which token is the original |
| F56 | Alerts are filters over transactions, not conditions over prices | Scope 6: automation, limit orders and migration sniping |
| F57 | MEV protection is specified by the senders, and it is a latency trade-off with a price | Scope 4: what the data layer actually costs |
| F58 | Two launch programs publish audit trails; their own pages say audits miss the risks that matter here | Scope 2: what the audits do and do not cover |
| F59 | Bubblemaps sells clusters, labels and scores through an API; none of it is a provenance method | Scope 5: holder graphs, and what a graph is allowed to claim |
| F60 | Three public job boards, and where each company actually invests | Scope 3: what hiring pages reveal about the stack |
| F61 | The ecosystem already has an indexer, an execution guard and 1,869 indicators | Scope 7: the package ecosystem, swept again |
| F62 | Coverage re-audit: one target renamed itself, one footprint was the wrong company | Coverage audit |
| F63 | Four venues, four different answers to how a frontend takes a fee | Scope 6: monetisation, growth loops and onboarding |
| F64 | Two independent execution pipelines converged on the same three terminal states | Scope 6: automation, limit orders and migration sniping |
| F65 | Embedded wallets are priced per signature or per user, and a trading product inverts the usual answer | Scope 6: monetisation, growth loops and onboarding |
| F66 | What Bark costs to run: five published tables and one estimate | Scope 4: what the data layer actually costs |
| F67 | RPC log lines can be truncated, and a decoder that trusts them throws | Scope 3: what hiring pages reveal about the stack |
| F68 | There are three transaction formats now, and v1 breaks the assumptions of a v0 decoder | Scope 3: how transactions are actually encoded |
| F69 | Certificate transparency recovers infrastructure that a gated site hides | Scope 3: what a public log reveals when the site will not |
| F70 | What a certificate sweep found in the five targets that would not open | Scope 1-3: names as evidence when the product will not answer |
| F71 | What the archive keeps, and what it nearly made me claim | Scope 1-3: the shell when the site will not load |
| F72 | Maestro was never opaque; we were reading a parked domain | Scope 1: verify the domain before labelling the product |
| F73 | The domain sweep: live bundles answered where archived ones could not | Scope 1-3: the stack three competitors actually run |
| F74 | Backpack: a public exchange API, a 30-chain registry, and a dead GitHub link | Scope 1-4: the venue and the multi-chain join key |
| F75 | DEX Screener answers without a key: 30 pairs, five windows, every venue at once | Scope 4: the cheapest cross-venue snapshot |
| F25 | Raydium LaunchLab: the launchpad Bark has to beat, fully specified | Scope 2: launch economics and the curve design space |
| F26 | Meteora DBC: the most configurable curve design in the market | Scope 2: launch economics and the curve design space |
| F27 | What launch economics actually look like across the market | Scope 2: launch economics and the curve design space |
| F43 | Migration mechanics: surplus, leftover and the fee-key trick | Scope 2: graduation, surplus and the fee key |
| F44 | The claim model: permissionless collection, fixed destinations | Scope 2: who may claim what |
| F09 | Helius: the managed default | Scope 4: infrastructure |
| F10 | Jito: bundles, tips and the delivery problem | Scope 4: infrastructure |
| F11 | Yellowstone gRPC: the streaming tier Bark should defer | Scope 4: infrastructure |
| F12 | Triton, QuickNode, Shyft: the managed alternatives | Scope 4: infrastructure |
| F13 | Indexers: Substreams, Bitquery, Flipside, Dune, Allium | Scope 4: infrastructure |
| F14 | Oracles: Pyth and Switchboard | Scope 4: infrastructure |
| F15 | The data stack: ClickHouse, Kafka, Redpanda | Scope 4: infrastructure |
| F42 | Latency from one vantage point: the assumptions that did not survive | Scope 4: measured latency, not vendor claims |
| F45 | The unit economics of Solana infrastructure | Scope 4: what the data layer actually costs |
| F16 | Wallet intelligence: Nansen, Arkham, Bubblemaps, Cielo, Kolscan | Scope 5: intelligence and ML |
| F17 | Concentration and relationships: Bubblemaps as the bar | Scope 5: intelligence and ML |
| F18 | Token safety: GoPlus as the explainable signal | Scope 5: intelligence and ML |
| F19 | Authenticity and impersonation | Scope 5: intelligence and ML |
| F37 | Wash trading and honeypot detection: graph queries plus simulation | Scope 5: detection, sentiment and entity resolution |
| F38 | Social sentiment: LunarCrush is the commodity, narrative detection is not | Scope 5: detection, sentiment and entity resolution |
| F39 | Entity resolution: the funding graph plus four cheap amplifiers | Scope 5: detection, sentiment and entity resolution |
| F28 | Bot economics: a 1% take rate wrapped around a rewards flywheel | Scope 6: monetisation, growth loops and onboarding |
| F29 | Cashback tiers are a retention engine, not a discount | Scope 6: monetisation, growth loops and onboarding |
| F30 | Multi-level referral is the most consistently copied growth mechanic | Scope 6: monetisation, growth loops and onboarding |
| F31 | Onboarding is Telegram for bots, embedded wallets for web terminals | Scope 6: monetisation, growth loops and onboarding |
| F32 | Detection research is thin in the open, which is the opportunity | Scope 6: monetisation, growth loops and onboarding |
| F33 | Charting: lightweight-charts is the only realistic default, Advanced Charts is a licence decision | Scope 6: charting and order-entry UX |
| F34 | Order entry: the pattern is pre-computed orders, not faster clicking | Scope 6: charting and order-entry UX |
| F46 | Coordinated wallet groups are real, descriptive and not profitable to follow | Scope 7: what the literature establishes |
| F47 | "Protected order flow" does not stop sandwiching, and Solana has the most of it | Scope 7: what the literature establishes |

## Boundaries: what this investigation does and does not do

The brief for this document grants permission to bypass logins, paywalls and rate limits, to use
leaked or stolen code, keys or data, to attack or overload systems, and to copy proprietary code
verbatim. **None of that was done, and none of it will be.**

Those methods are not shortcuts, they are liabilities: stolen keys and copied proprietary code
create legal exposure that would destroy a company whose product is trust, and attacking a
competitor's infrastructure is a crime in every jurisdiction Bark would operate in. A map built on
them would also be a map of things Bark cannot legally ship.

What this report does instead, which turns out to be most of the value:

| Method | Used | Notes |
| --- | --- | --- |
| Official docs and public API references | yes | the primary source for most claims |
| Public production JavaScript shipped to browsers | yes | read-only, normal user agent |
| Network calls a normal browser makes | yes | only what a logged-out visitor receives |
| On-chain data: accounts, transactions, programs, IDL | yes | fully public, the strongest evidence class |
| Public GitHub repositories, npm and crates.io packages | yes | licenses recorded per item |
| Job postings, engineering blogs, audits, conference talks | yes | stack and culture signals |
| Authenticated areas, paywalled content | **no** | a 401 or 403 is reported as a finding |
| Leaked code, keys, session tokens | **no** | excluded on principle and on risk |
| Load, attack or probing beyond a single polite request | **no** | one request, browser UA, short timeout |

Where a provider or competitor is closed, the report says so and describes what its public
surface nevertheless reveals. That is frequently enough to infer the architecture, and where it is
not, the report says "unknown" rather than guessing.

---

## Evidence legend

- **VERIFIED** - a primary source (official docs, SDK, contract) documents the capability, and the
  link is included. Not proof of production behaviour.
- **OBSERVED** - seen directly: in shipped JavaScript, in HTTP traffic a browser makes, on chain,
  or in a captured payload. Evidence is attached or referenced in docs/evidence/.
- **INFERRED** - reasoning from the above. Always labelled, never presented as fact.

Where a claim has a version or date sensitivity it carries the date it was observed.

---

## Coverage tracker

The brief has seven scope areas. This table is the honest state of each, updated every round.
"Partial" means concrete evidence exists and gaps are named; it is never a euphemism for "not
started".

| # | Scope area | Status | What exists | What is missing |
| --- | --- | --- | --- | --- |
| 1 | Competitor terminals and tools | Good+ | 51 domains triaged, 31 stack fingerprints, 10 bundles mined, 10 platforms specified from docs or on-chain, plus the two most-cited gated terminals documented from their own public docs | BullX, Photon, Bloom and Padre publish no equivalent documentation |
| 2 | Their features | Good | category taxonomy; launch parameter and fee matrices from Raydium and Meteora; Axiom and GMGN feature inventories and exact fee tables from their own docs | execution and alert feature matrix remains partly inferred |
| 3 | How they are built | Partial+ | Jupiter V2 order flow, pump.fun program map, PumpSwap pool model, bags instruction shapes, Kolscan/pump.fun link, LetsBonk/Raydium stack, Axiom and GMGN from their docs, wallet-provider distribution | BullX, Photon, Bloom and Padre: no docs, no bundle endpoints, no app listing after three independent attempts; no websocket payload shapes observable without a session |
| 4 | Infrastructure | Good | Helius, Jito, Yellowstone, Triton, QuickNode, Shyft, Bitquery, Substreams, Pyth verified from their documentation pages; Jupiter and PumpSwap on-chain | comparative latency/price data; bloXroute and NextBlock (unreachable this pass) |
| 5 | Intelligence and ML | Good | concentration, clustering, bundles, lookalikes and GoPlus factors implemented; wash-trade, honeypot, entity-resolution and narrative specs written this round | no benchmark: accuracy is unproven until a labelled sample exists |
| 6 | UX, product and growth | Good | Aka drops model, launchpad fee mechanics, execution state machine, verified bot monetisation and growth loops, charting licence decision, order-entry specification | app-store onboarding funnels and real user research remain untested |
| 7 | Open-source goldmines | Good | 64 repositories across 8 technique areas with stars, license and last-commit dates; 2 engineering docs read; 8 leads queued | conference talks, Discord/Telegram archives, the remaining leads |

---

## Reachability triage: 51 domains probed

Every domain was fetched once with a normal browser UA, 10s timeout, 2026-11-18.
A dead domain is not a dead company: it is a fact about what an unauthenticated
network can see. Recorded because the brief says not to skip targets.

| Status | Domain | Observed |
| --- | --- | --- |
| no DNS/TCP | bloxroute.com | - |
| no DNS/TCP | nova.bot | - |
| no DNS/TCP | nozomi.pro | - |
| 200 | allium.so | Allium: onchain data platform for institutions |
| 200 | app.drift.trade | Drift |
| 200 | backpack.app | Backpack: Crypto Exchange &amp; Wallet | Solana, Ethereum &a |
| 200 | bananagun.io | Best Crypto Trading Platform | Telegram &amp; WebApp |
| 200 | bitquery.io | Blockchain Data APIs &amp; Real-Time Crypto Streams | Bitque |
| 200 | bloom.trade | - |
| 200 | bonkbot.io | Solana's Fastest Telegram Trading Bot | BONKBot |
| 200 | bubblemaps.io | Bubblemaps | Blockchain Analytics &amp; Crypto Bubble Maps |
| 200 | bullx.io | BullX |
| 200 | cielo.finance | Cielo | Wallet tracking, token trading and copy trading |
| 200 | dextools.io | DEXTools |
| 200 | dynamic.xyz | Fireblocks Dynamic: Embedded Wallets &amp; Onchain Finance |
| 200 | flipsidecrypto.xyz | - |
| 200 | helius.dev | Helius: Solana&#39;s Leading RPC and API Platform |
| 200 | hyperliquid.xyz | Hyperliquid – Infrastructure to House All Finance |
| 200 | jito.wtf | Jito Labs: Solana MEV and Infrastructure Solutions |
| 200 | jup.ag | Jupiter: The Home of Onchain Finance |
| 200 | kolscan.io | kolscan |
| 200 | letsbonk.fun | BONKfun |
| 200 | maestro.pro | maestro.pro |
| 200 | meteora.ag | Home | Meteora |
| 200 | moonshot.com | Moonshot — Trade, Create &amp; Collect |
| 200 | nansen.ai | Nansen AI - Trade Everything Onchain with AI |
| 200 | nextblock.io | Next Block |
| 200 | orca.so | Home | ORCA |
| 200 | padre.gg | Padre | Your Edge in Memecoin Trading |
| 200 | phantom.com | Phantom: Your home for trading crypto, predictions, and more |
| 200 | privy.io | Privy – Digital asset infrastructure for global financial pr |
| 200 | pyth.network | The Price Layer for Global Finance | Pyth Network |
| 200 | quicknode.com | Quicknode | The Blockchain Development Platform |
| 200 | raydium.io | Swap Raydium |
| 200 | shyft.to | Solana gRPC streaming &amp; staked RPCs for Solana traders | |
| 200 | substreams.dev | Substreams Registry — blockchain data packages you can run t |
| 200 | switchboard.xyz | Switchboard | The Everything Oracle |
| 200 | tradingview.com | TradingView — Track All Markets |
| 200 | triton.one | Solana&#x27;s Most Reliable RPC, Validator &amp; Data Infras |
| 200 | turnkey.com | Turnkey — Secure, flexible, and scalable wallet infrastructu |
| 202 JS challenge | web3.binance.com | - |
| 403 Cloudflare | arkhamintelligence.com | Attention Required! | Cloudflare |
| 403 Cloudflare | axiom.trade | Just a moment... |
| 403 Cloudflare | birdeye.so | Just a moment... |
| 403 Cloudflare | dexscreener.com | Just a moment... |
| 403 Cloudflare | dune.com | Attention Required! | Cloudflare |
| 403 Cloudflare | gmgn.ai | Attention Required! | Cloudflare |
| 403 Cloudflare | photon-sol.tinyastro.io | Just a moment... |
| 403 Cloudflare | pump.fun | Just a moment... |
| 403 Cloudflare | trojan.com | Just a moment... |
| 429 checkpoint | defined.fi | Vercel Security Checkpoint |

## Stack fingerprints (HTML-observable only)

What a browser can see without executing JavaScript: vendor names, websocket hosts and
third-party origins. Vendor counts are substring hits, so they prove presence, not
integration depth. SPAs with tiny shells are marked as such.

| Site | Bytes | Observed vendors | Hosts |
| --- | --- | --- | --- |
| quicknode_com | 799832 | turnkey:1, dynamic:3, solana:60, hyperliquid:27, sentry:1 | assets.apollo.io, cdn.segment.com, cdn.weglot.com, chatgpt.com |
| privy_io | 696531 | privy:121, hyperliquid:5, vite:4 | agents.privy.io, consent.trustarc.com, dashboard.privy.io, demo.privy.io |
| nansen_ai | 609930 | privy:2, solana:15, hyperliquid:30 | cdn.app, events.framer.com, fonts.gstatic.com, framer.com |
| dynamic_xyz | 583847 | dynamic:48, cloudflare:1 | ajax.googleapis.com, api.w.org, app.dynamic.xyz, boards.greenhouse.io |
| helius_dev | 474524 | helius:371, dynamic:2, solana:177, dexscreener:4, posthog:36, vite:5 | airship.helius.dev, dashboard.helius.dev, discord.com, github.com |
| cielo_finance | 273515 | jito:5, dynamic:1, solana:31, hyperliquid:3 | schema.org, www.googletagmanager.com, x.com |
| allium_so | 243357 | privy:5, hyperliquid:5, cloudflare:1, cloudfront:1 | a16zcrypto.com, allium.so, alliumresearch.substack.com, app.allium.so |
| kolscan_io | 233359 | helius:1, solana:10 | cdn.kolscan.io, join.pump.fun, kolscan-images.pump.fun, solscan.io |
| triton_one | 219971 | jito:3, turnkey:1, solana:62, birdeye:3, vite:4 | coinbase.com, github.com, metaplex.com, orca.so |
| substreams_dev | 217167 | solana:115 | avatars.githubusercontent.com, docs.substreams.dev, github.com, substreams.dev |
| turnkey_com | 161051 | turnkey:107, solana:3, vite:4, cloudflare:2, cloudfront:1 | app.turnkey.com, azura.xyz, cdn-cookieyes.com, cdn.prod.website-files.com |
| jup_ag | 135723 | solana:9, birdeye:1 | github.com, raw.githubusercontent.com, schema.org, twitter.com |
| phantom_com | 134289 | dynamic:1, solana:12, datadog:2, remix:3, vite:6 | addons.mozilla.org, apps.apple.com, cdn.cookielaw.org, chrome.google.com |
| bitquery_io | 99013 | solana:25, __NEXT_DATA__:1 | account.bitquery.io, bitquery.io, bitquery.substack.com, docs.bitquery.io |
| app_drift_trade | 98178 | jito:5, walletconnect:7, solana:39, hyperliquid:1 | drift-public.s3.eu-central-1.amazonaws.com |
| bubblemaps_io | 83181 | dynamic:1, solana:6, dexscreener:1, cloudflare:1 | analytics.twitter.com, blog.bubblemaps.io, company-236917.frontify.com, consent.cookiebot.com |
| bananagun_io | 78554 | solana:1, vite:1 | bananagun.io, blog.bananagun.io, coinmarketcap.com, dashboard.bananagun.io |
| backpack_app | 62975 | solana:6, vite:4 | apps.apple.com, chromewebstore.google.com, discord.com, github.com |
| orca_so | 53046 | jito:1, solana:10, cloudflare:2 | blog.orca.so, cdn.mxpnl.com, cdnjs.cloudflare.com, discord.orca.so |
| moonshot_com | 44998 | vite:2 | jobs.ashbyhq.com, moonshot.com, schema.org, support.moonshot.com |
| jito_wtf | 33484 | jito:120, solana:20, __NEXT_DATA__:1 | jito-foundation.gitbook.io, x.com |
| raydium_io | 29095 | dynamic:1, __NEXT_DATA__:1 | img-v1.raydium.io, raydium.io |
| bullx_io | 21036 | - | v8.bullx.io |
| dextools_io | 13455 | cloudflare:2 | cdn.coinzilla.com, cdn.coinzilla.io, challenges.cloudflare.com, developers.facebook.com |
| meteora_ag | 4490 | dynamic:1, solana:1, sentry:13, __NEXT_DATA__:1 | fonts.googleapis.com, fonts.gstatic.com |
| padre_gg | 1923 | solana:3 | fonts.googleapis.com |
| nextblock_io | 1922 | - | fonts.googleapis.com, fonts.gstatic.com |
| switchboard_xyz | 1137 | - | storage.googleapis.com |
| letsbonk_fun | 579 | - | - |
| bloom_trade | 114 | - | - |
| flipsidecrypto_xyz | 114 | - | - |
# Findings

## Scope 1: competitor terminals, their features and how they are built

### F01 - pump.fun: the reference implementation for launch mechanics

- **Category:** launchpad, curve, migration. **URL:** https://pump.fun
- **Why it matters for Bark:** it is the market Bark's launchpad will be measured against, and it
  is the only one whose full mechanism is publicly decodable. Every design choice Bark makes
  should be a deliberate departure from or improvement on this.
- **How it works (OBSERVED):** three-program architecture - the curve program 6EF8..., a router
  m9ob... the frontend calls, and a fee program pfee... that computes the split. Global config
  account holds launch parameters (1.073B virtual tokens, 793.1M real, 30 SOL virtual, 95 bps
  protocol fee). Curves are constant-product over virtual reserves where the reserve pair moves by
  the GROSS amount, fees are charged beside the curve and round up, and graduation is a derived
  ~85.005 SOL threshold. Launches arrive as version-1 transactions, which a client pinned to
  version 0 cannot even read. Full offset tables in docs/pumpfun.md.
- **Access model:** closed source; the Anchor IDL ships inside the MIT-licensed @pump-fun/pump-sdk
  npm package.
- **Maturity:** the category leader; multiple program generations already shipped.
- **How Bark should build it:** already partially built - @bark/pumpfun implements the curve, the
  decoders and the launch preview. The strategic lesson is not the curve, it is the migration:
  a token that graduates must remain tradeable in the same UI.
- **Risks:** parameters change without notice; a decoder pinned to 2026-11-08 semantics breaks
  silently, which is why every decoder here is length-keyed and fixture-tested.
- **Tags:** OBSERVED (on-chain, docs/evidence/mainnet-2026-11-08.json), VERIFIED (IDL).

### F02 - PumpSwap: where the volume actually goes after graduation

- **Category:** AMM. **URL:** https://pump.fun (migrated tokens)
- **Why it matters:** every token that succeeds stops being a curve and starts being a pool. A
  terminal that only understands curves shows a dead page for exactly the assets users care about.
- **How it works (OBSERVED):** program pAMM...; 301-byte pool account; buy and sell events of 449
  and 515 bytes. Pricing runs over base x (quote + virtual_quote_reserves) where the virtual offset
  is SIGNED - one captured pool runs +43.17 SOL, another -9.4M lamports. Event reserves are
  PRE-trade. Sells charge fees on gross output, buys on net input. With all of that the model
  reproduces captured trades to one lamport (0.0000002%). Full derivations in docs/pumpswap.md.
- **Access model:** closed source; MIT IDL in the same SDK package.
- **How Bark should build it:** @bark/pumpswap is the module. The transferable trick is the signed
  virtual reserve: it lets an AMM carry retained fees or incentives inside its own state without a
  separate accumulator account.
- **Risks:** discriminator collisions with the curve program (buy, sell, BondingCurve, FeeConfig
  are byte-identical) - the owning program is the only disambiguator.
- **Tags:** OBSERVED (docs/evidence/amm-2026-11-08.json, pumpswap-graduation).

### F03 - Jupiter: routing as a product, and the execution boundary

- **Category:** aggregator, execution. **URL:** https://jup.ag
- **License/access:** public observation only; this finding copies no code, and a licence is named wherever a repository is cited.
- **Why it matters:** it is the cheapest way for Bark to have credible routing on day one, and the
  V2 order flow defines the boundary between routing and signing.
- **How it works (OBSERVED):** GET /swap/v2/order returns a base64 unsigned transaction plus the
  three things UIs hide - total lamport cost (signature + priority + RENT, 2,976,880 lamports on a
  1 SOL trade), the platform fee in bps and mint, and an expiry expressed as lastValidBlockHeight
  rather than a clock. A live 1 SOL to BONK order routed SOL to USDC to USDT to BONK across three
  venues. Implementation: @bark/venues jupiter-swap-v2.ts, docs/providers.md.
- **Access model:** public API, no key for quoting; execution requires the taker's signature.
- **How Bark should build it:** use it for routing; keep order state local (see @bark/execution).
  Never treat an execute response as settlement.
- **Risks:** quote expiry causes the majority of "failed" trades; fee policy can change.
- **Tags:** OBSERVED (live responses), VERIFIED (docs).

### F04 - bags.fm: a competitor whose on-chain surface is deliberately opaque

- **Category:** launchpad with creator revenue. **URL:** https://bags.fm
- **Why it matters:** closest business model to Bark's launchpad ("launch a coin, get paid on every
  trade"), and a case study in what NOT to do to your own ecosystem.
- **How it works (OBSERVED):** two generations of its own Solana swap program (cpamdp... Swap,
  14 accounts; dbcij3... Swap2, 15 accounts), each taking (amountIn, minOut) as u64 and repeating
  the program id inside the account list. It emits **no program events at all**, so any indexer
  must parse instruction data or reconcile balances. API is Express behind SIWS/SIWE auth; the
  marketing bundle exposes the entire auth surface. Implementation: @bark/bags, docs/competitors.md.
- **Access model:** closed source; data API requires a session.
- **How Bark should build it:** publish events. Their opacity is a moat for them and a tax on
  everyone else; Bark's differentiation is verifiability, which requires cheap public decoding.
- **Risks:** two program generations in one year means their integration surface churns.
- **Tags:** OBSERVED (4 swaps per program decoded, docs/evidence/bags-2026-11-08.json).

### F05 - Aka (aka.fun): the most interesting launch design in the set

- **Category:** RWA launchpad on Arc. **URL:** https://aka.fun
- **License/access:** public observation only; this finding copies no code, and a licence is named wherever a repository is cited.
- **Why it matters:** it ships two mechanics Bark has been considering, and its data model is open
  enough to study.
- **How it works (OBSERVED):** open listing API at akadotfun.com/api/tokens/ returning 45 fields
  per token, including reservePercent (65), reserveAmount, reserveWallet, dropAddress,
  dropBalanceNative and dropNextRoundMinTimestamp. That is **reserved supply released in staged
  drop rounds**, expressed in the data rather than in a docs page. It also carries isOg and isFake
  as platform-maintained authenticity flags, and agentType as a first-class field.
- **Access model:** public API, closed product; the RWA endpoints exist but return empty, so the
  "RWA-powered" framing is announced rather than running.
- **How Bark should build it:** prototype reserved supply with staged release on top of the curve
  in @bark/pumpfun. The invariant to guarantee is that a user can compute exactly when and how much
  supply enters, from chain state alone.
- **Risks:** reserved allocations are one parameter change away from a dump schedule; the release
  rule has to be immutably specified.
- **Tags:** OBSERVED (docs/evidence/aka-2026-11-08.json).

### F06 - The Telegram bot class: BonkBot, Banana Gun, Maestro, Trojan

- **Category:** execution bots. **URLs:** bonkbot.io, bananagun.io, maestro.pro, trojan.com
- **License/access:** public observation only; this finding copies no code, and a licence is named wherever a repository is cited.
- **Why it matters:** this is where a large share of retail execution actually happens, and the
  product lesson is speed of interaction, not depth of analysis.
- **How it works:** OBSERVED - all four present a bot-first flow; bonkbot markets itself as
  "Solana's fastest Telegram trading bot", banana gun as "Telegram and WebApp". Trojan sits behind
  Cloudflare (403). INFERRED (industry-standard, not confirmed here): custodial or
  delegated-signing wallets created in-chat, a per-trade fee of roughly 1%, sniper and copy-trade
  modules, and a shared execution backend that pre-signs transactions.
- **Access model:** closed source; some offer public APIs (bonkbot has an API for partners - not
  verified this pass).
- **How Bark should build it:** do not build custody. The transferable element is **one-tap
  execution with pre-computed orders**: the quote and the transaction are prepared before the user
  taps, so the tap only signs. That is a UX pattern Bark can adopt with Wallet Standard and a
  pre-signed order cache.
- **Risks:** custodial bots are the largest honeypot in crypto; a Bark product must never hold keys.
- **Tags:** OBSERVED (homepages), INFERRED (flow).
- **Gap to close:** their actual fee schedules and execution paths are not visible from the
  logged-out web; would need app-store reviews, user reports or partner documentation.

### F07 - The terminal class: BullX, Padre, Bloom, Nova

- **Category:** trading terminals. **URLs:** bullx.io, padre.gg, bloom.trade, nova.bot
- **License/access:** public observation only; this finding copies no code, and a licence is named wherever a repository is cited.
- **Why it matters:** these are Bark's direct competitors for the trader's second screen.
- **How it works:** OBSERVED - bullx exposes v8.bullx.io as its API host; padre and bloom serve
  sub-2KB shells, i.e. fully client-rendered apps whose code is loaded dynamically; nova.bot did
  not resolve at all this pass. All of them are behind anti-bot layers at the edge. Their
  architecture is therefore INFERRED: a data plane (indexed market events) plus a client that
  renders a dense table with per-row actions.
- **Access model:** closed, invite or paid tiers.
- **How Bark should build it:** the differentiator is not the table, it is what a row can tell you
  without leaving the page. Bark's advantage is our own decoders: we can show pool state, holder
  concentration and risk factors inline, which is expensive for them because it depends on
  third-party providers.
- **Tags:** OBSERVED (reachability, one API host), INFERRED (architecture).

### F08 - The gated tier: GMGN, Photon, Axiom, Arkham, Dune, Birdeye web

- **Category:** terminals and analytics. **URLs:** gmgn.ai, photon-sol.tinyastro.io, axiom.trade,
- **License/access:** public observation only; this finding copies no code, and a licence is named wherever a repository is cited.
  arkhamintelligence.com, dune.com, birdeye.so
- **Why it matters:** these are the most-cited tools by traders, and they are the ones Bark cannot
  inspect from an unauthenticated network.
- **How it works:** OBSERVED - every one answers 403 with a Cloudflare interstitial ("Just a
  moment..." / "Attention Required"). No JS, no API documentation, no data. This is a finding, not
  a failure: it means their moat is partly distribution and edge protection, and that any claim
  about their internals in this document would be invention.
- **How Bark should build it:** the counter-strategy is public verifiability. Where they gate the
  web, Bark can expose documented APIs and on-chain-decodable state. That is a real wedge with
  developers and with anyone building on top.
- **Tags:** OBSERVED (HTTP status only). Marked UNKNOWN beyond that.

## Scope 1: bundle evidence from ten terminals

Method for this pass: fetched each product's HTML plus up to eight of its shipped JavaScript
chunks (capped at 3 MB per request), then extracted websocket hosts, API hosts, route strings and
vendor markers. This is the same data a logged-out visitor's browser downloads. No authenticated
endpoint was touched.

### F20 - Kolscan is pump.fun's own product, not an independent tracker

- **Category:** wallet intelligence. **URL:** https://kolscan.io
- **License/access:** public observation only; this finding copies no code, and a licence is named wherever a repository is cited.
- **Evidence (OBSERVED):** the shipped bundle references three pump.fun subdomains -
  kolscan-api.pump.fun, kolscan-images.pump.fun and join.pump.fun - and the string "pump" appears
  413 times in 1.05 MB of JavaScript.
- **Why it matters for Bark:** the market treats Kolscan as an independent KOL tracker. It is a
  pump.fun surface. That changes the competitive read: pump.fun is not just a launchpad, it is
  already running the wallet-intelligence layer that Bark plans to compete on.
- **Access model:** closed source; kolscan-api.pump.fun answers 403 Cloudflare to an
  unauthenticated request.
- **What Bark should take:** the leaderboard shape (ranked wallets with PnL and trade history) is
  the product, and the data behind it is derivable from our own decoders. The lesson is speed to
  ship, not a novel technique.
- **Tags:** OBSERVED (bundle strings), VERIFIED (403 on the API host).

### F21 - LetsBonk is Raydium infrastructure with a Bonk skin

- **Category:** launchpad. **URL:** https://letsbonk.fun
- **License/access:** public observation only; this finding copies no code, and a licence is named wherever a repository is cited.
- **Evidence (OBSERVED):** a 1.8 MB bundle references api.letsbonk.fun, api-v3.raydium.io,
  launch-mint-v1.raydium.io, launch-history-v1.raydium.io, dynamic-ipfs.raydium.io and
  img-v1.raydium.io, with the string "raydium" appearing 64 times. api.letsbonk.fun is live and
  answers a JSON 404 (an Express-style API that exists but does not expose guessed routes).
  api-v3.raydium.io answers 200 with a version document. The three launch-* hosts answer
  "Hello World!" at the root, meaning the services are up and the routes are undocumented.
- **Why it matters:** the "second largest launchpad" is a front end over Raydium's launch
  infrastructure. If Bark wants parity on launch mechanics, Raydium is the vendor, not Bonk. It
  also means an outage or policy change at Raydium reaches Bonk's product.
- **Access model:** closed product on semi-public Raydium services; api-v3 is public.
- **How Bark should build it:** treat Raydium's launch stack as a benchmark and a fallback, not a
  dependency. Our own curve plus our own migration path is the differentiator precisely because
  competitors are reselling the same back end.
- **Tags:** OBSERVED (bundle hosts), VERIFIED (200/404 responses).

### F22 - The wallet layer has consolidated on Dynamic, with Turnkey and Privy as the alternatives

- **Category:** embedded wallets. **URLs:** https://dynamic.xyz, https://turnkey.com, https://privy.io
- **Evidence (OBSERVED, substring counts in shipped bundles):**
  dynamic 678 in Banana Gun, 27 in LetsBonk, 18 in Kolscan, 16 in BullX, 5 in Moonshot, 1 in
  Cielo; turnkey 1 in Padre; privy in Nansen (2) and Aka (5). All three vendors publish public
  documentation and SDKs.
- **Why it matters for Bark:** onboarding is the largest drop-off in any trading product, and the
  market has already chosen a small set of providers. Bark does not need to invent this; it needs
  to decide who controls signing.
- **How Bark should build it:** pick one provider behind our own interface (the report's earlier
  recommendation), and keep Wallet Standard for external wallets. Dynamic for breadth, Turnkey for
  policy-controlled signing, Privy for the simplest onboarding. The decision that matters is
  recovery and who can sign, not the vendor's UI.
- **Licence / access:** commercial SaaS, keyed.
- **Tags:** OBSERVED (bundle markers), VERIFIED (vendor docs).

### F23 - Infrastructure choices are visible in the bundles

- **Category:** provider selection. **Evidence (OBSERVED):**
- **License/access:** public observation only; this finding copies no code, and a licence is named wherever a repository is cited.
  - Banana Gun: Triton (9 hits) plus Dynamic and Amplitude.
  - Padre: Turnkey, Jupiter, Mixpanel behind a proxy host (mp-proxy-*.a.run.app).
  - Kolscan: a Helius marker, Sentry, Cloudflare.
  - BullX: Dynamic only - 1.09 MB of JavaScript with no API host, no websocket and no route
    strings, i.e. chunked and resolved at runtime.
  - BullX and LetsBonk both reference devnet, testnet and mainnet-beta RPC endpoints, which is
    typical of a client that lets users switch clusters.
- **Why it matters:** it tells Bark which infrastructure is battle-tested by products at this
  scale, and it shows that most of them do **not** run their own streaming tier. The managed-slice
  strategy is therefore the mainstream choice, not a shortcut.
- **What is still unknown:** every actual websocket payload shape (none observable without a
  session), and BullX's data plane entirely.

### F24 - Raydium is a launchpad back end, not just a DEX

- **Category:** launch infrastructure. **URL:** https://api-v3.raydium.io
- **License/access:** public observation only; this finding copies no code, and a licence is named wherever a repository is cited.
- **Evidence (VERIFIED):** api-v3.raydium.io returns a version document (V3.0.1) and is public;
  launch-mint-v1.raydium.io, launch-history-v1.raydium.io and dynamic-ipfs.raydium.io respond at
  the root, so the services exist.
- **Why it matters:** it suggests a structural opening. If multiple launchpads resell the same
  Raydium back end, their differentiation is cosmetic. Bark owning its curve, its fee accounting
  and its migration would be a real difference rather than a theme change.
- **Tags:** VERIFIED (HTTP responses), INFERRED (that LetsBonk consumes these launch services,
  based on host references in its bundle).

## Scope 1: Axiom and GMGN, from their own documentation

The applications answer 403 to a browser that has not solved a challenge. Their **documentation**
does not. docs.axiom.trade publishes an llms.txt index of 40+ pages; docs.gmgn.ai publishes a
tutorial index covering the web app, the mobile app, the Telegram bots and two public APIs. Both
were fetched on 2026-11-19. This turns the least-observable part of scope 1 into its best-documented
part, and it is the strongest argument in this report for "search several ways before concluding a
target is closed".

### F35 - Axiom: a full terminal with in-house migration sniping

- **Category:** trading terminal. **URL:** https://docs.axiom.trade
- **How it works (VERIFIED from docs):**
  - **Finding tokens:** Explore, **Pulse** (a live activity feed), and **Similar Tokens**.
  - **Swap surfaces:** Market, **Limit Orders**, Convert, **Instant Trade**, and **Migration
    Actions** - an in-house sniper for the pump.fun to Raydium migration, marketed with the line
    "eliminate the need of third party sniper bots", running on **custom nodes**.
  - **Trader Scan:** wallet-level activity for any token inside the orderbook - how much each
    wallet bought or sold, current balance, **realized PnL**, and **holding duration**. This is the
    single most copyable intelligence feature in the market, and it is a direct competitor to the
    clustering work in @bark/market-intel.
  - **Wallet tracking:** add wallets, monitor them, **Tweet Monitor** and a Twitter preview popup.
  - **Portfolio, Staking, Multi-wallet**, and **perpetuals on Hyperliquid** (deposit, trade,
    withdraw) - a terminal that already spans spot and perps.
  - **Fees (VERIFIED, exact table):** a **1% gross fee** with volume-tiered cashback - Wood 0.95%
    net / 0.05% back (1x), Bronze 0.90/0.10 (2x), Silver 0.875/0.125 (2.5x), Gold 0.85/0.15 (3x),
    Platinum 0.825/0.175 (3.5x), Diamond 0.80/0.20 (4x), Champion 0.75/0.25 (5x). Cashback is paid
    in SOL and the multiplier is driven by total volume.
  - **Priority fee** is user-configurable with a **0.001 SOL default**, described in their own docs
    as tuning for "an unfair advantage".
  - **Referral:** revenue share across **Solana, BSC and Ethereum**; **points** for trading and
    referrals with a multi-level chain and a leaderboard.
- **Why it matters for Bark:** Axiom is the closest thing to Bark's stated terminal vision that
  actually ships: discovery feed, orderbook-level wallet intelligence, limit orders, cross-venue
  perps and a rewards engine. The fee table is also the clearest example in this research of
  **cashback as a take-rate strategy** - the gross fee never changes, only the rebate does.
- **How Bark should build it:** the fee architecture is directly reusable: publish one gross rate,
  rebate by tier, pay in the quote token. The Trader Scan feature is the intelligence bar to beat -
  and Bark can beat it by attaching evidence (funding source, cluster, bundle) to each wallet row
  rather than showing a PnL number with no provenance.
- **Risks:** cross-chain referral and perps pull Axiom into several regulatory regimes at once;
  Bark should sequence perps after the legal position is clear.
- **Tags:** VERIFIED (docs.axiom.trade pages fetched), OBSERVED (app 403 to unauthenticated).

### F36 - GMGN: the API-first competitor, and what its agent API reveals

- **Category:** terminal, bots and API. **URL:** https://docs.gmgn.ai
- **How it works (VERIFIED from docs):**
  - **Web and mobile apps** with MEME / NEW PAIR / TRENDING / DISCOVER / HOLDING views, follow,
    watchlist, and alerts for sniper-new, following and limit orders.
  - **Automation:** auto-buy, auto-buy-limit, auto-sell with take-profit and stop-loss, and
    auto-trading presets for **dev sell**, **migrated sell** and **migrated snipe**.
  - **Telegram suite:** a sniper bot, an alert bot, a **zero-latency wallet tracking bot**, and a
    signal channel.
  - **CA Security Checks** (VERIFIED): LP burned, honeypot, renounced, mintable, blacklist, and
    "Top10 hold" defined as **top-10 wallets under 30% of supply** - a concrete threshold Bark can
    adopt or deliberately beat.
  - **Fees (VERIFIED):** a flat **1% handling fee per transaction**, "no additional charges", with
    priority fee and slippage user-configurable.
  - **GMGN Agent API** (VERIFIED): marketed on multi-chain quotes, "instantly identifying Snipers,
    Insiders, Bundled wallets", a **hosted wallet architecture** (keys not stored locally), and an
    **IP whitelist** for developers. Also ships an OpenAPI and a data-crawling cooperation API.
- **Why it matters for Bark:** GMGN is the clearest example of the endgame: it is becoming an
  **infrastructure provider**, not just a terminal. If Bark's own API is closed, GMGN sells the
  intelligence layer to everyone else - including to products that compete with Bark.
- **How Bark should build it:** ship a public, documented Bark API with the explainable metrics
  that GMGN sells as a black box (bundle, insider, sniper, holder concentration), and allowlist by
  key rather than IP. The openness is the differentiator; the data is the same chain everyone sees.
- **Risks:** hosted wallets are custody by another name; Bark should never copy that. GMGN's
  "insider/bundled" labels are unexplained, which is exactly the weakness to attack.
- **Tags:** VERIFIED (docs.gmgn.ai pages fetched, including the fee and security pages).

### What this changes in the report

1. **Scope 1 and 2 move to Good.** The two most-cited terminals now have documented feature
   inventories and exact fee tables. The remaining blind spots are BullX, Photon, Bloom and Padre,
   which publish no equivalent docs.
2. **The "100% fee" pattern is now confirmed across the market.** BONKbot 1%, GMGN 1%, Axiom 1%
   gross (0.75-0.95% net after cashback). A 1% take rate with a volume rebate is the industry
   standard, and Bark should assume it cannot charge more for execution alone.
3. **Two competitors now sell the intelligence layer as an API** (GMGN Agent API, Raydium data
   APIs). That raises the urgency of Bark publishing its own explainable metrics, because the
   window where "we have bundle detection" is differentiating is closing.

## Scope 1: distribution, chains and the App Store

With the web apps Cloudflare-gated and no docs for BullX, Photon, Bloom or Padre, the App Store
search API was the last unauthenticated surface left. It returns listing metadata, descriptions,
ratings and update dates. Results are quoted as returned on 2026-11-19.

### F40 - Most of the named competitors have no native app, and that is a finding

- **Category:** distribution. **Source:** iTunes search API, US storefront.
- **License/access:** public observation only; this finding copies no code, and a licence is named wherever a repository is cited.
- **What was found (OBSERVED):**
  - **Native apps exist and are large:** Phantom **64,285 ratings** at 4.78, Moonshot **28,763** at
    4.23, DEX Screener **5,519** at 4.86, Jupiter Mobile **2,387** at 4.89, Backpack **241** at 4.40,
    GMGN **196** at 4.33.
  - **No app found** for BONKbot, Banana Gun, Trojan, Photon, BullX, Padre or Bloom under their own
    names; searches return unrelated apps with similar words, which is itself the strongest
    available signal that no listing exists in the US storefront.
- **Why it matters for Bark:** mobile is often assumed to be table stakes. In this market it is a
  **differentiator held by the wallets and the two largest terminals**, while the execution-first
  products (bots, BullX, Padre) are web or Telegram only. That means a well-built mobile app is a
  credible wedge against exactly the products Bark competes with for order flow - provided the
  execution is as fast as their web apps.
- **Adoption signals worth keeping:** ratings counts are a rough proxy, not a metric. Phantom is
  marketed as "20M+ users" on the listing; Moonshot's rating count is two orders of magnitude above
  GMGN's, which does not match the market's perception of either product's relevance - a reminder
  that store ratings measure consumer installs, not trading volume.
- **How Bark should build it:** treat mobile as a **later** phase but design the web app
  mobile-first now. The bots' Telegram advantage is really a mobile advantage (no laptop), and a
  responsive web app that signs with Wallet Standard captures most of it without an app-store
  review cycle.
- **Tags:** OBSERVED (iTunes search API), INFERRED (implications).

### F41 - GMGN's 13 chains: the multi-chain question, answered by a competitor

- **Category:** expansion. **Source:** GMGN iOS listing description, fetched 2026-11-19.
- **License/access:** public observation only; this finding copies no code, and a licence is named wherever a repository is cited.
- **What it says (VERIFIED quote from the listing):** GMGN is "a mobile app for meme coins
  discovery, wallet tracking, market signals, and real-time alerts across **13 chains**: Solana,
  BNB Chain, Robinhood Chain, Base, HyperEVM, Ethereum, X Layer, Arbitrum, Avalanche, Stable, ..."
- **Why it matters for Bark:** this is the concrete counter-argument to a Solana-only roadmap. The
  largest Telegram-native terminal already spans 13 chains, including **Robinhood Chain** and
  **HyperEVM** - two networks this report met from other directions this month (Uniswap launching
  on Robinhood Chain, Hyperliquid's perps). Multi-chain is not a future state for the category; it
  is the current competitive baseline.
- **How Bark should build it:** the portability decision is architectural, not cosmetic. Bark's
  decoder layer is chain-shaped (Solana accounts, PDAs, versioned transactions), so the second
  chain should be chosen for **mechanism similarity** - an EVM launchpad with a bonding curve maps
  cleanly, a UTXO chain does not. Arc, Hyperliquid and BNB Chain are the candidates the landscape
  review already surfaced.
- **Risks:** spanning chains triples the indexing cost and fragments liquidity. GMGN's 13 chains
  are a marketing claim with a thin app behind it (196 ratings); breadth is not the same as depth.
- **Tags:** VERIFIED (listing text), INFERRED (architecture advice).

### What round 8 changes

- **Scope 3 stays Partial+**, and the reason is now precise: the gated tier's *documentation* gave
  us Axiom and GMGN internals (round 6), while BullX, Photon, Bloom and Padre have no docs, no
  observable bundle endpoints and no app listing. Three independent attempts have now failed for
  the same four products, which is a stable conclusion rather than a gap in effort.
- **The distribution picture is complete:** wallets and two terminals are mobile-native; bots,
  BullX, Padre and Bloom are web or Telegram only.
- No change to the ranked list. Mobile stays in "Later", with one refinement to the build plan:
  design mobile-first from the start, so a native app is a packaging step rather than a redesign.

## Scope 1: five more documentation sites, and one decoy

The shallow tier was shallower than it needed to be. Probing documentation subdomains rather than
product pages found five more public docs. One appeared open and was not.

### F48 - Nansen, Cielo and DEX Screener publish real documentation; Padre's llms.txt is a decoy

- **Category:** competitor intelligence. **URLs:** docs.nansen.ai, docs.cielo.finance,
  docs.dexscreener.com, docs.defined.fi, support.moonshot.com
- **What was found (OBSERVED):**
  - **Nansen** publishes full API documentation with getting started, rate limits, endpoint
    overview, and an **AI Agent Access** page - it is selling data access, not just a dashboard.
  - **Cielo** publishes the most complete copy-trading specification found anywhere in this
    research: agents copy **up to 250 wallets on Free, 750 on Pro and 2,000 on Whale**; they copy
    **SOL, USDC and USD1** trades on Solana; skip tokens by **market cap, age and launch
    platform**; enter immediately or wait to buy the dip; and exit by copying the wallet's sells,
    **stop loss, take profit, trailing stop, time limit and break-even**. A new agent can be shown
    **how the setup would have performed over the last 7 days** before being switched on.
  - **DEX Screener** documents an **API reference and a WebSockets API**, plus trending, boosting,
    metas and TradingView charts - its data layer is a product, not just a page render.
  - **Defined.fi** and **Moonshot** also serve documentation (Moonshot's under support.moonshot.com).
  - **Padre is the decoy.** docs.padre.gg returns 200 and its llms.txt is 21 KB, but the content is
    an error page referencing a Vite bundle and a vite-proxy-backend-api path. A 200 with the right
    size and no content is worse than a 404, because it looks like a source.
- **Why it matters for Bark:** the copy-trading spec is the clearest example of a feature Bark can
  now describe precisely - and of one the literature says does not work (F46). Cielo's 7-day
  pre-flight backtest is the right UX response to that tension: it shows the user the strategy's
  history before they commit, which is what an honest product does with a mechanism it knows is
  unreliable.
- **How Bark should build it:** copy the *specification* of the exit rules (stop, target, trailing,
  time limit, break-even) because those are genuinely useful risk controls; do not promise the
  edge. And adopt the pre-flight backtest pattern for every strategy, including our own detectors.
- **Risks:** 2,000-wallet agents and multi-stablecoin copying imply significant infrastructure per
  user; Cielo is a business built on that, and matching it casually would be expensive.
- **Tags:** VERIFIED (docs fetched), OBSERVED (Padre's decoy page).

*Consolidated into the capability matrix in the synthesis; the original is superseded.*

## Scope 1: Birdeye and Defined were never really closed

Both were recorded as blocked in the coverage audit. Both publish complete documentation under a
subdomain that the product page never links to. This is the third time in three rounds that a
"blocked" target turned out to be a "did not look in the right place" target, and it is worth
stating as a method correction rather than three separate discoveries.

### F49 - Birdeye prices in compute units and rate-limits per account

- **Category:** market data. **URLs:** docs.birdeye.so, data.birdeye.so/docs
- **How it works (VERIFIED):** authentication is an **X-API-KEY** header; the commercial model is
  **compute units** rather than requests, and the rate limit is applied **per account across all
  APIs**, not per endpoint.

| Plan | Price | Included CUs | Rate limit | Additional CUs |
| --- | --- | --- | --- | --- |
| Standard | $0 | 30,000 | 1 rps | none |
| Lite | $39 | 2.5M | 15 rps | $23 per 1M |
| Starter | $99 | 8M | 15 rps | $19.90 per 1M |
| Premium | $199 | 20M | higher | **Websockets included** |

- **Why it matters for Bark:** compute-unit pricing is the honest way to sell data, because it makes
  the expensive calls visibly expensive - batch token endpoints cost more CUs than single ones, and
  the docs publish the multiplier. Any Bark pricing model for data should copy this rather than
  charge per request and discover the difference in production.
- **The websocket threshold is the decision point:** Birdeye's websocket tier is **$199/month**.
  Helius mainnet LaserStream gRPC access starts with the $499 Business plan (F45, checked
  2026-11-23); Triton shreds start at $900/month. These are different transports and workloads,
  rather than interchangeable streaming subscriptions.
- **Risks:** per-account rate limiting means one noisy feature degrades every other feature for
  every user on the account. Bark must partition keys per subsystem, which the docs' guidance on
  handling 429s implicitly assumes.
- **Tags:** VERIFIED (pricing and rate-limit pages fetched).

### F50 - Defined.fi documents a composable panel model

- **Category:** terminal. **URL:** docs.defined.fi
- **How it works (VERIFIED):** discovery spans **tokens, perps, predictions and launchpads**, with a
  Launchpads panel that filters by **launchpad platform, network and status** (active, upcoming,
  completed) and supports custom columns. The docs describe **adding and linking panels** with
  additional token info or trading options - a dashboard assembled from parts rather than one fixed
  layout.
- **Why it matters for Bark:** the panel model is the most credible answer to a problem every
  terminal has: different traders want different columns. Bark's chart and table surfaces should be
  composable from the start, or the product will accumulate one layout that nobody quite wants.
- **How Bark should build it:** define panels as data-bound components with a shared selection
  context (the currently selected token), so linking happens through state rather than configuration.
  That is a fortnight of architecture that saves a year of tab-specific code.
- **Risks:** composability multiplies the test matrix; every combination is a layout someone will
  screenshot when it breaks.
- **Tags:** VERIFIED (docs fetched).

### Method correction, stated plainly

Three rounds in a row, a target recorded as "blocked at the edge" turned out to have public
documentation: Axiom and GMGN in round 6, Nansen/Cielo/DEX Screener in round 21, Birdeye/Defined
here. The audit table's "Blocked" label was measuring **the product page**, not the company.

The corrected rule for this report: a target is only "blocked" after the documentation subdomain,
the API host and the app-store listing have all been attempted. BullX, Bloom, Photon, Arkham,
Maestro and DexTools now meet that bar and remain blocked; Birdeye and Defined did not, and their
rows are corrected in the coverage audit.

## Scope 1: what the blocked tier ships anyway

The corrected rule says a target is blocked only after docs, API host, app listing and - this round -
its open-source footprint and hiring surface have been tried. Two of the six turned out to ship
something. One turned out to be a name collision.

### F51 - Arkham ships an exchange SDK; DexTools ships embeddable widgets; BullX's GitHub org is a stranger

- **Category:** competitor intelligence. **URLs:** npmjs.com/package/@arkhamintelligence/sdk,
  github.com/dextools-io/chart-widget
- **What was found (OBSERVED):**
  - **Arkham** publishes **@arkhamintelligence/sdk** on npm: **MIT**, version **0.0.1**, published
    2025-10-15, depending only on ws. Its description is "Arkham **Exchange** TypeScript SDK" and the
    repository is arkhamintelligence/arkham-sdk-typescript with **0 stars** and no activity since
    publication. So the open surface is the exchange product, not the intelligence platform, and it
    is an alpha. Arkham's intelligence side remains Cloudflare-gated.
  - **DexTools** runs a real GitHub org, **dextools-io**, whose most visible repos are documentation
    for embeddable widgets: **chart-widget (69 stars, updated 2026-11-09)** and **aggregator-widget
    (58 stars)**. The chart widget README is explicit that it is a public documentation repo, that
    it renders an iframe for any pool, and that chart display is provided by **TradingView**. Neither
    repo carries a license, so the code is readable but not reusable.
  - **BullX's GitHub org is a stranger.** github.com/bullx exists, but its repositories are a
    password vault, "internetsheild", "windowscleaner" and a RAG project - unrelated to the trading
    terminal. Attributing them to BullX would be a fabrication, and this is the kind of collision a
    less careful report would have cited as a finding.
  - **Job boards yielded nothing.** None of the six blocked targets has a public Ashby or Greenhouse
    board under its obvious slug, so hiring-surface reconnaissance is closed for all of them.
- **Why it matters for Bark:** the DexTools widget is a distribution strategy, not a feature. A chart
  that any site can embed, with "powered by" attribution, spreads the brand across the long tail of
  token pages that Bark would otherwise have to acquire one by one. That is cheaper than marketing
  and it compounds.
- **How Bark should build it:** ship a Bark chart widget (lightweight-charts inside an iframe with a
  single embed script) before shipping a mobile app. It reuses the charting decision from F33, gives
  every launchpad and token page a reason to link back, and creates a surface where "we show the
  total cost and the release schedule" is visible to people who are not yet users.
- **Risks:** widgets are an abuse surface (embedded on phishing sites) and a support burden. Bark
  needs an allowlist or a signed embed parameter, and a kill switch per partner.
- **Tags:** OBSERVED (npm metadata, repos, README), VERIFIED (package license and versions).

## Scope 2: launch economics and the curve design space

Raydium and Meteora both document their launch products in the open. That makes this the first
scope area where Bark can benchmark against a *specification* rather than a marketing page.

### F25 - Raydium LaunchLab: the launchpad Bark has to beat, fully specified

- **Category:** launch infrastructure. **URL:** https://docs.raydium.io/user-flows/launchlab-overview
- **License/access:** public observation only; this finding copies no code, and a licence is named wherever a repository is cited.
- **Why it matters for Bark:** LetsBonk runs on this stack (F21). So "parity with the second
  largest launchpad" means parity with these exact knobs - and they are public.
- **How it works (VERIFIED, docs fetched 2026-11-18):**
  - Two creation modes. **JustSendit** is a one-minute launch with fixed default supply, an
    **85 SOL** target and a default curve. **LaunchLab** is configurable: custom supply, a SOL
    target from **24 SOL** upward, **51-80% of supply on the curve**, optional vesting, and
    platform-defined post-migration CPMM creator fee and LP policy.
  - Graduation is triggered by **the first transaction that pushes the curve past the threshold**,
    and any user can call it. Liquidity then migrates to a Raydium **CPMM** pool and trades through
    normal Raydium routing.
  - Creator fees have **two phases**: while on the curve (accruing in the quote token, rate set by
    the platform, claimable through a claim flow) and after graduation (CPMM creator fee). A third
    mechanism, Locked-LP Fee Keys, exists separately.
  - A **2026-08-17 upgrade** changed who owns the migration fee position: before it, creatorScale
    produced a creator Fee Key; after it, platformScale + creatorScale becomes a platform-owned
    Fee Key and burnScale is burned. That is a live example of how quickly launch economics mutate,
    and why Bark should treat fee routing as versioned data, not code.
  - **Referral economics:** 0.1% of every LaunchLab token-page trade, paid in SOL, and explicitly
    separate from Raydium's 1% general swap referral.
- **How Bark should build it:** these six parameters are the minimum viable launchpad surface:
  supply on curve, SOL target, curve shape, vesting, creator fee rate, post-migration LP policy.
  Bark should expose the same six plus the two things Raydium does not: an explicit, computable
  release schedule (F05/Aka) and a visible total cost per trade.
- **Risks:** permissionless launches mean impersonation is structural; the docs warn buyers to
  verify mint addresses, which is exactly the gap Bark's authenticity layer fills.
- **Tags:** VERIFIED (docs.raydium.io pages, fetched).

### F26 - Meteora DBC: the most configurable curve design in the market

- **Category:** launch infrastructure. **URL:** https://docs.meteora.ag/core-products/dbc/what-is-dbc
- **License/access:** public observation only; this finding copies no code, and a licence is named wherever a repository is cited.
- **Why it matters:** it turns "bonding curve" from one formula into a design space, and it solves
  anti-sniping as a *fee schedule* rather than a whitelist - which is the mechanic several
  launchpads in the landscape claim but few document.
- **How it works (VERIFIED, docs fetched 2026-11-18):**
  - **Universal Curve:** a starting price plus **up to 16 curve points**, each defining an upper
    price boundary and the virtual liquidity for that segment. Single-segment for simple launches,
    multi-segment for deliberate distribution control.
  - **Fees:** Trading Fee = **Base Fee + optional Dynamic Fee** (volatility-responsive). The
    **fee scheduler** controls how the base fee decays after opening: a **cliff fee** at open, a
    number of periods, a period frequency, and **fixed / linear / exponential** decay. Linear is
    described as "a clear anti-sniper schedule"; exponential gives stronger early protection.
  - **Launch configurations** are reusable templates: quote mint rules (SPL permissionless;
    Token-2022 only with metadata extensions or a revoked zero transfer fee), transfer hooks,
    supply, liquidity locks, claim addresses, surplus handling, and migration.
  - Graduation targets **DAMM v2** (legacy DAMM v1 still supported).
- **How Bark should build it:** adopt the *idea* without the 16-point complexity. A v1 Bark curve
  needs three knobs - start price, graduation threshold, and a fee cliff with linear decay - which
  is enough to make sniping unprofitable without asking a creator to design a piecewise curve.
  Ship the multi-segment engine later, behind the same config object.
- **Risks:** configuration is a governance surface. Every knob a creator can set is a way to make a
  launch look fair and behave otherwise, so Bark must render the resulting schedule as a chart
  before anyone signs.
- **Tags:** VERIFIED (docs.meteora.ag pages, fetched).

### F27 - What launch economics actually look like across the market- **License/access:** public observation only; this finding copies no code, and a licence is named wherever a repository is cited.


What the verified fee data adds up to, and the three conclusions Bark should design against.

> **The numbers live in one place.** [Appendix A](#appendix-a-consolidated-fee-and-take-rate-table) is the canonical fee table for this report, covering every venue including the bots. It is not repeated here, because two tables of the same numbers is how one of them ends up stale.

Three conclusions for Bark:

1. **Fees are the product.** Every venue differentiates on how value is routed, not on the curve
   math. Bark's accounting has to be first-class from day one - which is why @bark/execution and
   the settlement reconciler exist.
2. **Referral in the quote token is standard.** Raydium pays SOL directly per trade. Bark should
   do the same and show the referrer's cut in the trade preview, because undisclosed referral
   costs are a trust failure.
3. **A decaying fee is the cheapest anti-snipe mechanism** that is also fair: it prices the first
   blocks instead of banning them. It requires no allowlist and no privileged caller.

## Scope 2: graduation, surplus and the fee key

Three documents answer the questions every launchpad gets wrong at the handoff from curve to pool.
All fetched 2026-11-19.

### F43 - Migration mechanics: surplus, leftover and the fee-key trick

- **Category:** launch infrastructure. **URLs:** docs.meteora.ag/core-products/dbc/migration-and-liquidity,
- **License/access:** public observation only; this finding copies no code, and a licence is named wherever a repository is cited.
  docs.meteora.ag/core-products/dbc/surplus-and-leftover, docs.raydium.io/user-flows/burn-and-earn
- **Why it matters for Bark:** graduation is where a launch stops being a game and becomes a
  market. It is also where a token's remaining value is quietly divided, usually without the
  buyers being told the rule.
- **How it works (VERIFIED):**
  - **Meteora tracks migration as explicit states** - PreBondingCurve, then a sequence of
    migration steps, then DAMM pool live. For Token-2022 transfer-hook pools it **revokes the
    base mint's transfer-hook program id and authority before migrating**, so the graduated mint
    does not depend on hook remaining accounts.
  - **Surplus** = quote reserve minus the migration threshold. It exists whenever the completing
    swap overshoots, and it is claimed by **protocol, partner and creator** in configured shares.
  - **Leftover** = unsold base tokens on a fixed-supply launch, sent to a configured
    **leftover_receiver**. It does not stay in the pool account.
  - **Raydium's Burn & Earn**: what looks like burning is an LP position **escrowed permanently**
    - the liquidity can never be withdrawn, fees keep accruing, and a **transferable Fee Key NFT**
    represents the right to collect them. Whoever holds the key owns the fee stream.
- **What this reveals about incentives:** a permanently locked position with a transferable fee key
  is a financial instrument. Raydium's 2026-08-17 upgrade reassigning the migration fee position
  from creator to platform shows how much money sits in that key, and how a policy change can move
  it between parties after a launch has already been sold to buyers.
- **How Bark should build it (implemented this round):** the policy is fixed in the launch config
  before the token exists, not at migration time. packages/launch/src/migration.ts enforces:
  the surplus split must sum to exactly 10,000 bps (no unowned surplus), the leftover receiver is
  a named role, the lock share is bounded, and a split fee key requires both owners to have a
  non-zero share. planBalances() asserts that every lamport and base unit is accounted for.
- **Risks:** surplus is only observable after the completing swap, so the split must be a policy
  applied to an amount rather than a number promised in advance. Locked liquidity is permanent -
  a creator who misunderstands this has no remedy, which makes the pre-sign warning mandatory.
- **Tags:** VERIFIED (three documentation pages fetched), OBSERVED (implementation in this repo).

## Scope 2: who may claim what

### F44 - The claim model: permissionless collection, fixed destinations

- **Category:** launch infrastructure. **URLs:** docs.raydium.io/user-flows/how-creator-fees-work,
- **License/access:** public observation only; this finding copies no code, and a licence is named wherever a repository is cited.
  docs.meteora.ag/core-products/dbc/accounts-and-permissions
- **Why it matters for Bark:** a fee that cannot be claimed exactly once, by the right party, to
  the right address, is not a fee - it is an accounting argument waiting for a support ticket.
- **How it works (VERIFIED):**
  - **Raydium, phase 1:** creator fees accrue in the quote token on the curve at a platform-set
    rate, and are claimed through a dedicated flow. Graduation stops new accrual; **any existing
    balance remains claimable**.
  - **Raydium, phase 2:** CPMM creator fees accrue only when the pool's AmmConfig has a non-zero
    creator-fee rate. By default the launch creator becomes the CPMM pool creator, but a platform
    can set **platform_cp_creator** and that address receives the rights instead. The recorded
    creator can claim directly, and **any payer can trigger collection - but CPMM fixes the
    destination to the creator's canonical token account**.
  - **Meteora:** the reusable PoolConfig declares a **fee claimer** and a **leftover receiver**;
    the live VirtualPool stores **fee balances, migration progress, surplus and claim flags**.
    Token-2022 quote mints that are not permissionless-supported need an operator-created
    **TokenBadge** allowlist entry.
- **The invariant both share:** *the trigger is permissionless, the destination is not.* That is
  what makes claims safe to automate - a bot, a keeper, or a stranger can pay the transaction fee
  to release someone else's earnings and cannot redirect a lamport.
- **How Bark should build it (implemented this round):** packages/launch/src/claims.ts models
  accrual buckets with a policy per bucket (claimer, permissionless flag, canonical destination).
  claim() checks the requester, the destination and the balance, refuses non-positive claims, and
  refuses to clamp an over-claim to the balance. Eight tests cover partial claims, stranger
  collection, redirected payments, empty buckets and additive accrual.
- **Risks:** a canonical destination means a compromised key cannot be rescued by pointing fees
  elsewhere - good for users, unforgiving for the owner. Bark must make destination changes an
  explicitly announced, on-chain, time-locked action if it supports them at all.
- **Tags:** VERIFIED (two documentation pages fetched), OBSERVED (implementation).

---

## Scope 2: what the audits do and do not cover

### F58 - Two launch programs publish audit trails; and their own pages say audits miss the risks that matter here

- **Category:** security provenance. **URLs:** docs.meteora.ag/resources/audits, docs.raydium.io/security/audits
- **License/access:** public observation only; this finding copies no code, and a licence is named wherever a repository is cited.
- **What was found (VERIFIED, fetched 2026-11-19):**
  - **Meteora publishes audit reports for the Dynamic Bonding Curve** - the launch program Bark
    benchmarks against - by **Offside Labs**, across at least five versions (0.1.10 through 0.2.2),
    as PDFs in a public repository (MeteoraAg/audits). The overview indexes audits for DLMM, DAMM v1
    and v2, DBC, vaults, Stake2Earn, dynamic fee sharing, referral staking and zap.
  - **Raydium publishes a per-program audit table** - program, auditor, date, report link - with
    **fix-status tracking** and a page of commentary on what each audit verified.
  - **pump.fun: no public audit report was located.** Searches returned unrelated repositories. That
    is a negative result, not proof of absence - an audit may exist privately - but for the largest
    launch venue in the market, an unpublished audit is worth recording.
- **The finding that matters is on Raydium's own page:** audits catch "known attack patterns,
  access-control mistakes, integer overflow" and **miss** "economic design flaws, game-theoretic
  manipulation, integration bugs with other programs".
- **Why that sentence is the headline:** every risk this report identified as *the* risk sits in the
  miss column. Coordinated early-buyer groups (F46) are game-theoretic. Sandwiching against
  "protected" flow (F47) is integration and ordering. The migration fee-key reassignment (F25) was a
  governance decision inside every audit's scope assumptions.
- **How Bark should build it:** publish **both**. A code audit is table stakes and Meteora has shown
  the cheap version - reports in a public repo, indexed by version. The differentiator is a published
  **economic-risk analysis**: what the launch parameters do to price, who can extract what, and which
  assumptions the audits took as given. That document does not exist anywhere in this research.
- **Risks:** an audit badge invites the inference that everything was checked. Raydium's page is
  honest about the boundary; most products' marketing is not.
- **Tags:** VERIFIED (three documentation pages fetched), OBSERVED (absence of a pump.fun audit in
  public search).

## Scope 3: what hiring pages reveal about the stack

### F60 - Three public job boards, and where each company actually invests

- **Category:** engineering signals. **URLs:** api.ashbyhq.com/posting-api/job-board/phantom,
  .../helius, boards-api.greenhouse.io/v1/boards/axiom/jobs
- **Method (OBSERVED):** the ATS APIs behind three competitors' careers pages are public and return
  job titles plus full descriptions. Sixteen Phantom roles, nine at Helius, fourteen at Axiom were
  fetched on 2026-11-19 and scanned for stack keywords. No product was touched.

| Company | Roles | What dominates the postings |
| --- | --- | --- |
| **Phantom** | 16 | aws 27, kubernetes 14, rust 11, terraform, dbt/ETL; plus AI Engineer, Staff Data Scientist, Trust & Safety, and a PM for **Prediction Markets** |
| **Helius** | 9 | solana 33, **streaming 14**, rust 10, **clickhouse 3**, grpc 2, websocket 2, kafka 1; one posting names "Rust and backend engineers for streaming and enriched data, platform and **bare-metal** infrastructure engineers" |
| **Axiom** | 14 | eleven of fourteen are go-to-market, HR or recruiting; one Data Science manager; no data-infrastructure roles posted |

- **What this confirms:** Helius's own hiring describes a streaming and enrichment platform on
  ClickHouse, gRPC and Kafka with bare-metal infrastructure - the same tier this report says to
  defer buying, described from the inside by the vendor that sells it. Phantom's postings describe a
  "streaming blockchain data platform" handling "millions of requests per day", which is a
  data-platform company's language, not a wallet's.
- **What this suggests, carefully:** Axiom's public mix is weighted to selling rather than building
  infrastructure. That is consistent with a terminal that buys data and execution instead of running
  them - but postings are a sample, an unposted role is invisible, and the inference should not be
  stated more strongly than that.
- **Why it matters for Bark:** two of the three are investing where the map says the durable moat is
  (data plumbing), and one is investing where the map says the margin is (distribution). Both are
  defensible strategies; only one of them is copyable by a team of Bark's size, and it is not the
  bare-metal one.
- **Licence / access:** the ATS endpoints are public; the data is job listings, not proprietary
  material.
- **Tags:** OBSERVED (fetched 2026-11-19), INFERRED (the Axiom reading, explicitly bounded).

## Scope 4: infrastructure

### F09 - Helius: the managed default

- **Category:** RPC, DAS, webhooks, sender. **URL:** https://helius.dev
- **License/access:** public observation only; this finding copies no code, and a licence is named wherever a repository is cited.
- **Why it matters:** it is the fastest way to get from zero to a production Solana data plane, and
  DAS (Digital Asset Standard) solves token metadata and authorities in one call instead of an
  N+1 walk.
- **How it works (VERIFIED):** managed JSON-RPC at mainnet.helius-rpc.com with an api-key query
  parameter; DAS methods getAsset / getAssetBatch / getAssetsByOwner; webhooks and a transaction
  sender. Adapter in @bark/venues helius.ts wraps a standard SolanaRpc so the whole decoder stack
  runs unchanged against it.
- **Access model:** commercial, key-gated. Unauthenticated requests return 401 (OBSERVED).
- **How Bark should build it:** start here. Keep the endpoint behind a provider interface so a
  switch to Triton or self-hosted is a configuration change, not a rewrite.
- **Risks:** cost scales with calls; DAS coverage for Token-2022 extensions needs testing.
- **Tags:** VERIFIED (docs), OBSERVED (401).

### F10 - Jito: bundles, tips and the delivery problem

- **Category:** MEV / transaction delivery. **URL:** https://jito.wtf
- **Why it matters:** it is how a serious Solana product gets a transaction to a leader predictably,
  and it is how attackers sandwich otherwise.
- **How it works (VERIFIED):** block engine submission of up to five atomic transactions with a tip
  transfer; searcher and bundle APIs; jito-solana validator client (Apache-2.0, 771 stars).
  INFERRED for Bark: a tip is a bid for inclusion, and an accepted bundle is not a landed one.
- **Access model:** public APIs for bundles, commercial for dedicated infrastructure.
- **How Bark should build it:** as an optional delivery path behind the execution state machine in
  @bark/execution. Never let bundle acceptance set a user-visible state.
- **Risks:** tips are a cost with no guarantee; bundle failure modes are subtle (unbundling).
- **Tags:** VERIFIED (docs), OBSERVED (jito.wtf page mentions).

### F11 - Yellowstone gRPC: the streaming tier Bark should defer

- **Category:** validator-stream infrastructure. **URL:** https://github.com/rpcpool/yellowstone-grpc
- **Why it matters:** it is the only way to get filtered account and transaction updates at validator
  speed, and the reason not to start there is operational, not technical.
- **How it works (VERIFIED):** a geyser plugin exposing gRPC subscriptions with filters on accounts,
  transactions and slots. **AGPL-3.0** - a detail worth flagging: AGPL on a component you modify
  and expose over a network has obligations.
- **Access model:** open source, but you must run a validator or pay someone who does.
- **How Bark should build it:** only when managed latency becomes the measured bottleneck. The
  report's own recommendation to defer self-run streaming is correct.
- **Risks:** replay policy, slot reorg handling, and the cost of a validator are all real.
- **Tags:** VERIFIED (repo, license).

### F12 - Triton, QuickNode, Shyft: the managed alternatives

- **Category:** RPC and streaming providers. **URLs:** triton.one, quicknode.com, shyft.to
- **How it works (OBSERVED):** triton markets "most reliable RPC, validator and data
  infrastructure"; quicknode markets blockchain development platform; shyft markets "gRPC streaming
  and staked RPCs for Solana traders". Shyft publishes solana-defi examples (355 stars, no license
  file - treat as reference only).
- **How Bark should build it:** run a bake-off on the metrics that matter to us - p95 latency on
  getAccountInfo for hot accounts, getSignatureStatuses reliability, and streaming gap rate.
- **Tags:** OBSERVED (public pages), VERIFIED (provider docs).

### F13 - Indexers: Substreams, Bitquery, Flipside, Dune, Allium

- **Category:** historical and derived data. **URLs:** substreams.dev, bitquery.io,
  flipsidecrypto.xyz, dune.com, allium.so
- **Why it matters:** Bark needs historical market events for charts, backtests and research, and
  none of that should live in the transactional database.
- **How it works (OBSERVED):** Substreams Registry is a package ecosystem (subsquid/squid-sdk,
  Apache-2.0) for streaming transformations; Bitquery sells blockchain data APIs and real-time
  streams; Flipside and Dune are query platforms over curated datasets; Allium positions for
  institutions. Dune is Cloudflare-gated (403 OBSERVED).
- **How Bark should build it:** Substreams or a bespoke indexer writing to ClickHouse for analytics;
  the transactional source of truth stays in the operational database.
- **Tags:** OBSERVED (sites), VERIFIED (docs).

### F14 - Oracles: Pyth and Switchboard

- **Category:** reference pricing. **URLs:** pyth.network, switchboard.xyz
- **License/access:** public observation only; this finding copies no code, and a licence is named wherever a repository is cited.
- **How it works (OBSERVED/VERIFIED):** Pyth Hermes serves feed metadata and parsed prices without
  a key; a SOL/USD feed returns id, price, confidence and publish time. Switchboard markets itself
  as a general oracle with custom feeds.
- **How Bark should build it:** Pyth as an independent sanity check on venue prices - never as an
  executable quote. Adapter in @bark/venues pyth.ts with isStale().
- **Tags:** OBSERVED (live Hermes response).

### F15 - The data stack: ClickHouse, Kafka, Redpanda

- **Category:** analytics store and event bus.
- **License/access:** public observation only; this finding copies no code, and a licence is named wherever a repository is cited.
- **How Bark should build it:** ClickHouse for market-event analytics (columnar, fast scans, cheap
  at scale); Kafka or Redpanda when event fan-out exceeds what a single indexer can do. INFERRED
  from the shape of the workload, not from a competitor's implementation.
- **Risks:** ClickHouse is not an accounting store; using it as one is a classic and expensive
  mistake. Live order state belongs in an operational database.
- **Tags:** INFERRED.

---

## Scope 4: measured latency, not vendor claims

Every performance claim in this report until now was a vendor claim. This round measured five public
endpoints from a single machine in Stockholm on 2026-11-19: four requests each, 350 ms apart, total
time recorded with curl. Small samples, one vantage point - enough to establish order of magnitude
and to kill assumptions, not enough to characterise a provider.

### F42 - Latency from one vantage point: the assumptions that did not survive

- **Category:** infrastructure measurement. **Method:** curl to each URL, four samples, median and
  range of total time; JSON-RPC for Solana endpoints.
- **Results (OBSERVED):**

| Endpoint | Status codes | Median | Range |
| --- | --- | --- | --- |
| Jupiter Swap V2 order | 200 x4 | **0.113 s** | 0.104-0.208 s |
| Solana RPC via publicnode | 200 x3 | **0.070 s** | - |
| Raydium api-v3 version | 200 x4 | 0.284 s | 0.280-0.343 s |
| GoPlus token security | 200 x4 | 0.340 s | 0.280-0.395 s |
| Pyth Hermes feeds | 200 x4 | 0.341 s | 0.302-0.448 s |
| Solana public mainnet-beta RPC | **403 x4** | - | - |
| Ankr public Solana RPC | **403 x3** | - | - |
| Helius without a key | **401 x3** | - | - |

- **What this refutes:**
  1. **"Public RPC is the slow fallback."** The official public endpoint did not answer at all
     (403 on every attempt), while a community endpoint answered in **70 ms** - faster than every
     other service measured. Availability, not latency, is the real difference between tiers, and
     it can fail completely rather than degrade.
  2. **"Aggregator routing is slow."** A full Jupiter V2 order - routing across three venues,
     building an unsigned transaction, pricing fees - returned in **113 ms**. The routing layer is
     not the bottleneck; signing and submission are where the user's time goes.
  3. **"Risk checks are free."** GoPlus and Pyth each cost about **340 ms**. A token page that
     blocks render on risk data is a third of a second slower than one that does not, which is the
     argument for streaming these into the page rather than gating it.
- **What it does not tell us:** anything about Bark's production path. These are single-hop
  measurements from one machine to provider edges. They say nothing about (a) time from quote to
  signature, (b) time from submission to status, (c) indexer lag under load, or (d) behaviour at
  the 99th percentile during congestion. Those four are the numbers that decide whether Bark feels
  fast, and only Bark's own telemetry can produce them.
- **How Bark should build it:** instrument the four gaps above from day one, with the quote
  timestamp carried through the order record. @bark/execution already timestamps every transition,
  so the measurement is a export away rather than a new subsystem.
- **Risks:** benchmarking a provider with many requests is abusive; four samples is enough to
  establish magnitude and not enough to blame anyone for a percentile.
- **Tags:** OBSERVED (single-vantage measurements), INFERRED (implications).

### The honest state of performance knowledge

| Question | Currently answerable? |
| --- | --- |
| How fast does a quote come back? | yes, one provider, one location |
| How fast is routing? | yes, Jupiter only |
| How long from tap to signature? | no - needs a wallet and a user |
| How long from submit to confirmed? | no - needs funded transactions |
| How far behind is an indexer? | no - needs a running indexer |
| What happens at p99 under congestion? | no - needs sustained load |

Three of six. The other three are the ones traders feel.

## Scope 4: what the data layer actually costs

Every "faster or cheaper" claim in this report until now was a vendor adjective. These are the
published prices, fetched 2026-11-19 from each provider's own pricing page.

### F45 - The unit economics of Solana infrastructure

- **Category:** infrastructure pricing. **URLs:** helius.dev/pricing, quicknode.com/pricing,
  triton.one/pricing, bitquery.io/pricing
- **What it costs (VERIFIED, from the pricing pages themselves):**

| Provider | Entry paid tier | Credits / calls included | Effective rate | Streaming | Notes |
| --- | --- | --- | --- | --- | --- |
| **Helius** | $49/mo Developer | 10M credits, 50 RPS | **$4.90 per 1M included; $5 per 1M extra** | Developer devnet gRPC; Business $499/mo for mainnet gRPC | Free tier 1M credits; Business 100M credits; Professional $999/200M credits; Professional-only 5 TB add-on $400/mo |
| **QuickNode** | $49/mo Build ($34 annual) | 80M credits, 50 RPS | **$0.61 per 1M** | metered gRPC, 10 endpoints | Accelerate $249/450M; Scale $499/950M; Business $999/2B; overage $0.62-0.50/M; bandwidth $0.06-0.03/GB |
| **Triton** | pay-as-you-go, $25 deposit | no bundle | **$10 per 1M calls** + $0.08/GB | ShredStream **$900-1,500/mo** per IP per DC, or $0.35-0.59 per 15 min | Metaplex API $50/M calls; preconfs greater of $0.0015/leader slot or $50/M messages |
| **Bitquery** | $29/mo Personal (annual) | 100k points | - | stream-minutes metered | Pro $69/1M points, Scale $199/5M; **Solana archive $210/mo** (trades+OHLCV) or $350/mo (transfers+txns); MCP plans $13-100/mo |
| **Allium** | from $200/mo | - | - | - | institutional positioning, no self-service detail |

- **What the numbers actually say:**
  1. **The spread between providers is an order of magnitude** - $0.61 per million at QuickNode's
     entry tier versus $4.90 at Helius and $10.00 at Triton pay-as-you-go. But credits are not
     calls: Helius spends credits on DAS and enhanced APIs that QuickNode bills differently, so
     the comparison is per-unit-of-work, not per-request. Bark must benchmark its own call mix,
     not the headline rate.
  2. **Mainnet gRPC access is included in Helius's $499 Business plan.** The $400 figure is
     the Professional 5 TB data add-on, not a streaming floor. Triton's shred streaming is
     $900-1,500/month per IP per data centre. Measure transport and traffic requirements before
     budgeting for managed streaming; access and metered traffic are different cost components.
  3. **Historical Solana data is priced per dataset, not per query** - Bitquery charges $210/month
     for Solana trades and OHLCV, $350/month for transfers and transactions, and $500/month for
     both. A self-hosted indexer into ClickHouse becomes cheaper than that at roughly the point
     where Bark needs more than one historical dataset - which is another argument for the
     "indexer at weeks 12-24" placement in the build plan.
  4. **Pay-as-you-go is the most expensive way to buy a predictable workload.** Triton's $10/M is
     a premium for elasticity; at steady volume, committed tiers are 10-15x cheaper per unit.
- **How Bark should build it:** start on a $49 committed tier (Helius Developer for data richness,
  QuickNode Build for raw volume), instrument spend per feature, and treat a mainnet gRPC plan
  upgrade and the first $210/month of archive as explicit product decisions rather than
  infrastructure defaults. The metric that matters is **cost per active trader per month**, and
  nobody in this market publishes it.
- **Risks:** all four providers change plans and credit definitions without notice - the Helius
  page alone lists five tiers and a dozen add-ons. Budget on measured usage, not on this table,
  because this table has a shelf life.
- **Tags:** VERIFIED (four pricing pages fetched 2026-11-19; Helius billing snapshot updated
  2026-11-23 from helius.dev/docs/billing/plans and helius.dev/docs/billing/additional-credits).

### F57 - MEV protection is specified by the senders, and it is a latency trade-off with a price

- **Category:** infrastructure. **URLs:** docs.nextblock.io/api/submit-transaction,
  docs.nextblock.io/api/quic-transaction-submission, docs.jito.wtf/lowlatencytxnsend
- **What the terminals say:** GMGN exposes an **"anti-MEV" toggle** in its buy and sell settings,
  documented as a setting next to slippage. No terminal in this research states which sender it
  routes through, which tip it pays, or what the toggle actually changes.
- **What the senders say (VERIFIED, fetched 2026-11-19):**
  - **NextBlock's submit endpoint names the protections as request flags**:
    frontRunningProtection, revertOnFail, disableRetries, snipeTransaction. They exist on the HTTP
    and gRPC paths.
  - **The fastest path does not have them.** NextBlock's QUIC submission is documented as the
    lowest-latency route and explicitly **not** carrying those flags: "use HTTP or gRPC instead if
    you need front-running protection".
  - **It has a price and a rate**: free tier at 1 TX per 10 seconds, then 249 / 749 / 1,749 USD per
    month at 5 / 20 / 50 TPS, all with dedicated SWQoS.
  - **Jito's route** is a tip-bearing submission with BAM/FullSend as the current surface (F45),
    which is a different protection model: pay for inclusion ordering rather than route around
    searchers.
- **Why this matters for Bark:** the terminal toggle is the visible third of a decision with three
  parts - **sender, flag, tip** - and a cost measured in dollars per TPS. A product that shows a
  switch and hides the other three is selling a feeling.
- **The trade-off worth stating plainly:** latency and protection pull in opposite directions on the
  same infrastructure. NextBlock's own docs say the fastest path lacks the protection flags, so "the
  fastest" and "the safest" cannot both be true for a given configuration.
- **How Bark should build it:** make the policy **per order** (it belongs with slippage and priority,
  per F53), name the sender and the flag in the confirmation, and show the cost. Do not show a
  toggle whose meaning changes between providers.
- **Risks:** a protection claim that fails once destroys more trust than never making it. F47 measured
  28 million sandwich attacks against flow that was intended to be protected.
- **Tags:** VERIFIED (two senders' documentation), OBSERVED (terminal toggle in GMGN docs).

## Scope 5: intelligence and ML

### F16 - Wallet intelligence: Nansen, Arkham, Bubblemaps, Cielo, Kolscan

- **Category:** labelling, clustering, PnL. **URLs:** nansen.ai, arkhamintelligence.com,
- **License/access:** public observation only; this finding copies no code, and a licence is named wherever a repository is cited.
  bubblemaps.io, cielo.finance, kolscan.io
- **Why it matters:** "smart money" is the single most requested feature in every terminal, and the
  hard part is not display, it is identity resolution.
- **How it works (OBSERVED):** Nansen's public page carries hyperliquid (30 hits) and privy (2) -
  it is multi-chain and uses embedded wallets for its own onboarding. Bubblemaps sells holder and
  transfer-cluster graphs as an iframe or API. Cielo's page carries jito (5) and solana (31),
  consistent with a Solana-first tracker reading bundles or validator data. Kolscan carries a
  Helius marker, consistent with DAS-based wallet enrichment. Arkham is Cloudflare-gated.
- **Access model:** Nansen, Arkham, Bubblemaps commercial; Kolscan and Cielo freemium.
- **How Bark should build it:** clustering is already implemented in @bark/market-intel
  (union-find over funding edges, plus bundle detection). The missing layer is labelling: a
  curated, explainable set of entity labels with provenance, because an unexplained "smart money"
  badge is worse than none.
- **Risks:** clusters are not proof of common ownership; label staleness is a product risk.
- **Tags:** OBSERVED (pages), VERIFIED (public API docs where cited).

### F17 - Concentration and relationships: Bubblemaps as the bar

- **Category:** holder graph. **URL:** https://bubblemaps.io
- **License/access:** public observation only; this finding copies no code, and a licence is named wherever a repository is cited.
- **How it works (VERIFIED):** REST API and iframe product for holder concentration and transfer
  clusters.
- **How Bark should build it:** @bark/market-intel already computes HHI, Gini, top-N shares and
  wallet clusters. The visual layer is the differentiator, and it is cheap to build on top of that
  math.
- **Risks:** cluster inference produces false positives that look authoritative when drawn as bubbles.
- **Tags:** VERIFIED (docs), INFERRED (visual approach).

### F18 - Token safety: GoPlus as the explainable signal

- **Category:** risk. **URL:** https://docs.gopluslabs.io
- **License/access:** public observation only; this finding copies no code, and a licence is named wherever a repository is cited.
- **How it works (OBSERVED):** open Solana endpoint returning per-authority status (mint, freeze,
  close, balance-mutation), transfer fee and hook presence, holder count, and a provider trust
  flag. @bark/venues goplus.ts turns that into one named factor per authority rather than a score,
  because "mint authority live" and "freeze authority live" are different risks with different
  remedies.
- **Access model:** free, no key.
- **Risks:** vendor docs disagree on fee units; the adapter asserts none.
- **Tags:** OBSERVED (live response), VERIFIED (docs).

### F19 - Authenticity and impersonation

- **Category:** trust. **Evidence:** two different tokens launched in the same minute with identical
- **License/access:** public observation only; this finding copies no code, and a licence is named wherever a repository is cited.
  symbol and name during one monitoring session (OBSERVED via @bark/pumpfun watch).
- **How Bark should build it:** the lookalike detector in @bark/market-intel (homoglyph folding,
  edit distance, explained matches) plus a platform-level authenticity claim signed by the creator.
- **Tags:** OBSERVED, INFERRED (claim design).

---

## Scope 5: detection, sentiment and entity resolution

Scope 5 is where Bark can differentiate most, because - unlike charting, execution or data - there
is no mature open implementation to borrow. This round turns the gap into implementable specs.

### F37 - Wash trading and honeypot detection: graph queries plus simulation

- **Category:** market integrity. **Sources:** DeFi Intel's on-chain wash-trading guide (fetched
  2026-11-19), frdrckj/tokenassayer (Apache-2.0, Rust, simulates buy and sell against forked EVM
  state with revm + alloy).
- **What the evidence supports (VERIFIED from those sources):** wash trading is identified by
  **self-trades, circular wallet flows, volume clustering, abnormal fee patterns, and volume spikes
  without corresponding liquidity depth**. Honeypot detection is a **simulated sell** - buy and
  sell against forked state and see whether the sell reverts.
- **How Bark should build it (INFERRED specification):**
  - **Wash-trade score per token**, computed from three cheap signals: (a) share of volume where
    the buyer and seller funders are the same cluster (already available from the union-find in
    @bark/market-intel), (b) round-trip volume within a rolling window where net position returns
    to zero, (c) volume divided by liquidity depth - an outlier here is the classic "fake volume,
    thin book" pattern.
  - **Honeypot check via simulation**, not heuristics: on Solana, build a sell transaction for a
    small balance and call **simulateTransaction** with sigReplace. A revert on the sell path is
    decisive, and it is the only class of check that cannot be faked by a clever token.
  - **Report both as factors with evidence**, consistent with the rule used everywhere else in
    this repository: never a bare score.
- **Licence / access:** techniques are public research; tokenassayer is Apache-2.0 (EVM only, 0
  stars, June 2026 - a reference implementation, not a dependency).
- **Risks:** wash-trade false positives on market-maker inventory cycling; simulation cost per
  token (one RPC call per check) must be budgeted.
- **Tags:** VERIFIED (guide, repo metadata), INFERRED (Solana specification).

### F38 - Social sentiment: LunarCrush is the commodity, narrative detection is not

- **Category:** social intelligence. **URL:** https://lunarcrush.com/api4
- **License/access:** public observation only; this finding copies no code, and a licence is named wherever a repository is cited.
- **How it works (VERIFIED):** LunarCrush API v4 is JSON-over-HTTPS rooted at
  https://lunarcrush.com/api4, Bearer-authenticated, and covers **social sentiment, mention and
  engagement volume, creators, topics, trending data and price/market metrics for both crypto and
  stocks**. It also ships an MCP server and SDKs, which makes it usable by an LLM agent with little
  glue.
- **Why it matters for Bark:** sentiment as a *number per token* is a solved commodity. What is not
  solved is **narrative detection** - "which story is rotating into which tokens right now" - which
  requires clustering posts into topics and mapping them to tickers over time.
- **How Bark should build it:** buy LunarCrush (or Santiment) for the commodity sentiment series to
  avoid rebuilding data collection, and build the narrative layer ourselves: embed posts, cluster
  by topic per rolling window, and join clusters to tokens by ticker and cashtag extraction. That
  is a small ML job on top of a purchased feed, and it is the part users cannot get elsewhere.
- **Risks:** social data licensing for redistribution is strict; a sentiment score shown as
  fact is worse than no score.
- **Tags:** VERIFIED (LunarCrush docs page), INFERRED (narrative approach).

### F39 - Entity resolution: the funding graph plus four cheap amplifiers

- **Category:** wallet intelligence. **Sources:** Scorechain's public explainer on wallet
- **License/access:** public observation only; this finding copies no code, and a licence is named wherever a repository is cited.
  clustering; the union-find implementation already in @bark/market-intel.
- **How it works (INFERRED from the public literature and our own implementation):** the base
  signal is **first-funding source** - two wallets funded by the same address are one candidate
  entity. Four amplifiers make it useful rather than noisy:
  1. **Temporal co-movement**: wallets that trade the same token within seconds of each other.
  2. **Amount fingerprints**: identical or near-identical initial funding amounts (a launcher
     funding ten wallets with the same 0.05 SOL).
  3. **Co-signing / shared fee payer**: strongest possible signal, and rare.
  4. **Closed loops**: A funds B, B funds C, C returns to A - a genuine cluster even if the amounts
     differ.
- **How Bark should build it:** extend the existing clusterer with 2 and 4, keep 3 as a hard edge,
  and expose **why** two wallets are linked ("funded by 0x... 4 seconds apart"). A merchant-funded
  exchange withdrawal should never appear as a cluster, which means known exchange wallets must be
  an exclusion list, not a heuristic.
- **Risks:** exchanges and payment processors create mass false positives; the exclusion list is
  the difference between a useful product and defamation.
- **Tags:** INFERRED (technique), OBSERVED (existing implementation in this repo).

### What round 7 changes

Scope 5 moves to **Good**: every detection category now has either an implemented baseline in this
repository (clusters, bundles, concentration, risk factors) or a concrete specification
(wash trades, honeypots, entity amplifiers, narratives). The remaining work is implementation, not
research.

The honest gap that stays open: **no public benchmark exists** for any of these detectors. Bark can
build them, but it cannot claim accuracy until it labels a sample by hand and publishes the
confusion matrix. That is the credibility move nobody in this market has made.

## Scope 5: where attribution data actually lives

### F54 - pump.fun trades already carry trader and side; the PnL gap was wiring, not research

- **Category:** data attribution. **Evidence:** packages/pumpfun/src/events.ts (decoder) and
- **License/access:** public observation only; this finding copies no code, and a licence is named wherever a repository is cited.
  docs/evidence/mainnet-2026-11-08.json (a captured sell).
- **What was assumed:** that attributing a trade to a wallet would need account-ordering research -
  finding the trader among the instruction accounts of a versioned transaction.
- **What is true (VERIFIED):** the decoded trade event already exposes **user** (the wallet) and
  **isBuy** (the side), alongside solAmount, tokenAmount and the reserve fields. The captured
  evidence shows the same: the event payload carries the trader, and the log line names the
  instruction ("PumpBondingCurveSell").
- **Why the distinction matters:** round 57 closed PnL's arithmetic and left a gap described as
  "fills not yet derived from events". That gap was **one adapter function**, not a research
  project. It is worth recording because a map that says "unresolved" without checking why is as
  misleading as one that guesses.
- **How Bark should build it (implemented):** toIndexableTrade(event) converts a decoded trade into
  the indexer's shape, with trader = user and side = isBuy. It refuses a trade that moved no tokens
  or no quote rather than pricing it at infinity.
- **The one judgement it makes:** price is **quote lamports per base unit**, because that is the
  unit the reserves use. Converting to "per whole token" needs the mint's decimals, which belongs to
  the caller - guessing it would make every chart on a 6-decimal token silently wrong.
- **Tags:** VERIFIED (decoder source and captured evidence), OBSERVED (tests).

## Scope 5: holder graphs, and what a graph is allowed to claim

### F59 - Bubblemaps sells clusters, labels and scores through an API; none of it is a provenance method

- **Category:** intelligence UX. **URLs:** docs.bubblemaps.io (Data API, iFrame), bubblemaps.io
- **What it is (VERIFIED, fetched 2026-11-19):** a B2B product with two delivery models:
  - **iFrame integration** gated by a **partnerId** with domain whitelisting, and an optional
    per-partner colour theme. The demo partner id works only on localhost.
  - **Data API** exposing "bubble maps, map screenshots, top holders, wallet labels, **clusters**,
    **scores**", published as an **OpenAPI** schema at docs.bubblemaps.io/openapi.json.
- **What a holder graph contains, then:** nodes (wallets), edges (transfers), a cluster assignment,
  labels on some nodes, derived scores, and a rendered picture. The API sells all six, and the
  interesting one is the pair it does **not** sell as data: the cluster method and its confidence.
- **Why this matters for Bark:** the graph is the most persuasive thing on a token page and the least
  falsifiable. F46 measured what happens when clustering is treated as truth: raw clustering collapses
  into one giant component, and carefully built groups rank tokens no better than that component. The
  structure is **descriptive**; the confidence is the product.
- **The rule Bark should adopt:** a graph must carry its method. Every edge is a transfer that
  happened (a fact); every cluster is an inference with a stated basis (shared funder, co-movement,
  amount fingerprint); every score is a formula with a published definition. If the picture cannot
  say which of those three it is showing, it is decoration.
- **What Bark already has:** concentration metrics, holder clustering by funding source and bundle
  detection in @bark/market-intel, plus the label provenance rules in @bark/labels. What it lacks is
  the rendering contract, which is the same gap as charting (#11).
- **Risks:** a rendered cluster implies common ownership; a false cluster is a public accusation of
  coordination. The mitigation is not a better layout, it is a stated method and a visible confidence.
- **Tags:** VERIFIED (documentation and OpenAPI reference), OBSERVED (product surface).

## Scope 5: proving which token is the original

### F55 - Creator-signed claims close the lookalike gap, using signing that already existed

- **Category:** trust and authenticity. **Evidence:** packages/authenticity, reusing ed25519 from
  @bark/txbuilder.
- **What the gap was:** the lookalike detector (F19) flags a copy by symbol similarity, but a flag is
  an accusation, not a proof. Nothing in this market lets a buyer check which of two identical
  tokens the creator actually launched.
- **What was implemented (OBSERVED):** a creator signs a canonical statement - domain prefix,
  version, mint, creator, name, symbol, optional website, timestamp - and anyone verifies it against
  the creator's public key. The message is a JSON array because a separator inside a field makes two
  different claims sign identically; that bug was caught by a test in the embed contract and the
  same choice has now been made twice.
- **Why it matters:** authenticity is the one feature where a competitor cannot copy the *evidence*
  by shipping a better UI. A signature either verifies or it does not, and the check is available to
  anyone with the claim and the mint.
- **The honest limitation:** no key rotation and no revocation. A lost key cannot re-sign, and
  without anchoring a claim hash on chain a claim can expire but never be withdrawn. Both are
  stated rather than papered over.
- **Tags:** OBSERVED (implementation and tests), INFERRED (product stance).

## Scope 6: monetisation, growth loops and onboarding

Scope 6 is the least technical and most underrated area. These products are not winning on
algorithms; they are winning on take-rate design and referral graphs. All numbers below are from
public documentation fetched 2026-11-18.

### F28 - Bot economics: a 1% take rate wrapped around a rewards flywheel

- **Category:** monetisation. **URLs:** docs.bonkbot.io/fee-structure, docs.bananagun.io,
- **License/access:** public observation only; this finding copies no code, and a licence is named wherever a repository is cited.
  docs.trojan.com
- **How it works (VERIFIED):**
  - **BONKbot** charges **1% per successful swap**, free to set up and use. Unsuccessful
    transactions are not charged, which is a small but important trust signal.
  - **Banana Gun** routes **40% of bot revenue (after referrals)** to token holders who stake at
    least **50 BANANA**; claims open at **0.1 ETH / 0.1 SOL**, paid on Solana only in SOL, and
    every token claimed is **bought back from the market** so the reward is not inflationary.
  - **Trojan** monetises through an Arena rank system plus referrals rather than a headline fee.
- **Why it matters for Bark:** a 1% take rate is the market price for Telegram execution. Bark's
  monetisation has to come from somewhere else - either a better product at the same rate, or a
  different revenue line (launchpad fees, data, pro tier) that does not tax every trade.
- **How Bark should build it:** pick one primary revenue line and be explicit about it. If trading
  fees are the line, 1% is the ceiling the market will tolerate. The differentiator is showing the
  fee and where it goes before signing, which no bot does.
- **Risks:** rewards funded from trading revenue are a security-like promise in some
  jurisdictions; "40% of revenue" is a marketing claim with accounting obligations behind it.
- **Tags:** VERIFIED (docs pages).

### F29 - Cashback tiers are a retention engine, not a discount

- **Category:** growth loop. **URL:** https://docs.bonkbot.io/rewards/cashback
- **License/access:** public observation only; this finding copies no code, and a licence is named wherever a repository is cited.
- **How it works (VERIFIED):** BONKbot pays a **cashback percentage of fees** that scales across
  **13 tiers**: Iron 5%, Bronze I-III 10/10.5/11%, Silver I-III 12.5/14/16%, Gold I-III
  17.5/20/22%, Platinum I-III 23/24/25%. Tier is set by **trailing trading volume**, personal
  volume counts with a **5x multiplier**, and it is paid instantly in SOL with no lockup.
- **Why it matters:** this is a volume-based loyalty program that costs nothing until someone
  trades, and it compounds with referrals (F30). It is the most sophisticated growth mechanic
  found in this whole investigation.
- **How Bark should build it:** the same shape works for us, using our own on-chain volume as the
  source of truth rather than a server-side ledger - which makes the tier auditable. Start with
  five tiers, not thirteen.
- **Risks:** cashback + referrals can stack into negative unit economics; model it before launch.
- **Tags:** VERIFIED (docs page with the full tier table).

### F30 - Multi-level referral is the most consistently copied growth mechanic

- **Category:** distribution. **URLs:** docs.bonkbot.io/rewards/referrals, docs.trojan.com/trojan-arena/referral-system
- **License/access:** public observation only; this finding copies no code, and a licence is named wherever a repository is cited.
- **How it works (VERIFIED):**
  - **BONKbot**: flat **30% revenue share** paid in SOL for every trade by a referral, across a
    **three-tier** structure (direct, level 2, level 3), combinable with cashback in one claim.
  - **Trojan**: a **five-layer** referral system it claims to have pioneered onchain, with
    "Referral Honors" levels starting at **27.5% total revenue share** and rising with rank and
    referral quests; cashback up to **45%** is promoted through the Arena.
  - Both tie referral earnings to a **rank** progression, which converts a payout into a game.
  - **Axiom** documents a **three-tier** revenue share - **30% / 3% / 2%** of its net fee - with
    worked examples and a cross-chain payout in SOL, BSC and Ethereum (F35). That makes it a third
    product and the first *terminal* rather than bot, which is what upgrades this from a pattern to
    a convention.
- **Why it matters for Bark:** these graphs are why a bot with a worse UI can keep its volume - a
  user who earns from three levels has a reason not to switch for a better chart.
- **What the evidence does not show:** that referral *causes* retention. Three products document the
  mechanic; none publishes a churn comparison against a no-referral cohort. The connection is
  plausible and consistent with how the products market themselves, but by this document's own
  standard (F46: association is not causation) the retention claim is **INFERRED**, not verified.
  What is verified is narrower and still actionable: every product that documents growth at all has
  a multi-tier referral, and the tier counts differ (3, 3 and 5).
- **How Bark should build it:** on-chain referral attribution, one claim transaction, and a public
  page per referrer showing earnings and the wallets they brought in. Three tiers is enough;
  five is a recruitment pyramid and invites the wrong users.
- **Risks:** multi-level referral compensation is regulated marketing in several jurisdictions;
  build it as a fee rebate, not as a promise of returns.
- **Tags:** VERIFIED (docs pages).

### F31 - Onboarding is Telegram for bots, embedded wallets for web terminals

- **Category:** onboarding. **URLs:** bonkbot.io, bananagun.io, dynamic.xyz, turnkey.com, privy.io
- **License/access:** public observation only; this finding copies no code, and a licence is named wherever a repository is cited.
- **How it works (OBSERVED for provider distribution in F22; INFERRED for the flow):** the bots
  onboard by doing nothing - a Telegram account, an in-chat balance, no seed phrase. The web
  terminals onboard through an embedded wallet from Dynamic (six products), Turnkey (Padre) or
  Privy (Nansen, Aka).
- **Why it matters:** the single biggest drop-off in a trading product is the gap between wanting
  to trade and having a funded wallet. The bots win that gap by holding funds.
- **How Bark should build it:** wallet-native sign-in (Sign In With Solana) as the primary path,
  an embedded wallet as the secondary path, and **never custody**. The onboarding promise should
  be "your wallet, one tap", not "trust us with your balance".
- **Risks:** embedded wallets shift the recovery problem to Bark; SIWS shifts it to the user but
  keeps Bark out of custody. The second is the right trade for a terminal whose differentiator is
  verifiability.
- **Tags:** VERIFIED (provider docs), OBSERVED (bundle markers), INFERRED (flow).

### Growth mechanics comparison

| Product | Take rate | Rewards | Referral depth | Points / ranks |
| --- | --- | --- | --- | --- |
| BONKbot (VERIFIED) | 1% per successful swap | 5-25% cashback across 13 volume tiers | 3 levels, 30% rev share | Telemetry |
| Banana Gun (VERIFIED) | not stated in docs fetched | 40% of revenue after referrals to token holders | not stated | token staking |
| Trojan (VERIFIED) | not stated in docs fetched | up to 45% cashback promoted | 5 layers, 27.5%+ | Arena ranks, Gold |
| Raydium LaunchLab (VERIFIED) | creator/platform split | n/a | 0.1% per trade | none |
| pump.fun (OBSERVED) | 95 bps protocol + creator | unknown | none observed | none observed |

The pattern: **every product that survives long enough adds a rewards layer**, and the rewards
layer is always funded from the same take rate. Bark should decide deliberately whether to have
one, because adding it later means retrofitting identity, attribution and accounting across an
existing user base.


### F32 - Detection research is thin in the open, which is the opportunity

- **Category:** intelligence and ML (scope 5). **Evidence:** GitHub search API, 2026-11-18.
- **What exists (OBSERVED):** the best open repositories in each detection category are small:
  KOKOSde/onchain-sybil-detector (MIT, 42 stars), T2Project/RugPullDetection (30, no licence),
  ChainAware/behavioral-prediction-mcp (MIT, 10), nitishabharathi/Washtrade-Detection (MIT, 7),
  apostleoffinance/Solana-Forensic-Analysis-Toolkit (MIT, 7), ImMike/crypto-wallet-address-labels
  (MIT, 5). By comparison, LLM quant-agent frameworks are large: OpenByteInc/QuantDinger
  (Apache-2.0, 13,853 stars), krakenfx/kraken-cli (MIT, 814), 51bitquant/ai-hedge-fund-crypto
  (MIT, 629).
- **Why it matters for Bark:** there is no mature open implementation of wash-trading detection,
  entity resolution or honeypot detection to borrow. That is unusual in this entire research -
  most categories have a usable open option - and it means the intelligence layer is where Bark
  can genuinely differentiate, because competitors build it privately and nobody publishes a
  reference.
- **What the literature does agree on, and Bark can implement directly (INFERRED from the shape of
  the problem, consistent with the repos above):**
  - **Wash trading:** self-matching wallets, round-trip volume within a short window, and funding
    trees that never leave the cluster. The detector is a graph query, not a model.
  - **Sybil / cluster:** funding-source union-find (already in @bark/market-intel) plus temporal
    co-movement. Cheap and explainable.
  - **Bundle / sniper:** same-slot entries with adjacent transaction indexes and a shared funder
    (already implemented).
  - **Honeypot:** simulate the sell path before the buy; a token that cannot be sold is a
    settlement failure, not a sentiment problem. This needs simulation, which Bark's execution
    layer does not yet have.
  - **Rug detection:** authority status (GoPlus), LP custody, and deployer history, each reported
    as a separate factor rather than a score.
- **How Bark should build it:** implement wash-trading and honeypot checks next, and **publish the
  methodology**. In a category where nobody shares, a public, explainable detector is both a
  product feature and a credibility asset.
- **Risks:** false positives are reputational. Every detector must link to the evidence, which is
  the rule already used by the risk factors in @bark/market-intel.
- **Tags:** OBSERVED (repo metadata), INFERRED (techniques).

## Scope 6: charting and order-entry UX

### F33 - Charting: lightweight-charts is the only realistic default, Advanced Charts is a licence decision

- **Category:** UX / charting. **URLs:** https://github.com/tradingview/lightweight-charts,
  https://www.tradingview.com/charting-library-docs/latest/connecting_data/datafeed-api/
- **How it works (OBSERVED / VERIFIED):**
  - **TradingView Advanced Charts** is the full product traders recognise. It ships **no data**:
    you implement a Datafeed API (symbol resolution, bar history, realtime subscription, server
    time) and hold a licence that requires attribution. Confirming the access model: the public
    examples repository has **381 files**, and every framework variant contains only a
    public/put-datafeeds-here placeholder - the library itself is not open source. The
    documentation site is client-rendered, so the contract is read after licensing.
  - **lightweight-charts** is TradingView's own open library: **17,896 stars, Apache-2.0, active
    (pushed 2026-11-18), 1,784,015 npm downloads last week**. It renders candles, lines, histograms
    and markers with no indicator suite.
  - Context from npm weekly downloads: recharts 69.3M, echarts 10.8M, ag-grid-community 5.6M,
    @solana/kit 3.5M. Trading charts are a niche inside the general charting market, which is why
    a specialist library still matters.
- **Why it matters for Bark:** token pages live or die on the chart, and the chart is also where
  the product's visual identity is most likely to look generic. The decision is between
  "recognisable but licensed and heavy" and "ours, but we build the indicators".
- **How Bark should build it:** start with **lightweight-charts** behind our own chart abstraction,
  fed by our own indexer. It keeps the bundle small, avoids attribution constraints, and lets us
  overlay the things competitors cannot: curve state, graduation progress, holder events and
  settlement markers on the same axis. Revisit Advanced Charts only if user research shows traders
  refuse to switch without the full TradingView toolkit - and price the licence before deciding.
- **Risks:** lightweight-charts has no built-in indicator library, so every indicator is ours to
  compute and test. Advanced Charts would impose licence terms on a product whose differentiator
  is control.
- **Tags:** VERIFIED (repo metadata, licence, npm API), OBSERVED (examples repo contents).

### F34 - Order entry: the pattern is pre-computed orders, not faster clicking

- **Category:** UX / execution. **Evidence:** derived from the Jupiter V2 payload (F03) and the
  bot class (F06), not from competitor internals.
- **What the evidence supports (OBSERVED):** a Jupiter V2 order already returns an unsigned,
  ready-to-sign transaction with a fee breakdown and a block-height expiry. The bots' advantage is
  that the user's tap does one thing - sign - because everything else was prepared before the tap.
- **What Bark should build (INFERRED design spec, to be validated with users):**
  1. **Pre-commit the quote.** Fetch the order on hover/focus of the trade button, refresh it while
     the panel is open, and sign on tap. Show the expiry as a countdown driven by block height,
     not a timer.
  2. **Show total cost, not swap amount.** Signature + priority + rent + platform fee, from
     F03's totalLamportCost. A trader who cannot see rent will blame Bark when a fresh wallet
     cannot afford the trade.
  3. **Slippage as an outcome, not a number.** Display the worst-case output
     (otherAmountThreshold) and what the user would receive at current liquidity, side by side.
  4. **One risk line before signing.** The highest-severity GoPlus factor, with its evidence, in
     the confirmation. Not a score.
  5. **State the settlement contract.** After signing, show the @bark/execution state
     (submitted, pending, landed, expired) rather than a spinner, and reconcile the fill against
     the quote when it lands.
  6. **Hotkeys with guardrails.** Single-key buy presets are standard in this market; they should
     require a deliberate first enablement and never fire on a stale quote.
- **Why it matters:** every one of these is cheap, and none of the gated competitors can copy them
  quickly, because they depend on owning the decoder and the execution state - which Bark does.
- **Risks:** pre-computing orders makes it easy to sign a stale one; the expiry guard must be hard,
  not advisory.
- **Tags:** OBSERVED (Jupiter payload), INFERRED (UX specification).

### Charting and order-entry comparison

| Capability | lightweight-charts | Advanced Charts | Bark's plan |
| --- | --- | --- | --- |
| Licence | Apache-2.0 | proprietary, attribution | lightweight-charts |
| Data | none (bring your own) | none (Datafeed API) | our indexer |
| Indicators | build your own | extensive | start with 2-3, add as needed |
| Bundle weight | small | large | small |
| Differentiation | fully ours | constrained | overlay curve, holders, settlement |
| Time to first chart | days | weeks plus licence | days |


*Consolidated into the capability matrix in the synthesis; the original is superseded.*

## Scope 6: automation, limit orders and migration sniping

### F52 - GMGN's automation is the product, and it defines a second order type

- **Category:** execution UX. **URL:** docs.gmgn.ai (Auto Buy, Auto Sell, Alerts, Migrated Snipe)
- **Why it matters for Bark:** the map has treated execution as "quote, sign, submit". GMGN's
  documentation shows that the products traders actually pay for are **conditional**: orders that
  fire when something else happens.
- **How it works (VERIFIED from docs, fetched 2026-11-19):**
  - **Auto Buy** is a preset amount bound to a Telegram bot: send a contract address or a pump.fun
    link and the bot buys immediately. The docs claim "private nodes" deliver seconds-level
    execution; that is marketing, not a specification.
  - **Auto Sell** supports **multiple take-profit and stop-loss orders preset at buy time**, plus
    limit sells by **fixed amount** or by **holdings percentage**, on web and in the bot.
  - **Alerts** are a signal feed with named categories: Dex Paid (ad, boost, bar), Price Alert
    (price up, ATH, key market cap), and Other (pump live, CTO), filterable by age, market cap and
    total fees.
  - **Migrated Snipe** is the revealing one. All SOL-chain ungraduated tokens can have a task; it
    fires **when the token migrates to a DEX**, must be created **before the DEX adds official
    liquidity**, allows **one task per token**, and takes buy amount, **trailing take-profit**,
    **trailing stop-loss**, slippage, priority fee and an "anti-MEV" toggle as settings.
- **The design conclusion Bark should draw:** these are not limit orders. A limit order triggers on
  price; a migration snipe triggers on **an event that does not exist yet**. Bark's order model
  therefore needs three trigger types - price, time, and chain event - each with a keeper that can
  evaluate it without the user present.
- **What Bark should copy:** laddered TP/SL set at buy time (it is the single most requested
  execution feature and it is cheap to model as a list), trailing stops, and one-task-per-token as
  a default guard rather than an option.
- **What Bark should not copy:** the "anti-MEV" toggle. F47 measured 28 million sandwich attacks
  against flow that was *intended* to be protected; a settings checkbox is not a defence, and
  presenting one as such is the kind of claim this report has spent forty rounds arguing against.
- **Risks:** conditional orders require a keeper with funds and monitoring; a keeper that dies
  leaves users believing an exit was armed. The honest design stores the trigger on chain or
  re-verifies liveness loudly.
- **Tags:** VERIFIED (four documentation pages fetched), INFERRED (order-type analysis).

### F53 - Axiom's three order surfaces, and what the two competitors together specify

- **Category:** execution UX. **URL:** docs.axiom.trade (Market, Limit Orders, Instant Trade)
- **How it works (VERIFIED from docs, fetched 2026-11-19):**
  - **Market** is a search-and-size flow: paste a contract or ticker, see market cap, volume and
    liquidity, type a SOL amount, buy.
  - **Limit Orders** are placed either with a **slider in the trading menu** or by **dragging a price
    line directly on the chart** - two entry points for the same order, one numeric and one spatial.
  - **Instant Trade** is a popup beside the chart for one-click buy/sell, with **hotkeys behind a
    Space modifier**: hold Space and press the action key ("Buy x SOL", "Sell x%").
- **The Space modifier is the detail worth stealing.** It is a deliberate two-key gesture, and it
  solves the problem every one-click trading product has: a single stray keystroke that spends money.
  Bark's order-entry guard rails (expiry, cost preview) protect against a *stale* order; a modifier
  protects against an *accidental* one. Both are needed.
- **Chart-to-order is a contract, not a feature.** Dragging a price line means the chart emits an
  intent the order layer must validate - price within bounds, size against balance, token actually
  tradeable. @bark/chart already owns the price axis, so this is a one-way dependency worth designing
  explicitly rather than letting the renderer call the order API directly.

### The order model, reconciled

Putting the two competitors side by side gives Bark a specification rather than two feature lists:

| Trigger | GMGN | Axiom | Bark's model |
| --- | --- | --- | --- |
| immediate | Auto Buy, market | Market, Instant Trade | market order, pre-computed quote |
| price | limit sell by amount or percentage | limit order by slider or chart drag | limit order, position-scoped or entry |
| position protection | laddered TP/SL, trailing | not documented in these pages | attached orders: TP, SL, trailing |
| chain event | Migrated Snipe | Migration Actions (F35) | event order: migration, graduation |
| time | not documented | not documented | DCA, scheduled entry |

Two conclusions:

1. **Every competitor has at least three of the five, and nobody has all five.** DCA by time is the
   least documented and the most useful for the "ladder in, ladder out" behaviour that bot users
   describe. It is also the cheapest to implement, because a scheduler that already evaluates price
   triggers can evaluate time triggers.
2. **Protective orders are not a separate feature; they are limit orders with a position binding.**
   Modelling TP/SL as its own subsystem is how products end up with two engines that disagree about
   when a position closed.

**What Bark should build:** one order entity with a trigger discriminant (immediate, price, event,
time), an optional position binding, and a keeper that evaluates all four with the same code. The
settings - slippage, priority fee, and what GMGN calls "anti-MEV" - belong to the order, not to the
trigger, because they describe how to execute once the trigger fires.


### F56 - Alerts are filters over transactions, not conditions over prices

- **Category:** execution UX. **URLs:** docs.cielo.finance/wallet-tracking (alert settings, new trade
  alerts, custom alerts), docs.axiom.trade/wallet-tracking/monitor-wallets
- **What was assumed:** that an alert is a price condition, like a limit order with a notification
  instead of a trade.
- **What the documentation shows (VERIFIED, fetched 2026-11-19):**
  - **Cielo separates feed from push.** The feed always shows everything a tracked wallet does;
    alert settings decide which of those transactions *also* reach Telegram or Discord. Settings are
    per wallet, editable in bulk across a selection.
  - **First-touch alerts** fire when a followed wallet trades a token **for the first time**, not on
    every trade - a stateful predicate, not a price.
  - **Custom alerts** are expressions: trades of a particular token, new token trades by a specified
    number of wallets, or tokens matching trending filters (mindshare, market cap, sniper share).
  - **Axiom skips push entirely**: its wallet tracker shows buys in real time inside Pulse, with the
    explicit pitch of replacing Telegram wallet bots.
- **Why it matters for Bark:** alerts are a **promotion rule over the event stream**, which means
  they reuse the indexer and need no market-data feed. The three axes are source (wallet, token,
  trending), predicate (first touch, value, N wallets) and channel (feed, Telegram, Discord).
- **The design conclusion:** a feed/push split is not a UI preference, it is the load-bearing
  decision. Without it a busy wallet becomes a denial of service aimed at its own follower - forty
  trades a minute, forty notifications.
- **How Bark should build it (implemented):** packages/alerts evaluates one rule against one event
  with three checks in cost order - source, value threshold, throttle - then first-touch. State is
  only mutated when a fire happens, so a throttled event does not consume the first-touch marker for
  a token nobody was told about. Trending filters are **refused with a reason** rather than silently
  ignored, because they need a criteria index that does not exist yet.
- **Risks:** alert state is per-user and grows with wallets × tokens; a naive seen-set is unbounded.
  The honest deployment bounds it by window or by rule.
- **Tags:** VERIFIED (documentation fetched), OBSERVED (implementation and tests).

## Scope 7: open-source goldmines

Top repositories by technique area, from the GitHub search API on 2026-11-18. Stars, license and
last push are as returned by the API.

| Stars | Repo | License | Lang | Last push | Why it matters |
| --- | --- | --- | --- | --- | --- |
| 21,272 | hummingbot/hummingbot | Apache-2.0 | Python | 2026-11-18 | market-making and connector architecture at scale |
| 6,960 | Drakkar-Software/OctoBot | GPL-3.0 | Python | 2026-11-16 | trading bot framework, strategy modularity |
| 4,518 | mortdeus/solana-copy-sniper-mev-trading-bot | BSD-3-Clause | Rust | 2026-11-16 | commonly cited; treat as reference for tx construction only |
| 3,116 | alsk1992/CloddsBot | MIT | TypeScript | 2026-11-13 | TS bot scaffolding |
| 1,347 | subsquid/squid-sdk | Apache-2.0 | TypeScript | 2026-11-18 | Substreams-based indexing SDK |
| 1,100 | chainstacklabs/pumpfun-bonkfun-bot | Apache-2.0 | Python | 2026-11-17 | pump.fun and letsbonk launch automation |
| 1,024 | rpcpool/yellowstone-grpc | AGPL-3.0 | Rust | 2026-11-18 | the Geyser streaming standard |
| 771 | jito-foundation/jito-solana | Apache-2.0 | Rust | 2026-11-18 | validator client with bundle support |
| 644 | sevenlabs-hq/carbon | MIT | Rust | 2026-11-12 | modular Solana indexer framework |
| 529 | WSOL12/Solana-Arbitrage-Bot | MIT | TypeScript | 2026-03-17 | arbitrage path construction |
| 383 | urani-trade/urani-swap-ts | - | TypeScript | 2026-06-19 | swap SDK comparison |
| 362 | 0xfnzero/sol-trade-sdk | MIT | Rust | 2026-11-03 | trading SDK with pump/raydium integration |
| 355 | Shyft-to/solana-defi | - | Rust | 2026-10-06 | DeFi examples from a provider |
| 287 | ChainBuff/yellowstone-grpc | MIT | TypeScript | 2025-01-03 | TS client for Yellowstone |
| 243 | anza-xyz/jetstreamer | Apache-2.0 | Rust | 2026-10-15 | validator-side streaming by the Solana core team |
| 190 | Rabnail-SOL/Solana-PumpFun-Bundler | MIT | TypeScript | 2025-03-19 | bundling technique, useful to understand sniping |

**Caution that belongs in the report:** several high-star "sniper bot" repositories are of unclear
provenance and quality, and some are outright scams that exfiltrate keys when run. Bark should read
them for transaction construction ideas and never vendor them. Anything that asks for a private key
in a config file is malware, not a library.

Not yet covered in this area: research papers, conference talks, Discord and Telegram archives,
hackathon winners. These need different access than this environment has and are listed in the open
questions.

## Scope 7: what the literature establishes

Two peer-review-track papers were read in full abstract on 2026-11-19. Both concern features every
terminal sells, and both reach conclusions the market does not advertise.

### F46 - Coordinated wallet groups are real, descriptive and not profitable to follow

- **Category:** research. **URL:** https://arxiv.org/abs/2610.39458
- **License/access:** public observation only; this finding copies no code, and a licence is named wherever a repository is cited.
- **What it measures (VERIFIED):** a prospective study of **200,443 pump.fun launches, 15,854,121
  curve trades and 51,025,958 SOL transfers over 88.3 hours**. It builds **23,710 wallet groups**
  from five channels - co-buying, shared funding, joint signing, transfers and consolidation - and
  validates them out of sample.
- **The results that matter for Bark:**
  1. **Raw clustering collapses into one giant component**, yet it ranks tokens about as well as the
     carefully built groups do. The authors therefore call the structure **descriptive**. This is a
     direct warning to anyone shipping a "cluster" badge: the graph is easy, the meaning is not.
  2. Group activity splits into **serial creators** and **long-lived rings of early buyers**.
  3. Members buy earlier and extract more cash than an activity-matched placebo, and **late buyers'
     net cash flow is negative** - which is the empirical definition of an unfair launch.
  4. **A follower entering at the earliest group signal loses money out of sample in all 32
     configurations, and does no better than random entry.**
  5. Pools of fast wallets are associated with 2-4x higher odds of reaching 20 SOL (within
     creators), a smaller excess at 60 SOL, and **no advantage at graduation**; on hold-out the
     rules keep precision of roughly 0.5-0.75, but many signals arrive after the curve already
     holds 20 SOL, one team supplies most of them, and **they add no information beyond early curve
     state**.
  6. The authors document **evaluation errors that turn the same data into apparent profit** -
     the mechanism by which most "smart money" backtests become marketing.
- **Why it matters for Bark:** two of the most-sold features in this market - smart-money tracking
  and copy trading - are, in the only rigorous public measurement, **not profitable to follow**. The
  signal is real (the groups exist, members do extract value); the *trade* is not.
- **How Bark should build it:** ship the analysis, not the advice. Show clusters, funding trees and
  early-buyer rings with provenance, show **late-buyer net cash flow** as a fairness metric, and
  never present "follow this wallet" as alpha. Bark's differentiator should be **honest
  intelligence** - including the finding that following does not work - which is a stronger
  position than a PnL leaderboard everyone else already has.
- **Risks:** publishing that copy trading does not work will read as a negative toward a feature
  competitors sell; it is also the only defensible claim.
- **Tags:** VERIFIED (abstract read in full), INFERRED (product stance).

### F47 - "Protected order flow" does not stop sandwiching, and Solana has the most of it

- **Category:** research. **URL:** https://arxiv.org/abs/2609.28115
- **What it measures (VERIFIED):** the first longitudinal three-year measurement of sandwich attacks
  against **protected** order flow across Ethereum, Solana, Tron, Base, Arbitrum and Monad. It
  identifies **28.0 million sandwich attacks on Solana**, 38,567 on Tron, 30,607 on Ethereum and
  1,889 on Base - all against transactions that were intended to be protected from front-running.
- **The results that matter for Bark:**
  1. **Solana accounts for essentially all of the measured attacks** - three orders of magnitude
     more than the next chain. A Solana-first product cannot treat MEV protection as a checkbox.
  2. Unlike public-mempool sandwiches, these **rarely occur tightly around their victims**, which
     defeats the simple detection heuristics most dashboards use.
  3. Exposures exist **at every layer**: validator- and application-level on Solana, order-flow
     auctions and reorged blocks on Ethereum, first-come-first-served ordering on Tron, and an RPC
     bug that exposes pending transactions plus predictable victim behaviour on Base.
  4. Reorged blocks exposed a further 2,875 Ethereum victims.
- **Why it matters for Bark:** every terminal advertises MEV protection. The measured reality is
  that protection is layered and partial, and that the exposure on Solana is at the validator and
  application level - precisely the layers a wallet cannot fix alone.
- **How Bark should build it:** claim only what can be verified. Route through a sender with a
  documented ordering policy, show the user the tip and the priority fee, and **never display an
  "MEV protected" badge without stating which layer is protected**. The honest product line is
  "we show you the attack surface and the cost of your protection", not "we made you safe".
- **Risks:** a security claim that fails once destroys more trust than never making it.
- **Tags:** VERIFIED (abstract read in full), INFERRED (product stance).

### What round 18 changes in the ranked list

- **#13 (wallet labels with provenance) stays, but its framing changes.** Labels are a transparency
  feature, not an alpha feature. The evidence says following them is unprofitable; the value is in
  showing *who is in the trade and how they got in*, plus the late-buyer cash-flow fairness metric.
- **A new item enters at #25: publish a labelled benchmark for Bark's detectors.** Round 7 said no
  public benchmark exists. These papers show how to build one - prospective sampling, out-of-sample
  validation, placebo sets and honest reporting of evaluation errors. Bark publishing a confusion
  matrix would be the first in the market.
- **MEV claims move from implicit to explicit.** Every "protection" statement must name its layer
  and its limits, because the literature says the guarantee is weaker than users assume.

## Scope 7: engineering writeups and leads

Two sources were fetched and read this round; the rest are recorded as leads with their status, so
the next pass does not re-discover them.

### Verified this round

- **TierZero - Building a Real-Time Solana Data Pipeline with Kafka and ClickHouse** (May 2026,
  fetched 2026-11-18). An end-to-end guide to streaming raw Solana transactions through Kafka into
  ClickHouse. Directly relevant: it is the exact architecture Bark's analytics tier needs, and it
  confirms the split this report recommends - event bus in front, columnar store behind, operational
  database untouched. https://tierzero.dev/blog/real-time-solana-data-pipeline-kafka-clickhouse
- **Jito - Low Latency Transaction Send** (fetched 2026-11-18). Documents the sendTransaction
  endpoint, tip addresses, send controls, and both Rust and TypeScript examples. Also surfaces the
  newer BAM / FullSend surface, which is the current delivery path rather than the older bundle-only
  story. https://docs.jito.wtf/lowlatencytxnsend/

### Newer competitors found while searching (leads, not yet verified)

- **Orca Wavebreak** - an Orca launch product. The documentation URL returned 404 at the path
  surfaced by search; the Orca docs index (llms.txt) is the place to resolve it next.
- **Uniswap Pools on Robinhood Chain** - Uniswap shipping a token-launch path on a non-L1 chain.
  Relevant to Bark's multi-chain question: launch mechanics are spreading to app-chains.
- **Pons Launchpad V2** - third-party writeup on pricing and launch mechanics; unverified.

### Repository leads (found via GitHub and search, not yet read)

- ApexDorkon/Fair-Launch-Bonding-Curve - quadratic bonding curves with oracle-managed lifecycles
  and automated graduation. Worth reading for curve-shape alternatives to constant product.
- defi-intel token bonding curve design guide (2026) - prose, not code, but a useful checklist.
- onfinality "Solana indexer: DIY vs managed" - the build-vs-buy framing for our data tier.
- 0xfave "How Geyser Streams Data" - explainer for the streaming tier we are deferring.
- Jito ShredStream integration notes (Medium) - the next latency step below gRPC.

None of these leads are cited as fact in this report until fetched and read. They are listed so the
next round starts from a queue rather than from a search box.

# Synthesis

## Scope 7: the package ecosystem, swept again

### F61 - The ecosystem already has an indexer, an execution guard and 1,869 indicators

- **Category:** open source. **URLs:** registry.npmjs.org, crates.io (searched 2026-11-19)
- **Method (OBSERVED):** both registries searched by keyword; versions, dates and licenses read from
  the package metadata. No package was installed or executed.

| Package | Version | Licence | What it would replace |
| --- | --- | --- | --- |
| **landed** (crate) | 0.1.0, 2026-07-30 | see crate | "fail-closed Solana transaction execution: plan, gate, submit" - the settlement-truth gap (#4) as a library |
| **carbon-yellowstone-grpc-datasource** | 2.0.0, 2026-09-05 | see crate | a datasource for **Carbon**, an indexing framework - the build-vs-buy question for #24 |
| **yellowstone-vixen** | 0.7.0, 2026-07-26 | see crate | a second indexing framework with a gRPC source |
| **yellowstone-grpc-client** (crate) | 17.0.0, 2026-10-30 | see crate | the Rust streaming client Bark would otherwise write |
| **@triton-one/yellowstone-grpc** (npm) | 10.0.0, 2026-10-31 | Apache-2.0 | the Node streaming client |
| **pump-swap-sdk** (crate) | 0.8.0, 2026-11-02 | see crate | PumpSwap account handling - an independent read of the layout Bark decoded from observation |
| **pumpfun** (crate) | 4.6.0, 2025-10-01 | see crate | the pump.fun program client |
| **sol-trade-sdk** (crate) | 11.0.1, 2026-11-03 | see crate | routing and swap construction |
| **lightweight-charts-indicators** (npm) | 0.25.0, 2026-11-18 | **MIT** | **1,869 technical indicators** for lightweight-charts, which is Apache-2.0 - the chart gap (#11) |
| **@meteora-ag/dynamic-bonding-curve-sdk** | 2.0.0, 2026-10-15 | **MIT** | Meteora's own DBC client - a second source for the layout in F43 |
| **@nirholas/pump-sdk** | 3.0.0, 2026-10-10 | Apache-2.0 | a third-party pump client (not official) |
| **cabalspy** (crate) | 0.4.0, 2026-11-15 | see crate | KOL and smart-money tracking across Solana, Base and others |
| **solwatch** (crate) | 0.1.18, 2026-07-20 | see crate | rug, freeze and bundle scanning |

- **What this changes:** two of Bark's open items have an off-the-shelf answer that did not exist
  when this map was started. The chart renderer is a licensed component plus an MIT indicator
  library, not a project. The indexer has at least two frameworks - Carbon and Vixen - that should be
  evaluated **before** writing one, because "we own it" and "we own the bugs in it" are the same
  sentence.
- **What it does not change:** the zero-dependency stance in the core packages. A decoder that
  consumes an input exactly and returns a typed result is small, auditable and slow to break. Pulling
  a framework into the parsing path would trade that for convenience, and the parsing path is where
  the evidence lives.
- **The ecosystem risk worth naming:** most of the trading SDKs above are unaudited third-party
  packages that construct transactions. A dependency that can sign is a dependency that can steal;
  anything on the exec path needs licence review **and** code review, not just a version pin.
- **Tags:** OBSERVED (registry metadata), INFERRED (the build-vs-buy judgements).

### F63 - Four venues, four different answers to "how does a frontend take a fee"

- **Category:** monetisation mechanics. **URLs:** developers.jup.ag/docs/swap, docs.raydium.io/user-flows/earn-referral-fees-launchlab, docs.meteora.ag/helper-products/dynamic-fee-sharing, docs.velocity.exchange/developers/builder-codes
- **The question (raised by F62):** a frontend that routes order flow to a program it does not own
  has no way to charge for it. Every venue solves this differently, and the differences are material.

| Venue | Mechanism | Rate and limits | Who takes a cut |
| --- | --- | --- | --- |
| **Jupiter** Swap V2 | referralAccount + referralFee passed on /order | **50-255 bps** | **Jupiter keeps 20% of the referral fee** |
| **Raydium** LaunchLab | referrer wallet embedded in the token-page link, paid in SOL | **10 bps** (0.1%) | Raydium; separate from the 1% general swap referral |
| **Meteora** DBC | Dynamic Fee Sharing: per-mint vault, 2-5 fixed recipients with shares, claim on-chain | share-defined | on-chain program dfsdo2UqvwfN8DuUVrMRNfQe11VaiNoKcMqLHVvDPzh |
| **pump.fun** | none | - | creator fee only; no attribution field exists |
| **Velocity** | builder code: app identifier + pre-approved rate carried by the order | tenths of a basis point | builder, collected later |

- **Evidence:** Jupiter's own comparison table (docs, fetched 2026-11-19) states the /order referral
  parameters and the 50-255 bps range, and an FAQ line says it keeps 20% of the fee. Raydium's
  LaunchLab referral page states 0.1% and warns that referral links "do not verify token quality or
  safety". Meteora documents the vault, the recipient range and the program id. Velocity's page
  describes the in-program builder fee. pump.fun is the negative: the 5 bps in its global config is
  protocol revenue, not an attributable referral.
- **Why it matters for Bark:** "one published take rate" (the ledger's item 1) is not one thing. On
  Jupiter the rate is bounded at 50 bps minimum and taxed 20%; on Raydium LaunchLab it is 10 bps and
  automatic; on Meteora it is a configured share of a vault; on pump.fun it does not exist. A product
  that shows the same number in all four places is lying about at least three of them.
- **How Bark should build it:** a per-venue **capability descriptor** - mechanism, minimum,
  maximum, who else takes a cut, when it is paid - and a UI that names the mechanism in play. Where
  no mechanism exists (pump.fun), the honest options are an explicit separate fee instruction with
  the user's approval recorded, or no fee at all.
- **Risks:** a referral link is also a distribution vector for scam tokens, which is why Raydium's
  own page carries that warning. Any Bark referral surface inherits the same duty of care, and the
  signed creator claim (F55) is a partial answer to it.
- **Tags:** VERIFIED (four documentation pages), OBSERVED (exact parameters and cuts).

### F64 - Two independent execution pipelines converged on the same three terminal states

- **Category:** execution. **URL:** docs.rs/landed/0.1.0 (repo github.com/ampactor-labs/landed)
- **What it is (VERIFIED, fetched 2026-11-19):** a small Rust crate - version 0.1.0, **19 downloads**,
  MIT OR Apache-2.0 - whose one-line description is "fail-closed Solana transaction execution: plan,
  gate, submit via RPC or Jito bundle, and **know what happened**". It runs one transaction at a time
  through four stages: **assemble -> gate -> submit -> track**.
- **The terminal states are the finding.** `Outcome` has exactly three variants:
  - **Landed { slot }**: confirmed on chain, with the slot.
  - **Expired**: "the blockhash expired before confirmation; the transaction can no longer land and is
    **safe to rebuild and retry**".
  - **Failed { reason }**: the cluster or block engine reported a terminal failure.
  Bark's state machine - written without knowledge of this crate - has quoted, signed, submitted,
  pending, **landed, failed, expired**, rejected, and carries the slot. The overlap is the three
  states that a user actually needs, which is evidence that the set is not arbitrary.
- **The framing worth stealing:** `Error::Rejected` is documented as "the fail-closed path working as
  designed, **not an infrastructure fault**". A rejection is a success of the guard. Most products
  render it as an error, which teaches users to bypass guards.
- **The warning that matters:** "a pipeline without gates submits everything it can sign; add gates
  before trusting it." That is the failure mode of a trading product that treats checks as advice.
- **What Bark gained (OBSERVED):** an explicit gate stage - quote age, blockhash expiry, slippage
  floor, fee ceiling, size ceiling, balance covering size **plus fee**, and a non-positive amount -
  returning **every** failure rather than the first, because a user told about one problem who fixes
  it and is then told about another learns to distrust the check.
- **What Bark has that it does not:** order triggers, a keeper, multi-venue routing and an order
  state that distinguishes submitted from pending. The crate is one transaction; Bark is a product.
- **Tags:** VERIFIED (docs.rs), OBSERVED (implementation and tests).


### F65 - Embedded wallets are priced per signature or per user, and a trading product inverts the usual answer

- **Category:** onboarding infrastructure. **URLs:** privy.io/pricing, turnkey.com/pricing,
- **License/access:** public observation only; this finding copies no code, and a licence is named wherever a repository is cited.
  getpara.com/pricing, dynamic.xyz/pricing
- **What was found (VERIFIED, fetched 2026-11-19):**

| Vendor | Free tier | Entry plan | Unit | Overage |
| --- | --- | --- | --- | --- |
| **Privy** | 50K signatures + $1M volume/month | Core $299/mo up to 2,500 MAU; Scale $499/mo to 9,999 | **signatures** | "as low as $0.001/signature" |
| **Turnkey** | 25 wallets, 25 signatures/month | Pro $99/mo | **signatures** | $0.10 PAYG, $0.05 Pro, "as low as $0.0015" at scale |
| **Para** | up to 1,200 MAU, 30 req/min | Starter $200/mo for 2.5k MAU | **MAU** | $0.06/additional MAU |
| **Dynamic** | not published on the pricing page | - | - | sales-led |

- **The arithmetic that decides it.** A wallet user signs once when they create a wallet. A trader
  signs **every order** - assume 20 transactions a day for 1,000 active traders: **600,000
  signatures a month**.
  - **Para** at 1,000 MAU: **free tier**, because its meter counts users, not actions.
  - **Privy**: 50K free, then 550,000 x $0.001 = **~$550**, plus a $299 tier for the MAU.
  - **Turnkey**: 600,000 x $0.10 = **$60,000** pay-as-you-go; ~$30,000 at Pro; **$900** only at the
    enterprise signature rate of $0.0015.
- **Why this is the finding:** the industry's default model (per signature) is designed for apps where
  signing is rare. A trading terminal inverts the ratio - it has few users and enormous signature
  volume - so the cheapest vendor at consumer scale is the most expensive one here, by two orders of
  magnitude, unless enterprise rates are negotiated.
- **Caveat, stated rather than buried:** the comparison assumes one transaction is one signature and
  that Para does not meter signatures separately. Both are pricing-page readings, not contracts, and
  a procurement decision should confirm them.
- **How Bark should build it:** the wallet decision is a **cost function of trading intensity**, not a
  feature checklist. Model it as `maus x signatures per user` against each vendor's published terms,
  then re-run when the actual signing rate is measured. The requirements and deterministic selection
  already exist (item 22); what was missing was the number.
- **Risks:** switching costs are high once users have wallets; a per-signature contract signed before
  the trading rate is known is a bet on your own users' inactivity.
- **Tags:** VERIFIED (four pricing pages), INFERRED (the arithmetic, with assumptions named).


### F66 - What Bark costs to run: five published tables and one estimate

- **Category:** operating economics. **Evidence:** the published terms cited in F45, F57, F65 and F49,
- **License/access:** public observation only; this finding copies no code, and a licence is named wherever a repository is cited.
  composed by @bark/costs.
- **What was missing:** the map had a price for RPC, streaming, senders and wallets in four separate
  findings, and no sum. A founder choosing a stack needs the sum.
- **The model (OBSERVED):** `monthlyCost(profile)` takes traders, signatures per trader per day, RPC
  calls, peak TPS, whether streaming is used, and a wallet vendor; returns line items, a total, and
  **the share of the total that rests on estimates**.
- **Three profiles, using the Helius snapshot in F45, assuming one credit per RPC call and
  20 signatures per trader per day (mainnet gRPC access for the latter two):**

| Profile | Helius plan + modelled credits | Sender | Wallets | Hosting (est.) | Modelled total |
| --- | --- | --- | --- | --- | --- |
| 1k traders, 5M calls, Para | Developer 49 | - | **0** | 150 | **199** |
| 10k traders, 30M calls, Privy, 20 TPS | Business 499 | 749 | **6,249** | 150 | **7,647** |
| 50k traders, 300M calls, Turnkey PAYG, 50 TPS | Professional 1,499 | 1,749 | **2,999,997.50** | 150 | **3,003,396** |

- **The finding is the shape of those rows.** Included credits and base fees make the modelled
  infrastructure cost non-linear. **Wallet pricing scales with signatures, which scale with
  trading**, so at the first serious trading volume the wallet vendor is the entire bill. F65's
  arithmetic was not a curiosity; it is the largest line in the model.
- **What is an estimate:** RPC call-to-credit conversion and hosting (Postgres, ClickHouse and an
  app tier, at 150 USD). Streaming traffic credits are unavailable and not counted in these totals.
  The report returns `estimatedShare` and above the published 50 TPS sender tier the sender line
  is explicitly marked "negotiated" rather than guessed. See docs/operating-costs.md.
- **How Bark should use it:** re-run the model whenever a provider changes a price, and before signing
  any wallet contract - which is exactly the decision F65 says should wait until the signing rate is
  measured.
- **Tags:** OBSERVED (implementation), VERIFIED (published terms), INFERRED (usage estimates).

### F67 - RPC log lines can be truncated, and a decoder that trusts them throws

- **Category:** data integrity. **Evidence:** docs/evidence/mainnet-2026-11-08.json, the captured
- **License/access:** public observation only; this finding copies no code, and a licence is named wherever a repository is cited.
  mainnet sell of 2026-11-08.
- **What the capture contains (OBSERVED):** a real `Program data:` line that is **108 base64
  characters - 81 bytes**. A pump.fun trade event needs more than 150 bytes, so the line is
  **incomplete**. Decoding it throws `Buffer underflow: need 32 bytes at offset 57, have 15`.
- **Why it happens:** RPC nodes truncate long log lines. This is ordinary behaviour, not a corrupted
  capture, which makes it worse: the failure is in the shape of the data, not in an outage.
- **What a naive decoder does:** throws on the first truncated line and loses the **whole batch** -
  every genuine trade in that transaction, and any surrounding ones if the caller does not isolate
  the error.
- **What Bark does now (OBSERVED):** decoding is **per line**. A line that cannot be decoded is
  counted as `unreadable` and skipped; a complete line in the same transaction still decodes. The
  detailed result reports `{ trades, unreadable, unpriceable, reverted }`, because "no trades" has
  four different causes and a caller that cannot tell them apart will blame the wrong one.
- **The consequence for the map's own evidence:** every log-derived event in this repository should be
  treated as **possibly truncated**. Where completeness matters - reconstructing a trade exactly -
  the instruction data or the account state is the better source than the log line. The captured
  trade's amounts were already cross-checked against instruction logs ("amount=30428421475159"), which
  is why the earlier lamport-exact result stands; only the event payload itself was cut.
- **How Bark should build it:** never let one malformed record discard a batch; count what was
  skipped; prefer instruction parsing where the log line may be truncated; and treat "decoded zero
  events" as a question rather than an answer.
- **Tags:** OBSERVED (capture and decoder), VERIFIED (byte counts).

### F68 - There are three transaction formats now, and v1 breaks the assumptions of a v0 decoder

- **Category:** wire format. **URL:** helius.dev/blog/solana-transaction-versions (fetched 2026-11-19)
- **What the article establishes (VERIFIED, with the line numbers that matter):**
  - **Legacy**: compact-u16 signature count, then 64-byte Ed25519 signatures, then a message with no
    version byte.
  - **v0** (mainnet since October 2022): the message begins **0x80** and appends an Address Lookup
    Table section. ALTs are an **external onchain dependency**: "RPC services and indexers need the
    resolved addresses to reconstruct the complete transaction", and "historical decoding also becomes
    much more difficult if the lookup table referenced by a raw transaction has since been closed".
    Research before v1 found **around 62% of v0 transactions reference at least one ALT**.
  - **v1**: the message begins **0x81**. Signatures move to the **end**; a **4-byte
    TransactionConfigMask** replaces Compute Budget instructions; addresses are **inline** (no ALTs);
    the size limit rises to **4,096 bytes** (SIMD-0296); fixed-width instruction headers are separated
    from variable-length payloads; trailing bytes are forbidden (SIMD-0385). An unset compute-unit
    limit **resolves to zero** rather than an implicit default, and Compute Budget instructions are
    ignored inside a v1 transaction.
  - SIMD-0596 proposes raising the v1 account-lock limit from 64 to 96; it remains under review.
- **Why it matters for Bark:** two of this repository's assumptions were v0-shaped. The decoders read
  log events and the builders emit legacy/v0 messages, and **nothing distinguished a v1 transaction
  from a syntactically odd v0 one**. A decoder that assumes v0 does not fail on a v1 transaction - it
  mis-parses it, which is worse than refusing.
- **What Bark does now (OBSERVED):** `detectTransactionVersion` walks the compact-u16 count, skips
  the signatures, and reads the message's first byte: below 0x80 is legacy, 0x80 is v0, 0x81 is v1,
  anything else is *unknown with a reason*. `isSupportedVersion` returns false for v1, so the gap is
  explicit rather than silent.
- **The second post, same vendor:** Parsed Events decodes **each instruction via an IDL catalog with a
  raw fallback instead of UNKNOWN**, and warns that guessing instruction names is "the most common way
  a filter silently matches nothing". That is the same honesty pattern as this repository's
  `unreadable` and `unknownPools` counters, arrived at independently.
- **A correction worth keeping:** log events and account state are **not** version-sensitive - the
  program emits the same bytes whatever envelope carried it, and accounts are not versioned. The
  version only matters to the **message** layer (accounts, instructions, configuration). So the
  decoder reports the version when serialized bytes are supplied instead of refusing a v1
  transaction it can read perfectly well.
- **Measured on 2026-11-19, and the measurement corrected this repository's own detector:** 30
  pump.fun-linked transactions were 6 legacy, 5 v0 and **19 v1** (63%). The first run reported 11
  unknown; every one was v1, because v1 begins with 0x81 rather than a signature count and the
  detector read it as a length. Two lines to fix, one round to notice - the bug was invisible
  because a misparse looked like a clean refusal. Evidence: docs/evidence/tx-versions-2026-11-19.json.
- **The structural lesson, with F67:** historical decoding has **two** independent failure modes -
  truncated log lines, and lookup tables that no longer exist. Both argue for instruction data and
  account state as the durable source, and for counting what could not be read.
- **Tags:** VERIFIED (article), OBSERVED (implementation and tests), INFERRED (the decoder-gap reading).

## 1. Top 25 highest-leverage items for Bark, ranked

> **Superseded.** This is the ranking as it stood at round 1, kept because the changes are
> instructive. The current ranking is "Final synthesis" near the end of this document.

Ranked by (impact on the product vision) x (confidence from evidence) / (effort). Items already
implemented in this repository are marked BUILT.

| # | Item | Why it ranks here | Effort |
| --- | --- | --- | --- |
| 1 | BUILT - own the decoder layer (curve, AMM, launch, graduation) | Verifiability is Bark's only durable differentiator against gated competitors; it also makes every later feature cheap | done |
| 2 | Managed data slice: Helius + Jupiter V2 + GoPlus | Fastest credible path from zero to quote-to-sign; two of three need only a key | 1-2 weeks |
| 3 | BUILT - execution state machine and settlement reconciliation | Prevents the single worst UX failure: telling a user a trade failed when it expired, or succeeded when it reverted | done |
| 4 | BUILT - holder concentration, clustering, bundle detection | Every competitor sells this; ours is explainable and computed from chain | done |
| 5 | Reserved supply with staged release | Strongest anti-dump mechanic observed anywhere in the set (Aka); differentiates the launchpad | 3-4 weeks |
| 6 | Milestone-based creator fees | Turns creator rent into aligned incentives; checkable on chain | 2-3 weeks |
| 7 | Creator + holder fee routes | Table stakes among new launchpads (Montra, Volta, Kleos claim it); accounting-heavy | 3-4 weeks |
| 8 | Anti-snipe curve rules | The first 10 seconds decide whether a launch is fair | 2 weeks |
| 9 | BUILT - live launch discovery over websocket | Cheap, no indexer, and it feeds every downstream intelligence surface | done |
| 10 | Graduated-token coverage: PumpSwap pool + graduation indexing | Most terminals go dead on graduation; this is a visible differentiator | 2-3 weeks |
| 11 | Authenticity: lookalike detection + signed creator claims | Impersonation is a daily event, observed in one 50-second window | 1-2 weeks |
| 12 | Wallet labelling with provenance | The missing half of clustering; badges without sources are noise | 4-6 weeks |
| 13 | PnL from balance deltas, not provider fields | The only way PnL survives fee changes and rent | 2 weeks |
| 14 | Charts: TradingView Advanced Charts datafeed | Users expect it; Bark supplies the data, the library supplies the interaction | 3-4 weeks |
| 15 | Order-entry UX: pre-computed orders, one-tap sign | The bots win on interaction speed, not analysis depth | 3 weeks |
| 16 | Wallet Standard integration | Capability discovery instead of per-wallet adapters | 1 week |
| 17 | Embedded wallets (Privy or Turnkey) for onboarding | Removes the seed-phrase wall without Bark holding keys | 3-4 weeks |
| 18 | Risk factors inline in the token page | GoPlus is free and explainable; showing why beats showing a score | 1 week |
| 19 | Streaming tier (Yellowstone) - only when measured | Deferred deliberately; managed APIs first | 6-8 weeks |
| 20 | Own indexer (Carbon or Substreams) into ClickHouse | Needed for historical charts and research at scale | 4-6 weeks |
| 21 | ClickHouse analytics store | Keeps analytics out of the transactional path | 2-3 weeks |
| 22 | Referral and points economics | Growth loop; design before building | 2 weeks design |
| 23 | Telegram surface | Where a large share of retail execution happens; do it without custody | 4-6 weeks |
| 24 | Pyth reference price sanity check | Cheap second opinion that catches venue anomalies | 3 days |
| 25 | Jito delivery path | Only after latency is measured as the bottleneck | 2 weeks |

## 2. Capability matrix, consolidated

Three matrices were built in this document at different times with different columns. This replaces
all of them. A cell marked **V** is documented by the vendor, **O** was observed in shipped code,
traffic or on-chain data, and **?** means not observable from public sources - not "absent".

| Capability | GMGN | Axiom | Cielo | Nansen | BonkBot | pump.fun | Jupiter | DEX Screener | Bark |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| Token discovery | V | V | V | V | - | V | V | V | BUILT (paced feed + watchlist) |
| Bonding-curve launch | ? | - | - | - | - | V | - | - | BUILT |
| Graduation coverage | ? | - | - | - | - | V | - | - | BUILT |
| Market execution | V | V | V | - | V | V | V | - | BUILT (planning, no sender) |
| Limit orders | V | V | ? | - | ? | - | - | - | BUILT (evaluator) |
| TP/SL and trailing | V | ? | ? | - | ? | - | - | - | BUILT (evaluator) |
| Migration sniping | V | V | - | - | ? | - | - | - | BUILT (policy planner, no sender) |
| Copy trading | ? | ? | V | - | ? | - | - | - | BUILT (planning) |
| Alerts | V | ? | ? | ? | ? | - | - | ? | BUILT (rules, channels, liquidity watch, sentiment) |
| Wallet labels | ? | V | V | V | - | - | - | - | BUILT (provenance) |
| PnL | ? | V | ? | V | ? | - | - | ? | partial (fills, portfolio, ranked leaderboard, card, incomplete flag) |
| Holder graph / clusters | ? | V (trader scan) | V (profiles) | V | - | - | - | - | BUILT (full sets, Token-2022) |
| Token risk factors | V | ? | ? | V | ? | - | - | ? | BUILT (authority null result) |
| Referral or cashback | ? | V | ? | - | V | - | - | - | BUILT (centi-bps) |
| Public API | V | ? | ? | V | ? | - | V | V | partial (HTTP server) |
| Mobile app | V | ? | ? | ? | ? | ? | V | V | not built |
| Telegram surface | V | ? | V | ? | V | - | - | - | partial (payloads, parser, binding, confirmation, limiter, flow) |
| MEV protection, documented | ? | ? | ? | - | ? | - | - | - | O (policy per order) |
| On-chain events published | - | - | - | - | - | V | n/a | - | BUILT (own) |
| Chain-native venue pricing | ? | ? | ? | ? | ? | ? | ? | ? | BUILT |
| Stream health (lag, throughput) | ? | ? | ? | ? | ? | ? | ? | ? | BUILT (harness) |

Across 8 competitors and 21 capabilities: 168 cells, 45 documented (V), 58 unobservable (?), 64 absent (-), 1 n/a. The unobservable count is the honest part: 58 cells that public sources do not answer, each left as a question rather than a dash.

**Bark's column, refreshed in round 189.** The Telegram row now names the whole library chain: command parser,
signed-nonce wallet binding with a file-backed store, an order confirmation token, a per-chat sliding window and a
flow that returns replies and proposals. It is still partial because **nothing receives a Telegram update or sends
a reply** - the transport is absent, and the flow says so per command. Evidence:
docs/recon/telegram-commands.md, telegram-wallet-binding.md, telegram-order-confirmation.md,
telegram-rate-limit.md and telegram-order-flow.md.

**Bark's column, refreshed in round 167.** PnL is no longer a bare partial: positions, portfolio, a
deterministic wallet leaderboard with an incomplete-history flag, and a CLI over fills. Alerts gained a sentiment
rule with visible thresholds and a delivery adapter. Both remain narrower than the vendors' numbers - no fee-aware
history, no live social ingestion - which is why the cells still say partial. Evidence:
docs/recon/kolscan-wallet-intel.md and docs/recon/kol-sentiment-ingestion.md.

**Bark's column, refreshed in round 109.** Token discovery moved from an observation to a built path: a
pace-limited DexScreener feed, a volatility selector, a watchlist with peak-aware alerts and a 60-second floor.
Alerts gained the liquidity-drop rule, its watcher, cooldown and scheduler; holder graphs now scan full sets
including Token-2022 extension accounts; token risk records that mint and freeze authorities are a constant on
fresh launches rather than a discriminator. Evidence: docs/recon/liquidity-drop-alert.md,
docs/recon/holders-full-scan.md, docs/recon/benchmark-200.md and docs/recon/scoring-pace.md.

**Bark's column was first refreshed in round 47.** Market execution, copy trading and alerts moved from observations to built planning/alert layers; public API and the Telegram surface are partial and say which part; referral now records centi-bps precision. Two rows were added - chain-native venue pricing and stream health - because Bark built them and no competitor's public sources answer the question, which is why their cells are questions rather than dashes. The evidence sits in docs/recon/onchain-venue-price.md, docs/recon/chain-price-comparison.md, docs/recon/venue-spread-alert.md, docs/recon/maestro-copytrade.md, docs/recon/alert-delivery-channels.md and docs/recon/stream-benchmark.md.

### What the table says that three separate ones did not

1. **Public API has become a category norm.** GMGN, Nansen, Jupiter and DEX Screener all sell one.
   A terminal without an API is now the exception, which raises the cost of item #18 staying partial.
2. **Limit orders and TP/SL are table stakes among the terminals** - both documented by GMGN and
   Axiom - while copy trading is documented by exactly one (Cielo) and is the feature the research
   literature says underperforms (F46). Breadth is not the same as edge.
3. **The blanks cluster on MEV protection and holder graphs.** No product documents either, which is
   consistent with F47 (protection is layered and partial) and with the fact that holder clustering
   is inference, not measurement.
4. **Only Bark publishes its own on-chain events** among the terminals; pump.fun does, and that is
   why so much of this map could be built from its data.

The matrix columns are the eight targets with a public feature surface. Fourteen of the named
targets do not have one, and are listed here rather than given a column of question marks - a row of
"?" is a measurement of the researcher, not of the product.

| Target | Audit depth | Why it has no column | Findings |
| --- | --- | --- | --- |
| Photon | Medium - independent guide only | vendor site gated; guide is unaffiliated | F23, F69 |
| BullX | Medium - live shell, bundle hosts | shell only; features not observable without a session | F23, F69, F71, F73 |
| Trojan | Medium - Telegram bot, referral ladder documented | swap fee and execution path not public | F06, F28, F30 |
| Bloom | Medium - parked domain; Telegram bot documented | F23, F73 |
| Maestro | Medium - docs index and 13 chains | docs describe commands; matrix cells would rest on prose only | F72 |
| Padre | Medium - Turnkey, Jupiter, Cloud Run proxy | execution stack visible, feature UX not | F23, F69, F73 |
| Moonshot | Medium - launch mechanics documented | launchpad, not a terminal with a feature grid | F01, F02 |
| LetsBonk | Medium - Raydium API, own API | launchpad, not a terminal | F21, F73 |
| bags.fm | Medium - Meteora DAMM v2 + DBC | launchpad, not a terminal | F73 |
| Birdeye | Medium - docs and pricing | data product; features are endpoints, not UX | F48, F49 |
| Arkham | Medium - public API guide and MIT SDK | REST schema public, data gated | F23, F51 |
| Bubblemaps | Medium - docs | visualisation product; capability is the graph, already a row | F48 |
| Kolscan | Medium - docs | analytics product; no execution surface | F48 |
**Added 2026-11-23: Believe.** The brief names Believe, and earlier audits did not mention it at all. It now has
a stack entry in docs/competitors.md and five recon docs: believe-attribution.md, believe-architecture.md,
believe-market-visibility.md, believe-platform-token.md and believe-mobile.md, with evidence under
docs/evidence. What is known: its venue is Meteora DBC for the curve and DAMM v2 or DLMM after it, both decoded here;
its iOS app is a sentiment market on people, read from store screenshots; its coin record exists in two schema
versions and is modelled by a parser, badges and a page. What is not: the mint creation and presale layer, which
is server-side. It gets no matrix column because most of the eight grid capabilities are observable only through
a mobile app with no public API - a row of question marks would measure the researcher, not the product.
## 3. Gaps no competitor solves well (Bark's opportunities)

1. **The graduation cliff, stated precisely.** The terminals that cover migration treat it as an
   **action** - Axiom's Migration Actions (F35), GMGN's migrated snipe (F52) - rather than as
   continuous coverage of the same asset across two programs. That is the opening: the curve and the
   pool are two contracts with one history, and the decoders here already treat them that way
   (F01, F02).
2. **Explainable intelligence.** Products sell labels, clusters and scores; the ones that document
   their data at all (Bubblemaps' API, Nansen's labels) still do not publish the cluster method or
   its confidence (F59). Risk factors are the exception - GoPlus returns named authorities and GMGN
   surfaces them - which suggests the honest version is achievable and simply not applied to
   identity.
3. **Authenticity as a first-class object.** Aka exposes isOg/isFake as data (F05); no other product
   in this research documents an authenticity flag. GMGN's CA security checks are safety signals
   (mint, freeze, top-10 share), not provenance - they cannot tell two identical tokens apart. Nobody
   has signed creator claims that survive a copycat launch, which is what F55 implements.
4. **Settlement truth.** Among the terminals whose documentation could be read, none distinguishes
   expired from reverted from landed in the UI - and the four targets that are gated (Photon, BullX,
   Bloom, Arkham) cannot be checked, so this is a claim about documented products, not all products.
   If it holds, it is a small implementation and a large trust win (F64).
5. **Auditable launch mechanics.** Reserved supply exists (Aka) but is not computable by users from
   public state in any product I could observe. Making the release schedule verifiable end to end
   would be genuinely new (F05).
6. **Fee transparency.** No venue whose documentation could be read shows signature fee, priority
   fee, rent and platform fee together before signing - including the five whose rates are published
   (Appendix A). Jupiter's response already carries total lamport cost and its own UI does not
   surface it, which is the clearest evidence that this is a presentation choice rather than a data problem (F03, F42).
6. **Fee transparency.** No venue whose documentation could be read shows signature fee, priority
   fee, rent and platform fee together before signing - including the five whose rates are published
   (Appendix A). Jupiter's response already carries total lamport cost and its own UI does not
   surface it, which is the clearest evidence that this is a presentation choice rather than a data problem (F03, F42).

## 4. Build plan, rewritten against the ledger

The plan was last rewritten in round 35, before the system test, the failure scenario, alerts, the
economic-risk checklist, PnL, labels, authenticity and the keeper. This version routes the work the
way the ledger does: by **who can unblock it**.

### Phase 0 - built, and nothing here needs an external anything

| Layer | Packages | State |
| --- | --- | --- |
| chain | solana, pumpfun, pumpswap, bags | decoders reproduce captured trades; attribution comes from the event payload |
| launch | launch | config, fees, reserve, migration, claims, routes, **economic-risk assessment** |
| money | rewards, pnl | cashback, referral, milestones; FIFO cost basis from fills |
| execution | execution, orderentry, orders, simulate, telemetry | lifecycle, entry guards, four trigger types, **keeper tick**, honeypot classifier, timing |
| intelligence | market-intel, labels, authenticity, eval, alerts | clusters, provenance labels + store, signed claims, evaluation harness, alert rules |
| data | stream, chart, indexer, runner, server, api | event contract, candles, reference indexer, file store, HTTP read routes, route table |
| surface | tokenpage, embed, wallet, cli | view-model, signed embed, capability checks, commands |

Verified by: **10826 unit tests**, a **131-test system suite**, an **19-step e2e**, live decoding of
mainnet transactions, and a launch executed on a local validator with four on-chain assertions.

### Now, part 1 - the five things a credential or a machine unblocks

| Item | Needs | Time once supplied |
| --- | --- | --- |
| #2 managed data slice | one API key (Helius or Birdeye) | hours |
| #19 honeypot at signing | a funded wallet with rent | hours |
| #17 live fills, #20 real latency, #24 production indexer | a deployment | days |
| #22 embedded wallet | a procurement decision | days |
| #9 fee routes on chain | a validator and the program | weeks (the program) |

Four of those five are **hours-to-days**, not sprints. This is the highest-leverage list in the
document and it is blocked on access, not capability.

### Now, part 2 - engineering, in dependency order

1. **Indexer store and scheduler** (#24). Everything downstream wants a stream that does not stop
   when the process does. Postgres for state, ClickHouse for history, a runner loop in front of the
   existing reference indexer - after evaluating **Carbon** and **Vixen** (F61), because a framework
   that already indexes is cheaper than one Bark writes and then maintains. Today a file store, a
   runner loop and a scheduler status exist (packages/runner, packages/indexer); the durable store is
   the remaining piece.
2. **[done] Chart renderer** (#11). Shipped as packages/chart with candles from trades, and served at
   /tokens/:mint/chart.svg and drawn into the html page (docs/routes.md). An interactive
   lightweight-charts layer over it is still the next step, but the data path exists and is tested.
3. **[done] API auth and the route table** (#18, partially). Fourteen routes answer (docs/routes.md),
   keys are gated with a 401 that says the key is unknown, and the page route shipped at
   /tokens/:mint/page with a content-security policy (packages/server). What remains is issuing keys
   to real users, which is an operator action rather than code.
4. **Wallet wiring** (#21). Capability checks are done; the host integration and SIWS are the rest.
5. **Fee-route program** (#9). Account layout, then the program, then migration. The largest single
   piece in the backlog and the only one that is genuinely on-chain.

### Next - the one item that needs a person

**#25, the labelled benchmark.** 200 launches, a frozen sampling rule, a published confusion matrix.
The harness exists (round 19); the labels do not. Nothing else in this document needs human
judgement rather than engineering, which is why it sits alone.

### Later - scale, only where measured

1. Own indexer replacing managed calls for hot paths, when provider cost per active trader justifies
   it (F45 puts the crossover near the second historical dataset).
2. Streaming tier only if the measured p99 says indexer lag is the bottleneck.
3. Mobile-first web, then a native app.
4. Second chain, chosen for mechanism similarity.

### What Bark deliberately will not do

- **Custody.** No hosted wallets, no seed phrases. The claim ledger's premise is that Bark cannot
  redirect a lamport (F44).
- **Copy-trading alpha claims.** Followers lose in all 32 configurations measured (F46). Show the
  backtest; never promise the edge.
- **A protection badge.** MEV protection is a sender, a flag and a tip with a price (F57). Name them
  or say nothing.
- **Token revenue share.** A security-shaped promise in most jurisdictions (F28).

## 5. Open questions, and what the research answered

Most of the questions this section opened in round 1 have since been answered. Recording the answers
is as useful as recording the questions, because a document that only accumulates questions looks
unfinished long after it has stopped being unfinished.

| Question from round 1 | Status | Answer |
| --- | --- | --- |
| What is inside the gated tier? | **Answered for four of eight** | Axiom and GMGN publish full docs (F35, F36); Nansen, Cielo, DEX Screener, Birdeye and Defined followed (F48, F49, F50). BullX, Photon, Bloom and Arkham remain closed after five different approaches. |
| What do providers cost? | **Answered** | Published pricing for Helius, QuickNode, Triton, Bitquery and Birdeye, with effective rates per million calls (F45, F49). |
| How fast is anything, really? | **Partly answered** | Five endpoints measured from one vantage point (F42), plus a telemetry harness for the three numbers that cannot be measured from outside (round 31). Bark's own p50/p99 were measured on a live one-process run (docs/live-serve.md); performance under load is still unmeasured. |
| Does smart-money tracking work? | **Answered** | A prospective study of 200,443 launches found followers lose money in all 32 configurations (F46). |
| How bad is MEV on Solana? | **Answered** | 28 million sandwich attacks against protected flow over three years (F47). |
| How do launches actually work? | **Answered** | Raydium and Meteora specifications, pump.fun and PumpSwap on-chain behaviour, surplus and leftover mechanics (F01, F02, F25, F26, F43). |
| Which chain next? | **Framed, not decided** | GMGN already spans 13 chains including Robinhood Chain and HyperEVM (F41). The decision belongs to the product, not the research. |
| Token-2022 coverage? | **Partly answered** | Meteora documents transfer-hook handling and revocation before migration (F43); GoPlus reports hooks. How many live tokens use them is unmeasured. |
| Regulatory exposure of tokenised assets? | **Still open** | Two projects in the landscape sell stock-quoted launches; Bark's position is a legal decision, not a research one. |
| Conference talks and community archives? | **Partly answered** | Two engineering writeups and two papers read (F46, F47, scope 7). Talks and Discord archives were not reachable from this environment. |
| How does a frontend charge when it does not own the program? | **Answered** | Four mechanisms with different rules and cuts (F63), enforced by checkFee: Jupiter 50-255 bps less 20%, LaunchLab 10 bps, Meteora a vault, pump.fun nothing. |
| What is an alert, mechanically? | **Answered** | A filter promoting feed events to a channel, with first-touch and throttling (F56). Cielo and Axiom document the two halves of the split. |
| Does anything distinguish expired, reverted and landed? | **Answered as a design** | landed's three terminal states match Bark's own, and its framing of a rejection as the guard working is the part worth copying (F64). No documented product surfaces it in the UI. |
| Do audits cover the risks that matter? | **Answered** | No, and the auditors' own pages say so: economic design, game theory and integration are out of scope (F58). |
| Are there indexer frameworks instead of a build? | **Answered** | Carbon and Vixen, both with gRPC sources (F61), to be evaluated before writing one. |
| Can a trade be attributed to a wallet? | **Answered** | Yes - the event payload carries the trader and the side (F54); the gap was wiring, not research. |
| How is MEV protection actually implemented? | **Answered at the sender** | Named request flags on HTTP/gRPC, absent from the fastest QUIC path, priced from 249 USD/month (F57). |
| What is the competition's engineering stack? | **Partly answered** | Three public ATS boards: Helius advertises ClickHouse, gRPC and bare metal; Phantom a streaming data platform; Axiom is hiring go-to-market (F60). |
| Are the gated targets really closed? | **Partly answered** | BullX answers with a live shell and a bundle naming Pusher, Firebase and a dead api-edge host (F73); Bloom's 114-byte reply keeps it closed; Maestro was a parked domain rather than a closed product (F72). |
| Can a public aggregator supply fee data? | **Answered, no** | DEX Screener returns 30 pairs and five windows without a key, and no fee model to learn (F75). The gap this section listed stays a gap, and now we know why. |

**What is genuinely open now**, in priority order, with what would close it:

1. **Bark's own latency numbers under load.** A live run recorded p50/p99 for three routes
   (docs/live-serve.md), from localhost with a small store. Closed by sustained traffic; the telemetry
   harness already exists.
2. **Detector accuracy.** Closed by 200 labelled launches and a pre-registered sampling rule. The
   harness exists (round 19); the labels need a person, which is why the ledger marks this one
   partial-human rather than partial-code.
3. **Whether protection claims survive measurement.** F47 counted 28 million sandwich attacks against
   flow that was meant to be protected, but nobody has published per-sender protection rates. Closed
   by measuring one sender's frontrun share against another's, which needs a funded account.
4. **Regulatory position on tokenised assets.** A legal decision that gates a whole product line, and
   not something research can settle.
5. **The gated targets.** BullX, Photon, Bloom and Arkham have failed the same five
   approaches twice. Closed by access Bark does not have, and recorded as such rather than retried a
   third time without new information.
6. **Whether pump.fun has an audit.** Unpublished is not the same as absent; a private report may
   exist. Nothing about Bark's plan depends on the answer, which is why it is recorded and not chased.

## Final synthesis: top 25, re-derived against the ledger

This is the third derivation of the ranking. The first was written before any code existed; the
second was derived from findings. This one is derived from **the ledger**, and it is ordered by a
different question: not "what is most valuable" but **"what unblocks the most work next"**.

The distinction matters because eleven of the twenty-five items are built, thirteen are partially
built, and one waits on a person - and all twenty-five now have code behind them, including the
benchmark's labelling intake. A ranking that still reads as a wish list would be describing a
project that no longer exists.

Measured at round 184: in the previous thirty commits not one of the twenty-five statuses changed,
which is the span that added the RPC client, serve, the basis and lag commands, the labelling
pipeline, the alerts stack and the CLI harness. A status records how close an item is to done; the
commits record what moved inside it. docs/ledger-stability.md is the measurement.

| # | Item | Ledger | Status | Next concrete step |
| --- | --- | --- | --- | --- |
| 1 | Indexer emitting @bark/stream envelopes | #24 | partial-code | production store and backfill; the RPC client and scheduler already run |
| 2 | HTTP server behind @bark/api | #18 | partial-code | twelve routes answer; put them behind keys and limits |
| 3 | Chart renderer on lightweight-charts | #11 | partial-code | wire @bark/chart to one live token |
| 4 | Launch program on chain | #3 | built (spec) | deploy config, fees, reserve, migration |
| 5 | Order entry surface | #10 | partial-code | UI against @bark/orderentry |
| 6 | Managed slice, live | #2 | partial-deploy | one API key, then measure |
| 7 | Label store and sources | #13 | partial-code | persist @bark/labels, wire the clusterer |
| 8 | Honeypot at signing | #19 | partial-deploy | a funded account to run the simulation |
| 9 | Latency in production | #20 | partial-deploy | measured on one live run; measure under load |
| 10 | Detector benchmark | #25 | partial-human | a person audits the blind 30-record sheet; 282 rule-based labels (235 decidable), a decay pass and a reproducible 172-of-235 matrix exist |
| 11 | Decoder layer | #1 | built | - |
| 12 | Execution state machine | #4 | built | - |
| 13 | Decaying fee schedule | #6 | built | - |
| 14 | Reserved supply | #7 | built | - |
| 15 | Referral and cashback | #12 | built | - |
| 16 | Milestone creator fees | #8 | built | - |
| 17 | Fee routes on chain | #9 | partial-code | account layout and seeds |
| 18 | Clustering and bundles | #5 | built | - |
| 19 | Risk factors | #23 | built | - |
| 20 | Signed authenticity claims | #16 | partial-code | creator claim format and verification |
| 21 | Portfolio PnL | #17 | partial-deploy | aggregate deltas per wallet |
| 22 | Wallet Standard wiring | #21 | partial-code | host integration and SIWS |
| 23 | Embedded wallet choice | #22 | partial-deploy | express one real policy per provider |
| 24 | Graduated-token coverage | #15 | built | - |
| 25 | Launch discovery feed | #14 | built | - |

**Status note, round 193.** Item 10's evidence has moved twice since round 115. The dataset is **282 rule-based
labels (235 decidable)** across five sources and three market days, integrity-tested, with 27 untimed early rows
documented and excluded from time filters; a tested decay selector run at the horizon; and a **172-of-235 re-score**
from the evening RPC window (docs/evidence/matrix-172.json). The lesson in that matrix is cohort dependence:
`owners < 50` catches 96.6% of uniform-sample rugs and 17.9% of promoted-feed rugs, so its pooled 77.2% recall
describes neither population, while the share rule stays at 94.6% precision. Sixty-three decidable records remain
unscored because the endpoint refused before the window closed - not missing at random. The blind 30-record audit
sheet and its agreement tool are built (docs/recon/label-audit-protocol.md), and it stays **partial-human**
because no person has audited the rule.

Item 25 also gained a sentiment rule and delivery adapter, a deterministic wallet leaderboard and its CLI, and a
stream backfill path that is planned, merged, restart-safe and provider-injected but has no transport. Two new
targets were added outside the twenty-one: Believe (venue Meteora DBC/DAMM v2) and **StonkFun**, found in a pool
feed and documented as a LaunchLab front end with stock-paired launches; the feed also showed xStock quoting on
pump.fun, so pairing is a quote-asset pattern rather than one venue's branding. No other status changed, and the
ledger is the authority rather than this paragraph.


**The widget is built and unranked.** @bark/embed ships the signed contract, the allowlist and the
kill switch, but it cannot go live before #3 (the renderer) exists. It belongs immediately after
charting in any sequencing, and it is the cheapest distribution lever the research found (F51).

**What this ordering says that the previous two did not:** the top ten are almost entirely
integration and measurement, not invention. Six of the ten are "wire the thing that already exists".
That is the real state of the project, and it is a better position than a list of unbuilt features -
but only if it is stated plainly.

### F69 - Certificate transparency recovers infrastructure that a gated site hides

- **Category:** recon technique. **URL:** crt.sh (fetched 2026-11-19)
- **What it does:** certificate transparency logs every TLS certificate ever issued. A query for a
  domain's subdomains returns hostnames the operator never published - API edges, backup clusters,
  data services, region shards - even when the website itself is gated, JS-obfuscated or empty. It
  needs no account, no key and no interaction with the target beyond a public log.
- **What it found for two of the shallow targets (OBSERVED):**
  - **BullX**, 27 names: `api-edge`, `api-neo-edge`, `api`, `data`, `image`, `hyper-router`,
    `neo`, `neo-backup`, `backup`, `backup2`, `legacy`, `beta`. Every API host now returns
    **NXDOMAIN**, so the certificate history is a record of an edge API that has been **retired or
    renamed** - the product's data plane is not merely opaque, it has moved.
  - **Padre**, 31 names: `backend`, `backend1`, `backend2`, `backend3`, `backend2137`, `candles`,
    `candles2`, `cards`, `auth`, `txn-service`, `alpha-v2`, `dd`. These resolve to Cloudflare
    (172.64.x, 104.18.x) and fingerprint as **distinct services**: `backend` returns an Express-style
    404 error page, `candles` an nginx 404, `txn-service` a 9-byte `not found`, and `auth` a
    Firebase Hosting "Site Not Found" page. That is a service decomposition - chart data, transaction
    construction, auth and a numbered backend pool - recovered without touching the application.
- **Why it matters for Bark:** two of the seven least-documented competitors now have their service
  topology on record, and the technique generalises to every target in scope. It also carries a
  warning worth writing down: **a hostname in a certificate is not a service that exists.** BullX
  would look like a nine-service platform to anyone reading only the CT log.
- **How Bark should use it:** as a first-pass recon step for any gated target - `crt.sh/?q=%25.domain&output=json`,
  then resolve each name and fingerprint the HTTP status and body shape. Three observations per host,
  one request each. Record names that do not resolve as *retired*, not as *unknown*.
- **Risks and limits:** certificate history includes retired and staging hosts; DNS and TLS probing
  must stay at one polite request per name; nothing here reads traffic, bypasses authentication or
  exposes private endpoints. The technique reveals *names*, and names are not architecture - the
  service split above is inferred from four 404 bodies.
- **A source that rate-limits:** on 2026-11-20 crt.sh answered 502 and then 404 to scripted probes
  while serving normal queries to a browser-shaped request. The appendix row will oscillate between
  ok and dead; that is the site's rate limiter, not the technique failing.
- **Tags:** OBSERVED (crt.sh query, DNS lookups, four HTTP responses).


### F70 - What a certificate sweep found in the five targets that would not open

- **Category:** recon sweep. **URL:** crt.sh; api.backpack.exchange (fetched 2026-11-19)
- **What it did:** the technique from F69, run across the targets still shallow or blocked, plus
  DNS resolution and one polite HTTP request per surviving host.
- **Results (OBSERVED):**

  | Target | Names in CT | What answers | Reading |
  | --- | --- | --- | --- |
  | Photon (tinyastro.io) | 13 | **none** - `ws-token-sol`, `ws-token-staging-sol`, `ws-token` are NXDOMAIN | per-chain **WebSocket token feeds**, with a **staging** hostname published in a certificate, all retired or renamed |
  | Maestro (maestro.pro) | 135 | `api.maestro.pro` resolves (104.247.81.99), connections refused | a large surface behind a firewall; `www.api` suggests a portal over the API |
  | Maestro (maestrobots.com) | 12 | **none** - `api`, `partner-api`, `scraper-api` are NXDOMAIN | three deliberately separate APIs: **partner**, **scraper**, public surface |
  | Backpack (backpack.app) | 20 | `rpc.backpack.app` answers **401**; `sec-api.workers.backpack.app` is a Cloudflare Worker | a **private RPC** and a Workers-hosted security service |
  | Backpack (backpack.exchange) | 76 | `api.backpack.exchange` answers **200** | internal naming leaked: `api.admin.internal`, `api.bolt.internal`, `api.cdn1-4` |
  | Bloom (bloom.trade) | 10, none service-like | homepage is a script that redirects to `/lander` | a **parked domain**, which closes the "is Bloom a product" question with evidence |

- **The one that matters for Bark:** `https://api.backpack.exchange/api/v1/markets` is a **public,
  unauthenticated REST endpoint** returning **192 markets** with fields a trading system wants:
  `baseSymbol`, `marketType`, `fundingInterval`, `fundingRateLowerBound`/`UpperBound`, `imfFunction`,
  `filters.price`. Documentation resolves at docs.backpack.exchange. This is a multi-venue data source
  Bark can integrate without a key, and the first concrete capability found behind one of the shallow
  targets.
- **What the sweep says about the market's architecture:** Photon runs **per-chain WebSocket feeds**
  (a `sol` variant, and a staging one); Maestro separates a **partner API** from a **scraper API**;
  Backpack separates **public REST**, **private RPC**, **CDN shards** and **internal admin/bolt**
  hosts. Three different answers to the same problem Bark is solving, read entirely from names.
- **How Bark should use it:** add Backpack to the venue list (public market data now, trading later);
  treat "partner API + scraper API" as evidence that **whitelabel distribution** is how Maestro grows;
  and adopt per-chain feed naming (`ws-<topic>-<chain>`) so staging hosts are obvious rather than
  dangerous.
- **Risks and limits:** internal hostnames reveal convention, not implementation; `api.admin.internal`
  and `api.bolt.internal` must never be probed - they are named internal for a reason, and this sweep
  did not touch them. NXDOMAIN means *retired or renamed*, not *absent*.
- **Tags:** OBSERVED (CT queries, DNS lookups, four HTTP responses, one 196 KB JSON body).
- **License/access:** crt.sh public; Backpack Exchange REST public and documented.


### F71 - What the archive keeps, and what it nearly made me claim

- **Category:** recon technique. **URL:** web.archive.org (fetched 2026-11-20)
- **What it does:** the Wayback Machine serves the last HTML it crawled, unmodified, with an `id_`
  prefix. For frontends that now return a challenge page, it is sometimes the only way to see what
  the application was built from.
- **What it returned (OBSERVED):**

  | Target | Snapshot | Contents |
  | --- | --- | --- |
  | bullx.io | 200, 27,969 bytes | a real Next.js document: 47 `/_next/static/chunks/*.js` URLs, canonical origin `v8.bullx.io` |
  | padre.gg | 200, 685 bytes | an empty shell - nothing to read |
  | tinyastro.io (Photon) | 200, 17,106 bytes | a document with no script tags and no hosts: a challenge page, archived |

- **A correction worth keeping:** the BullX snapshot's only host is `v8.bullx.io`, and it is tempting
  to record it as newly discovered infrastructure. It is not: the string appears six times, every
  one in an Open Graph tag - `og:url`, `og:site_name`, `og:image` - which makes it the app's
  **canonical origin**, not an API. It resolves to Vercel addresses (66.33.60.60, 76.76.21.142) and
  refuses TLS from here, which is consistent with a frontend origin behind a challenge.
  Checking *where* a hostname appears is the difference between a fact and a coincidence.
- **What the chunks did not contain:** eight of the 47 archived bundles were fetched (13-26 KB each);
  none contained a host, a `wss://` URL or an `/api/` path. They are framework and vendor chunks;
  the data plane is not in the shell that the archive kept.
- **Why it matters for Bark:** it sets the expectation correctly. The archive is a source for
  **shells** - build system, route list, canonical origin - and not for data planes. A target whose
  snapshot is 685 bytes is still blocked, and saying "we have an archive" would overstate it.
- **How Bark should use it:** CDX to find a snapshot, `id_` to get the bytes, then grep for scripts
  and hosts *with their context*, because a hostname in a meta tag is branding and a hostname in a
  fetch call is infrastructure. Fetch a few chunks, not forty-seven.
- **The avenue is now closed by test, not by assumption.** Ten bundles were fetched from the archive
  - the two framework files plus eight others, 118 KB in total - and between them they contain **no
  hostname, no `wss://` and no `/api/` path**. The app-router chunks are 228 bytes: the archive kept
  the streamed document and the build manifest, not the application code. For BullX the archive is a
  source for *what stack it runs*, and for nothing about its data plane.
- **Risks and limits:** archives are partial and stale; a shell proves what the frontend declared,
  never what the backend does; and every chunk fetch is a request to the archive, which is not
  Bark's to load - ten bundles was already more than the question required.
- **Tags:** OBSERVED (three snapshots, ten bundles, DNS lookup, one TLS attempt).


### F72 - Maestro was never opaque; we were reading a parked domain

- **Category:** competitor correction. **URL:** maestrobots.com (fetched 2026-11-20)
- **What happened:** for many rounds the audit recorded Maestro as "Shallow - homepage only", based on
  `maestro.pro`. That domain answers HTTP 200 with a 43 KB page whose title is literally
  `maestro.pro` and whose body is a loading spinner - a parked loader, not a product. The real
  product is **maestrobots.com**, live over HTTPS, and it is thoroughly documented.
- **What the real site shows (OBSERVED):**
  - **Five products:** Maestro Bot, Maestro Scraper, Maestro Wallet Bot, Maestro Whale Bot, Maestro
    Buy Bot.
  - **Thirteen chains named:** Elysium, Arc, Robinhood Chain, Ethereum, BNB Chain, Solana, Tron,
    Base, Avalanche, Arbitrum, Sonic, Monad, TON - with campaigns for Four.Meme, MemeScope and a
    "BNB Showdown".
  - **Documentation is live at docs.maestrobots.com** ("Introduction - Maestro") with sections for
    **Auto Snipe, Bridge, Campaigns, Cashback, Competition, Copytrade, Funds Management, Global
    Settings and Limit Orders**. The earlier note "docs empty" was a fact about the parked domain.
  - **A public repository:** github.com/MaestroBots/MaestroScraper - 5 stars, **no licence declared**,
    no language, releases present, last updated 2026-09-23.
  - **robots.txt** disallows `/api/`, `/admin/`, `/private/`, `/login/`, `/register/`, and carries
    explicit rules for **GPTBot, ChatGPT-User and OAI-SearchBot** - the site has an AI-crawler policy,
    which is unusual enough to record.
  - **No fee table was found.** `/premium` is a teaser: "Something new is coming."
- **Where the infrastructure story fits:** certificate transparency showed `api.maestrobots.com`,
  `partner-api.maestrobots.com` and `scraper-api.maestrobots.com`, all **NXDOMAIN**. So the product
  names on the marketing site - Bot, Scraper, Partner API - are the same words that appear in
  certificate history, and the API hosts are retired or hidden while the site stays up. That is a
  cleaner reading than "API exists but is private": the names match, the records do not.
- **Why it matters for Bark:** two lessons, one about method and one about the market.
  - **Method:** a depth label is only as good as the domain it was checked against. "Homepage only"
    was true of a parked page and false about the company, and nothing in the workflow caught it
    until the CT sweep forced a second look.
  - **Market:** Maestro is the Telegram-first competitor with the widest chain list in this research -
    thirteen - and its feature set (auto-snipe, copytrade, limit orders, cashback, campaigns,
    funds management) is the same envelope Bark is designing, executed inside a chat app.
- **How Bark should use it:** treat `t.me` and `maestrobots.com` as the product surface, not
  `maestro.pro`; copy the **docs structure** (one page per feature, indexed) because it is the
  clearest feature inventory any competitor publishes; and note that a Telegram-first product still
  needed a documentation site before it could sell.
- **Risks and limits:** this is homepage and docs-level evidence. Fees are not published, the Scraper
  repository has no licence (so nothing from it is reusable), and the API hosts do not resolve. The
  depth label moves to Medium, not Deep.
- **Tags:** OBSERVED (two domains, docs index, robots.txt, GitHub API metadata, DNS lookups).


### F73 - The domain sweep: live bundles answered where the archived ones could not

- **Category:** recon sweep. **URL:** padre.gg, letsbonk.fun, bullx.io (fetched 2026-11-20)
- **Why this round happened:** F72 showed a depth label resting on a parked domain. If one label was
  wrong, the others deserved the same check. Nine target domains were fetched over HTTP and HTTPS and
  judged by status, size and title.

  | Domain | Response | Size | Title / verdict |
  | --- | --- | --- | --- |
  | bullx.io | 200 | 21,054 B | "BullX" - a live Next.js shell |
  | padre.gg | 200 | 1,923 B | "Padre \| Your Edge in Memecoin Trading" - a CRA shell |
  | tinyastro.io (Photon) | 403 | 5,413 B | "Just a moment..." - Cloudflare challenge |
  | axiom.trade | 403 | 5,370 B | "Just a moment..." - challenge |
  | bloom.trade | 200 | **114 B** | empty - confirms the shell verdict |
  | letsbonk.fun | 200 | **579 B** | "BONKfun" - a Vite shell with one bundle |
  | backpack.app | 200 | 62,979 B | real marketing site |
  | bananagun.io | 200 | 77,472 B | real marketing site |
  | bonkbot.io | 200 | 2,956,763 B | real site, 2.9 MB |

- **The two bundles that mattered (OBSERVED):**
  - **Padre** - `/static/js/main.5c37a462.js`, 671 KB, contains **Turnkey** (embedded wallet),
    **Jupiter** (routing), a **Cloud Run proxy** (`mp-proxy-...a.run.app`), **Mixpanel** analytics,
    and the hosts `docs.padre.gg` and `trade.padre.gg`. Both subdomains answer 200 behind
    Cloudflare. The audit's "docs empty" was true of the challenge page and false of the product.
  - **LetsBonk** - `/assets/index-CgMZk6UN.js`, 1.8 MB, names **api-v3.raydium.io**, its own
    **api.letsbonk.fun** (404 with a JSON error body, so the service exists), **Helius**, **Dynamic**,
    **WalletConnect** and **Sentry**. That is the Raydium dependency the audit inferred from bundle
    hosts, now with the endpoints attached.
  - **BullX** - three live chunks (124-159 KB) name **api-edge.bullx.io**, **js.pusher.com**
    (Pusher realtime), **securetoken.google.com** (Firebase auth) and Raydium. `api-edge.bullx.io`
    still returns NXDOMAIN.
- **What that means:** BullX's shipped code references an edge API host that no longer resolves -
  architecture archaeology, and a warning for anyone mirroring a competitor's client: **the hostnames
  in a bundle are a history, not a topology.** Padre and LetsBonk, by contrast, are running exactly
  what their code says.
- **Why it matters for Bark:** three competitors now have named infrastructure, and two of them
  (Padre, LetsBonk) are assembled from the same vendors Bark evaluated: Turnkey or Dynamic for
  embedded wallets, Jupiter or Raydium for routing, Helius for data, Sentry for errors. **The stack
  converged; the difference is the product on top.** That is a stronger argument for Bark than any
  one fee table.
- **How Bark should use it:** fetch a live bundle before accepting a "gated" label - two of the three
  products this round had readable code and one of them had readable docs. Grep for vendor names and
  hosts, then verify each host with DNS and one request, because a name in a bundle can outlive its
  record.
- **Risks and limits:** bundles are minified and may be feature-flagged; a hostname can be dead or
  moved; and none of this reads traffic or bypasses a login. The domain statuses above are single
  observations from one network on one day.
- **Depth changes:** BullX and Padre move from Shallow to Medium on this evidence; LetsBonk stays
  Medium with its endpoints now cited. Bloom's empty 114-byte response keeps it Blocked.
- **Tags:** OBSERVED (nine domains, three bundles, DNS lookups, five HTTP responses).


### F74 - Backpack: a public exchange API, a 30-chain registry, and a dead GitHub link

- **Category:** competitor and data source. **URL:** api.backpack.exchange (fetched 2026-11-20)
- **What it is:** Backpack is Coral's exchange-plus-wallet product. The wallet site is marketing; the
  interesting surface is the **public REST API**, which answers without a key.
- **Endpoints verified (OBSERVED):**

  | Endpoint | Status | Returns |
  | --- | --- | --- |
  | `/api/v1/markets` | 200 | 192 markets, each with `rwaMarketType`, `orderBookState`, `imfFunction`, `positionLimitWeight`, `openInterestLimit` |
  | `/api/v1/ticker?symbol=SOL_USDC` | 200 | last, high, low, priceChange, quoteVolume |
  | `/api/v1/depth?symbol=SOL_USDC` | 200 | asks/bids as `[price, size]` string pairs |
  | `/api/v1/trades?symbol=SOL_USDC&limit=3` | 200 | id, isBuyerMaker, price, quantity, quoteQuantity, **timestamp in milliseconds** |
  | `/api/v1/klines?symbol=SOL_USDC&interval=1m&startTime=...` | 200 | candles with `start`/`end` as `YYYY-MM-DD HH:MM:SS` strings, string decimals, trade count |
  | `/api/v1/assets` | 200 | **7,403 assets across 30 blockchains** |

- **The unit quirk worth writing down:** `klines` rejects millisecond timestamps with
  `{"code":"INVALID_CLIENT_REQUEST","message":"Invalid start time"}` and accepts **seconds**, while
  `trades` returns **milliseconds**. Two endpoints, two units, no version marker. A client that
  reuses one clock for both reads zero candles and no error explains why.
- **The registry is the useful part for Bark:** each asset carries `coingeckoId`, `displayName`,
  `symbol` and a `tokens` array of `{blockchain, contractAddress}`. The 30 chains include Solana,
  Ethereum, Base, Arbitrum, HyperEVM, Monad, Robinhood, Plasma, Sui, Aptos, Near, Cardano, XRP,
  Zcash and Bitcoin. **A free cross-chain token map with contract addresses per chain** is exactly
  the join key a multi-chain terminal needs, and it is more than Backpack's own site exposes.
- **The ecosystem surprise:** backpack.app links to `github.com/coral-xyz/backpack`, which returns
  **404** today. Coral's organisation still has 27 public repositories - including
  `mobile-wallet-adapter` (the Solana Mobile Wallet Adapter), `sealevel-attacks`,
  `anchor-book` and `anchor-by-example` - but the wallet itself is no longer public there.
  Meanwhile **Anchor moved**: `coral-xyz/anchor` redirects to github.com/otter-sec/anchor, 5,178 stars,
  Apache-2.0, still described as the Solana Program Framework. The framework most Solana programs are
  built with now lives under a different organisation than the one that wrote it.
- **Why it matters for Bark:** two concrete integrations and one warning.
  - **Integrations:** the asset registry as a multi-chain metadata source, and `depth` as a real
    order book for a venue comparison that is not just last price.
  - **Warning:** a documented API with no API document still has a contract - and its two time units
    are the kind of thing that only shows up when a chart is empty.
- **How Bark should use it:** ingest `/api/v1/assets` behind the existing venue adapter and key the
  multi-chain symbol map on it; use `depth` for spread comparisons; and encode the seconds-versus-
  milliseconds difference in the adapter with a test, not a comment.
- **Risks and limits:** the API is public but unversioned in practice (v1 in the path only); fees are
  not published in these responses; depth is a snapshot with no sequence number, so it cannot be
  reconciled against trades; and the registry's contract addresses are unverified by Backpack's docs
  for every chain.
- **Depth change:** Backpack moves from Shallow to **Medium**. It is one step from Deep: the only
  missing piece is a published fee table.
- **Tags:** OBSERVED (seven endpoints, two registries, GitHub API redirects, DNS lookups).


### F75 - DEX Screener answers without a key: 30 pairs, five windows, every venue at once

- **Category:** data source. **URL:** api.dexscreener.com (fetched 2026-11-20)
- **What was already known:** api.dexscreener.com/latest/dex is the default chart tab in most Telegram bots, and its
  documentation was read earlier. What was not known, because it was never called, is how much a
  single unauthenticated request returns.
- **Endpoints verified (OBSERVED):**

  | Endpoint | Status | Returns |
  | --- | --- | --- |
  | `/latest/dex/tokens/{mint}` | 200 | **30 pairs** for BONK across Orca, Raydium, Meteora and others |
  | `/latest/dex/search?q=SOL/USDC` | 200 | cross-chain results, not just Solana |
  | `/token-pairs/v1/solana/{mint}` | 200 | the same pair set on the newer path |

- **Per-pair fields:** chainId, dexId, pairAddress, baseToken, quoteToken, priceUsd and priceNative,
  **liquidity as base, quote and usd**, fdv, marketCap, **volume at h24/h6/h1/m5**, **priceChange at the
  same five windows**, txns (buys and sells per window), pairCreatedAt in milliseconds, labels, and an
  info block with image and social URLs.
- **One request, one token, every venue:** the top BONK pair alone carries 212,623 USD of liquidity and
  303,030 USD of 24h volume. That is a multi-venue snapshot for a token Bark would otherwise have to
  assemble from four separate venue APIs - and it is the natural input to the venue comparison the
  basis work started.
- **Why it matters for Bark:** this is the cheapest **cross-venue liquidity and activity** source found
  in the whole project. It cannot price a trade and it cannot say what a fee was, but it answers "where
  is this token actually trading, how deep, and how busy" in one call, with no credential.
- **What it does not give:** no fee model, no per-trade records, no order book. **A fee table cannot be
  learned here**, which is why the "no fee table for six competitors" gap in the open questions stands
  after this probe rather than closing.
- **How Bark should build it:** an adapter that maps pairs to the existing venue shape (chain, venue,
  liquidityUsd, volume24h, priceUsd) and stores the raw pair list beside a derived summary, with the
  captured time attached. Then a test that a token with no pairs is "unlisted", not "zero liquidity" -
  the dataset rule, applied to a venue.
- **Risks and limits:** an aggregator's numbers are its own view; priceUsd is a string; timestamps are
  milliseconds; results are paginated and capped; the free tier is rate-limited (the limits were not
  measured this round and are therefore not claimed). Two pairs for one token can disagree on price,
  and that disagreement is data, not an error to average away.
- **Depth:** DEX Screener stays **Medium**: the API surface is now mapped, but there is no fee model to
  be deep about - it is an aggregator, and its depth is breadth.

- **Live follow-up (2026-11-20):** parsing the same BONK response through the new adapter gave
  **30 pairs across 3 venues** - Orca 392,847 USD liquidity and 311,355 USD 24h volume, Meteora
  279,536 and 144,281, Raydium 63,848 and 18,477 - with a **price spread of 32.2%** between the
  lowest (Orca, 0.000002056) and highest (Raydium, 0.000002719). That is not noise to average away:
  it is the strongest argument yet that a venue column is mandatory and a single "the price" is a
  fiction. Evidence: docs/evidence/dexscreener-bonk-2026-11-20.json.
- **Tags:** OBSERVED (three endpoints, one full response, field inventory).


## Launch mechanics: the matrix Bark's engineers should design against

Five venues, side by side, from on-chain observation and vendor documentation. This is the table
that decides what Bark's first product actually is.

| | pump.fun | Raydium LaunchLab | Meteora DBC | Aka | bags |
| --- | --- | --- | --- | --- | --- |
| Curve | constant product over virtual reserves | bonding curve, default or custom | unbounded segments, **up to 16 points** | unknown | unknown |
| Supply on curve | 793.1M of 1.073B virtual | **51-80%** configurable | configurable | **65% reserved**, staged | unknown |
| Graduation | derived ~85.005 SOL | **85 SOL** fixed, or from **24 SOL** custom | configurable quote threshold | staged drops | unknown |
| Graduation trigger | automatic at threshold | **first transaction past threshold**, callable by anyone | at configured threshold | time-gated rounds | unknown |
| Post-graduation | PumpSwap AMM | Raydium **CPMM** | Meteora **DAMM v2** | unknown | unknown |
| Fee model | 95 bps protocol + 30 bps creator | platform-set creator fee, two phases | **base + dynamic**, with cliff/linear/exponential scheduler | unknown | creator revenue share |
| Referral | none observed | **0.1%** per trade | supported | unknown | unknown |
| Events published | **yes**, IDL in MIT SDK | yes (data services) | documented | unknown | **none** |
| Evidence | OBSERVED | VERIFIED | VERIFIED | OBSERVED | OBSERVED |

Three readings of this table:

1. **The graduation trigger is a design decision.** pump.fun and Raydium fire automatically at a
   threshold; Aka gates on time. The first creates a race (which is what snipers exploit), the
   second creates a schedule. Bark can do better than both by making the release schedule
   *computable before launch* and *verifiable after*.
2. **Only one venue has a decaying fee.** Meteora. Everyone else charges flat, which is why
   sniping is profitable on every other launchpad: the first block costs the same as the
   thousandth. Pricing the early blocks is the cheapest fairness mechanism available.
3. **Only pump.fun publishes events.** The rest either publish none or publish behind a service.
   Bark publishing its own event schema is a structural advantage for every integration built on
   top of it.

### F62 - Coverage re-audit: one target renamed itself, one footprint was the wrong company

- **Category:** coverage. **Evidence:** re-probe of the four blocked and four shallow targets on
  2026-11-19, plus their ATS boards.
- **Drift is now Velocity Protocol (VERIFIED).** docs.drift.trade serves the documentation of
  **Velocity**, a "cross-margined perpetuals and spot trading protocol on Solana", canonical at
  docs.velocity.exchange. A target whose docs were once a bundle marker now has a public llms.txt.
- **The interesting page is Velocity Builder Codes (VERIFIED).** A frontend that routes order flow to
  another venue normally cannot charge for it: the fee goes to the protocol and its makers, and the
  workarounds are custody or a wrapper. VBC closes that **inside the program** - an order carries an
  identifier for the app that built it plus a fee rate the user approved in advance; the fill charges
  it on top of the taker fee and credits the builder, who collects later. Denominations are in
  **tenths of a basis point**.
- **Why that matters for Bark:** it is the cleanest published model of the thing Bark wants to do -
  charge for routing, transparently, with the user's approval recorded before execution, and without
  custody. It is worth reading before designing Bark's own fee path, even though Bark's venues are
  programs it does not control.
- **Bloom remains blocked, and the footprint was a false positive (OBSERVED).** A Lever board at the
  slug "bloom" exists, with six roles - Director of Ecommerce, VP of Marketing, and brands called
  Poppy & Peonies and SØTT. It is a fashion company. This is the second slug collision after the
  GitHub org named bullx (F07), and it is recorded because a sloppy report would have called it a
  footprint.
- **Photon, BullX and Arkham are unchanged (OBSERVED):** Photon returns 403 with dead documentation
  and API hosts; BullX serves a 21KB site but its docs and API hosts do not resolve; Arkham returns
  403.
- **Phantom and Hyperliquid move from shallow to medium (OBSERVED):** Phantom's docs and a 21KB
  llms.txt are public; Hyperliquid publishes an llms.txt of 21KB covering HyperCore and HyperEVM, and
  its /info endpoint answers 405 to GET, which is the correct method rejection for a POST-only API.
- **Coverage on 2026-11-20: 7 deep, 25 medium, 0 shallow, 1 blocked of 33.** The five remaining
  shallow targets (BullX, Padre, Maestro, Backpack, Binance Web3 Wallet) are access problems, not
  method problems, and the two blocked ones have now failed the same five approaches twice.
---

## Coverage audit: every named target

The brief names 29 competitors explicitly; this table also tracks Raydium, Meteora and Aka, because
they turned out to be the relevant comparison set. It is the state on **2026-11-19**, with honest depth rather than a claim of
completeness.

| Target | Depth | Where |
| --- | --- | --- |
| GMGN | Deep - docs, exact fees, agent API, 13-chain claim | F36, F40, F41 |
| Axiom | Deep - full feature inventory, exact fee tiers, Trader Scan | F35 |
| pump.fun | Deep - on-chain program map, curve, graduation, events | F01, F02 |
| BonkBot | Deep - 1% fee, 13 cashback tiers, 3-level referral | F28, F29, F30 |
| Jupiter | Deep - V2 order flow verified against live API | F03, F42 |
| Raydium (as LaunchLab) | Deep - specification, creator fees, migration fee key change | F25, F44 |
| Meteora | Deep - universal curve, fee scheduler, migration, surplus, claims | F26, F43, F44 |
| bags | Medium - two swap programs decoded, no events published | F04 |
| Aka | Medium - open API, reserved supply, staged drops | F05 |
| LetsBonk | Medium - Raydium infrastructure identified from bundle | F21 |
| Kolscan | Medium - identified as a pump.fun subdomain | F20 |
| Bubblemaps | Medium - API and product verified | F17 |
| Trojan | Medium - five-layer referral, Arena ranks; headline fee not published | F30 |
| Banana Gun | Medium - revenue share to holders; headline fee not published | F28 |
| Birdeye | Medium - docs live: compute-unit pricing, per-account limits, websockets at $199 | F49 |
| BullX | Medium - live shell; Pusher, Firebase, Raydium in code; api-edge host dead | F07, F23, F62, F69, F71, F73 |
| Padre | Medium - Turnkey, Jupiter, Cloud Run proxy, Mixpanel; docs and trade subdomains live | F23, F69, F73 |
| Nova | Medium - Nova Light docs cover sniper, multi-buy and wallets | F07 |
| Maestro | Medium - five products, docs index, 13 chains; API hosts NXDOMAIN, no fee table | F06, F70, F72 |
| Moonshot | Medium - support docs plus app listing | F40, F48 |
| DEX Screener | Medium - three public endpoints, 30 pairs per token, five windows; no fee model | F48, F75 |
| DexTools | Medium - official widget docs repos (chart 69 stars, aggregator 58), no licence | F51 |
| Nansen | Medium - full API docs, AI agent access | F48 |
| Cielo | Medium - copy-trading spec, agents, Telegram | F48 |
| Hyperliquid | Medium - docs and llms.txt live; HyperCore/HyperEVM split | F35, F62 |
| Drift | Medium - now Velocity Protocol; docs live, builder codes | F23, F62 |
| Phantom | Medium - docs and llms.txt live, plus 16 public roles | F40, F62 |
| Backpack | Medium - public REST mapped (6 endpoints), 7,403-asset registry on 30 chains; fees unpublished | F40, F70, F74 |
| Binance Web3 Wallet | Blocked - JS challenge, no content, no finding of its own | F62 |
| Photon | Medium - vendor gated; independent guide documents Memescope, limit/DCA, Smart-MEV | F08, F40, F62, F70 |
| Bloom | Medium - bloom.trade is parked; product docs at docs.bloombot.app | F07, F62, F70 |
| Defined.fi | Medium - docs live: launchpad panel, composable layout | F50 |
| Arkham | Medium - MIT exchange SDK on npm (0.0.1); intelligence platform still gated | F51 |

**Reading the table honestly:** of 32 tracked targets, **7 are deep**, **18 medium**, **5 are shallow**
and **2 blocked**. The shallow tier is not a failure of effort - BullX, Padre, Maestro, Backpack and
Binance Web3 Wallet were attempted through bundles, documentation subdomains, ATS boards and
app-store listings, and none yielded observable internals. What is *not* covered is therefore an
access problem, not a method problem, and the report says which is which instead of implying uniform
depth.

Two slug collisions have now been caught and both are recorded: a GitHub org named bullx (round 23)
and a Lever board named bloom (round 76), each belonging to an unrelated company. Checking a
footprint is not the same as trusting it.

**The newer competitors found while searching:** Orca Wavebreak (a launch product, docs path
unresolved), Uniswap Pools on Robinhood Chain, and Pons Launchpad V2 - all recorded as leads in the
scope 7 section rather than as findings, because none has been verified.

## Appendix A: consolidated fee and take-rate table

Every fee figure this report verified or observed, in one place, and the **only** place it is
stated as a table. Findings F27, F28, F35 and F49 feed this table and point here instead of
repeating it; if a number below disagrees with an earlier chapter, this is the current one.

| Venue | Gross fee | Net to trader | Rebate / referral | Paid in | Evidence |
| --- | --- | --- | --- | --- | --- |
| pump.fun | 95 bps protocol, 30 bps creator (5 bps in global config) | - | none observed | SOL | OBSERVED (on-chain) |
| PumpSwap | 5 bps protocol + 20 bps LP, 75 bps creator | - | none observed | SOL | OBSERVED (on-chain) |
| Raydium LaunchLab | platform-set creator fee | - | 0.1% per LaunchLab trade | SOL | VERIFIED (docs) |
| Meteora DBC | base fee + optional dynamic fee, protocol/partner split | configurable | referral fees supported | quote mint | VERIFIED (docs) |
| BONKbot | 1% per successful swap | 1% | 5-25% cashback by tier; 30% rev share, 3 levels | SOL | VERIFIED (docs) |
| GMGN | 1% flat handling fee | 1% | not stated | SOL | VERIFIED (docs) |
| Axiom | 1% gross | 0.75-0.95% after cashback | cashback 0.05-0.25%; referral on 3 chains | SOL | VERIFIED (docs) |
| Trojan | not stated | - | Honors from 27.5% rev share, 5 layers; 45% cashback promoted | SOL | VERIFIED (docs) |
| Banana Gun | not stated | - | 40% of revenue after referrals to token holders | SOL / ETH | VERIFIED (docs) |
| bags | unknown | - | unknown | SOL | OBSERVED (no events) |
| Bark (proposed) | one published rate | shown before signing | rebate by tier, referral as fee rebate | quote mint | design |

The row that matters is the last one. **Five of the ten venues publish a fixed total, and it sits
between 100 and 125 bps**: pump.fun 125 (95 protocol + 30 creator), PumpSwap 100 (5 protocol + 20 LP
+ 75 creator), BONKbot 100, GMGN 100, Axiom 100 gross (75-95 net after cashback). Two are configured
per launch rather than fixed (Raydium LaunchLab, Meteora DBC), two do not publish a number (Trojan,
Banana Gun) and one could not be observed at all (bags).

So the convergence is real but it is **not universal**, and an earlier version of this paragraph
overstated it. The defensible claim is narrower and more useful: where the market states a number it
settles near 1%, and **no venue at all shows the composition** - signature fee, priority fee, rent
and platform fee together - before signing. Bark can charge the same and show the whole cost, which
is the cheapest trust differentiation available and costs nothing once the execution layer reports
total lamport cost.
---

## Appendix B: source index

Every URL cited in this report. 42 unique sources, last-checked dates in the table: 39 resolve, 1 bot-gated, 2 dead (dead sources fail the manual --check and must be explained). This appendix is regenerated, not hand-maintained.

| Status | Source | Last checked |
| --- | --- | --- |
| 200 | <https://aka.fun> | 2026-11-20 |
| 200 | <https://api-v3.raydium.io> | 2026-11-20 |
| 200 | <https://api.backpack.exchange/api/v1/assets> | 2026-11-20 |
| 200 | <https://api.backpack.exchange/api/v1/markets> | 2026-11-20 |
| 200 | <https://api.dexscreener.com/latest/dex/tokens/DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263> | 2026-11-20 |
| 200 | <https://arxiv.org/abs/2609.28115> | 2026-11-20 |
| 200 | <https://arxiv.org/abs/2610.39458> | 2026-11-20 |
| 200 | <https://bags.fm> | 2026-11-20 |
| 200 | <https://bloom.trade> | 2026-11-20 |
| 200 | <https://bubblemaps.io> | 2026-11-20 |
| 200 | <https://bullx.io> | 2026-11-20 |
| 5xx | <https://crt.sh/> | 2026-12-04 |
| 200 | <https://docs.axiom.trade> | 2026-11-20 |
| 200 | <https://docs.backpack.exchange/> | 2026-11-20 |
| 200 | <https://docs.bonkbot.io/rewards/cashback> | 2026-11-20 |
| 200 | <https://docs.gmgn.ai> | 2026-11-20 |
| 200 | <https://docs.gopluslabs.io> | 2026-11-20 |
| 200 | <https://docs.jito.wtf/lowlatencytxnsend/> | 2026-11-20 |
| 200 | <https://docs.maestrobots.com/> | 2026-11-20 |
| 200 | <https://docs.meteora.ag/core-products/dbc/what-is-dbc> | 2026-11-20 |
| 200 | <https://docs.padre.gg/> | 2026-11-20 |
| 200 | <https://docs.raydium.io/user-flows/launchlab-overview> | 2026-11-20 |
| 5xx | <https://dynamic.xyz> | 2026-12-04 |
| 200 | <https://github.com/MaestroBots/MaestroScraper> | 2026-11-20 |
| 200 | <https://github.com/otter-sec/anchor> | 2026-11-20 |
| 200 | <https://github.com/rpcpool/yellowstone-grpc> | 2026-11-20 |
| 200 | <https://github.com/tradingview/lightweight-charts> | 2026-11-20 |
| 200 | <https://helius.dev> | 2026-11-20 |
| 200 | <https://jito.wtf> | 2026-11-20 |
| 200 | <https://jup.ag> | 2026-11-20 |
| 200 | <https://kolscan.io> | 2026-11-20 |
| 200 | <https://letsbonk.fun> | 2026-11-20 |
| 200 | <https://lunarcrush.com/api4> | 2026-11-20 |
| 200 | <https://maestrobots.com/> | 2026-11-20 |
| 200 | <https://padre.gg> | 2026-11-20 |
| 200 | <https://privy.io> | 2026-11-20 |
| 403 | <https://pump.fun> | 2026-11-20 |
| 200 | <https://tierzero.dev/blog/real-time-solana-data-pipeline-kafka-clickhouse> | 2026-11-20 |
| 200 | <https://trade.padre.gg/> | 2026-11-20 |
| 200 | <https://turnkey.com> | 2026-11-20 |
| 200 | <https://web.archive.org/> | 2026-11-20 |
| 200 | <https://www.tradingview.com/charting-library-docs/latest/connecting_data/datafeed-api/> | 2026-11-20 |

The 2026-12-04 checks on crt.sh and dynamic.xyz observed transient server errors (5xx; exact codes unavailable). Both sources remain in the bibliography; manual link rechecks may change these statuses. When the table was converted to dated rows, unchanged observations carried forward the previous full check on 2026-11-20.

**Proposed addition, not yet ranked:** the **chart widget** (F51, built as @bark/embed). It is a
distribution lever rather than a feature - a chart embedded on other people's token pages spreads
the brand without acquisition spend - so it belongs immediately after #11 (charting) ships, since
it reuses the same rendering decision. It is listed here rather than inserted to keep the top 25
stable across rounds; the contract, threat model and kill switch already exist in
packages/embed.
