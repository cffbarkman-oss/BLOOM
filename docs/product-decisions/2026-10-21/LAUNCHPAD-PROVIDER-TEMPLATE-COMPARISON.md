# Launchpad provider and template comparison

23 October 2026. **Owner approved fee-validation Option 2:** preserve net liquidity and existing user protections through provider-specific presets. Numerical adjustments remain provisional. This report compares candidates; it does not appoint vendors, approve final prices or authorize implementation/spending.

## Recommendation

Qualify a hybrid shortlist: Meteora DBC → DAMM v2 and direct DAMM v2 on Solana; Raydium LaunchLab → CPMM and direct CPMM as the comparison; a narrowly scoped Bloom launch/escrow layer using existing Uniswap v4 pools on the six listed EVM networks; HyperSwap as a concrete HyperEVM pool candidate. Compare Pools.trade as a Robinhood ready-made alternative, not as an assumed white-label API. **No candidate currently meets every requirement with verified evidence.**

Solana and Robinhood remain the highest-depth launch targets. All eight networks remain in the integrated launchpad scope. Research sequencing is not permission to omit a network or remove either the curve/graduation or direct-funded-pool path.

## What ecosystem support means

The provisional 0.05% allocation is an earmarked project/liquidity-support fund: 0.50 per 1,000 of the applicable fee base, or 500 per million. It is already inside the proposed 0.68%, not an extra levy. It is distinct from Bloom's retained service revenue and the creator's reward share.

The [approved boosting policy](BOOSTING-POLICY-OPTIONS.md) provides its direction: realized support fees and authorized contributions may fund eligible, reviewed liquidity support; voluntary recycling requires source-owner rights and remaining-holder safeguards. Support positions disclose ownership, duration, withdrawal terms, conflicts and outcomes. Principal protection on a project's core pool cannot be overridden to fund a boost. Allocations cannot influence independent evidence labels, organic rankings or AI trading recommendations.

Exact budgets, eligibility thresholds, duration, signing arrangements and operating costs remain open. This is not a standing promise to buy tokens, defend their prices, insure losses or pay every project. Creator charity/holder redirection is funded from the creator's share unless another allocation is separately approved. It is not presently a general marketing, payroll or development budget; Bloom's retained service/subscription income serves those purposes. The 0.05% itself remains provisional.

## Candidate combinations

| Candidate | Concrete template to qualify | Economic fit | Principal/control fit | Assessment |
|---|---|---|---|---|
| S1: Meteora DBC → DAMM v2 | Fixed-supply, quote-fee curve; no transfer tax; fixed fee; no optional partner/creator graduation markup; net-reserve target; full-range pool candidate | Configurable curve and migrated-pool charges; protocol deductions need explicit allocation | Native permanent locks prevent withdrawal but do not establish controlled relocation; supply buffer/final fill also need validation | First Solana qualification candidate, **conditional** |
| S2: Raydium LaunchLab → CPMM | Constant-product GlobalConfig plus Bloom PlatformConfig; zero incremental provider referral where possible; agreed creator settlement; protected LP | Protocol, platform, creator and referral charges require separate accounting; actual config must be fetched | Protocol-controlled graduation and mutable configuration; locked/burned LP cannot be assumed migratable | Serious alternative; not yet a cheaper or more compatible winner |
| S3: Direct DAMM v2 / direct CPMM | Creator supplies both sides; fixed initial ratio; rights-preserving LP holder | No bonding-curve graduation charge; actual pool creation, funding and swap costs still apply | Requires secure position custody and compatible fee claims/migration | Preserve as a separate funded route, not a workaround for curve scope |
| E1: Bloom launch/escrow layer + Uniswap v4 | Reviewed fixed-supply curve that seeds a v4 pool; separate direct-funded-pool template; bounded fee collection and protected LP vault | Fee flexibility; custom components introduce engineering/security costs | Can be designed for constrained migrations, but that protection is not supplied automatically by v4 | Lead EVM architecture candidate; added components are unbuilt |
| R1: Pools.trade on Robinhood | Compare its Instant Launch; Crowd Launch is a distinct timed product | Published 0.25% pool fee and optional creator allocation; no launchpad fee claimed | Locked-liquidity design; different lifecycle and unverified integration/control rights | Benchmark/alternative, not a drop-in Bloom template |
| H1: Bloom launch/escrow layer + HyperSwap | Exact constant-product deployment first; assess concentrated pools separately | Published constant-product example uses 0.30%; precise selected deployment/config pending | Native permanent-lock feature alone does not preserve migration ability | Concrete HyperEVM lead to investigate, not production-qualified |

