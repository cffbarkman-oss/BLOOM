# AI mandate limits and overrides — owner decision proposal

23 October 2026. Owner approved Option 2 with explicit selection of one, several or all eligible strategies. Planning only; no implementation, spending, live trading or account activation.

## Existing approved direction

Broad autonomy includes selecting among eligible strategies and reallocating capital within an approved mandate, without per-trade approval. [DeFi action permissions](DEFI-ACTIONS-AI-ELIGIBILITY-PROPOSAL.md) include explicit permission for supported borrowing, derivatives and composed strategies; later cross-chain orchestration and the current eight-network scope supersede historical exclusions and network descriptions in that document. Current highest-depth targets are Solana and Robinhood; Ethereum and the other approved networks retain developing-depth targets. Existing seven-template and guided-creation commitments are preserved; their exact historical contents must be recovered before implementation, not reconstructed from this proposal.

[Execution quality Option 2](EXECUTION-QUALITY-PRIORITIES-PROPOSAL.md) is now approved. [Copy allocation](COPY-ALLOCATION-AND-EXECUTION-PROPOSAL.md) includes standard user control plus paid dynamic AI management. [Cloud operation](ALWAYS-ON-AUTOMATION-PROPOSAL.md) and [customizable control center](AUTOMATION-CONTROL-CENTER-PROPOSAL.md) preserve explicit, revocable authority and device parity.

## Options

1. Template-defined limits. Users choose standardized risk/permission packages with little editing. Simpler presentation, but would narrow the previously approved editable setup if made exclusive; no such narrowing is presumed approved.
2. Editable user-defined limits with broad autonomy inside them. Templates provide explained starting settings, users approve the operating boundaries and loss responses, and the AI chooses actions and allocations inside them. Recommended. The AI may recommend changes but cannot approve expanded authority for itself.
3. AI-adjustable operating limits beneath owner-approved ceilings. Users approve not only ceilings but also a range and conditions within which AI may change intermediate risk budgets or concentration settings without asking again. More adaptive, but requires additional explanation and validation. This is distinct from already-approved capital reallocation within fixed boundaries. Hard ceilings and category permissions remain user-controlled.

## Approved Option 2 rules

### Capital and aggregate exposure

Define enrolled accounts, dedicated capital, available cash, reserved/locked collateral and in-flight funds. A user can intentionally dedicate an entire selected portfolio, subject to supported permissions; broad control does not mean access to unrelated accounts. New deposits do not automatically expand funding unless an explicit approved contribution rule includes them.

State whether limits use fixed currency amounts or a defined share of current mandate equity, and whether profits may be reinvested. A percentage-based rule can scale within its authorized formula without being a new permission grant. Deposits and withdrawals remain external cash flows, not profits or losses; reconcile performance baselines so funding movements do not reset a loss trigger or manufacture returns.

Check aggregate exposure across strategies and mandates sharing an account. Account-wide constraints prevail; each strategy does not receive a separate right to spend the entire portfolio. Aggregate repeated exposure to the same asset across sources/protocols where measurable. Gross exposure, net exposure, debt and invested cash are distinct; netting hedges must not conceal gross leverage or collateral risk. Missing valuations are uncertainty, not zero exposure.

Capital permissions constrain additional authorized spending; marked market exposure can move after execution. If price moves beyond a concentration threshold, block additional conflicting risk and follow the preauthorized response rather than claim the market value can never exceed the limit. Do not promise bounded loss or external-liability protection merely from an allocation setting.

### Explicit action and execution permissions

List permitted networks, assets or eligibility rules, strategies, venues and supported compositions. Users may enable all eligible categories in one clear setup, including borrowing, leverage and cross-chain activity where qualified, rather than approve each trade. Each requires its meaningful bounds: debt/leverage, collateral/liquidation-buffer behavior, approved borrowed-fund uses, locked/illiquid allocation, protocol concentration and aggregate in-transit limits where applicable.

Cross-chain transfers and strategy compositions must have explicit authority; separately permitted primitives do not imply every combination. Dynamic asset admission can use an approved eligibility rule; new categories or expanding that rule requires approval. Key export, account recovery changes, unrestricted third-party withdrawals and privilege escalation are not trading authority.

Include execution fee/slippage limits, ongoing operating costs, expiry or review arrangements and any reserved exit resources. Mandatory legal/provider eligibility and enforceable permission checks cannot be disabled. No exact numerical values or strategy rankings are chosen here.

### Loss-response rules

