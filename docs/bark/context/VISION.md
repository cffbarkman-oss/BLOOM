# Bark vision and product map

Condensed for pipeline seats. Source of this wording: `BARK-VISION-2026-12-03.md` (Bark Research inputs, 4 Dec 2026 pack). On conflict, owner messages and [DECISIONS.md](DECISIONS.md) win. Longer evidence lives in Bark Research reports (`/workspace/bark-research/reports/`) and in `docs/bark/` historical plans. This is not a licence to start frontier, money, or recon work.

## One-paragraph vision

Bark is the “Home of DeFi,” beginning with memecoins. A creator can launch a Solana token, explain the project and speak to its community. A trader can find that same token, inspect the evidence and costs, trade it and recover the state of the transaction if something goes wrong. The intended advantage is continuity across creation, investigation, trading and support under one identity, with the user retaining control of funds. The standalone launchpad ships first, the broader token marketplace second. Intelligence + Social is the architecture connecting them.

Bloom / BLOOM is the repository for this human-facing product. AstraSol is a separately owned intelligence project, not a shared codebase.

## Target users

First release serves both creators and traders. Approved final pilot mix: 30 experienced traders, 15 beginners, 10 creators, 5 community organizers. Acquisition priority inside those groups is still open.

## Principles (non-negotiable)

- Missing evidence never implies safety. Keep fact, interpretation, risk and prediction distinct. Show source, observation time, coverage, confidence and conflicting evidence. Label synthetic data. Preserve unknown, unavailable and observed as separate states.
- Creation is permission-light. Identity, warnings, authority and fee disclosures stay visible.
- Before consent, show the action, asset, recipient, total potential debit, costs, minimum receipt, expiry and cancellation/recovery conditions. The user keeps control and an independent exit. A subscription, support case, layout import or wallet connection grants no trading authority.
- Neither Bark personnel nor an AI may reconstruct a user key, impersonate the user, or override a mandate.

## Product map

| Module | Purpose (decided direction, not current shipping scope) |
| --- | --- |
| A. Launchpad | First public product. Complete creator-to-trader loop for Bark-launched Solana tokens: quick launch and visual studio; curve and direct-funded pool; pre- and post-graduation trading; wallets; warnings; claims; support; announcements; moderated project chat; optional free AI assistance. |
| B. Token marketplace | Second public product. Discover, inspect, buy and sell beyond standalone inventory, using shared identity, evidence, execution, fees, recovery and disputes. |
| C. Trading terminal | Chart, orders, layouts, alerts, replay and related tools. Catalogue CH01–CH22 is the chart/terminal specification. Current engineering in this repo is the chart-study harness under `phase-a/launchpad/overnight/chart-study/`. |
| D. Research, blockchain intelligence and AI | Human-facing evidence and research assistance. Bark owns the intelligence it ships (7 Dec 17:22: the AstraSol no-overlap / no-duplication rule is dropped; Bark comes first). AstraSol remains a separately owned project, not a shared codebase; Bark uses it only through an approved interface, never on the v1 critical path (7 Dec 2026 17:26). Base and BNB support are Bark's own work. |
| E. Social, profiles and communities | Profiles, publishing, rooms, groups. Users need not hold an asset to discuss it. |
| F. Rewards, progression, portfolio and competitions | Later qualified stages. Payment does not imply expertise. |
| G. Recovery, support and disputes | One support trail for uncertain funding, trades, migration and claims. |
| H. Funding and transfers | Qualified later. Not a current pipeline task. |
| I. Billing, privacy and analytics | Eligibility, consent, export/deletion. Legal/owner inputs required before affected services go live. |
| J. Later ecosystem | Store, team/API, additional networks, marketing token, possible settlement chain: separate go/no-go. |

Configuration A is the selected planning model for the launchpad curve (net targets; no hidden supply increase). Exact provider integers and fee waterfalls remain frontier / qualified work.

## Owner direction from ChatGPT history (additive)

From [CHATGPT-HISTORY-DECISIONS.md](CHATGPT-HISTORY-DECISIONS.md). These are directions, not shipping scope. Open points stay open.

- **Names:** the product is Bark (formerly Bloom). A post unit is a Ruff (formerly Bloop).
- **Look and feel (UI comes after most backend work, 7 Dec):** "natural for trading, with darker look", plus "a funny, artistic, premium feel". References: y00ts and DeGods, especially their roadmaps. The style is Night Orchard, and green is reserved for financial meaning (25 Oct style records; this replaces the earlier "green colours" wish). Animations should "give user enjoyment and dopamine" but never cost performance or usability, "even for advanced traders". Accessible, dark-first, original art (6 Dec #23).
- **Profiles and ranks (module F, later):** rank status such as rookie, gold or platinum, with perks to be decided (examples given: merch, referral code). Zero fees on launchpad and trading are a product goal from day one (7 Dec 17:22), not only a rank perk. Profiles can post thoughts and memes, as on X.
- **Community:** per-asset chats open to non-holders, with anti-spam rules still to decide (rank gates, message caps). Groups by rank, by country and created by profiles. Long-term goal: "a VERY STRONG, cult-like community, like PEPE or DOGE".
- **Chains (7 Dec 17:22):** Solana first, then Base and BNB. BTC and ETH go on the long-term roadmap. An own settlement chain stays a later go/no-go (module J).
- **Fees (7 Dec 17:22, pt101u):** "We should work toward the zero-fee from day one, both for launchpads and trades." Fee code and interfaces must support a 0% configuration from the start. Do not change any fee code until Charlie signs off. The 6 Dec #5 residual and 0.68% gross fee are under review, not removed. A non-fee revenue alternative (e.g. creator fees, premium tiers) is an open item.
- **Still open:** a Bark marketing coin and where it launches (later go/no-go); pricing for AI intelligence (free vs paid tiers).

## Roadmap (decided order, dates open)

1. Preparation inside release one: deterministic mock launch/trade, migration, receipt and recovery; synthetic vs production evidence kept distinct.
2. First public product: standalone Solana launchpad.
3. Second public product: broader token marketplace.
4. Wider Home of DeFi: intelligence, multichain, social, portfolio, practice, automation, in qualified stages.
5. Later initiatives on their own go/no-go.

Private evaluation is invitation, then a controlled waitlist. Historic Phase A–F labels are not customer ship dates.

## What this repo is doing now

Living trunk: `main`, cut from `workstreams/ps04-integration-2026-10-26` (owner decision 7 Dec 2026 17:26 #2; the old `main` is archived as `archive/bloom-old-main`). Recent landed chart work: CP-C02, CP-C03 display clock (#45), CH03 log-scale guard (#46). Runtime contracts are pinned by chained `RUNTIME-ASSEMBLY-*.json` manifests. See [STATE.md](STATE.md) and [BACKLOG.md](BACKLOG.md).

## Research pointers

Treat Bark Research items as proposals until PROMPTS / the owner authorise them. Useful indexes: `/workspace/bark-research/INDEX.md`, `ENGINEERING-OPPORTUNITIES-BACKLOG.md`, `TECHNICAL-REUSE-REGISTER.md`. Wave-2 prompts and `FRONTIER-WORK.md` describe bark-recon work, which is a different repo; do not touch bark-recon or Codex jobs on netcup from this pipeline.
