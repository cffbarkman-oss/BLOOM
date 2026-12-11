# Leaderboards and tournaments

Owner direction recorded 22 October 2026. Bloom will have separate paper-trading and real-money leaderboards with PnL views for 24 hours, 7 days, 30 days and all time. It will host solo, team and other event formats, with both live-money and paper competitions and meaningful prizes. Examples include a race from 1 SOL to 100 SOL and highest profit over 24 hours. These examples establish desired formats, not a guarantee of returns or a finalized event rulebook.

The owner also approved Option 2 in [paper trading and performance](PAPER-TRADING-AND-PERFORMANCE-PROPOSAL.md): flexible practice plus assessed paper runs. Tournament entry and results must build on that separation. Option 2 scoring is now approved with developer-configurable tournament settings, as recorded below. Exact per-event values, launch placement, eligibility, fees and prize budgets remain open; no event or spending is authorized.

## Confirmed scope

- Separate live and paper leaderboards, linked to Bloom profiles.
- PnL visible over 24h, 7d, 30d and all time.
- Solo and team competitions, with room for other formats.
- Paper and live-money events, including time-limited profit and target-balance challenges.
- Attractive prizes, with amounts, funding and distribution still undecided.

Fomo's official description confirms leaderboards across the same four windows. This validates the reference pattern only; Bloom must independently define and test its own accounting. Pump.fun remains an owner-provided inspiration; its exact calculation method was not independently verified here. [Fomo social features](https://fomo.family/blog/learn/leveraging-fomos-social-features).

## Earlier leaderboard recommendations

Offer separate sortable net cash-PnL and percentage-return views rather than hiding the effect of starting capital. Keep risk, drawdown, period, data completeness and manual/AI attribution accessible. Profit amount, return percentage and progression points are different measures. This preserves the owner's cash-size-independent progression intent without pretending cash profit is irrelevant.

Recommend trailing 24h, 7d and 30d windows with an explicit valuation timestamp. All time means since the stated start of verified coverage, not an invented lifetime record. Short histories are visibly labelled. Whether insufficient-history entries are unranked or placed in a distinct cohort needs an explicit rule.

Calculate net PnL including realized and unrealized changes, fees and appropriate liabilities, with no double counting. Gains earned before the window do not become new profit merely because a position is sold inside it. Show realized PnL as an additional breakdown if useful. Deposits, internal transfers and paper refills are not profits. State asset and reporting currencies and isolate FX effects where relevant.

Use complete enrolled account scope; do not let entrants hide a losing linked account mid-event. External wallets require attributable verified history, with explicit unknowns. Public display and wallet-link privacy need owner-approved settings; joining a public contest requires clear consent to its necessary performance disclosure, not blanket disclosure of unrelated finances. Do not silently require public leaderboards for all users.

Paper performance uses assessed runs for competitive ranking; refillable practice remains useful for experimentation. Keep abandoned/ended runs in assessment history and prevent reset farming. Automated or mixed trading is labelled; event-specific AI/manual divisions remain an explicit design choice rather than quietly prohibiting approved AI use.

## Earlier competition recommendations

A competition declares its scoring, capital, account scope, markets, leverage permissions, AI eligibility, start/end times, tie-breaks, team size, permitted transfers, outages and prize terms before entry. Live and paper prizes can both exist, but their results are never combined into a claim of equivalent real execution.

For a 1 SOL to 100 SOL race, propose a fixed starting bankroll, no external top-ups, a declared SOL valuation basis, net liabilities/costs and a verified attainable exit value. A tiny manipulated trade cannot value an illiquid holding at a winning balance. Decide whether reaching the goal requires realized SOL or a conservative liquidatable-equity test. Include a maximum duration and explicit outcome if nobody reaches the target; reaching 100 SOL is never promised. A 100-fold race rewards extreme outcomes and should not become the universal measure of trader quality or the default incentive for every user.

