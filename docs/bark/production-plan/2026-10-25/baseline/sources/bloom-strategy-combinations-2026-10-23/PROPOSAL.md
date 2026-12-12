# Bloom launch strategy combinations

23 October 2026. Planning proposal awaiting owner choice. The owner said “Choose Option 2 and compare strategy combinations”. Record approval of the [execution and advanced-action limits](../bloom-execution-advanced-limits-2026-10-23/PROPOSAL.md), including the tables, budget/retry rules, proposed notional inheritance and explicitly opted-in urgent-exit profile, as provisional editable pilot settings. This is not implementation or spending authority. Source documents are preserved; their pending status is superseded only by the new approval record.

## What is already approved

Seven strategy families and templates; one/several/all selected eligible strategies; AI allocation and reallocation within user authority; broad explicitly enabled DeFi categories; manual and paper counterparts; full cross-chain orchestration; external execution and financing first; and separate borrowing, leverage, collateral and recovery controls remain approved. Solana and Robinhood retain highest-depth targets, with Ethereum, Base, BNB Smart Chain, HyperEVM, Arc and Ink developing depth. Approval does not establish every product exists on every network.

The [cross-chain direction](</Users/charlesbarkman/Documents/Codex/BLOOM-build/docs/product-decisions/2026-10-21/FUNDING-CROSS-CHAIN-TRANSFERS-PROPOSAL.md>) already commits to managed unwind/transfer/reopen sequences, potentially coordinating borrowing or hedges where separately authorized. Do not reduce this to simple funding or reopen that choice. The [DeFi eligibility decision](</Users/charlesbarkman/Documents/Codex/BLOOM-build/docs/product-decisions/2026-10-21/DEFI-ACTIONS-AI-ELIGIBILITY-PROPOSAL.md>) explicitly leaves exact compositions to define: supply plus borrowing permission does not imply arbitrary leveraged loops. Later scope changes supersede its older five-network and same-chain language.

## Three options for packaging combinations

1. Fixed named workflows. Offer the intended catalogue below as individually qualified asset/venue sequences. The AI can size and time them inside the mandate, but changing the selected sequence requires another approved configuration. Predictable and easy to inspect, with more setup and slower substitution when opportunities change.
2. Bounded reusable workflows. Recommended. Approve each workflow's purpose, permitted action sequence, assets/venue eligibility rules, dependencies and failure paths. The AI can choose qualified assets, venues, timing and sizing inside those rules. Replacing a qualified spot venue with another in the approved set need not prompt; adding debt, another collateral dependency or a materially new purpose does. This preserves meaningful autonomy without treating all combinations as automatically granted.
3. User-designed composition builder at launch. Alongside the catalogue, let users construct additional workflows visually or through conversation, then explicitly review and qualify them before activation. More flexibility and significant additional validation/UI scope. This does not authorize unreviewed AI-created strategies or arbitrary contract calls.

These options govern configuration and substitution, not whether broad DeFi/cross-chain capabilities belong in Bloom. The catalogue below is a proposed concrete mapping of the approved families to actions. A new combination does not create another top-level template by itself.

## Proposed launch qualification catalogue

All rows are launch targets subject to exact route/product qualification, not proven integrations. Every sensitive action is off for an individual mandate until expressly enabled. One setup can enable multiple supported rows without per-trade approvals. The listed templates identify compatible purposes, not automatic activation when a template is selected.

| Pattern | Concrete workflow | Compatible approved template purpose | Required explicit additions |
|---|---|---|---|
| C01 Staged spot trading | Enter, add within bounds, reduce or exit; scheduled or condition-driven | Build a Position, Follow Trends, Pullbacks and Ranges, Events and Narratives, Portfolio | Asset selection/discovery and the relevant strategy rules |
| C02 Directional derivatives | Open/increase/reduce/close qualified long or short positions | Trends, Pullbacks and Ranges, Events and Narratives, Portfolio | Derivative product, direction, margin mode, notional, leverage and collateral authority |
| C03 Wallet-following spot | Observe an eligible source trade, size independently, execute and attribute subsequent exits | Follow Selected Wallets, Portfolio | Source set or qualified source-selection rules; existing copy limits |
| C04 Launch and migration trading | Enter an eligible launch, track migration, manage the attributable position and exit | Explore New Launches, Portfolio | Launch/sniping and exact curve/pool/migration support |
| C05 Accumulate and stake | Acquire an approved asset, stake or enter a qualified liquid-staking product, manage rewards, redeem or sell where supported | Build a Position, Portfolio | Staking form/provider, reward reuse, exit delay, reserve and maintenance rules |
| C06 Supply and withdraw | Allocate eligible uncommitted funds to a qualified lending/supply market; claim, reinvest or withdraw within rules | Portfolio reserve/allocation management | Supplying protocol, committed-fund treatment, withdrawal availability; no debt inferred |
| C07 Funded liquidity management | Use already owned assets, balance a pool pair, add/remove liquidity, adjust ranges and collect fees | Portfolio; Pullbacks and Ranges only with a separately enabled LP implementation | LP allocation, pair inventory, range discretion, fees and withdrawal mechanics |
| C08 Cross-chain rotation | Reduce/unwind an existing approved position, reconcile available funds, transfer and open an approved destination position | Any enabled compatible family through portfolio orchestration | Whole composition, route/asset set, intermediate state, destination eligibility and recovery |
| C09 Collateralized spot deployment | Pledge approved collateral, borrow once within bounds, buy approved spot assets, later sell and repay/release where possible | Build a Position, Trends, Pullbacks and Ranges, Events and Narratives, Portfolio | Debt, collateral, borrowing purpose, monitoring, repayment and residual-debt handling |
| C10 Cross-chain debt-funded spot deployment | Borrow against approved collateral, transfer borrowed funds, establish an approved spot position, unwind/return/repay as required | The C09 purposes plus cross-chain permission | Entire sequence, source collateral monitoring while funds are away, repayment assets and interrupted-transfer response |
| C11 Hedge existing approved exposure | Establish/rebalance/reduce a qualified derivative hedge against owned spot, staking or LP exposure; manage both sides | Portfolio and the specifically enabled underlying-position strategy | Hedge mapping, direction, gross exposure, basis/funding, collateral and coordinated exits |

