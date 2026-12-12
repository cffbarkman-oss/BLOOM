# Protected liquidity lock configuration comparison

23 October 2026. The owner selected Option 2: accept a disclosed, bounded native lock where required, with permanent protection against private withdrawal. Exact percentages and schedules remain proposed. This comparison concerns same-chain replacement of the core pool after initial graduation, not trader wallet restrictions or creator-token vesting.

## Recommended candidate

**Candidate A: 11% native timed lock for 25 hours, 89% initially native-unlocked but controller-protected.** Once the lock expires, the controller may use the entire eligible position for a qualified protected migration. Expiry does not execute a migration or transfer funds to an administrator. Required notice, governance and transaction checks still apply.

The 25-hour duration is a proposed operational choice, not a provider-mandated minimum or empirically optimal safety period. It avoids an exact 24-hour boundary and limits the time when part of the core cannot be relocated. No evidence currently justifies immobilizing more liquidity or extending the standard lock to 48 hours purely for safety. All candidates need actual provider configuration and deployed-version validation.

## Concrete candidates

| Candidate | Native timed lock | Initially eligible for protected migration | Whole position eligible | Assessment |
|---|---|---|---|---|
| A recommended | 11%, released together after 90,000 seconds / 25 hours | Approximately 89% of LP liquidity | At 25 hours, after required state refresh/transaction checks | Smallest whole-percentage timed-lock share clearing the inspected integer threshold; short additional immobilization |
| B longer period | 11%, released together after 172,800 seconds / 48 hours | Approximately 89% | At 48 hours | Same fraction trapped for 23 extra hours; operational stability preference, no demonstrated security advantage |
| C full initial lock | 100%, released together after 172,800 seconds / 48 hours | 0% | At 48 hours | Strong initial immobility but no principal relocation during the window; weak emergency flexibility |

Percentages describe protocol liquidity units, not a guaranteed percentage of a fixed dollar balance. Pool composition and value change with trades; integer allocation can leave dust. No partial movement is automatically authorized merely because that fraction is technically unlocked. Splitting the core between markets can hurt depth and requires its own justified, bounded migration plan.

## Why 10 percent is not the proposed field value

Meteora documents at least 10% locked at day one. Its pinned DBC source computes the check using `u128::MAX`, floors the percentage allocation and then floors conversion back to basis points. In the inspected single-bucket, finite-lock path:

- 10% yields **999 basis points**, below the required 1,000.
- 11% yields **1,099 basis points**, above the threshold.
- 100% yields **10,000 basis points**.

A full cliff release exactly at 86,400 seconds leaves zero locked when the day-one check runs. It therefore fails this isolated requirement even at 11%. A later cliff is needed. These results reproduce source arithmetic with integers; they do not prove that the complete configuration, CPI dependency version or deployed program accepts the proposed template. A different supported release may fix the rounding; that must be verified before reducing the share.

