# Optional exchange-backed leverage account

Prepared and approved 22 October 2026. Status: Option 2 and its proposed boundaries approved. Owner response: “I agree. Choose option two with these boundaries.” Approval covers the optional exchange-account product model alongside the user-controlled Bloom wallet. Provider selection, regional availability, collateral assets, exact limits, pricing and launch readiness remain open. No account creation, implementation, spending or provider contact authorized.

Read with [provider comparison](LEVERAGE-PROVIDER-COMPARISON.md), [wallet control](WALLET-CONTROL-RECOVERY-PROPOSAL.md) and [external-first direction](COLLATERAL-AND-COUNTERPARTY-RESEARCH.md).

## Decision and recommendation

Selected Option 2: retain Bloom's user-controlled wallet as the foundation, with a voluntary, separately identifiable exchange account for eligible users and supported leverage features. This supplements the wallet rather than changing its ownership/recovery model. Provider selection and launch readiness remain separate decisions. Alternatives below are retained for decision history.

| Option | Product model | Benefit | Cost or limitation |
| --- | --- | --- | --- |
| 1. Wallet-based leverage only | Integrate qualified on-chain venues without a centralized exchange account | Consistent wallet-oriented experience; fewer custody/onboarding variants | Some collateral and market ambitions may remain unavailable; on-chain deposits still expose users to protocol and liquidation risk |
| 2. Optional linked exchange account | Users may activate a named exchange route alongside their Bloom wallet | Access to additional qualified collateral/markets while preserving choice | Adds identity checks, account recovery, reconciliation, regional routing and support complexity |
| 3. Exchange account as the standard leverage route | Eligible leverage users onboard with a partner by default; on-chain routes supplement it | More standardized leverage account experience where available | Stronger dependence on one partner's custody, products, access rules and commercial terms |

Options concern product defaults, not whether the interface can be polished. Option 2 can still support trading inside Bloom. It need not send users to a separate terminal for every order.

## Approved user experience for Option 2

1. The existing Bloom account retains its profile, progression, social relationships, user-controlled wallet, connected external wallets and separate paper balances.
2. An eligible user chooses to add a clearly named exchange account. Explain the custodian, applicable entity, identity verification, supported products and costs before funding. Prefer provider-hosted identity verification rather than Bloom collecting identity documents unnecessarily.
3. Link an existing eligible account or use an approved account-creation flow. Prefer a dedicated user account or genuinely segregated subaccount with independently verified access and exit. A subaccount label alone is not proof of legal or margin segregation. No pooled Bloom master account is presumed.
4. The user selects how much to transfer. Show the network, asset representation, expected receipt, fee and any conversion. No automatic sweep of Bloom wallet assets or silent collateral enrollment.
5. Show research, manual orders, AI mandates, positions and performance within Bloom, clearly labeling the execution venue and custody location. Sum portfolio value for convenience while keeping spendable balance, collateral, debt and available margin distinct.
6. On exit, reconcile pending orders and margin obligations before requesting a withdrawal. Show actual withdrawal availability; do not promise an immediate or unconditional return. Provide verified direct provider access if Bloom is unavailable.

Example: a user has $1,000 in their Bloom wallet and voluntarily transfers $200 to an exchange account. The remaining $800 is not automatically collateral there. If multiple positions share the $200 exchange balance, losses may consume that shared balance under the venue's rules. This illustrates fund location, not a universal maximum-loss or legal-liability guarantee.

## AI permissions and risk boundaries

Preserve the previously approved broad AI autonomy within an explicit mandate. Connecting an exchange does not itself authorize trading, borrowing or shared margin. The mandate must identify venues, capital, actions, strategies and allowed collateral. An AI may allocate among approved strategies within that scope; it cannot widen custody or borrowing permissions itself.

Propose separate read-only, trading, borrowing/collateral-mode and transfer permissions. Arbitrary withdrawal authority should not accompany ordinary trading access. If an approved strategy requires transfers, qualify a separately constrained transfer path to approved destinations. Do not silently remove previously approved mandate transfers, but do not assume the provider can enforce every desired restriction.