“Borrow once” in C09/C10 means a non-recursive borrowing topology: purchased assets are not automatically pledged to borrow again. It does not mean one borrow transaction for the lifetime of the mandate; later adjustments remain inside its approved debt and exposure bounds. Reserve management does not mean supplied funds are instantly spendable reserve. C07 does not claim LP is equivalent to buying pullbacks; it needs its own implementation, evidence and permission within that purpose. C11 is a hedge objective, not a guarantee of neutrality or no loss.

For C08, already-approved assets may be withdrawn from supply, LP or staking only under their real exit rules and valid authority. The destination may be a qualified enabled spot, staking, supply, LP or derivatives workflow. Bridging owned funds to margin a destination derivative is distinct from borrowing money to finance that margin. Cross-chain hedging can combine C08/C11 only as an expressly qualified composition with known intermediate exposure. Local collateral cannot be treated as instantly available remote margin.

Standalone copy trading stays at its approved scope. C03 does not expand it to blindly reproduce another wallet's borrowing, derivatives, LP position or entire transaction bundle. A paid AI manager may independently propose an already-permitted C02/C09/C11 decision using wallet intelligence, but must qualify that decision on its own mandate and label it as AI management rather than a faithful copied trade.

## Combinations not silently included

Under recommended Option 2, recursive borrowing loops, debt-funded LP/staking, borrowed funds used as derivative margin, restaking, flash-loan strategies and dedicated arbitrage/funding-harvest strategies are not automatically included in the proposed catalogue. These are not blanket product bans or reversals of the approved action categories. They need a named composition, purpose, cost/liability model and explicit eligibility decision before being offered. Choosing Option 2 would accept this initial catalogue boundary. If the owner wants one of these specifically at launch, expose that scope addition rather than concealing it as implementation detail.

The AI can adjust qualified parameters within approved ranges and select among admitted implementations; it cannot invent and deploy a materially new strategy or chain arbitrary loops merely because every individual action type is permitted. A custom builder is additional launch scope under Option 3, not necessary for editable existing mandates.

## Whole workflow checks

For each candidate decision, evaluate the entire workflow and every reachable partial state: current balances, reserved costs, debt and collateral, gross underlying exposure, locked/in-transit money, permitted recipients, active approvals, and available exit/maintenance funds. The approved per-action ceilings and aggregate caps bind across steps. Parent and stricter child limits both apply. Do not count a hedge as erasing gross leverage, assume borrowed proceeds increase net equity, or reuse the same funds in simultaneous strategies.

Define successful completion, expected waiting states, costed recovery actions and the conditions that stop new exposure. A source borrow followed by a failed bridge leaves debt and interest even though no investment was made. A completed bridge followed by a failed destination purchase leaves actual destination funds, not a failed source transaction to retry. A hedge leg can fill while the other leg fails. Each case needs an explicit partial-state response within authority; refunds, rollback and timely unwinds cannot be guaranteed.

Maintenance and resumption follow existing approval: pausing new exposure is distinct from cancellation, revocation or closure; no revoked signer may continue under a rescue label. Subscription expiry and the 30-day new-entry default do not authorize forced sales or promise indefinite maintenance. A workflow with no qualified, funded continuation/unwind plan cannot be called ready.

## Research basis and qualification state

Public sources explain why these combinations differ: [Aave borrowing](https://aave.com/help/borrowing/borrow-tokens) describes dynamically changing borrowing costs and collateral monitoring; [Uniswap concentrated liquidity](https://developers.uniswap.org/docs/get-started/concepts/liquidity-providers/concentrated-liquidity) explains that positions outside their chosen range no longer earn fees; [Hyperliquid funding](https://hyperliquid.gitbook.io/hyperliquid-docs/trading/funding) describes variable payments between opposite contract sides; [Ethereum staking withdrawals](https://ethereum.org/staking/withdrawals/) describes staking withdrawal processes. Those references support accounting and failure-state requirements, not provider selection, profitability or eight-network availability.

Each pattern needs a versioned action graph, product/network eligibility, identity/permission validation, live execution qualification, realistic paper counterpart, strategy evaluation and expiry maintenance. All 11 patterns and 88 pattern/network cells in the accompanying register are unqualified; cells require applicability assessment rather than a claim that all advanced products are required on all eight networks. Unsupported network products remain explicit. Any shortfall against the approved actual launch scope is a delivery decision for the owner, not a silent removal.

Strategy-to-action mapping is distinct from performance evidence: a complete workflow can still lose money, and positive paper results do not establish live success. No new paid experiments or provider tests are run here. Preserve the deferred broad model experiment and the separately approved execution qualification planning baseline.

## Recommended next step

Choose Option 2 and the C01–C11 catalogue as the launch qualification target, including its explicit boundaries and substitution rules. After that, move to performance valuation and attribution: how debt, LP/staking positions, cross-chain cash flows, shared positions and illiquid assets contribute to the already-approved reporting and rankings. This advances the readiness review without reopening the seven templates, net-cash league metric or numerical limits.

This proposal and approval record are locally saved with checksums. No implementation, spending, account creation, signing, external contact or other-chat messaging occurred; AstraSol remains separate and unchanged.