Sources: [documented constraint](https://docs.meteora.ag/core-products/dbc/launch-configurations), [DBC lock percentage calculation and schedule, lines 721–805](https://github.com/MeteoraAg/dynamic-bonding-curve/blob/91e696eef6a3764157220f6c104f079b7830fc04/programs/dynamic-bonding-curve/src/state/config.rs#L721), [configuration lock check](https://github.com/MeteoraAg/dynamic-bonding-curve/blob/91e696eef6a3764157220f6c104f079b7830fc04/programs/dynamic-bonding-curve/src/instructions/partner/create_config/process_create_config.rs#L821). The source was retrieved again and matched the previous inspection. [Arithmetic results](LIQUIDITY-LOCK-CONFIGURATIONS.json).

## Candidate A provider field mapping

| DBC field | Proposed value |
|---|---|
| `partner_liquidity_percentage` | 89 |
| `partner_permanent_locked_liquidity_percentage` | 0 |
| `creator_liquidity_percentage` | 0 |
| `creator_permanent_locked_liquidity_percentage` | 0 |
| `partner_liquidity_vesting_info.vesting_percentage` | 11 |
| `partner_liquidity_vesting_info.cliff_duration_from_migration_time` | 90000 |
| `partner_liquidity_vesting_info.bps_per_period` | 0 |
| `partner_liquidity_vesting_info.number_of_periods` | 0 |
| `partner_liquidity_vesting_info.frequency` | 0 |
| `creator_liquidity_vesting_info` | Entirely zero |

Candidate B changes only cliff duration to 172800. Candidate C changes partner native-unlocked share to 0, partner vesting share to 100 and cliff duration to 172800. All sum to 100%. With no periodic releases, the source assigns the vested amount to the cliff. The source schedules relative to the current timestamp used by the pool-migration instruction; publish the actual recorded on-chain unlock time, not a browser estimate from token creation or curve completion. [Schedule conversion](https://github.com/MeteoraAg/dynamic-bonding-curve/blob/91e696eef6a3764157220f6c104f079b7830fc04/programs/dynamic-bonding-curve/src/state/config.rs#L757).

All resulting position ownership must land with the protected controller. The provider's “partner” label does not mean a freely controlled Bloom treasury wallet. Verify initialization/migration ownership, fee claimer coupling, every delegate and NFT approval. Creator fee entitlements remain in the separate reward ledger; zero creator LP ownership does not cancel those rewards. Creator-token vesting is a separate allocation variant and must not be overwritten by these LP settings.

## Emergency and operating behavior

Before the cliff, the native lock cannot be bypassed by Bloom. The initially native-unlocked portion can be moved only if the controller's protection and destination rules permit it. Stopping Bloom routing does not stop independent venue trades or neutralize a provider exploit. After the cliff, all technically available liquidity remains controller-protected. Migration may still fail because of provider conditions, transaction limits, unavailable destinations or a protocol incident.

A controller must prohibit private principal redemption, arbitrary external calls/approvals, position transfers that escape protection, unauthorized permanent locking and retroactive lock extensions. Fee-claim authority is separate from principal movement. Every permitted same-chain replacement must preserve asset identity and entitlements, enforce amount/cost/price bounds, and leave funds protected on failure. Prefer atomic replacement where technically possible. The standard launch should not wait for an individual human approval; the reviewed template automates creation and protection.

Timed-locked DAMM liquidity continues participating in trading and fee accrual. Therefore a longer lock does not inherently remove that liquidity from trading or require higher trader fees. It changes relocation rights. [DAMM position behavior](https://docs.meteora.ag/core-products/damm-v2/nft-positions).

## Cost comparison

A and B use the same proposed allocation structure with a different timestamp; no additional percentage charge solely for the longer cliff was identified in the reviewed rules. Exact account rent, transaction compute, payer funding and provider behavior remain unmeasured. C may have a different account/control flow because its native-unlocked bucket is zero; do not assume identical gas or rent without measurement. Actual migration costs occur only if migration is executed; expiry alone is not an automatic paid migration.

The proposed controller and independent security review are needed under every candidate. This comparison does not change the provisional trading fee, creator reward or ecosystem allocation. No numerical dollar cost estimate is justified until the exact provider/version and transaction path are bound.

## Application across all eight networks

| Required route | Proposed lock policy |
|---|---|
| Solana DBC to DAMM v2 | Candidate A for qualification; B/C remain owner alternatives |
| Solana direct DAMM v2 | No added native timed lock where not required; protected ownership from creation, still subject to provider qualification |
| Robinhood, Ethereum, Base, BNB Smart Chain, Arc and Ink external curve/direct v4 | No blanket timed lock; protected controller from creation, prove exact deployed dependencies and migration path |
| HyperEVM HyperSwap curve/direct routes | No use of permanent Burn & Delegate for migratable core; qualify protected holder and resolve implementation/version gaps |
| HyperEVM v4 comparison alternative | Same no-blanket-lock direction; remains an unselected alternative |
| Raydium LaunchLab and Pools.trade comparison alternatives | No validated finite-lock substitution established; this approval does not remove their documented migration conflict |

Zero added native lock does not mean instant administrator access: controller/governance conditions remain. Existing third-party restrictions or unavoidable protocol minimum liquidity must be disclosed and reconciled with the core-migration promise.

## Next decision

Select A, B or C as a provisional qualification target. The recommended next substantive product choice is launch quote and funding assets per network, which determines exact units, issuer exposure and whether the economic presets can be implemented. Detailed controller design and validation can be grouped into the implementation-readiness package. All eight networks and both launch paths remain required. Implementation and spending are not authorized.
