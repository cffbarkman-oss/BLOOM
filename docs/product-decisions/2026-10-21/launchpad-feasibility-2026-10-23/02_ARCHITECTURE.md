# Proposed architecture and authority boundaries

23 October 2026. Engineering recommendation, not an approved stack, contract specification or implementation. Preserve the [approved product ledger](../LAUNCHPAD-READINESS-REVIEW-2026-10-23.md).

## Three implementation approaches

| Approach | Benefits | Material limitation |
| --- | --- | --- |
| Existing launchpad integration only | Least financial-contract work; established market infrastructure | Its fees, supply, authorities, graduation, LP rights and networks may not satisfy Bloom; cannot silently change the product to fit it |
| **Hybrid — recommended** | Reuse infrastructure/AMMs/transports; Bloom owns the coherent workflow, explicit ledgers and narrow financial adapters | Still substantial contract, audit, recovery and integration work; no claim that vendor audits cover Bloom |
| Mostly custom financial stack | Maximum control over exact mechanics | Largest security and maintenance burden; building a bridge or general AMM is unnecessary for current scope |

Use equivalent economic guarantees across EVM and Solana, not a promise of byte-identical code. Pin source version, compiler/toolchain, deployment identity, license and audit scope for every reused component. Public source is not automatic permission to copy its code, branding, data or proprietary interface assets.

## Proposed components

| Component | Responsibility | Boundary |
| --- | --- | --- |
| Web/mobile creator studio | Quick launch, visual studio, previews, disclosures, estimated costs and explicit approval | AI may prepare fields/explanations; the reviewed template and user authorization determine execution |
| Launch coordinator | Versioned launch intent, dependency graph, per-chain progress, retry-safe jobs | Cannot mint, withdraw or change destinations merely by editing a database record |
| Template registry | Exact supply, quote, curve, authority and graduation envelope | Immutable launch-specific configuration; new template versions affect new launches unless a separately authorized migration applies |
| Token-family registry | Canonical asset identity, chain deployments, representations and backing | Never merge tokens because their symbols or addresses look alike |
| EVM contract family / Solana programs | Supply constraints, curve escrow, authorized trading, fees, vesting and graduation | Minimal roles; exact equivalence proved with shared accounting fixtures |
| Liquidity controller | Hold core position; collect separately assigned fees; execute restricted migration | No arbitrary payout to creator/operator, no scheduled personal unlock, no boost sweep |
| Funding / transport adapters | Exact supported routes and destination calls | Distinguish established funding assets from new-token transport; no inferred blanket approval |
| Durable operational ledger | Finalized events, liabilities, fee splits, holder weights, recovery claims | An event-derived accounting record, not an invented token balance or a bank substitute |
| Claims and reward services | Quote-denominated entitlements, verified claims, optional conversions, charity/broker receipts | No redistribution of other ledgers; stock entitlement is not stock ownership before confirmed delivery |
| Shared Bloom interfaces | Accounts, permissions, B/project communities, notifications, evidence labels and intelligence | Launchpad uses the agreed interface; no private AstraSol inspection or duplicate AstraSol-owned intelligence system |

Suggested implementation languages later: shared typed interfaces for web/backend; Solidity for EVM financial adapters; Rust/Anchor where a Solana program is necessary; transactional database plus durable work queue for coordination. These are proposed engineering choices, subject to repository/stack reconciliation. No packages were installed.

## Supply model

Recommend qualifying a **canonical fixed-supply origin plus backed remote representations** first, because fixed-supply native launch protocols may revoke mint authority. Compare direct burn/mint as the alternative. Neither is selected yet. The primary market and original mint location should be explicit; changing the primary venue does not automatically change the asset's canonical identity.

For a lock-and-represent design, define economic supply as original supply minus backing escrow plus outstanding representations plus uniquely tracked in-flight claims, with permanent burns accounted for consistently. The specific implementation must ensure each unit is represented exactly once through every transition. This is an accounting requirement, not a deployable formula independent of protocol semantics.

Mint/burn representations require tightly scoped bridge mint authority; “no mint authority anywhere” would be false. Distinguish that from discretionary creator inflation. Peer changes, verifier changes and upgrades can alter the supply trust model even if the token has no creator mint button.

