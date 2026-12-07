> **Superseded in part, 7 Dec 2026 17:26 (owner decision):** AstraSol is a separate project and no longer the priority or an ownership boundary for Bark; Bark builds its own intelligence and uses AstraSol only through an approved interface, never on the v1 critical path. The "Bloom is secondary to AstraSol", isolation-as-priority and no-duplication statements below are retired. Active rules: root `AGENTS.md` / `CLAUDE.md` and `docs/bark/context/DECISIONS.md`. Kept as history.

# Bloom — confirmed owner direction, 19 October 2026

**Current direction, recorded after the recovery snapshot.** Source: Charles's explicit “UPDATE PRODUCT DOCUMENTATION WITH CONFIRMED OWNER DIRECTION” instruction in this chat. This document records only that instruction's decisions; earlier assistant recommendations remain proposals. It authorizes this bounded documentation update, not application development, spending, deployment or ongoing Bloom work.

The original ten-report recovery snapshot is preserved at commit `0bb590d00f89e3e3a8db6b87b18c6898a38c9bea`, [draft PR #5](https://github.com/cffbarkman-oss/BLOOM/pull/5). At the start of this update, #5 was open/unmerged and the checkout was clean at that commit. Amendments are on a dependent branch; #5 is not merged by this task. Historical recovery reports [01](recovery/2026-10-19/01_RECOVERY_REPORT.md), [02](recovery/2026-10-19/02_HISTORICAL_DECISION_REGISTER.md) and [09](recovery/2026-10-19/09_HISTORICAL_SOURCE_INDEX.md), reviewer documents and HTML/PNG mockups remain unchanged. Read those as evidence of the earlier audit, not current access policy or implementation status.

## Confirmed direction and sequencing

| Area | Confirmed owner direction | What this does not settle |
|---|---|---|
| Destination and audience | **Home of DeFi**, starting with memecoins on Solana; exceptional market, token, wallet, portfolio and social intelligence for people across experience and account sizes, with approachable presentation and deeper tools/evidence | “Top of the market” requires measurable validation; it is not a present capability claim. First validation cohort remains open. |
| Initial approach — D36 | **Option B: Intelligence + Social Foundation.** Prioritize exceptional Solana token/market intelligence while considering architecture for accounts, trader identities and future social functionality from the beginning | Design for future social functionality is not permission to implement it now. Precise first-release features remain D01; a complete social network is not a prerequisite for the first useful intelligence launch. |
| Community — D37–D39 | Core Bloom product: trader profiles; posts, thoughts and memes on profiles; asset discussions; groups by interests, ranks, countries and creators; ranks/status/progression and later-defined benefits | Asset ownership is **not** required for discussion participation. Posting eligibility, message limits, chat permissions, identity, wallet linking, public performance, privacy, moderation, roles, progression and benefits are unresolved. |
| Independent status systems — D38 | Community reputation and paid subscription are separate. Performance verification also needs a distinct definition | Payment does not automatically imply expertise, trust or trading performance. Whether ranks confer commercial benefits remains open. |
| Asset scope — D44 | Focus on DeFi and crypto assets. Traditional stock trading is outside current direction | Tokenized stocks and other real-world assets are not separately approved. Lending, borrowing, staking, liquidity positions and yield analysis are candidates requiring prioritization, not mandatory implementations. |
| Bloom blockchain — D40 | An actual future Bloom blockchain belongs in the long-term vision, distinct from a marketing token | Purpose, architecture, economics, security, governance, funding, timing and token relationship remain open. No L1/L2 model, consensus or stack selected. |
| Launchpad — D32/D43 | Long-term multi-chain intent includes Solana, Ethereum, BNB Chain, Bitcoin and eventually Bloom's blockchain. Customization includes **both visual customization first** (artwork, branding, token pages/layouts) **and reviewed token mechanics later** | Feasibility, chain-specific functionality, order, operating model and reviewed offering remain open. No simultaneous/equivalent-chain promise; no particular restriction, tax, vesting rule, mutable hook or other mechanism approved. |
| pump.fun Bloom token — D41/D42 | Intended future marketing/community initiative, distinct from the blockchain and Bloom's own launchpad | Timing, allocation, utility, treasury authority and creator-fee split between operating support and supply-reduction activity remain undecided. No percentages, buyback/burn mechanism or expected results selected. Attention, adoption and sufficient revenue are hypotheses. |
| Design — D08/D35 | Luxurious, artistic and playful; carefully crafted and expensive-feeling with humor, color and personality. DeGods, y00ts, NFT/digital art and illustrated roadmaps are references. Colorful asset imagery can complement restrained surfaces; stronger art on selected pages, subtle continuity elsewhere | No final palette, font, illustration style, effects or motion system. Exact historical artwork references remain unresolved. No unsupported hormone claims or compulsive-trading objective. |
| AI — D15/D16 | AI research remains in the vision; access and packaging are reopened | Free-versus-paid access, models, quotas and prices are unresolved. The old free-summary/premium-only-Assistant split is historical, not current policy. Research-only Assistant boundary remains: no trades, signing or automation activation through conversation. |
| REA | May be evaluated later as an interface-research aid | No installation now, copying protected assets/code, assumed competitor backend access or guaranteed savings. |

Discovery, developer history, bundle/insider investigation, risk, AI research, portfolio, execution, automation and marketplace remain ambitions. Omission from a shorter summary does not cancel them. Automation's service model and subscription, usage, transaction or performance-based pricing remain open; no commercial model has been selected by this update.

## Precise supersession map

| Earlier statement | Current interpretation |
|---|---|
| “Home of Memecoins” as the ultimate destination; audience framed only around memecoins | Historical starting identity. **Home of DeFi** is the destination; Solana memecoins remain the entry point. Earlier feature ambitions survive. |
| Intelligence-only foundation, with accounts/social considered only in later personalization | **Option B** is approved: account/trader-identity/social foundations must be considered early. Operational social features and exact release scope remain undecided. |
| Free token AI summary and premium-only Assistant described as settled | Access/packaging explicitly reopened. Historical entitlements and locked images are not current offers. No replacement free tier, paywall, price or quota selected. |
| Community appearing only as a possible marketplace/team extension | Community is a core independent Bloom product area. It is distinct from AstraSol-owned social-intelligence engines. |
| Launchpad operation entirely unselected, or customization interpreted as visuals *or* mechanics | Long-term multi-chain launchpad intent and **visuals first, reviewed mechanics later** are confirmed. Operating/support details and specific mechanics remain open. |
| Earlier recommendation to avoid a Bloom token | Superseded as direction by intended future pump.fun marketing/community token; it grants no launch or funds authority and decides no economics. |
| No separate blockchain ambition recorded | Actual future Bloom blockchain is now an explicit long-term ambition, with no technical selection or implementation authority. |
| Earlier seven P0 recommendations (or later five-question recommendations) | **Not approved by this instruction.** D01–D07 remain open; Option B is recorded separately as D36 to avoid confusing unrelated option letters. |

Earlier approvals concerning token section order, click/tap evidence, visible summaries/warnings, five prototype risk flags, exact unavailable placeholders, the unrated assessment and risk/profitability separation are unchanged. Existing HTML/PNG premium/locked illustrations and older references in the historical decision log remain historical artifacts.

## Unresolved decisions and timing

Existing IDs **D01–D35** are retained in the [owner decision register](recovery/2026-10-19/07_PRODUCT_DECISIONS_FOR_OWNER.md). New families **D36–D44** distinguish approved intent from unresolved details. Nothing here selects live sources/rights/ownership/validation, shared-interface governance, stack, budget, cohort, launch criteria, grading or attribution/developer/bundle methods.

| Timing | Decisions to prepare, without requesting all answers now |
|---|---|
| **P0 before a concrete implementation plan** | D01 initial live scope including the account/social foundation boundary; D02 launch criteria; D03 sources/rights/validation; D04 interface governance; D05 stack; D06 budget; D07 validation cohort. All remain open. D36's initial strategy alone is confirmed. |
| **P1 before the affected feature** | D08–D27 plus D37 profiles/publishing, D38 ranks/reputation/benefits, D39 discussions/groups/chats/moderation. Profile identity, wallet linking, public performance and privacy also remain D18/D19. D15/D16 cover reopened AI access; D27 covers undecided automation service/pricing. |
| **P2 before later expansion or public commitments** | D28–D35 plus D40 blockchain, D41 marketing token, D42 creator-fee policy, D43 customization offering and D44 candidate DeFi services. D32 retains launchpad operating/support scope; any earlier public commitment moves its relevant decision forward. |

## Isolation and authority

AstraSol is the absolute priority. This bounded documentation task neither verifies nor asserts a current waiting state. Future feature work requires freshly confirmed CONTROL priority and an approved bounded task. If AstraSol becomes actionable, preserve progress and pause Bloom. Do not inspect or modify its repository, processes, services, databases, credentials, experiments or queues; do not message other chats or change CONTROL.

Do not duplicate AstraSol-owned discovery, market, wallet, social, risk, historical, reasoning, temporal or regime intelligence. Future sharing still requires validated capabilities, explicit authorization and agreed interfaces. October 1 maturity descriptions are historical context only. Bloom's own community product and moderation are separate responsibilities, not permission to build a social-intelligence engine or inspect member wallets/private content without an approved policy.

No application, schema, service or API is implemented by these amendments. No scaffolding, installation, REA, live integrations, accounts, outreach, marketing publication, wallet/trading connection, contracts, token launch, blockchain construction, funds handling, workers, automation, parallel implementation, merge or deployment is authorized. Documentation commit/push and a separate dependent draft PR are explicitly authorized. Recommendations in forward-looking documents remain labeled proposals.
