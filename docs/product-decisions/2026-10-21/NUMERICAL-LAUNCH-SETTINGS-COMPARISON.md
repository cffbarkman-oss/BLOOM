# Numerical launch settings — comparison for owner decision

23 October 2026. Owner selected Option 2 as a provisional modeling baseline, not a validated optimum or approved production setting. Optional-AI editable quick-launch preset is approved. No implementation, live simulation, paid experiment, deployment or spending.

## Current status reconciliation — 23 October 2026

See the [consolidated launchpad readiness review](LAUNCHPAD-READINESS-REVIEW-2026-10-23.md) for current approval, provisional-setting and dependency status. Earlier alternatives, recommendations and dated pending references below are retained as history; they do not reopen a subsequently approved choice. This pointer does not finalize provisional numbers or authorize implementation.

## What is being compared

Three coherent curve-to-pool packages for the default zero-team/zero-ecosystem-reserve template. All use 1 billion maximum global tokens, 800 million net tokens sold from curve inventory at completion, and 200 million tokens placed in a standard full-range constant-product pool. No reserved team grant or creator purchase is included. The owner provisionally selected the 1 billion global supply, 80/20 allocation and $25,000 net pool-quote case in this comparison. Options 1 and 3 remain sensitivity cases, not approved creator presets. Supply is denomination: 1 billion units does not create more economic value than 1 million proportionately priced units. Decimals and chain precision remain open.

Dollar figures are normalized quote units assuming a dollar-valued quote at par for illustration. No live SOL/USD price or oracle is used. Actual accepted quote assets, conversions, stability assumptions and chain availability need a later decision. Do not implement a constantly changing USD graduation target for a volatile native quote by implication. Parameters should be published and fixed in the chosen quote units before trading, subject to the separately approved mechanics.

## Options and results

| Metric | 1: Lower reserve target | 2: Middle reserve target (recommended baseline) | 3: Higher reserve target |
| --- | ---: | ---: | ---: |
| Net real quote entering pool | $10,000 | $25,000 | $50,000 |
| Tokens sold from curve at completion | 800m | 800m | 800m |
| Tokens in initial pool | 200m | 200m | 200m |
| Initial curve token price | $0.000003125 | $0.0000078125 | $0.000015625 |
| Initial fully diluted valuation (FDV) | $3,125 | $7,812.50 | $15,625 |
| Terminal curve / opening pool token price | $0.00005 | $0.000125 | $0.00025 |
| FDV at graduation | $50,000 | $125,000 | $250,000 |
| Pool marked value (two sides, at marginal price) | $20,000 | $50,000 | $100,000 |
| Average execution price above pre-trade spot for a $1,000 pool buy, before fees | 10% | 4% | 2% |

FDV is price times maximum supply; it is not cash backing, circulating market cap, guaranteed valuation or money holders can collectively withdraw. Pool marked value includes the newly issued token side, so only the quote column is external reserve capital. The graduation target is net usable reserve, not cumulative trading volume: repeated buys/sells do not fill it merely by generating turnover. The creator does not have to deposit the graduation target upfront. Buyers supply net quote while the curve trades; actual setup costs still need funding. Missing graduation funding does not block initial curve trading when its valid setup is funded.

Option 1 requires less net demand to reach its target but gives thinner post-graduation depth. Option 3 needs twice Option 2's net quote and has lower impact for the illustrated fixed-size trade. Option 2 is a middle hypothesis to test, not evidence that $25,000 is optimal. No package guarantees graduation, profit, a market-cap ceiling, broad participation or resistance to concentrated buyers. Tokens can trade before graduation; a never-completed curve's continuation/expiry/redemption policy remains a required release decision.

## Reproducible arithmetic

Let total supply S=1,000,000,000, sale inventory A=800,000,000, pool inventory B=200,000,000 and final usable quote Q. For this fee-free baseline, choose virtual token reserve X0=A^2/(A-B)=1,066,666,666.666..., virtual quote Y0=Q/3, and invariant K=X0*Y0. At outstanding curve purchases a, pricing reserves are X=X0-a and Y=K/X; real accumulated quote is Y-Y0. Virtual quote is not redeemable cash.

At a=A, real quote equals Q, the terminal marginal curve price is K/(X0-A)^2=Q/B, matching the pool's initial ratio Q/B. Initial marginal price is Y0/X0. Terminal-to-initial marginal price ratio is 16, not a 16x return available to every buyer. It creates a substantial early-entry advantage that must be stress-tested for sniping, concentration and bundled creator buys; equal graduation prices alone do not establish fairness.

The curve's ending pricing reserves are 4/3 of the actual pool reserves. Therefore the pool is less deep than the curve immediately before migration despite matched marginal price. This change in execution impact must be disclosed and evaluated. No decimals/rounding or transaction-order behavior is implemented by these real-number equations.

