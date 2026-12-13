# Economics, cost model and numerical conflicts

23 October 2026. USD figures are planning scenarios, not quotes or spend approval. Sources S09–S17 are in [the source register](07_SOURCES.md). This is an incremental launchpad model, not Bloom's complete operating budget.

## Preserve the provisional baseline

Default: 1b global units, 800m sold, 200m pool inventory, 25,000 net quote in the primary pool; zero reserved team and no required creator buy. The quote example is USDC units, not guaranteed USD value. Curve/direct-pool and native-quote variants require separate calculations.

Fees: 0.60% service, 0.03% creator, 0.05% ecosystem support; curve total 0.68%. The illustrated post-graduation 0.80% additionally assumes an actual 0.12% LP charge. Cashback/referrals apply as previously modeled. None is a universally available provider tariff.

## Provider costs change the result

At 1,000 executed-notional units, the no-provider-cost baseline produces 6 service, 0.3 creator and 0.5 support. With 25% cashback on service, cashback is 1.5. A 15% referral on service remaining after cashback produces 0.675, leaving Bloom 3.825. Post-graduation the illustrative LP adds 1.2, giving 8 gross and 6.5 net user cost after cashback, before gas/other costs.

Illustrative **Meteora curve** reconciliation, based on its documented 20% protocol share of total trade fees: at a 6.8 total, protocol cost is 1.36. If that cost is absorbed in Bloom's service economics, retaining 0.3 creator, 0.5 support and 1.5 cashback leaves 3.14 before Bloom's referral. A 15% referral then gives 0.471 and Bloom retains **2.669**, before wallet/RPC/operations. These are modeled splits, not proof that the provider configuration can enforce them. Its native referral mechanism is different; reconcile it instead of paying or counting both by accident. S11.

S10 documents a 0.2% migration deduction from base and quote. Under a simple proportional interpretation, depositing exactly 25,000 quote and 200m tokens would leave 24,950 and 199.6m. Keeping 25,000 net quote would need approximately 25,050.1002 gross before other costs. Keeping 200m net tokens would need about 200,400,801.603 gross, which does not fit an unchanged 800m/200m allocation. This is a compatibility warning to validate against actual program math, not an approved supply increase. Re-solve sale inventory, curve, fee reserve and migration together, or select another provider.

Do not turn a permanently locked venue position into an assumed migration-capable position. Do not promise 0.12% LP fees until the exact pool config allows it. Do not assume all trades pass through Bloom: an interface fee can be bypassed by external trading. Revenue projections must separate fees enforceable in the protocol from fees earned only on Bloom-routed volume, without introducing an unapproved transfer tax.

## Numerical validation package required before financial code

| Case | Calculation / evidence required |
| --- | --- |
| Default curve | Fee-inclusive buys/sells, integer rounding, partial fills, complete reversal, threshold crossing and net pool funding |
| Graduation | Exact gross/net base and quote, migration budget, leftover rights, opening price, depth discontinuity and LP position |
| Team/reserve variants | Total supply sums to maximum; recompute all curve/pool/vesting parameters; no 80/20 plus extra allocations |
| Native quotes | Fixed units published before launch; quote volatility/depeg sensitivities; no moving USD threshold |
| Direct pools | Actual funded assets and price/depth; no automatic inheritance of curve settings |
| Adversarial paths | Early concentration/sniping, sandwiching, wash volume, rounding loops, fake bridge peers, graduation front-running and fee bypass |
| Claims / boosting | Fully funded liabilities, costs, tiny claims, no eligible holders, stale/reorged weights, aborted conversion and recipient failure |

The fee-free baseline's 16× initial-to-terminal marginal-price ratio and reduced depth on graduation need explicit assessment. Neither is evidence that all traders can earn 16×. A 1,000-unit buy against 25,000 quote has 4% average fee-free impact; dividing the same quote eight ways yields 32% on each isolated pool. Avoid fragmented launch liquidity by preserving the approved primary-market model.

## Public price anchors observed today

| Service | Public anchor | Limits on using it |
| --- | --- | --- |
| Helius | Developer $49/month, Business $499, Professional $999; credit/throughput limits differ | Streaming, burst rate, transaction submission and extras need workload sizing; not a full trading-data budget. S15 |
| Alchemy | $0.525 per million compute units; PAYG includes 300 RPS / 10,000 CU/s; additional capacity priced separately | Request types consume different units; archive/product availability and paid support must be checked. S16 |
| Privy | Developer bands displayed as free under 500 MAU, $299 Core, $499 Scale; FAQ describes $2,000 PAYG base after MAU/signature threshold, $0.01 excess signature, $0.05 excess MAU | Confirm boundary billing, transaction-volume terms and whether base replaces prior tier. Count signatures, not just trades. S14 |
| Turnkey | PAYG $0.10/signature after free allowance; Pro headline $99/month and $0.05/signature; enterprise headline “as low as” $0.0015 | Page FAQ and headline need commercial reconciliation; low enterprise rate is not a quote. S17 |

