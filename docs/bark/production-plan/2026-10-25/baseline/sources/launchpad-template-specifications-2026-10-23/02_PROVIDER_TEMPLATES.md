# Candidate provider template mappings

All candidates inherit the [common specification](01_COMMON_SPECIFICATION.md). Their identifiers are qualification references, not deployed products. Source references establish documented interfaces; exact deployed versions, bytecode and configurations remain unverified. The shortlist is approved for investigation, not vendor appointment.

## S1 Meteora curve graduating to DAMM v2

**Host:** Solana. **Path:** curve to pool. **Role:** first Solana candidate. **Reference asset model:** fixed-supply original SPL token without transfer tax; bridge uses locked canonical backing. Optional metadata editing must not confer mint/freeze powers.

| Provider field or group | Candidate requirement |
|---|---|
| `quote_mint`, token programs/decimals | Verified exact quote asset; preference for qualified native USDC. SOL alternative needs separately approved fixed native-unit settings |
| `token_supply` / pre/post supply | Both equal the selected economic maximum for the standard constant-supply candidate; no temporary inflated mint to satisfy a buffer |
| `sqrt_start_price`, curve segments | Encode the analytical target in actual integer math; explicitly bounded final capacity and graduation price |
| Migration quote/base thresholds | Derive required gross amounts from net pool targets and actual charges; do not enter rounded illustrative quantities |
| `collect_fee_mode`, base/dynamic fee configuration | Quote-token collection; proposed fixed 0.68% curve fee; no dynamic surcharge in the reference candidate |
| `creator_trading_fee_percentage`, `fee_claimer` | Resolve native allocation precision and claim rights; exact creator share, support, cashback/referrals must reconcile to earned entitlements |
| `migration_option`, `migration_fee_option` | DAMM v2; custom fee path when required; 0.12% gross pool fee is an initial comparison input |
| `migration_fee_percentage`, creator migration share | Zero optional Bloom/creator graduation markup in the reference candidate; mandatory provider charge remains separately modeled |
| `pool_creation_fee` | Zero optional Bloom profit markup; account funding and actual network/provider costs still quoted |
| `leftover_receiver`, surplus claims | Constrained authorized destinations and disclosed accounting; no hidden creator allocation or general administrative sweep |
| Partner/creator LP distribution, vesting, permanent lock fields | Resolve to a protected holder compatible with the native locking requirement and approved migration capability |
| Migrated fee collection/compounding fields | Distinguish protocol share, LP income and reinvestment; exact choice pending cost/rights review |