The recommendations are our engineering/economic assessment. Provider facts supporting them follow. Read [the fee validation](FEE-INCLUSIVE-LAUNCH-SETTINGS-VALIDATION.md) as analytical history, supplemented by this report's newly found constraints.

## Solana: specific findings

### Meteora configuration and supply

Meteora's current template documentation allows custom migrated-pool fees from 0.1% to 10%; therefore 0.12% is within its documented parameter range, **not yet a successfully tested configuration**. Fixed supply has a buffer requirement. At least 10% of migrated liquidity must remain locked after day one. These constraints need to fit Bloom's supply and protected-migration design. [Launch configuration](https://docs.meteora.ag/core-products/dbc/launch-configurations).

The published source was inspected at commit `91e696eef6a3764157220f6c104f079b7830fc04`. `get_swap_amount_with_buffer` takes the smaller of a 25%-buffered swap amount and the curve's maximum token capacity; configuration validation compares the resulting supply requirement with pre-migration supply. Thus blindly adding 25% is wrong. With an uncapped buffer, the earlier adjusted illustration would require about 1.1999b pre-migration tokens; a finite endpoint may avoid that, subject to integer math and final-swap behavior. **Do not increase the global supply to make a template pass.** This is source-level inference, not proof of the deployed program or a completed configuration test. [Pinned buffer logic](https://github.com/MeteoraAg/dynamic-bonding-curve/blob/91e696eef6a3764157220f6c104f079b7830fc04/programs/dynamic-bonding-curve/src/state/config.rs#L1007), [pinned validation](https://github.com/MeteoraAg/dynamic-bonding-curve/blob/91e696eef6a3764157220f6c104f079b7830fc04/programs/dynamic-bonding-curve/src/instructions/partner/create_config/process_create_config.rs#L728).

The previous fee-only arithmetic remains internally consistent; it never established DBC feasibility. Endpoint, leftover ownership, final-fill handling and supply across bridged representations are now explicit acceptance items.

### Meteora fees and LP rights

DBC's documented protocol share is 20% of total trading fees. The 0.68% curve example therefore retains 2.669 per 1,000 for Bloom before operating costs at the modeled maximum cashback/direct-referral combination. It still requires a compatible settlement mechanism. [DBC fees](https://docs.meteora.ag/core-products/dbc/fees/overview).

DAMM v2 also defaults to a 20% protocol share of its trading fee. Consequently, a **0.12% gross pool fee leaves 0.096% for LPs** before any compounding allocation; obtaining 0.12% net LP fees under that split requires a 0.15% gross pool fee. This corrects the loose earlier phrase “0.12% LP fee”: distinguish total pool charge from recipient income. [DAMM fees](https://docs.meteora.ag/core-products/damm-v2/fees/overview).

DAMM position NFTs control fee collection and liquidity rights. Permanently locked liquidity cannot be withdrawn; delegate permissions also matter. A promise that administrators can relocate all core liquidity cannot be implemented merely by permanently locking the position. [Position rights](https://docs.meteora.ag/core-products/damm-v2/nft-positions).

Qualification must examine whether a constrained vault can hold migratable positions while satisfying DBC's required native lock, and disclose any portion that cannot migrate. A whole-core migration promise is not satisfied by moving only an unlocked fraction. If the requirements conflict, compare another mechanism or present the trade-off to the owner. No ordinary administrator withdrawal or hidden temporary unlock is acceptable.

### Raydium fees and authority

Raydium documents separate global protocol and platform fees, configurable creator fees and a separate referral mechanism. GlobalConfig also specifies graduation fees and migration signers; platform control does not imply authority to change provider-level settings. Actual selected values are necessary. [GlobalConfig](https://docs.raydium.io/products/launchlab/global-config), [PlatformConfig](https://docs.raydium.io/products/launchlab/platform-config).

For sensitivity only, if the global curve charge were 0.25%, keeping the combined fee at 0.68% would require absorbing it inside the existing budget: provider 0.25%, creator 0.03%, platform receipt 0.40% including support. After 0.15% cashback, 0.05% support and 15% referral on remaining service funds, Bloom retains 0.17%, or 1.70 per 1,000 before operations. Adding 0.25% on top instead would produce 0.93% on a common fee basis and is **not approved**. The 0.25% curve rate here is hypothetical; no live GlobalConfig was retrieved.

CPMM documentation gives a standard 0.25% trade-fee example, split 84% LP / 12% protocol / 4% fund; optional creator fees are additional, with configurable collection sharing. Its live config API request returned HTTP 403 during this review. We therefore have documentation, not a fresh account/config snapshot, and must not treat 0.12% as an available CPMM tier. [CPMM fees](https://docs.raydium.io/products/cpmm/fees).

LaunchLab describes locked/burned migrated LP and contains inconsistent historical mint-authority descriptions. The exact program version must resolve this before any supply/bridge assertion. [LaunchLab overview](https://docs.raydium.io/products/launchlab/overview). A provider-native creator fee must replace or reconcile Bloom's corresponding charge, never silently duplicate it.

## EVM and Robinhood alternatives

Uniswap's inspected v4 deployment registry lists Robinhood, Ethereum, Base, BNB Smart Chain, Arc and Ink; it did not list HyperEVM. These are deployment listings, not tested Bloom integrations. [Deployment registry](https://developers.uniswap.org/docs/protocols/v4/deployments).

V4 permits configurable pool fees, including the proposed 0.12% parameter. Pool, protocol and custom hook charges are distinct, so one must inspect the exact configuration before computing an all-in price. [Fee concepts](https://developers.uniswap.org/docs/get-started/concepts/fees). Hook accounting can support custom fees/curves, but any Bloom hook or escrow is additional financial software requiring its own review. A simple external launch curve feeding an existing pool should be compared with a hook-based design; do not select a general custom AMM merely for numerical uniformity. [Custom accounting](https://developers.uniswap.org/docs/protocols/v4/guides/custom-accounting).

Uniswap Labs describes Pools.trade's Instant and four-hour Crowd launches, one-billion supply, locked liquidity, compounding and a 0.25% pool fee with optional creator participation. The public description does not establish a reusable API, Bloom-controlled fee distribution, exact creator allocation semantics, migration authority or all-network availability. Instant Launch is the relevant quick-launch comparison; the timed Crowd product cannot silently replace Bloom's approved standard lifecycle. [Pools.trade description](https://blog.uniswap.org/pools-trade-a-new-way-to-launch-on-robinhood-chain).

For E1, preserving core LP rights requires a narrowly constrained position-holding contract, not an administrator wallet holding the position NFT. Fees must be claimable to authorized recipients without principal leakage; legitimate same-chain migration must transfer value only into an approved successor. Prospective new templates cannot rewrite old positions. External protocol administrators and upgrades remain an explicit trust boundary even when Bloom's own administrator is constrained.

## HyperEVM: a concrete candidate, with gaps

HyperSwap's own documentation establishes an AMM/pool surface and describes constant-product swaps at 0.30%. Exact active factory/router versions, fee tiers, pool creation, asset extensions and indexer support remain to verify. [Constant-product documentation](https://docs.hyperswap.exchange/docs/amm/protocol-concepts/constant-factor-amm/).

Its Burn & Delegate vault documents permanent position custody with transferable fee rights. That is useful evidence of fee/principal separation, but permanent custody does not demonstrate Bloom's desired controlled migration. [Vault description](https://docs.hyperswap.exchange/docs/amm/protocol-concepts/liquidity-pool/burn-and-delegate/). Do not use a lock label to conceal this difference. A Bloom-controlled constrained vault needs separate design/qualification. Project X remains a reserve research candidate; retrieved third-party claims are not enough to select its contracts or fees.

LFJ Token Mill was also screened: its official deployment page lists Monad and Solana, while its mechanism uses continuous curves rather than ordinary graduation. It does not close the eight-network launchpad requirement in this review. [Deployment list](https://docs.lfj.gg/token-mill/deployment-addresses), [mechanism](https://docs.lfj.gg/token-mill/token-mill-introduction). References to a service called Bloom in external documentation are not evidence of an integration with this project.

## Illustrative after-graduation costs

These examples assume 0.68% charged by Bloom first, then the stated pool rate on the remaining input. No duplicate creator charge; no gas, bridge, token-transfer, dynamic/hook or other additional fee. Actual fee ordering must be reproduced per route. This is why adding headline percentages alone is not an exact transaction quote.

| Example on 1,000 gross input | Bloom-controlled charge | Pool charge | Combined | Interpretation |
|---|---:|---:|---:|---|
| DAMM 0.12% gross pool fee | 6.800 | 1.191840 | 7.991840 | LP receives 0.953472 under a 20% provider split |
| DAMM 0.15% gross, targeting 0.12% net LP rate | 6.800 | 1.489800 | 8.289800 | Proposed sensitivity, not approved higher fee |
| CPMM documented 0.25% example | 6.800 | 2.483000 | 9.283000 | Exact chosen config and optional creator charges pending |
| V4 proposed 0.12%, excluding unverified extra charges | 6.800 | 1.191840 | 7.991840 | Feasible rate format; total configuration unqualified |
| HyperSwap documented 0.30% example | 6.800 | 2.979600 | 9.779600 | Deployment-specific price still unverified |

[Calculation record](LAUNCHPAD-PROVIDER-TEMPLATE-CALCULATIONS.json). This separate-service model differs from DBC's native combined fee allocation. A native pool-fee distribution model might collect revenue on more external trades, but must prove recipient rights, dilution from other LPs and no double charging; it is not assumed here. Interface-only service fees can be bypassed by external trading and cannot be projected across all market volume. Fixed setup/claim costs and recurring data, signing, hosting and support costs remain unknown, so no provider is certified most profitable or cheapest overall.

## Eight-network qualification map

| Network | Lead primary-market family | Principal unresolved dependency |
|---|---|---|
| Solana | S1 with S2 comparison; S3 direct pool | Supply/endpoint math, protected migration, fee settlement, source/deployment match |
| Robinhood | E1; compare R1 | Launch adapter vs reusable framework, precise quote asset, bridge/recovery and protected LP |
| Ethereum | E1 | Per-chain deployment inspection, gas-sensitive creation/claims and supported quote route |
| Base | E1 | Exact deployment, funding and new-token remote routing |
| BNB Smart Chain | E1 | Exact quote asset/backing and route, deployment/configuration |
| Arc | E1 | Native/ERC-20 quote handling and denomination, deployment and execution |
| Ink | E1 | Deployment/configuration, funding and fresh-token routing |
| HyperEVM | H1 | Exact venue contracts, curve adapter, fees and protected LP |

Quote/bridge issues above carry forward from the [earlier network pack](launchpad-feasibility-2026-10-23/01_NETWORKS_AND_PROVIDERS.md); they were not re-certified here. Pools, curves, funding bridges and new-token transport are separate integrations. None of the pool candidates by itself delivers the approved multichain token family.

## Qualification scope and decision boundary

Recommended next preparation is one exact candidate-template specification per family, with evidence gates:

1. Pin source, deployed code/configuration and upgrade authorities; resolve docs inconsistencies and licensing/usage terms.
2. Specify curve endpoint, supply and bridge accounting, fee bases/recipients, rounding, exact-out behavior, final-fill surplus, refunds, migration charge and net pool receipt.
3. Demonstrate enforceable core-position ownership and allowed migration without private withdrawals, fee diversion or indirect upgrade bypass. Record provider-controlled powers.
4. Reconcile cashback/referral/creator/support ledgers through buys, sells, claims and failed routes. Confirm operating cost assumptions and volume that actually pays Bloom.
5. Design no-funds local simulation and later separately authorized testnet/mainnet checks. No package installation, contract implementation or transactions are authorized by this report.

This continues the already approved hybrid architecture; it does not reopen that choice. The recommendation is a qualification order, not a provider appointment or approval of higher fees. Ready-made launch products and all-custom infrastructure remain comparison alternatives if the shortlist cannot meet the requirements. An unresolved protection conflict remains a blocker, not a detail for an implementer to silently choose.

## Evidence limits and preservation

Primary public documentation and a narrow pinned-source check were used; no audit was reproduced, bytecode verified, account created, provider contacted, quote signed or funds spent. Raydium public configuration retrieval was denied (403); some guessed documentation URLs failed and were replaced using official indexes. No absence of capability was inferred from a failed URL. Source claims may differ from deployed behavior.

Saved with calculation record and validation in the planning workspace and local Bloom mirror. Original feasibility pack v1 and earlier analytical outputs remain intact. These are same-computer copies, not verified remote commits. No AstraSol/CONTROL access or product implementation occurred.
