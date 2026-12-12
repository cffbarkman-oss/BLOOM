# Bloom execution costs and permission compatibility

23 October 2026. Planning only. Public documentation and arithmetic scenarios; no live quote benchmark, signatures, trades, paid calls, accounts, provider contacts or implementation.

## Approval and preserved commercial direction

Owner: “I completely agree with you and I approve. Now compare execution costs and permission compatibility”. Record approval of the preceding qualification shortlist and approach, not exclusive procurement, private provider terms, final live fees or implementation. Preserve the [provider comparison](../bloom-execution-provider-comparison-2026-10-23/REVIEW.md), approved protected-first fallback, separate user ownership and delegated permissions, broad AI mandates and external execution/financing first.

The existing [fee model](</Users/charlesbarkman/Documents/Codex/BLOOM-build/docs/product-decisions/2026-10-21/FEE-REWARDS-AND-GROWTH-MODEL.md>) uses 0.60% service per executed spot side, with 0.40%/0.80% sensitivities, cashback bands of 5–25% of service fees, and a 15% direct referral on the remainder after cashback and mandatory provider deductions. These remain modeling inputs, not universal live rates. Rank mapping and exact commercial settings are not finalized here. Paper trading earns no refund of a nonexistent real fee.

Later launchpad planning provisionally approved phase-specific 0.68% curve and 0.80% native-pool gross candidates, subject to actual provider/template economics. Do not replace those with an older universal LP allocation or apply them to external venues. Do not charge a terminal and launchpad Bloom service fee twice for one execution. Neither stablecoin funding nor leverage automatically inherits the memecoin spot service rate.

## Main conclusion

Jupiter's managed integrator arrangement is compatible with the central fee-model arithmetic, while custom construction may retain more revenue but costs more to operate and can produce a different quote. Uniswap is a strong EVM cost comparator; 0x needs a negotiated fee/surplus assessment. Relay and LI.FI remain useful cross-chain candidates, with exact route permissions and recovery unresolved. No candidate has passed Bloom's complete permission or economics acceptance.

The correct selection rule remains net execution quality inside user permission, not maximum Bloom fee retention. Do not weaken protection, increase slippage or choose an inferior route merely to preserve margin.

## Provider fee mechanics

| Path | Public evidence | Consequence for Bloom |
|---|---|---|
| Jupiter managed integrator | 50–255 bps integrator range; Jupiter receives 20% of that fee and adds no separate platform fee while the arrangement is active | 60 bps fits; 40 bps does not fit this published arrangement. A lower sensitivity needs another eligible path or negotiated terms, not a silent increase |
| Jupiter custom build | No Jupiter swap fee; integrator fee supported | Costs of submission, simulation, tips, RPC and maintenance remain; different liquidity can outweigh fee savings |
| 0x Standard | Published 0.15% transaction fee and positive-surplus collection | Confirm effective charged amounts and who bears them; do not assume provider fees are included in Bloom's service budget |
| Uniswap API | FAQ says API access is free and Labs does not take positive slippage; integrator fees are supported | Pool, gas, execution and other costs remain. Verify quote fee basis rather than treating API access as a free swap |
| Relay | Published platform charges by category plus execution costs; commercial revenue sharing has conditions | Separate bridge, stable, major and minor classifications; do not apply one universal percentage or assume cashback can be funded from Relay revenue share |
| LI.FI | Integrator fee and additional recipient distributions supported | Additional distributions can increase total charged fees; they are not automatically a split of Bloom's existing budget |
| Across | Quote incorporates LP/relayer economics | Compare actual net output and separately paid origin costs; do not subtract embedded fees twice |

