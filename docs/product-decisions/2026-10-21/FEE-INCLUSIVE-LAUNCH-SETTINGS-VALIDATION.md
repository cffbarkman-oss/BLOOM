# Fee-inclusive launch settings — analytical validation

23 October 2026. Requested by the owner. **Recommendation pending: Option 2 below.** Earlier numerical approvals remain provisional; this report does not select final prices, providers or contracts. No product implementation or spending.

## Finding

The provisional economics can balance after cashback, referrals and an illustrative provider charge, but they do not establish profitability. The earlier 1b supply / 800m sale / 200m pool / 25,000 net quote illustration needs recalibration when migration consumes tokens and quote. Protect the disclosed net outcome; do not silently take charges from promised liquidity or user rewards.

Read with the [approved controls](LAUNCHPAD-ARCHITECTURE-AND-CONTROLS-REVIEW.md), [creator economics](CREATOR-REVENUE-AND-LAUNCH-COSTS-PROPOSAL.md), [original numerical illustration](NUMERICAL-LAUNCH-SETTINGS-COMPARISON.md), [calculations](FEE-INCLUSIVE-LAUNCH-SETTINGS-CALCULATIONS.json) and [reproducible offline analysis](FEE-INCLUSIVE-LAUNCH-SETTINGS-ANALYSIS.py). This analytical example is not a deployed-provider simulation. The original feasibility pack v1 remains unchanged.

## 1. Separate the fee layers and their bases

The candidate schedule remains 0.60% service, 0.03% creator and 0.05% ecosystem support: **0.68% during the curve**. There is no LP trading charge on a nonexistent graduated pool. After graduation, the earlier **0.80%** illustration assumes an additional actual 0.12% pool charge. It is not a verified universal venue rate or an all-in cross-chain quote. Do not charge both a launchpad and terminal service fee for the same Bloom execution.

Gas, priority fees, quote-asset conversion, bridging, destination execution and any token transfer charge must be separately quoted where applicable. Price impact is separate from fees. Unsupported combinations require another qualified route or an explicit economic decision, not an undisclosed surcharge or treasury subsidy. Direct-funded pools use their actual pool and funding costs; they do not automatically inherit a curve graduation threshold.

**Fee-basis clarification proposed for this model:** the 0.68% is taken from gross quote input on buys and pre-fee quote output on sells. Earlier comparisons used a normalized trade notional. These are different bases and must not be silently conflated:

| Example, excluding gas and conversion | Quote units |
|---|---:|
| Trader supplies | 1,000.00 |
| Curve-phase fee at 0.68% of input | 6.80 |
| Quote entering the curve | 993.20 |
| Gross input needed for exactly 1,000 entering the curve | 1,006.846557 |

If the intended price is instead 0.68% **on net executed notional**, the equivalent input fraction is approximately 0.675407%, not 0.68%. Exact displayed/configured basis remains a provider-template acceptance item. Cashback accrues separately and does not retroactively change the curve reserve.