For a 24-hour event, decide net cash profit versus percentage return and equal starting capital versus capital cohorts. Include open losses and transfer adjustments; no winner selected solely on realized gains while losing positions remain hidden. An event's fixed window is distinct from a rolling public leaderboard.

Recommend teams aggregate verified participant results without pooling custody by default. Lock roster and score rules before an event; avoid double-counting internal transfers, duplicate identities, repeated score reuse, collusion and artificial self-trading. Group access does not grant control of members' wallets. Team size normalization and capital weighting remain choices.

Recommend a fixed funded prize pool from an explicit Bloom marketing budget or a disclosed sponsor, rather than increasing rewards with trading fees, volume or users' losses. Prize commitments should not depend on a token price rising. Entry fees, paid qualification, sponsor conflicts, award verification and tax treatment need separate decisions. This recommendation is not an approved prize promise.

## Regional feasibility is early work

Financial-promotion and prize-competition rules can affect the design and audience. The UK FCA restricts monetary and non-monetary incentives in relevant retail investment promotions, subject to its rules and exceptions. Great Britain's Gambling Commission distinguishes genuine qualifying prize competitions/free draws from regulated lotteries. A trading event does not become legally acceptable merely by being called skill-based or using paper balances. [FCA COBS 4.12A](https://handbook.fca.org.uk/handbook/cobs4/cobs4s17), [Gambling Commission](https://www.gamblingcommission.gov.uk/public-and-players/guide/page/free-draws-and-prize-competitions/).

These sources illustrate why a region-by-format assessment is necessary; they do not classify Bloom's unfinalized events worldwide. Prepare the exact mechanics, entry conditions, audience/age restrictions, marketing, prize funding and execution/custody model for qualified review. Keep prizes and jurisdictions open until reviewed; ordinary leaderboards and prize competitions are separate product decisions.

## Dependency and acceptance examples

Shared accounting must support profiles, private dashboards, paper assessments, leaderboards and tournaments without contradictory balances. Proposed integrity checks include: no rank change from a refill alone; no duplicate team profit from a transfer; no fabricated all-time period; no same-position award multiplication through partial exits; no concealed open losses; no stale or manipulated price deciding a prize; no resetting an assessed run to erase contest losses. Investigate related-wallet and collusion signals without assuming shared funding proves common ownership.

## Remaining grouped decisions

The scoring structure and developer configuration are approved below. Option 3 public-launch scope is approved in the launch-scope document; prize funding, detailed event settings and internal milestone sequencing remain open. Do not expand these into a long chain of minor governance questions.

## Scoring options presented on 22 October 2026

The owner selected Option 2 with the additional requirement that the owner/developer can change and specify each tournament’s exact settings. Alternatives remain for decision history; the customization clarification below governs event configuration.

| Option | Structure | Advantage | Tradeoff |
| --- | --- | --- | --- |
| 1. Profit-first rankings | Net cash PnL is the primary public ranking and ordinary timed-event score; percentage return is supporting information, with target races scored separately | Simple to explain and follows the owner's interest in visible PnL | Larger starting capital dominates cash rankings; less suitable as the only comparison for small accounts |
| 2. Separate profit and return rankings with event-specific scoring | Separate cash-PnL and percentage-return boards; comparable fixed-capital events, explicitly open-capital profit events and verified target races | Supports different trader sizes and competition formats without mixing unlike achievements | Each event needs a clear short rule card and reliable accounting |
| 3. Composite skill ranking plus specialty contests | Combine return, drawdown, consistency and other factors into the main competitive score while retaining PnL views and special events | Can emphasize sustained process rather than one extreme outcome | Requires a justified weighting model and substantial validation; harder for users to inspect and can introduce opaque incentives |

Option 2 is approved. Keep drawdown, exposure, leverage, period, capital and completeness visible without silently turning them into an unapproved composite score. Future skill competitions can be added deliberately. Progression points remain separate from leaderboard ranking and tournament winnings.