Sources: [Jupiter managed](https://developers.jup.ag/docs/swap/order-and-execute), [Jupiter build](https://developers.jup.ag/docs/swap/build), [0x pricing](https://0x.org/pricing), [Uniswap FAQ](https://developers.uniswap.org/docs/trading/swapping-api/faqs), [Relay fees](https://docs.relay.link/references/api/api_core_concepts/fees), [LI.FI fees](https://docs.li.fi/introduction/integrating-lifi/monetizing-integration), [Across fees](https://docs.across.to/introduction/fees).

Clarification to the preceding review: Jupiter's standalone new-token 0.50% rate must not simply be stacked on top of Bloom's 0.60% candidate when the integrator mechanism replaces that platform charge. Missing fee-mint account configuration can cause the integrator fee not to apply; test the actual response and settlement, not configuration intent. Extra gasless recoup can still affect total cost. Provider referral terminology is distinct from Bloom's user-referral reward.

## Comparable fee slices

The table isolates modeled service/provider charges for one $1,000 memecoin spot fill, with 25% service cashback and a 15% direct referral. It is not an all-in quote or profitability result. All fees use a common dollar notional for arithmetic; actual input/output token bases and integer rounding must be normalized separately.

| Scenario | User fee slice after cashback | Bloom retained before operations |
|---|---:|---:|
| Jupiter managed, 20% provider share inside the $6 service budget | $4.50 | $2.805 |
| Custom build, no provider share inside that budget | $4.50 | $3.825 |
| 0x illustrative $1.50 provider cost absorbed inside that budget | $4.50 | $2.550 |
| 0x illustrative $1.50 provider cost charged separately | $6.00 | $3.825 |
| Relay minor-swap illustration: $1.50 platform plus $0.02 fixed component charged separately | $6.02 | $3.825 |

The 0x and Relay rows are alternative cost-incidence assumptions, not approved charging policies or contracted quotes. The custom-build row is also a fee mechanism comparison, not evidence of equivalent execution. Excluded: pool fees, spread/impact, gas/tips, taxes on transfers, rent/account creation, signing, fixed plans, recovery and retained surplus. Do not interpret the absence of a numeric LI.FI/Across/Uniswap row as zero cost.

Managed example allocation: $6 gross = $1.50 cashback + $1.20 provider + $0.495 referrer + $2.805 Bloom. Cashback is owed to the trader even though it may settle later. Do not calculate the provider's 20% after subtracting cashback, and do not pay the referrer on funds already owed to the trader/provider.

At $10, $100 and $10,000 the same managed scenario leaves Bloom $0.02805, $0.2805 and $28.05 before operating costs. At 5% cashback, the $1,000 user's service slice becomes $5.70 and Bloom retains $3.825. These are different rank assumptions, not different account authority.

COST-SCENARIOS.json contains 40 cases. SENSITIVITIES.json checks 60 fee-allocation combinations, separately flagging the managed 50-bps floor. All conserve the modeled fee; none demonstrates real contribution margin.

## Small trades and cross-chain recovery

Relay's published fixed $0.02 component alone equals 0.20% of $10, 0.02% of $100 and 0.002% of $1,000. Other charges remain. A hypothetical $0.50 gas/recovery expense is 5% of $10 but 0.05% of $1,000; this is an illustration of fixed-cost sensitivity, not a measured gas price. [Relay cost components](https://docs.relay.link/references/api/api_core_concepts/fees).

Model first use separately from an already-prepared wallet: approvals, account creation and permits may add steps and cost. Count partially completed routes and failed on-chain attempts; do not charge a completed-trade service fee merely because an intent was accepted. Apply the approved recovery/refund policy to actual earned and unused components. Reserve retry/recovery budgets without silently raising them; a refund or return conversion may cost money and is not a successful purchase.

Prefunded destination balances can remove a bridge from the immediate purchase path, but earlier funding/rebalancing cost remains attributable. Do not advertise that as faster bridging, require a new mandatory wallet balance or introduce Bloom-funded advances without a separate decision.

## Signing economics

Privy's FAQ lists $0.01 per signature above 50,000 monthly signatures alongside a $2,000 PAYG base and applicable user charges. Turnkey lists $0.05 per signature on Pro with a $99 monthly minimum, and separately priced transaction management. These are public terms, not negotiated Bloom quotes. Confirm allowance, minimum/base interactions, billable failures, retries and message signatures before budgeting. [Privy pricing](https://www.privy.io/pricing), [Turnkey pricing](https://www.turnkey.com/pricing).

At an assumed two billable $0.05 signatures, signing alone costs $0.10: more than the $0.02805 retained from a modeled $10 managed fill. The break-even notional for that cost alone is approximately $35.65, before other expenses. This does not establish a minimum trade or a user surcharge. It supports volume-price negotiation, avoiding unnecessary signatures and measuring actual events per completed action. Do not compare a marginal overage price with another provider's total plan as if they were equivalent.

Identical account/route/market economics across devices remain the modeling direction. Device-specific network conditions and feature layouts do not authorize hidden mobile fee markups. No new app-store or regional legal conclusion is drawn here.

## Permission compatibility by route

All statuses below mean documented building blocks with untested Bloom integration, not production approval.

| Route | Useful controls | Required qualification |
|---|---|---|
| Jupiter managed | Ready-to-sign order; configurable recipient/slippage; managed landing | Decode every instruction and resolved account, bound all fees and verify actual net minimum output. Inspect the resulting transaction; reject an incompatible quote rather than modifying a managed transaction |
| Jupiter build | Custom transaction, route filters, slippage, recipients and expiry controls | Simulation, priority-fee caps, transaction version support, program/account validation and protected submission are Bloom integration obligations |
| 0x | Explicit recipient, slippage and fee fields; AllowanceHolder/Permit2 mechanisms | Approval spender and execution destination differ. Never approve Settler as token spender. Validate trusted deployment, token, amount, recipient, expiry and typed-message domain rather than trusting API calldata blindly |
| Uniswap | Permit2/route controls and transaction generation | Validate net-after-fee limits, router/version and command contents. Its FASTEST preference concerns quote-return speed, not proven faster execution |
| Relay | Supported protocol quotes can bind destination terms to an order identifier | Documented local verification applies to protocol.v2 quotes, not deposit-address flows. Check each exact mode; a source transfer alone does not enforce destination terms |
| LI.FI | Execution hooks, allowance handling and route/status tracking | Apply mandate validation at every step and rate update. Never return unconditional approval to a changed-rate hook. Background execution is not a signing grant |
| Across | Quote defines cross-chain input/output and execution requirements | Qualify payload, recipient/refund, deadline, permitted assets and actual settlement path. No complete scoped-signing compatibility established here |

Sources: [Jupiter build](https://developers.jup.ag/docs/swap/build), [0x contracts](https://docs.0x.org/docs/core-concepts/contracts), [Uniswap quote semantics](https://developers.uniswap.org/docs/api-reference/aggregator_quote), [Relay input validation](https://docs.relay.link/references/api/api_core_concepts/input-validation), [LI.FI execution hooks](https://docs.li.fi/sdk/execute-routes).

Uniswap documents cases where its returned quote does not yet incorporate the integrator fee adjustment. Normalize exact-input output and exact-output required input before comparing routes and approving user limits. A correct slippage field cannot rescue an incorrectly normalized net quote. A route must satisfy both quoted transaction bounds and the user's standing limit; a fresh quote must not reset a strict limit price.

## Enforcement layers and acceptance cases

Privy documents user-owned wallets with additional policy-limited offline signers and distinguishes enclave policies from external simulation checks. Turnkey documents delegated users and ABI/IDL-aware signing rules. These support feasibility, not proof that every nested router operation or portfolio-wide rule is enforced in hardware. [Privy offline signing](https://docs.privy.io/controls/authorization-keys/owners/configuration/user/offline), [Privy enforcement](https://docs.privy.io/security/wallet-infrastructure/policy-and-controls), [Turnkey delegation](https://docs.turnkey.com/features/policies/delegated-access/agentic-wallets), [Turnkey interfaces](https://docs.turnkey.com/features/policies/smart-contract-interfaces).

Map each rule to its actual layer: user-owned authority and recovery; signer constraints; transaction/contract minimums and recipients; Bloom's aggregate budget/reservation ledger; venue margin/order state. Contract/program allowlisting alone does not validate nested recipients, permit payloads, upgradeable code, token fees or total exposure. Missing rules must not be disguised by the phrase “policy engine.”

The user can still authorize broad capital reallocation among one/several/all approved strategies without per-trade prompts. Separate borrowing, leverage, cross-chain and withdrawal rules remain. Check grants again before submission, reconcile in-flight actions, and prevent concurrent manual/copy/AI spending of the same allocation. Revoking signing does not cancel every already-signed permit or venue order; show what remains live and handle each supported cancellation separately.

PERMISSION-CASES.json defines cases for wrong recipient/chain, hidden approvals, modified transaction minimums, cumulative budget races, expired grants, malicious nested calls, signed permits after revocation, cross-chain partial completion, protection downgrades and fee changes. All are not run. Tests must cover free and paid accounts, web/mobile and supported external-wallet delegation separately. Leverage needs its own venue-specific reduce-only, withdrawal and collateral tests; a spot router passing is not evidence that leverage permissions pass.

## Genuine unresolved choice: positive price improvement

The reviewed decision records and original conversation contain the general trader-first direction and compensation-neutral routing rule, but no explicit policy for provider-retained positive execution surplus. This is a new consequential commercial choice, not a re-vote on existing fees. Uniswap says price improvement benefits the swapper; 0x documents surplus control for selected custom plans and provider collection otherwise. [Uniswap FAQ](https://developers.uniswap.org/docs/trading/swapping-api/faqs), [0x surplus terms](https://docs.0x.org/evm/0x-swap-api/guides/monetize-your-app-using-swap).

1. Require every eligible provider route to return identifiable positive slippage to the trader. Clearest entitlement, but may exclude routes with a stronger guaranteed net quote.
2. Recommended: Bloom takes no additional cut of execution price improvement; pass through any improvement Bloom controls. Prefer providers that pass it through. Permit a route with disclosed provider retention only when qualified evidence supports the better net outcome within the user's execution preferences and protections. Do not describe solver spread or a fixed-output quote as money automatically owed to the trader. Do not promise an unknowable counterfactual fill or count unreceived improvement as cashback.
3. Introduce a separately disclosed Bloom share of positive improvement. Potential additional revenue, but adds an incentive and charging policy not present in the approved service-fee model; needs explicit approval and economics review.

Option 2 is a recommendation awaiting owner choice. Provider quotes must be normalized for known fees; uncertain surplus behavior remains a qualification limitation, not an assumed zero cost. No route wins just because it pays Bloom more.

## Next concrete planning deliverable

Prepare the provider qualification test plan and budget, using representative sizes, fresh launches, eight network targets, exact asset identities, permitted fallback, recovery and signer combinations. Separate no-spend public evidence, account-dependent quotes, simulation/testnet work and funded production measurements. No live rate, fee pass-through policy, provider contract or production acceptance follows from the arithmetic here. This work is separate from the deferred broad model experiment and changes no AstraSol resources.