For a post-graduation no-fee buy d, tokens received = B*d/(Q+d); average paid price / initial spot - 1 = d/Q. The table uses d=$1,000. This is average price impact, not the final spot move, a user slippage limit or a full all-in transaction cost. A sell of tokens initially marked at $1,000 receives $1,000/(1+1,000/Q): $909.09, $961.54 or $980.39 respectively, before fees. Direction and metric must be labelled.

The accompanying [calculated cases](NUMERICAL-LAUNCH-SETTINGS-CALCULATIONS.json) preserve inputs and outputs. Local arithmetic checked inventory reconciliation, net-quote accumulation, terminal-to-pool price equality, a fee-free full-sale reversal and average buy-impact formulas. This is a deterministic accounting check, not market simulation, contract verification or adversarial validation.

## Fees and migration funding

Retain [the existing fee model](FEE-REWARDS-AND-GROWTH-MODEL.md) as modeling only. Its 0.60% service candidate with 0.40%/0.80% sensitivities is not approved live pricing. A $1,000 executed-notional fee base means $6 service fee at 0.60%, before cashback and other costs; this is not necessarily the fee base when $1,000 denotes a total inclusive wallet debit. Existing modeled native-market allocations and provider costs must be reconciled; do not add an automatic terminal surcharge to the same execution or invent a new graduation fee.

The curve equations exclude trading fees and migration expenses. Q is quote actually deposited into the pool, net of deductions. Do not collect exactly Q and then silently remove migration costs: doing so changes depth and opening price. A separate disclosed migration budget must be funded, or the curve/allocation equations must be recalibrated jointly to actual costs. Neither a Bloom subsidy nor an additional creator charge is approved. Provider fees, per-chain gas, reward liabilities, refunds/retries and any fee reinvestment require an explicit ledger. A chosen baseline remains non-deployable until those details reconcile.

## Multi-chain and alternative-template limits

The table models one global supply and one market. It is not a license to issue 1 billion tokens or allocate 80/20 separately on each of eight chains. If $25,000 quote and the corresponding 200m pool inventory were evenly divided across eight identical pools, each would have $3,125 quote; a $1,000 local buy would have 32% average pre-fee impact. The aggregate marginal price can match while local execution is poor. Achieving $25,000 quote per pool across eight pools instead needs $200,000 total quote and a freshly reconciled global supply/price plan; it is not the $25,000 package.

Coordinated cross-chain curves, transfers during sale, eligible redemptions, inventory partitions, bridge delays, graduation and pooled-versus-local liquidity remain unresolved. Any required multi-chain support remains in milestone scope. The next decision should resolve liquidity organization rather than hide these gaps behind the numerical comparison.

Nonzero team/treasury templates require re-solving sale versus pool allocation and curve shape. Do not add a team percentage on top of 100% or deduct pool inventory while retaining these prices. Direct-funded pools skip the curve and graduation; their creator-supplied quote/token ratio defines opening price, with depth shown rather than pretending a universal target is required. Their numerical settings are not finalized here.

## Primary-source observations checked 23 October 2026

- [Metaplex parameters](https://www.metaplex.com/docs/smart-contracts/genesis/bonding-curve-parameters) publish a 1 billion-token, six-decimal standard and immutable virtual reserves, but their page lists virtual reserve and graduation figures as TBD. Its allocation and fees differ from this Bloom illustration. Do not quote an unverified competitor reserve target or copy its all-token allocation into this 80/20 model.
- [Pump fees](https://pump.fun/docs/fees), updated 17 October 2026, lists no platform creation fee but network/account costs, and a 0.015 SOL graduation fee with payer rules depending on pairing/trigger. Those facts justify distinguishing creation, migration and trading charges; neither that rate nor its funding mechanism is adopted for Bloom.

These sources do not establish an optimum Bloom target. Numerical candidates above are original analytical proposals, not claims about competitors' current live contracts. No onchain reserves, provider quote or live launches were inspected.

## Owner provisional decision

Choose one package as a provisional baseline for further validation, retaining changes if evidence warrants them. Recommend Option 2 ($25,000 net pool quote, 1b global units, 80/20 default allocation) for balanced comparison, with Options 1 and 3 retained as sensitivity cases rather than automatically released creator presets. Next: multi-chain liquidity organization and graduation coordination. Actual quote units, costs, authority/lock mechanics, precision, deployment compatibility, simulation and implementation approval remain open.


The owner says “Choose Option 2 provisionally and discuss multi-chain liquidity”. Record the numerical baseline with its cost, single-market and validation limitations. [Multi-chain liquidity organization](MULTICHAIN-LIQUIDITY-AND-GRADUATION-PROPOSAL.md) remains pending. No execution authorization.