Wallets are a whole-Bloom service. Allocate costs once across products; do not add a full wallet plan independently to launchpad, trading and community budgets. Recovery/delegation controls and user exit are more important than picking solely by monthly price.

## Explicit monthly infrastructure scenarios

These are workload assumptions to make budgeting reviewable. They do not demonstrate service capacity, latency or the lowest viable spend. All figures exclude taxes and currency conversion. Wallet estimates use the inspected Privy FAQ interpretation, subject to confirmation.

| Input / cost | Small test cohort | Growing activity | High activity sensitivity |
| --- | ---: | ---: | ---: |
| Active wallet users | 400 | 5,000 | 25,000 |
| Signatures/month | 20,000 | 250,000 | 2,000,000 |
| EVM compute units/month | 100m | 1b | 10b |
| Assumed Solana RPC tier | Developer | Business | Professional + usage review |
| Wallet estimate | 0 | 4,000 | 22,250 |
| EVM compute estimate | 52.50 | 525 | 5,250 |
| Solana base tier | 49 | 499 | 999 |
| App/database/queue/storage/monitoring allowance | 250 | 1,000 | 4,000 |
| Additional independent RPC/backup allowance | 100 | 500 | 2,000 |
| **Illustrative subtotal/month** | **451.50** | **6,524** | **34,499** |

Infrastructure allowances are analyst-set placeholders, not public provider prices. High scenario may require enterprise plans and capacity/streaming overages; the subtotal is not a ceiling. A small cohort may still exceed transaction-volume or burst limits. External wallets can reduce embedded signatures but cannot be forced as an undisclosed substitute for the approved embedded-wallet experience.

Not included: salaries/contractors, independent reviews, security audits, legal/provider onboarding, market-data licensing, full token intelligence, media/community hosting, model inference, mainnet gas, bridge/venue charges, provider revenue shares, charity/broker fees, support staff, prizes, liquidity capital, insurance or incident losses. These must remain separate budget lines. More usage is not automatically profitable.

## Contribution and break-even sensitivities

At the example provider-adjusted contribution of 0.2669% before wallet/RPC/operations, covering only the 6,524 scenario would require about 2.44m monthly fee-bearing notional; covering 34,499 would require about 12.93m. These exclude every cost above and assume the modeled rates can actually be collected. They are not business break-even forecasts.

At that rate, a 10-unit trade contributes 0.02669 before costs. Two $0.01 incremental signatures consume 0.02, leaving 0.00669 before everything else. At 0.05 per signature, those two signatures alone exceed contribution. Model multi-step launches, approvals, failed attempts and claims; do not assume one user click equals one signature. Do not subsidize gas invisibly to hide the problem.

At 1m qualifying volume, a 0.03% creator allocation is 300 before distribution costs. A 40/20/40 example leaves 120 for holders; spreading that over 1,000 equal weights gives 0.12 each. This explains batching and carry-forward without creating forfeiture. Reward splits remain user-configured; this is not a default.

## Per-launch and funding budget

Total creator debit = exact deployment/account creation + required gas + messaging/representation setup + disclosed reserved migration costs + voluntary purchase/direct-pool capital. Curve graduation target is funded by net market activity, not automatically charged to the creator upfront. Direct-pool principal is committed capital, not Bloom revenue. Small unused migration reserves need explicit return/claim rights; they cannot become profit by default.

Do not quote universal creation or bridge costs before exact contracts, transaction counts, network conditions and assets are measured. Record estimates, caps, actuals and refunds separately. Automatic retries need a bounded authorized cost envelope. No treasury, LP principal or earned payout liabilities may cover an unrelated overrun.

## One-time delivery budget

The [delivery plan](04_DELIVERY_AND_ACCEPTANCE.md) estimates **54–98 engineering person-weeks** for the launchpad workstreams, assuming shared Bloom foundation components exist. At an explicitly illustrative fully loaded rate of $2,000–$5,000 per person-week, arithmetic spans **$108,000–$490,000**. This is effort translation, not a contractor quote or a prediction of the owner's cash spend; AI-assisted execution may change labor mix but does not eliminate specialist review.

Independent financial-contract/security review, remediation, legal/provider qualification and any required capital need separate written scopes and quotes. No defensible total public-release budget exists until those are obtained. No spend or account activation is requested by this pack.