Define an optional daily loss trigger, drawdown trigger from a clearly specified high-water mark and any position-level responses. Use costs and realized/unrealized values where reliable; display valuation gaps and defined time/reset rules. Do not present a threshold as guaranteed maximum loss. A triggered exit can fail or fill beyond a threshold; locked positions may not be immediately redeemable.

Recommend a clearly explained default response of pausing new exposure and notifying the user while retaining existing authorized exits and position management. The user can instead preauthorize staged reductions, attempted closure, alert-only behavior or no discretionary drawdown trigger, subject to mandatory rules. Do not silently force liquidation or impose arbitrary platform percentages. A threshold only requests its defined response; the user's control over risk remains explicit.

Specify whether resumption needs user approval or follows preauthorized, testable conditions. Recommend explicit user resumption after a mandate-level loss pause; no automatic midnight reset by default. The AI cannot erase a loss record, reset a high-water mark or raise a loss threshold to keep trading.

### Authority during emergencies and uncertainty

Reserve the ability to cancel exposure-increasing orders, reduce/close approved positions and repay debt from authorized reserves where supported. Do not create new debt, access unrelated money or increase another risk category under the vague label of rescue. A hedge can itself add gross exposure and must be explicitly permitted.

If required data, permission state or remaining balances are uncertain, stop dependent new exposure and disclose impaired protection. Independently validated authorized exits may still run. No emergency action can guarantee solvency, a timely exit or loss prevention. Preserve independent revocation/access paths as required by the cloud proposal.

### What requires another approval

No additional approval for eligible trades, source changes or reallocations already covered by the mandate. Request approval for funding beyond the agreed formula, expanded networks/action categories, widened exposure/debt/execution limits, new withdrawal destinations, unapproved strategy composition or extension of expired authority. Material authority increases show a before/after summary; an AI recommendation is not approval.

Users can narrow limits or pause without the AI overriding the instruction. Before applying a narrower limit, show any currently incompatible positions and ask whether to manage them exits-only or perform explicitly authorized reductions. Update asynchronously submitted work honestly; no retrospective cancellation claim. Account-level hard limits cannot be bypassed by a more permissive strategy setting.

### Explainability and product access

The control center displays current authority, remaining capacity, measured exposure and reasons for blocked/proposed actions. A permission enforcement layer outside the model checks actions; logs preserve which mandate version authorized them. Subscription and community rank do not imply permission. Free user-directed agent functions retain their existing scope; broad discretionary management remains a paid capability. Full setup and intervention are available on desktop and mobile with separate designs.

## Evidence checked 23 October 2026

[Privy policies and controls](https://docs.privy.io/security/wallet-infrastructure/policy-and-controls) documents configurable authorization and wallet policies; this is evidence that mechanisms exist, not selection of a provider or proof that complex aggregate portfolio limits are supplied out of the box. Bloom requires independent verification of the complete permission design.

[SEC Investor.gov stop-order bulletin](https://www.investor.gov/introduction-investing/general-resources/news-alerts/alerts-bulletins/investor-bulletins-15) explains that stop prices are not guaranteed execution prices. It addresses stocks; the cited principle motivates truthful trigger wording, not an assertion about crypto venue mechanics or their legal classification. Bloom-specific outcome and loss-response validation remain outstanding.

## Open choices and next major decision

Numeric template defaults, precise performance/valuation calculations, permitted scopes, review periods and implementation remain open. Recover the existing seven templates before populating defaults. Validate unauthorized expansion, concurrent mandates, transfers, stale valuations, incurred fees, price-driven threshold breaches, loss pauses, resumption and revocation races before deployment.

Recommend next grouped product decision: subscription expiry, cancellation and downgrade treatment for running AI mandates and other automation. Preserve already-approved independent fixed-order operation and explain what happens to positions and authority without silent liquidation.


## Owner approval and addition — strategy selection

The owner selects Option 2 and adds that users can choose one, two/several or all strategies from the eligible strategy menu. Make this explicit in guided mandate setup and subsequent editing. The selected strategies form the AI's permitted strategy set; selecting all means all currently disclosed eligible strategies, not automatic authority for future additions. AI may select and reallocate within that set and the approved limits; it need not run every selected strategy simultaneously. Strategy selection and enabling required borrowing/leverage/bridge permissions are reviewed together, not silently inferred. Deselecting a strategy stops new entries from that strategy and presents management/exit choices for existing positions; it does not silently liquidate them. One selected strategy still permits autonomous decisions inside it. Preserve the previously approved strategy menu and seven templates without inventing their missing definitions. [Subscription changes](SUBSCRIPTION-CHANGES-AND-RUNNING-AUTOMATION-PROPOSAL.md) is the next pending decision. No implementation or spending.