Enforce controls outside the model. Trade-only access can still lose funds through trades and liquidation. Revocation blocks future authorized activity only as supported; it does not undo executed trades or automatically cancel resting orders/close positions. Provide explicit pause, cancel-orders and close-positions actions, explaining their distinct effects. Venue failure may prevent any of them from completing immediately.

Provider documentation distinguishes read/write, trading, transfer and withdrawal capabilities. These support investigating scoped access; they do not establish a completed secure integration. [API permissions](https://bybit-exchange.github.io/docs/v5/user/apikey-info)

## Evidence and constraints

Bybit documents a broker program covering trading platforms, bots and derivatives, with KYC for new accounts. Its OAuth guide describes provider-hosted authorization and requires broker approval. This supports feasibility of an integrated connection flow, not selection of Bybit or proof that every user/product qualifies. [Broker program](https://www.bybit.com/en/help-center/article/FAQ-API-Brokers-Program) · [Authorization flow](https://www.bybit.com/en/help-center/article/How-to-Integrate-With-the-OAuth-System-as-a-Broker-on-Bybit)

Its unified account supports approved assets in cross/portfolio margin; isolated mode requires the relevant settlement asset. Shared margin therefore expands the set of balances exposed to positions and cannot be represented as isolated merely by splitting the Bloom screen into cards. [Unified account](https://www.bybit.com/en/help-center/article/Unified-Trading-Account-Asset-Page?category=3012ff2c3c3f57d670)

Regional entities, customer eligibility and product authorization require verification. Global restrictions and regional API endpoints differ; the existence of an EU API does not establish availability of the global derivatives or collateral package in Sweden or elsewhere in the EEA. On-chain interfaces also have terms and legal constraints; they are not a workaround for ineligibility. [Restrictions](https://www.bybit.com/en/help-center/article/Service-Restricted-Countries) · [Regional integration guidance](https://bybit-exchange.github.io/docs/v5/guide)

Exchange balances rely on the custodian and its recovery/withdrawal process. An exported Bloom wallet key cannot recover an exchange balance. Wallet-based venue deposits instead introduce protocol, contract and relevant governance dependencies. Neither category guarantees safety.

## Commercial and rollout implications

Model provider fees, funding/interest, transfers, permitted cashback/referrals, account-linking support and incident handling. Interface revenue does not imply profitability. Keep route selection tied to user suitability, execution and all-in cost rather than the largest rebate. Show which rewards apply; do not promise uniform rewards if provider terms prohibit them.

No mandatory exchange signup for the rest of Bloom. No paywall or community-rank requirement is proposed for declining exchange custody. Optional shared margin still requires explicit selection. Paper balances never support live margin. Qualification must preserve broad country ambitions without claiming every feature can be offered everywhere.

An optional route can be added without replacing the existing wallet foundation. Reversal becomes costly after users fund accounts and open positions: migration needs settlement, permission revocation, records and potentially withdrawals. This favors explicit separation from the outset.

Before launch, require entity/product eligibility, user-accessible recovery and exit, enforceable account scope, permission/revocation tests, venue reconciliation, fee economics and contract/liability review. Do not silently make this route a launch dependency or shrink approved coverage if qualification fails; bring that tradeoff to the owner.

The owner has approved this optional product model and its boundaries. Provider, regions, exact assets, leverage/risk parameters, detailed funding automation, pricing and implementation remain open. No contact, spending, accounts or coding occurred.

## Owner approval — 22 October 2026

Option 2 is approved with voluntary activation, clearly identified custody, user-selected funding, verified independent provider access, explicit shared-margin consent and truthful withdrawal availability. Preserve the approved AI mandate autonomy with separately scoped trading, borrowing, collateral-change and transfer permissions, controls outside the model, and distinct pause/cancel/close behavior. No arbitrary withdrawal authority accompanies ordinary trading access. The user-controlled Bloom wallet remains the foundation; an exchange-account recovery process is separate. Eligibility must be established for the relevant region, entity and product. Approval does not select Bybit or another provider, approve specific collateral or numerical settings, guarantee launch delivery, or authorize implementation or spending.