### Approved Option 2 structure and configurable event defaults

1. Separate live and assessed-paper boards. Each offers net cash PnL and cash-flow-adjusted percentage return for trailing 24h, 7d, 30d and all time. Use a named common reporting currency for cross-asset cash comparisons; exact default currency remains open. Show coverage start and valuation time. Insufficient data prevents a verified placement in the affected board; the profile and incomplete results remain visible.
2. Net PnL includes costs, liabilities and open-position changes, not only profitable exits. Existing positions are valued at the start of a window so selling an old gain does not manufacture new period profit. Percentage return is based on declared enrolled equity, not selectively chosen winning trades or just margin posted for a leveraged bet. Deposits and withdrawals are capital flows. Exact cash-flow timing and valuation methodology must be specified and tested before launch.
3. Equal-start events: the default comparable solo format uses the same starting bankroll, eligible market set and scoring period for participants. Use net percentage return at the end; with equal starting capital, net cash profit gives the same ordering. A 24-hour event is one example. Open-capital highest-cash-profit events remain available but are explicitly labelled as that different format.
4. Target races: for 1 SOL to 100 SOL, recommend verified realized net SOL within the enrolled account scope, after costs and liabilities, with no outside top-ups. A chart valuation alone cannot trigger victory. Users choose whether and when to close positions; participation does not authorize forced trading. A race has a fixed end date and predefined no-finisher outcome. Exact settlement/finality timestamps, ties and handling of remaining positions are implementation rules to finalize before opening entry, not grounds for promising a 100-fold result.
5. Paper events use declared assessed runs and the same simulation version and capital conditions. Practice refills cannot enter their score. No resets inside an active competition; ending a run retains its assessment history. Users can leave; live events must not lock withdrawal control merely to preserve scoring. A withdrawal follows a published exit or eligibility rule and never becomes profit.
6. Team competitions use a locked roster and verified member accounts without pooled custody by default. Prefer equal team sizes and equal starting allocations for comparable events; variable-size/open-capital formats need named divisions or a separately stated normalization. With fixed capital and no external flows, team return is aggregate net PnL divided by aggregate starting equity, not an unweighted average of unequal member returns. Count each enrolled account once within that event, retain every member's losses, reconcile internal transfers and prohibit roster changes that erase adverse results.
7. Manual-execution, automated and open/mixed event classes may coexist. Public boards identify observed manual/AI/mixed attribution. Manual execution need not prohibit research assistance. Exact restrictions on tools, paid access and external automation must be stated and realistically verifiable; Bloom cannot certify a human never consulted an outside AI. Common-toolkit paper events can support accessibility, while open events can allow broader tools under disclosed rules. The toolkit and entitlement details remain open.
8. Determine winners using declared rules and reproducible accounting. Stale data or outages yield provisional standings, not invented final prices. Material unresolved reconciliation or manipulation findings prevent final award confirmation, with an event-specific resolution process declared before entry. No automatic extra score for fees, turnover, leverage or losses incurred.

### Illustrative comparison

Before costs and with no capital flows, a trader turning $20 into $40 makes $20 and returns 100%; one turning $1,000 into $1,100 makes $100 and returns 10%. The first leads the percentage board; the second leads the cash-profit board. Neither measure alone proves skill, and neither determines community reputation.

### Approval boundary for the scoring choice

The owner approved Option 2’s structure and principles, with equal-start events, open-capital events, realized-net target races and team aggregation as supported configurable formats. Their example settings are defaults/templates, not hardcoded rules for every event. No specific numerical minimum balances, observation counts, leverage ceilings, prize amounts, entry fees, exact AI/tool divisions, currency default, launch placement or legal eligibility are selected. Preserve existing rank thresholds and the rule that any one achievement track can enable rank advancement; recover their source definitions before implementation.

## Owner approval and developer configuration — 22 October 2026

