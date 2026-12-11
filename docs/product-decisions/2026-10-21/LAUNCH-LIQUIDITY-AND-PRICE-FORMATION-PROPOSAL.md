# Launch liquidity and price formation — owner decision proposal

23 October 2026. Owner approved Option 2: reviewed curve/graduation and direct-funded-pool paths with the proposed principles. Research and documentation only; no implementation, token issuance, liquidity funding, contract deployment or spending.

## Current status reconciliation — 23 October 2026

See the [consolidated launchpad readiness review](LAUNCHPAD-READINESS-REVIEW-2026-10-23.md) for current approval, provisional-setting and dependency status. Earlier alternatives, recommendations and dated pending references below are retained as history; they do not reopen a subsequently approved choice. This pointer does not finalize provisional numbers or authorize implementation.

## Approved foundation

[Shared-token Option 2](MULTICHAIN-TOKEN-MODEL-PROPOSAL.md) is approved: one economic token under a global supply policy across selected qualified chains, without promising shared liquidity or equal prices. [Creator studio](LAUNCHPAD-CREATION-EXPERIENCE-PROPOSAL.md) supports reviewed settings and explicit cost/funding authorization. [Balanced launchpad economics](LAUNCHPAD-ECONOMICS-PROPOSAL.md) preserves trader-first treatment, disclosed combined fees, no early-sale penalty and no mandatory burn/buyback/holder redistribution. Revised fee numbers remain modeling, not a live schedule. Visual customization precedes separately reviewed mechanics; launchpad timing remains open.

## Options

1. Direct funded pools only. A creator or disclosed third-party liquidity provider supplies the required assets before trading begins. Straightforward funding ownership and no graduation step, but a higher initial funding burden for creators.
2. Two reviewed paths: launch curve with graduation, or direct funded pool. Recommend a curve path for qualifying low-upfront-capital launches and a direct path for projects already able to fund liquidity. Creators choose before launch; reviewed templates and disclosed economics constrain both. Recommended product scope, not selection of a specific curve/venue or approval of arbitrary parameters.
3. Wider issuance toolkit. Add auctions, liquidity-bootstrapping mechanisms and more custom price-discovery designs alongside Option 2 from the outset. More flexibility but substantially larger review, simulation and cross-chain accounting requirements. These may be evaluated later without implying launch approval now.

## Approved Option 2 rules

### Curve path and price formation

A reviewed curve defines prices as trades occur; buyers contribute real quote assets and receive tokens from the allocated supply under the declared policy. Display how buys and sells affect price, actual reserves, fees and graduation progress. Virtual curve parameters are pricing inputs, not cash reserves. Define sell/redemption mechanics and available-reserve constraints before enabling the route; do not imply unlimited redemption.

Creator upfront quote-side liquidity may be reduced, but deployment/funding costs remain and buyers are supplying capital. Do not call this free liquidity or an all-purpose refund right. A high displayed market cap is not money available for all holders to withdraw.

Graduation means moving the earmarked real reserves and token inventory to a qualified pool when published funding and readiness conditions are met. Conditions include net usable reserves after fees/costs, necessary token inventory, valid pool configuration and funding of migration. Prefer real-reserve/readiness conditions to a market-cap-only or gross-trading-volume target. Exact formula, thresholds, fee budget and migration route are open.

Publish the planned destination pool, ownership/withdrawal policy, cost allocation and transition state before trading begins. Migration pricing must be evaluated against the curve's terminal state and other chain markets; do not assume a price jump is acceptable or arbitrage-free. If graduation fails, report the exact state and preserve/reconcile assets according to tested contracts; no silent treasury rescue or blind retry. Failed/never-graduated launches need disclosed continuing-trading/expiry/refund behavior before release, not an invented guarantee here.

### Direct-pool path

Creators or explicitly identified funding partners contribute the assets required by the reviewed pool template. Show source and ownership of capital, initial ratio/range, estimated executable depth and trade-size impact. Token-side issuance is not equivalent to providing quote-side buying power. Pool initialization is not a fair-value certification, and a token-only range should not be portrayed as equivalent to two-sided liquid reserves.

Prefer transparent, simpler reviewed pool behavior for the baseline; concentrated-liquidity variants require a disclosed range and management plan. A position can become inactive outside its range; a large displayed total value does not prove depth at the current trading price. Do not silently assume one pool design works on every qualified network.

### Multi-chain funding and activation

Require one coherent global launch plan with explicit per-chain token inventory, quote reserves, fees and obligations. Choose qualified chains based on verified funding/readiness, without silently changing the creator's selected set. No double spending a shared reserve, duplicating global issuance or pledging one pool's assets to several destinations.

Single-chain curve mechanics cannot simply be cloned across chains. Before enabling multi-chain curve trading, validate reserve accounting, sale allocation, incoming bridged token sell eligibility, messaging delays, arbitrage exposure and graduation coordination. Preserve one economic token without promising synchronous global price discovery. Whether curves are coordinated centrally or per-chain with bounded inventories remains an architecture decision; do not claim this research settles it.