Define shared precision and dust treatment before contracts: at 1b tokens, 6 shared decimals means 10^15 shared units; 9 local decimals means 10^18 local units, both below a 64-bit unsigned maximum. This checks scale only, not all arithmetic intermediates. Transfers below shared precision must retain/refund documented dust rather than silently destroy value. S06 describes OFT patterns and precision constraints.

## One primary market and remote execution

1. User chooses launch networks and a qualified primary market. Publish the exact token family and available receipt options.
2. A remote buyer receives a quote separating funding conversion, transfer, primary trade, destination-token delivery and costs. Revalidate before signing.
3. Funds settle under the actual route's rules. Execute the primary trade only within the authorized deadline/minimum receipt. If the final trade is unavailable, identify the asset and chain actually held and provide the eligible recovery/claim path.
4. Remote token receipt uses the token-family transport, not a second unbacked issuance. A sell reverses the required token path, executes against actual liquidity, and returns qualified proceeds.
5. Optional local pools use additional disclosed capital. No synthetic local depth or promise that all remote requests fill instantly at the primary price.

Cross-chain stages are not one atomic transaction. A restarted worker must reconcile receipts before resubmitting. A timeout means unknown/pending until evidence establishes otherwise, never automatic permission to refund and also complete the original transfer.

## State and recovery contract

| State family | Required user-visible result |
| --- | --- |
| Draft / invalid / approved | Show correctable validation and exact authorized intent; no funds assumed moved |
| Deploying / partially deployed | List completed and incomplete networks, actual costs and controls; retry only missing work |
| Curve active / direct pool active | Sell/buy against real available state; warnings remain visible; no creator-presence requirement |
| Graduation eligible / migrating / migrated | Confirm trigger, net amounts, price/depth, position custody and completion receipts; no duplicated pool |
| Transfer pending / execution failed | Show current chain/asset/controller, next eligible action and responsibility; no guaranteed reversal |
| Recoverable claim / completed recovery | Verify claimant, amount, consumed intent and actual delivery; preserve earned fees/rewards |
| Temporarily unavailable / terminal technical failure | Disable only affected unsafe actions; retain monitoring and accessible claims; publish limits without using inactivity to unlock principal |

The underlying protocol may allow cancellation at one stage and only completion at another. S18 is one concrete example. Recovery adapters must expose actual capabilities instead of a universal “cancel and refund” button.

## Proposed control design to review with the owner

- Separate deploy-new-template, configure-new-route, pause-affected-action, migrate-core-position and distribute-funded-reward permissions.
- A liquidity migration transfers principal only to a qualified replacement position under constraints checked on-chain; no arbitrary destination, borrowing, support-fund transfer or operator cash-out. Slippage, fee ceilings and full position accounting must be explicit.
- Prefer independently controlled multi-party administration and advance notice for material non-emergency changes. Exact signers, quorum, delay, emergency scope and upgradeability are owner decisions after a concrete authority map; do not invent them here.
- Emergency pause can reduce exposure but must not grant a new withdrawal power. Publish how exits work if a provider or Bloom disappears, including cases where a chain/bridge outage prevents immediate recovery.
- An AI mandate can authorize trader actions within its scope, not governance changes or taking other users' liquidity. Optional creation AI does not sign on its own.

There is a real trade-off between permanent immutability and repair/migration. A wrapper cannot restore withdrawal rights to an underlying irreversibly locked position. Reject incompatible venue configurations before promising both protection and migration.

## Financial separation and holder indexing

Keep independent accounts for core quote/base reserves, trade fees, LP entitlements, cashback, referrals, creator rewards, holder liabilities, charities, support funds, temporary boost positions and pending recovery. Reconcile every movement in asset units first; USD estimates are views, not settlement balances.

Time-weighted holder rewards require finalized balance intervals across every qualified representation, consistent clock boundaries, reorg handling and no escrow double counting. Preserve sold-holder claims; do not pay the bridge vault as a holder. Publish reproducible accrual inputs/roots and proof-of-control claims. Exact claim-contract challenge/correction design remains required; a database-admin edit alone cannot establish entitlement.

Boosting uses funded support money or authorized removable assets. Its temporary positions remain distinct from permanently protected launch core. Creator reward routing never changes those rights.