The owner selects Option 2 and explicitly requires the ability, as Bloom's developer, to change and specify the exact settings of each tournament. Provide an owner/admin tournament configuration capability; the earlier examples are reusable defaults, not a fixed catalogue of permitted events. Ordinary users do not automatically receive tournament administration authority.

Configurable dimensions include live or paper mode; solo/team format; scoring method and reporting currency; starting capital and funding rules; targets; registration and event times; eligible networks, assets and supported trading actions; leverage restrictions; manual/AI/mixed eligibility; team size, roster and aggregation; participant eligibility and limits; prizes and distribution; supported entry conditions; ties, exits, outages and no-finisher outcomes. Custom formats may be added as supported capabilities. A new scoring algorithm or unsupported execution mechanism still requires implementation and validation; configuration is not a promise that arbitrary new mechanics work without development.

Preserve truthful accounting, distinct live/paper attribution, enforced trading permissions, provider/legal boundaries and anti-manipulation requirements. Configurability does not turn deposits into profit, authorize access to participant funds or make an unverified price a verified result. Tournament-specific scoring does not silently redefine the general public leaderboards or shared progression system.

Recommended administration experience, not a separately approved detailed change policy: create an event from a template, edit its settings, preview scoring and the participant rule card, and publish a versioned configuration. Allow free edits while drafting. Once entry is open, distinguish cosmetic corrections from material rule changes; notify affected entrants and apply a declared withdrawal, restart or cancellation process where needed. Never silently rewrite the rules or outcomes after participation. Emergency pause/cancel controls and an audit history should be designed with this workflow. Exact post-publication change handling remains open for the implementation contract.

This approves the product capability, not implementation, event publication, prizes, spending or an experiment.

## Confirmed group hosting and pinned messages — 22 October 2026

The owner adds tournaments inside groups, with group owners and moderators able to create tournaments. Owners and moderators also have access to pinning messages, using Telegram-style pinning as a familiar interaction reference. This extends the earlier platform-admin configuration direction with group-scoped event creation; ordinary members do not automatically receive those powers. The earlier sentence about ordinary users lacking tournament administration does not exclude group owners/moderators acting within their groups.

The capability is confirmed; its first-delivery and public-launch placement is part of the pending scope decision. Proposed details: create and configure group events through supported templates, display their rules/standings in the group, and pin messages or tournament cards. Event creation and message pinning do not themselves grant spending authority, access to participant wallets, arbitrary score editing or platform-wide admin rights. Permission defaults, pin counts/notification behaviour, funded-event publication and change controls remain to be specified.

See [launch scope and prizes](TOURNAMENT-LAUNCH-SCOPE-AND-PRIZES-PROPOSAL.md): the owner selected Option 3, the expanded tournament ecosystem at public launch. Prize recommendations and the detailed first-alpha breakdown remain distinct from that approval.

## Owner approval — expanded tournament launch, 22 October 2026

Select Option 3: retain platform/group, live/paper, solo/team and configurable timed/target events, and include multi-stage leagues, seasons, cross-group event administration, richer sponsor management and wider organizer tools at public launch. Preserve group-owner/moderator creation and pinning. Exact event formats, sponsor/funding rules and internal delivery sequencing remain to be specified; no implementation or spending is authorized.

## Monthly league scheme and separate event progress — 22 October 2026

The owner specified the official [monthly PnL leagues](MONTHLY-PNL-LEAGUES-DIRECTION.md): live and paper ladders, capacities 100/1,000/10,000/open, exchanges 50/500/5,000, calendar months, 11,100-user activation threshold and coming-soon display beforehand. Net cash profit determines league standings, and League 1 permanently qualifies a user for Diamond. These decisions do not remove general percentage-return leaderboards. Tournament-focused progress must be separable from regular progress in both modes. See the league record for exact confirmed rules and unresolved initialization/accounting details. The [prize and entry-fee proposal](PRIZE-FUNDING-AND-ENTRY-FEES-PROPOSAL.md) remains pending.