Documentation says new DBC pools migrate to DAMM v2 and offers custom migrated fees in the 0.1%–10% range. Token decimals are constrained; fixed supply has buffer requirements and native LP locking constraints. [Configuration reference](https://docs.meteora.ag/core-products/dbc/launch-configurations).

**First blocker:** reproduce the previously inspected buffer clamp using a finite curve endpoint and actual rounding; demonstrate that one billion pre/post supply is valid without unearned leftover claims. Source-level reference: [buffer function](https://github.com/MeteoraAg/dynamic-bonding-curve/blob/91e696eef6a3764157220f6c104f079b7830fc04/programs/dynamic-bonding-curve/src/state/config.rs#L1007). A valid buffer alone does not prove final-fill or migration behavior.

**Second blocker:** native permanent locks or required timed locks may conflict with migrating the entire core. The proposed constrained holder is not an existing proven solution. Reject the configuration or present the exact trade-off if no compatible arrangement exists.

**Pass evidence:** a pinned, valid configuration; precise buy/sell/final-fill outputs; no global supply increase; net migration receipts; permitted fees/claims; malicious-admin rejection and authorized migration/failed-migration recovery. Neither protocol-native referrals nor optional creator claims may bypass the allocation ledger.

## S2 Raydium LaunchLab graduating to CPMM

**Host:** Solana. **Path:** curve to pool. **Role:** alternative to S1.

| Provider field or group | Candidate requirement |
|---|---|
| `GlobalConfig` identity, `curve_type`, `quote_mint` | Pin exact approved constant-product configuration and asset; no reliance on SDK defaults |
| `trade_fee_rate`, `migrate_fee`, migration wallets | Read actual values and signer controls; determine whether fees affect existing launches and how a stalled graduation recovers |
| Supply/sell/migrate/raise floors | Prove default and vested-team configurations satisfy them without changing advertised supply/net liquidity |
| `PlatformConfig.fee_rate`, `creator_fee_rate` | Fit combined budget or return a numerical conflict; do not add full Bloom service on top of an unmodeled provider charge |
| Per-trade share/referral argument | Proposed zero incremental native referral unless explicitly mapped to the existing referral entitlement |
| `cpswap_config` | Pin actual graduated pool charge, creator fee and mutable authority; do not assume 0.12% exists |
| `platform_scale`, `creator_scale`, `burn_scale` | Resolve actual destination and fee rights; locked/burned principal must be compatible with the claimed migration rights |
| `platform_cp_creator`, claim wallets | Reconcile optional CPMM creator charges with Bloom creator distributions; prevent duplicate creator charging |
| Global-config allowlists and curve rules | Bind reviewed versions/settings without broadening administrative powers over existing user rights |

GlobalConfig defines provider-level rules, quote selection and migration authority. PlatformConfig supplies additional fee/recipient controls; creating one does not confer provider-admin authority. [Global rules](https://docs.raydium.io/products/launchlab/global-config), [platform fields](https://docs.raydium.io/products/launchlab/platform-config).

**Blockers:** current exact configuration values (previous API request was denied); immutable versus mutable dependencies; contradictory historical mint-authority descriptions; final-fill surplus; launch-to-CPMM fee continuity; LP migration compatibility. **Pass evidence:** the same supply/funds/control tests as S1, plus provider migration signer outage/recovery and configuration-change tests. Failure of a provider signer cannot be described as permissionless recovery without proof.

## S3M Direct DAMM v2 pool

**Host:** Solana. **Path:** direct funded pool. **Role:** lead direct-pool candidate, independently qualified from S1.

Inputs: exact base/quote mints and decimals, selected supply/allocation manifest, creator-authorized amounts, initial price and supported range, selected pool fee/collection mode, activation, protected position owner, cost ceiling and deadline. Start with a full-range candidate for comparability; range settings remain proposed. Creator funds the required pair; a one-sided arrangement is not silently substituted for a funded two-sided pool.

Require creation receipt, actual deposited amounts, residual return destination, position identity, authority graph and separate fee rights. An existing pool at a conflicting price or duplicate setup request must not consume unauthorized funds. No curve graduation fee or curve 80/20 allocation is applied. Native lock versus migration issues remain to resolve. [DAMM position documentation](https://docs.meteora.ag/core-products/damm-v2/nft-positions).

## S3R Direct Raydium CPMM pool

**Host:** Solana. **Path:** direct funded pool. **Role:** alternative to S3M.

Inputs: exact `AmmConfig`, base/quote identity, amount pair, opening condition, creator-fee enablement and recipient, protected LP holder, cost ceiling and authorized source accounts. Pin LP mint and transfer/claim behavior. LP principal and fee collection must be distinguished; a locked fee-key design must be checked against the same migration promise. Optional creator fees cannot duplicate Bloom's creator allocation. [CPMM fee reference](https://docs.raydium.io/products/cpmm/fees).

Pass evidence covers integer initial reserves/price, fee deductions, LP mint quantity and owner, unauthorized redemption rejection, fee collection, duplicate pool handling, authorized migration and user-funded setup recovery. Do not use a generalized 0.25% documentation example as the actual chosen account value.

## E1C Bloom curve feeding an existing Uniswap v4 pool

**Hosts:** Robinhood, Ethereum, Base, BNB Smart Chain, Arc and Ink, each separately qualified. **Role:** lead EVM curve architecture candidate.

Proposed component boundary: a narrow fixed-supply token factory and curve escrow, a migration controller, a protected position holder and a fee settlement mechanism. Reuse qualified existing AMM infrastructure. Compare this external-curve design with hook-based implementation during feasibility review; neither is selected or built. No broad general-purpose AMM is required by this specification.

| Setting | Candidate requirement |
|---|---|
| Token factory and curve | Bind supply/allocations, quote units, curve endpoint and authorization; no arbitrary post-creation mint/freeze authority |
| Fee accounting | Fixed curve hypothesis with explicit recipient split and integer rounding; quote includes all other charges |
| Pool identity | Exact chain-specific PoolManager, PositionManager and execution path; pool key currencies, fee, tick spacing and hook identity |
| Pool fee | 0.12% gross comparison input, subject to actual protocol/hook charges and economics approval |
| Destination initialization | Match terminal curve price after fees, actual amounts and range; handle already-initialized pool without accepting an unsafe price |
| Migration | Atomically create/fund protected successor when feasible; reject unsupported non-atomic custody gaps |
| Position holder | Restrict principal calls and NFT transfers/approvals; allow only authorized fee collection and rights-preserving migration |
| Future edits | New template versions prospective; accepted existing fee/control bounds cannot be widened by replacing a registry/hook |

Uniswap's deployment registry lists these six networks; each exact deployment still needs inspection. [Registry](https://developers.uniswap.org/docs/protocols/v4/deployments). Pool and hook fees are separate mechanisms, and additional custom accounting requires independent validation. [Fee concepts](https://developers.uniswap.org/docs/get-started/concepts/fees), [custom accounting](https://developers.uniswap.org/docs/protocols/v4/guides/custom-accounting).

**Pass evidence:** complete integer curve/pool model, deployed dependency match, per-network asset behavior, exact fee path, source/destination price and rights, and prevention of hook/proxy/approval bypass. A source code audit for Uniswap itself does not cover new Bloom components.

## E1D Direct Uniswap v4 pool

**Hosts:** the same six EVM networks. **Role:** lead direct-funded alternative on each.

Use E1C's identity, pool key, fee, custody and authorization rules but omit curve/trading/graduation states. The creator explicitly funds the chosen initial amounts and range. Check actual position receipt and residual refunds, first-liquidity initialization races, token allowance scope and native-versus-wrapped treatment. Pool creation is not complete until the protected position is verified. A successful token deployment alone is insufficient.

## H1C Bloom curve feeding HyperSwap

**Host:** HyperEVM. **Role:** lead HyperEVM curve candidate.

Use the common external curve/escrow boundaries, then select an exact HyperSwap pool family, factory, router, fee and protected position mechanism. The constant-product documentation is the first comparison baseline; concentrated pools remain alternatives with distinct price/range math. Do not mix an address from one version with fee behavior from another. HYPE gas and the exact quote asset require their own funding and recovery path.

The published constant-product example charges 0.30%; the exact deployment/version remains unresolved. [Pool description](https://docs.hyperswap.exchange/docs/amm/protocol-concepts/constant-factor-amm/). Its native permanent position vault does not establish a whole-core migration path. [Burn and Delegate](https://docs.hyperswap.exchange/docs/amm/protocol-concepts/liquidity-pool/burn-and-delegate/).

**Pass evidence:** exact source/deployment/accounting map plus E1C-equivalent launch, fee, custody, failure and migration behavior. Do not count HyperCore exchange support as HyperEVM pool-creation evidence.

## H1D Direct HyperSwap pool

**Host:** HyperEVM. **Role:** lead direct-funded path.

Use H1C's selected venue identity and protection design with an explicitly funded pair and price/range; omit curve graduation. Verify native/wrapped HYPE handling, pool creation and liquidity receipt, actual swap fee and claim rights. No universal Uniswap deployment assumption or unsupported 0.12% fee setting is allowed.

## R1 Pools.trade comparison

**Host:** Robinhood. **Role:** alternative framework, not a lead slot yet.

Compare Instant Launch against required supply, fee, authority, lifecycle and cross-chain behavior. Record whether third-party creation/integration is allowed, exact deployable interfaces and terms, fees/creator distribution, initial purchase requirements, pool ownership and migration powers. Its four-hour Crowd Launch is a different lifecycle and cannot replace the approved standard automatically. [Published product](https://blog.uniswap.org/pools-trade-a-new-way-to-launch-on-robinhood-chain).

**Pass evidence:** a supported reusable interface and configuration that meets the common specification. If it only supports a materially different product or irreversible principal lock, retain it as a benchmark or present the trade-off. Its existence does not complete Robinhood's direct-funded path or any other chain.

## Variant and network binding rules

Each lead host/path instance must qualify both default zero-team and optional vested-team allocation. Exact vesting cap, duration, cliff and schedule are open fields: providers may offer them, but Bloom has not selected those values here. Optional purpose reserves require their own approved limits. Both single-chain creation and selected multichain families preserve the same allocation accounting.

The registry enumerates 16 required lead host/path instances and three alternatives. Provider family IDs alone cannot certify a chain-specific instance. A reusable library may share tests; deployment, quote, authority, transaction and recovery evidence remains specific to the actual network/configuration.