Primary evidence: Meteora documents quote-mode buy fees on input and sell fees on output, a 20% protocol share of total trading fees and provider-native referral payment from within that share. Post-graduation fees have their own configuration. These are provider terms, not selected Bloom integration behavior. [Meteora fee documentation](https://docs.meteora.ag/core-products/dbc/fees/overview).

## 2. What Bloom could retain

Per 1,000 units of the stated fee base; 25% cashback on the **service fee**, direct referral at 15% of service remaining after cashback and provider cost. Creator 0.30 and support 0.50 remain separately funded.

| Allocation | No provider deduction | Provider = 20% of service | Provider = 20% of total curve fee |
|---|---:|---:|---:|
| Total collected | 6.800 | 6.800 | 6.800 |
| Provider | 0 | 1.200 | 1.360 |
| Cashback | 1.500 | 1.500 | 1.500 |
| Bloom referral | 0.675 | 0.495 | 0.471 |
| Creator | 0.300 | 0.300 | 0.300 |
| Ecosystem support | 0.500 | 0.500 | 0.500 |
| **Bloom before operating costs** | **3.825** | **2.805** | **2.669** |

The last column is a conservative accounting allocation inspired by the documented provider share, not a promise that its native configuration pays every Bloom beneficiary directly. Provider-native referral receipts are not assumed as additional revenue. They must be reconciled with Bloom referrals, never counted twice. Achieving an exact creator entitlement, retaining it for distributions, cashback and rounding may require an independently reviewed settlement mechanism. If native split granularity cannot express the intended amounts, the adapter must reconcile it or the proposed economics must change explicitly.

Across 0.40/0.60/0.80% service sensitivities, five cashback levels and both 15% direct and 20% special-partner referral sensitivities, all 90 accounting cases conserve fees and leave a positive balance before operations. The 20% partner case is a sensitivity, not a newly approved general referral rate. In the baseline total-curve-provider scenario, a 20% partner allocation leaves 2.512 per 1,000.

**Revenue is not profit.** At 0.2669% retained, an illustrative 1,000,000 fee-base units produces 2,669 before data, signing, automation, support, infrastructure and other costs. A hypothetical variable cost of 0.02 per trade consumes the whole retained amount on a trade of roughly 7.49 units; at 0.10 cost the threshold is roughly 37.47. These are sensitivities, not vendor prices or minimum order proposals. Actual subscription subsidies, trading frequency, costs and fee-collectable volume remain to measure. External trades bypassing Bloom's fee collection cannot be assumed to generate Bloom revenue. Creator/support allocations are not free treasury margin.

## 3. Graduation charges change the original preset

Meteora documents a fixed 0.2% protocol migration deduction affecting base and quote, distinct from a configurable partner/creator migration fee; new launches migrate to DAMM v2. Transfer-fee tokens have additional accounting. [Migration documentation](https://docs.meteora.ag/core-products/dbc/migration-and-liquidity), [formula reference](https://docs.meteora.ag/core-products/dbc/formulas).

The following is our own idealized proportional-deduction model: no transfer-tax tokens, no additional configurable migration fee, no dynamic trading fee, no team reservation and no rounding. It does **not** claim exact execution of Meteora's concentrated-liquidity configuration.

| Quantity | Original illustration, no migration deduction | Apply 0.2% without recalibration | Recalibrated candidate preserving net pool |
|---|---:|---:|---:|
| Global supply | 1,000,000,000 | 1,000,000,000 | 1,000,000,000 |
| Tokens sold through curve | 800,000,000 | 800,000,000 | 799,599,198.397 |
| Tokens reserved before migration | 200,000,000 | 200,000,000 | 200,400,801.603 |
| Tokens entering pool | 200,000,000 | 199,600,000 | 200,000,000 |
| Quote reserved before migration | 25,000 | 25,000 | 25,050.100200 |
| **Quote entering pool** | **25,000** | **24,950** | **25,000** |

The adjusted curve sells approximately **79.95992%** of supply. It keeps 20% in the net pool; approximately 0.04008% goes to the modeled base-token migration charge. This is a proposed replacement for the exact 80/20 illustration, not an owner-approved allocation change. Fee-recipient token holdings also need visible attribution.

Grossing up quote alone is insufficient if the promise includes 200m net pool tokens. Minting extra tokens would violate the global supply target. A provider without this charge could instead retain the original illustration; comparison must include its other costs and control compatibility.

At a 0.68% input fee, an uninterrupted sequence of buys needs approximately **25,221.607129** quote units to leave 25,050.100200 before graduation and 25,000 after it. Trading fees total approximately 171.506928; quote migration cost is 50.100200. Sell activity changes cumulative turnover and fees: **graduation is driven by net reserves, not a fixed cumulative volume target.**

Creator-funded setup/execution reserves remain separate and bounded to disclosed actual costs, with unused amounts returned under the approved policy. Do not fund the same charge twice through both the reserve and migration deduction. No mandatory creator buy or Bloom profit markup is introduced.

## 4. Price and supply consistency

For the idealized virtual constant-product curve: let net pool quote be Q, net pool token inventory B, migration fraction m and global supply S. Define gross quote G = Q/(1−m), gross token allocation H = B/(1−m), sale A = S−H. Provided A > H, virtual starting token reserve X = A²/(A−H), virtual quote Y = G×H/(A−H), and K = X×Y. At sale completion, K/(X−A)−Y = G and terminal price K/(X−A)² = Q/B.

The adjusted example starts at approximately 0.000007851709 quote per token and ends at 0.000125. The ratio is 15.9201×, versus 16× in the original fee-free migration illustration. This is a curve configuration relationship, **not a forecast of demand, market value or trader return**. Continuous marginal price does not imply identical market depth after migration. In the simple full-range pool illustration, a 1,000 net-quote buy into 25,000 quote liquidity has 4% average price impact before fees. Actual concentrated-pool depth needs separate simulation.

An immediate same-token buy/sell reversal with no intervening trade loses fees even after maximum modeled cashback: a 1,000 input returns 986.44624 plus 2.9898 cashback, a 10.56396 loss before gas. This narrow sanity check is not an anti-abuse certification; referral collusion, reward stacking, external venues, rounding and competition incentives need their own tests.

## 5. What passed and what remains open

| Check | Result |
|---|---|
| 90 fee allocation reconciliations | Passed deterministic accounting |
| Global supply, target net reserves and terminal price continuity | Passed idealized no-rounding models |
| Immediate reversal with cashback | Passed stated sanity check |
| Same settings on actual provider programs | Unverified; no SDK, fork or transactions run |
| Exact migrated venue fee, fee rounding and split precision | Open |
| Final-fill partial execution, overshoot/surplus and leftover rights | Open; preserve protections, quote explicitly |
| Locks, fee-claim authority, migration controls and upgrade bypass resistance | Open implementation/security validation |
| Eight-network route/deployment coverage | Open qualification; scope unchanged |
| Cost coverage and long-term profitability | Unproven; provider quotes and measured workload required |

Any final preset must bind chain, exact asset contracts, decimals, provider/version, fee basis, fee collection rights, gross/net allocations, price curve, final-fill rules, migration funding and protected LP controls together. A provider default cannot silently override approved user rights. New fee settings are prospective or within previously disclosed accepted bounds, not authority to rewrite existing launches.

## 6. Owner options

1. **Preserve the exact original numerical preset everywhere.** Only qualify providers that fit it, or propose custom infrastructure. Familiar numbers, but narrower choices and potentially substantial engineering cost; no hidden subsidy or weakening of controls.
2. **Preserve the net outcomes and protections; qualify provider-aware presets — recommended.** Keep the 1b/25,000-net/200m-net example as the modeling target, allow explicit recalibration such as the candidate above, retain 0.68% as the curve starting hypothesis and validate actual graduated fees. Present final provider-specific numbers before approval. This gives flexibility without pretending that all networks share identical costs.
3. **Pass additional provider charges to traders to protect a fixed Bloom margin.** Transparent if disclosed, but potentially higher prices and still no profit guarantee. Requires choosing a margin target and fee boundaries; not recommended as the default.

Option 2 is recommended because it separates protected user outcomes from provisional numbers while avoiding either unpriced custom work or automatic fee increases. Next: compare concrete provider/template combinations against this accounting and the approved control boundaries, then present the strongest qualified candidate and remaining blockers. No implementation, spending or automatic vendor selection follows this review.

## Preservation

Report, offline calculation source and results are saved in this planning workspace and mirrored in the local Bloom documentation folder. These are same-computer copies. The local Bloom folder is not a Git checkout; remote commits/PR preservation have not been verified in this work. Historical documents and the original pack remain intact.
