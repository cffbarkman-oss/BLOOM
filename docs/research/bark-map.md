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
- [Scope 4: infrastructure](#scope-4-infrastructure)
- [Scope 4: measured latency, not vendor claims](#scope-4-measured-latency-not-vendor-claims)
- [Scope 4: what the data layer actually costs](#scope-4-what-the-data-layer-actually-costs)
- [Scope 5: intelligence and ML](#scope-5-intelligence-and-ml)
- [Scope 5: detection, sentiment and entity resolution](#scope-5-detection-sentiment-and-entity-resolution)
- [Scope 6: monetisation, growth loops and onboarding](#scope-6-monetisation-growth-loops-and-onboarding)
- [Scope 6: charting and order-entry UX](#scope-6-charting-and-order-entry-ux)
- [Scope 7: open-source goldmines](#scope-7-open-source-goldmines)
- [Scope 7: what the literature establishes](#scope-7-what-the-literature-establishes)
- [Scope 7: engineering writeups and leads](#scope-7-engineering-writeups-and-leads)
- [1. Top 25 highest-leverage items for Bark, ranked](#1-top-25-highest-leverage-items-for-bark-ranked)
- [2. Capability matrix](#2-capability-matrix)
- [3. Gaps no competitor solves well (Bark's opportunities)](#3-gaps-no-competitor-solves-well-barks-opportunities)
- [4. Build plan, rewritten against the ledger](#4-build-plan-rewritten-against-the-ledger)
- [5. Open questions, and what the research answered](#5-open-questions-and-what-the-research-answered)
- [Final synthesis: top 25 re-derived from every finding](#final-synthesis-top-25-re-derived-from-every-finding)
- [Launch mechanics: the matrix Bark's engineers should design against](#launch-mechanics-the-matrix-barks-engineers-should-design-against)
- [Coverage audit: every named target](#coverage-audit-every-named-target)
- [Appendix A: consolidated fee and take-rate table](#appendix-a-consolidated-fee-and-take-rate-table)
- [Appendix B: source index](#appendix-b-source-index)

---


## How this document is organised

Chapters are grouped by scope, in the order the brief states them: competitors, launch mechanics,
infrastructure, intelligence, growth, open source. Within a scope, chapters appear roughly in the
order the research passes produced them, and each chapter opens with what was attempted and what
failed - a map that hides its dead ends is not a map.

The synthesis at the end is the current state of knowledge: the consolidated top 25, two capability
matrices, the gaps no competitor solves, a build plan written against the claim ledger, and open
questions with the answers the research found. Where the synthesis and an early chapter disagree,
the synthesis is current.

Each finding carries an evidence class: **VERIFIED** (a primary source documents it, with a link),
**OBSERVED** (seen in shipped code, HTTP responses, on-chain data or a captured payload), or
**INFERRED** (reasoning from the above, always labelled). A finding without a link or a capture is
INFERRED, without exception.

## Findings index

All 51 findings with the chapter that contains them, in numerical order. Each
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
| F30 | Multi-level referral is the actual moat | Scope 6: monetisation, growth loops and onboarding |
| F31 | Onboarding is Telegram for bots, embedded wallets for web terminals | Scope 6: monetisation, growth loops and onboarding |
| F32 | Detection research is thin in the open, which is the opportunity | Scope 6: monetisation, growth loops and onboarding |
| F33 | Charting: lightweight-charts is the only realistic default, Advanced Charts is a licence decision | Scope 6: charting and order-entry UX |
| F34 | Order entry: the pattern is pre-computed orders, not faster clicking | Scope 6: charting and order-entry UX |
| F46 | Coordinated wallet groups are real, descriptive and not profitable to follow | Scope 7: what the literature establishes |
| F47 | "Protected order flow" does not stop sandwiching, and Solana has the most of it | Scope 7: what the literature establishes |
