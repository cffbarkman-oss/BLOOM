# Copy allocation and execution — owner decision proposal

23 October 2026. Owner approved Option 2, with Option 3 available to paid clients under an explicit mandate. No implementation, trading, provisioning or spending.

## Approved foundation

[Standalone copy trading](STANDALONE-COPY-TRADING-PROPOSAL.md) already permits fixed/proportional sizing with explicit limits, future eligible trades only by default, source-attributed exits, and shared execution protections. [Source discovery Option 2](COPY-SOURCE-DISCOVERY-PROPOSAL.md) is now approved alongside a broad automatic public-source directory. This decision defines the user experience and allocation behavior, without reopening those approvals or expanding standalone spot copying to leverage/complex DeFi.

## Options

1. Simple allocation setup. Separate user-funded source budgets, fixed cash amount per eligible buy and proportional source exits as the primary launch interface. Easier to understand but does not expose the full already-approved sizing flexibility; making it the only launch mode would narrow that approval and require explicit amendment.
2. Flexible user-controlled copy portfolios. Per-source budgets; fixed or supported proportional sizing; explicit overlap and exposure controls; attributable partial exits and clear pause/replacement behavior. Recommended. A simple default setup with advanced controls, no discretionary movement of capital between sources.
3. Dynamically managed copy portfolios. Option 2 plus automated source weighting/replacement and allocation changes as the primary setup. This belongs to the paid AI-manager experience under a separate explicit mandate, already approved in principle. Choosing this interface would not grant those powers to ordinary standalone copying.

## Approved Option 2 rules

### Capital allocation

The user dedicates an overall amount to Copy and assigns source budgets plus optional unallocated cash. These are attributable accounting allocations, not pooled custody and not necessarily new onchain wallets. Actual funds and permissions must remain sufficient on each chain. Shared manual/AI/copy actions cannot reserve or spend the same funds twice.

A source cannot draw from another source's allocation, unallocated cash or unrelated holdings without a new instruction or separately approved manager mandate. Depositing into a general wallet does not silently enlarge a copy allocation. Exits return proceeds to the originating allocation. The setup explicitly states whether those proceeds may fund new source trades; recommend reuse within that allocation as the default, with an exits-only/no-reinvestment alternative.

User allocation, available cash and marked exposure are different values. Price appreciation does not cause a forced sale just because marked value exceeds an entry cap. Block additional exposure where limits require it; automatic liquidation or loss-based exits require their own disclosed, authorized rules. Budget and exposure caps are not guarantees against market losses.

### Entry sizing

Offer fixed-amount buys and proportional buys. A fixed buy uses the specified cash amount subject to available funds, asset/source/global caps and fees. For proportional buys, display the exact observed source scope, valuation basis and follower allocation used in the formula. Never use an unknown full-portfolio denominator.

Illustrative arithmetic only: if a source spends 10% of a sufficiently observed, explicitly defined portfolio scope on an eligible token and the follower's applicable source allocation is valued at $500, the proposed entry is $50 before cost and exposure checks. If the necessary source scope or reliable valuation is absent, disable that mode for the source and offer fixed sizing; do not silently switch modes or invent values. Exact valuation methods require specification and validation.

Copy only eligible new trades after activation. Acquiring existing holdings is a separate previewed action. Multiple entries into one asset are permitted within the user's caps; stale triggers are not accumulated for a later burst. Recommend skipping an entry that exceeds a cap by default, with explicit user-enabled size reduction if executable. Record every skip/reduction and reason.

### Overlapping sources and exits

Keep logical positions for each source even if the same asset is physically held in one wallet. Two sources buying the same asset may both be followed, within a combined asset cap; attribution must show each contribution. No additional discretionary rebalance is implied by overlap.

A source's supported partial sale maps to the same proportion of the follower's remaining position attributed to that source. Example: the source sells 40% of its observable relevant token position; sell 40% of that source's attributed follower holding, not 40% of all of the follower's holdings of the token. Full source exits close only the corresponding remaining follower position. Determine the source fraction from reliable pre-trade holdings and trade evidence; missing history or intervening transfers can make it unavailable.

Transfers, gifts and balance disappearance are not automatically sells. If classification or the denominator is unreliable, report the event as unresolved and follow existing independent protective instructions; do not guess a liquidation. Manual trades and external wallet movements require reconciliation of attributed balances before further conflicting actions.

Independent user-defined protective exits may take precedence over copied entries/exits. Reserve position quantities, prevent duplicate sales and reconcile partial fills. After a protective exit, recommend pausing re-entry for that source/asset until the user explicitly resumes; buying back requires a clear rule, not an accidental consequence of the next source event. Detailed numerical protections and race handling require engineering validation.

### Pause, stop and replace

Default Pause stops new entries while retaining already-authorized source exits and protective orders. Clearly offer a distinct full automation stop/revoke control; explain its effect on any exit relying on the revoked authority. Neither control silently liquidates holdings.

Removing/replacing a source presents retained positions and cash. Offer keep-and-manage, continue exits-only where the source remains observable and authorization valid, or explicitly preview/approve closing positions. Do not automatically sell an old source's holdings to fund a replacement or buy the new source's historical portfolio. Only available, deliberately assigned cash funds new entries.

### Availability and plan boundaries

Use the same disclosed accounting and execution semantics for paper and live copying, with realistic paper fills, fees and delay. Paper-source signals do not authorize live execution. Free and paid users share essential allocation, attribution and stop protections; exact source counts and advanced-workflow entitlements remain open. Cross-chain allocation is not an automatic bridge authorization: show actual chain funding and request the needed transfer permissions or follow an existing explicit funding mandate.

## Open settings

No numerical investment recommendation, cap, minimum trade, source count or paid quota is selected. Exact formulas, data sufficiency thresholds, transaction ordering, costs, eligibility and UI defaults need validation. The product rules above are approved; numerical settings and implementation validation remain open. No performance or same-fill guarantee.

## Recommended next major decision

Automation operating model and reliability: always-on cloud execution for fixed orders, copy trading and the AI trader; behavior when a user's device is offline; permission boundaries, interruptions and recovery. Keep this one grouped product decision rather than returning to minor governance loops.


## Owner approval — flexible allocation plus paid dynamic management

The owner says “I choose Option 2, however having option 3 available for paid clients. Let's discuss always-on automation”. Approve flexible user-controlled copy portfolios as the standard experience, with dynamic source weighting, replacement and capital reallocation available to paid clients under their explicit mandate. Subscription alone grants no trading authority. No implementation or spending. [Always-on automation](ALWAYS-ON-AUTOMATION-PROPOSAL.md) is the next pending product decision.