Show each selected chain as pending deployment, funding, curve trading, migration or pool trading as applicable. A chain is not trading-ready merely because its token exists. Recommend an announced activation plan with trading enabled only when the applicable path is actually ready; exact coordinated/staged activation policy requires owner review. Do not silently substitute a one-chain launch for the approved multi-chain ambition.

Adding chains requires additional funded liquidity or an explicitly authorized migration of existing liquidity, with its effect on earlier markets disclosed. More chains can fragment capital; there is no automatic price/wealth benefit. No Bloom treasury underwriting, guaranteed minimum depth or obligation to support token prices is implied.

### Liquidity control and fees

Recommend protecting the core launch liquidity from unilateral creator withdrawal through a reviewed, disclosed contract policy. The exact choice of timed lock, permanent restriction or constrained managed liquidity remains open. Identify withdrawal authority, unlock dates/conditions, fee recipients, upgrade powers and allowed migration/rebalancing actions. Authorized management is not a hidden withdrawal right. Third-party added liquidity may have different, clearly labelled rights.

Distinguish collecting LP fees, creator revenue, liquidity principal and fee reinvestment; funds cannot be counted in multiple allocations. Locking core liquidity does not guarantee token safety, prevent all abusive conduct or guarantee tradable depth. It must not lock holders' tokens or penalize ordinary early selling. No automatic mandatory burn or buyback is added by this proposal.

Retain the approved fee-modeling direction. A curve/pool choice does not silently approve a new fee percentage, creator share, graduation charge or an extra stacked surcharge. Trading fees received later cannot seed liquidity before they exist.

### User-facing evidence

Show real reserves, curve state/price rule, executable quotes, depth by chain, supply/vesting references, fee breakdown, liquidity rights and pending migration states. Keep estimated market cap separate from liquid cash. AI and risk labels remain independent of whether Bloom launched the asset. Participation does not guarantee profit or sufficiently funded exits.

## Primary-source research checked 23 October 2026

[Raydium's official LaunchLab overview source](https://github.com/raydium-io/raydium-docs-v1/blob/main/products/launchlab/overview.mdx) describes curve trading followed by reserve-funded migration to a pool. It is a concrete example, not proof of suitability for Bloom's multi-chain design or an adopted fee/authority model. Compatibility of global transfer/mint authority with any source template needs independent review.

[Uniswap concentrated-liquidity documentation](https://developers.uniswap.org/docs/get-started/concepts/liquidity-providers/concentrated-liquidity) explains price-range allocation and inactive liquidity outside the range. This supports displaying active depth and reviewing management requirements, not a provider or fee-tier selection.

No provider benchmarks, new onchain reads, simulations or transactions were performed. Numerical funding targets and pricing formulas require separate modeling and adversarial validation.

## Open choices and next major decision

Curve/pool designs, initial reserves and supply allocation, accepted quote assets, multi-chain activation, lock/management policy, graduation and failure rules, eligibility, final costs and providers remain open. Test insufficient reserves, sells/withdrawals, fee reconciliation, supply mismatches, bridge interruptions, migration failures, thin liquidity and malicious authority changes before any live launch.

Recommend next major decision: token supply and allocation policy, covering creator/team holdings, public launch inventory, liquidity reserves, vesting and retained mint/freeze/upgrade authority. Compare complete reviewed templates rather than pick unsupported percentages in isolation.


## Owner approval and next decision

The owner says “Choose Option 2 and discuss token allocation”. Approve both reviewed liquidity paths and the proposed funding/transparency/control principles. Exact mechanisms, thresholds, lock policy, providers and costs remain open. [Token allocation and authorities](TOKEN-SUPPLY-ALLOCATION-AND-AUTHORITIES-PROPOSAL.md) is pending. No implementation or spending.


## Funding assets approved; liquidity ownership pending — 23 October 2026

The owner selected [funding Option 2](LAUNCH-FUNDING-AND-QUOTE-ASSETS-PROPOSAL.md), including qualified flexible payments, verified USDC preference, reviewed alternatives and fixed launch-specific quote denomination. [Liquidity ownership and protection](LIQUIDITY-OWNERSHIP-AND-PROTECTION-PROPOSAL.md) remains pending. Option 2 recommends a protected core position without personal withdrawal or scheduled unlock, with restricted migration and separately accounted fee rights; additional LP positions retain their disclosed terms. Exact controls and implementation remain open. No lock, transaction, deployment or spending occurred.


## Liquidity protection approved; incomplete-launch lifecycle pending — 23 October 2026

The owner selected [liquidity protection Option 2](LIQUIDITY-OWNERSHIP-AND-PROTECTION-PROPOSAL.md). [Incomplete and abandoned launch treatment](INCOMPLETE-AND-ABANDONED-LAUNCHES-PROPOSAL.md) is pending: Option 2 recommends no automatic standard-curve expiry, functioning markets continuing despite creator inactivity, and stage-specific recovery without original-price refund promises or reserve withdrawal loopholes. Exact technical and terminal recovery mechanisms remain required before live deployment. No implementation or spending.
