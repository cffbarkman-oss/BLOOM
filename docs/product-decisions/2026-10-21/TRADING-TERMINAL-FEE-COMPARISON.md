# Trading-terminal fee comparison

**Superseded numerical recommendation, 22 October 2026:** The owner rejects the prior 0.10% Bloom share as too low and requests rank cashback, referrals and mobile/web economics. The scenarios below are retained as historical modeling, not the current recommended baseline. See [FEE-REWARDS-AND-GROWTH-MODEL.md](FEE-REWARDS-AND-GROWTH-MODEL.md) for the replacement proposal. No new rate is approved.

Checked 22 October 2026 against the linked primary pages. Published schedules, not observed account-specific quotes or reconciled transaction receipts. No trades, sign-ups or paid access. The original Scenario 2 comparison below is historical; the supersession notice above governs current direction.

## Compare like with like

A terminal/interface charge is usually separate from the pool/protocol fee. Bloom's proposed 0.30% allocates a combined Bloom-controlled launch-market budget, including LP compensation, reinvestment, creator and platform. It is not yet the pricing policy for trading an externally launched token through Bloom. Do not claim a universal 0.30% all-in cost across outside venues.

The examples below use a separately executed $1,000 buy and $1,000 sell, before gas, pool charges, spread and impact, with fee bases held constant. They illustrate rates, not identical wallet balances under every platform's fee-deduction convention.

## Spot terminal charges and disclosed allocation

| Terminal | Published charge | $1,000 buy + $1,000 sell | Disclosed allocation / limit of evidence |
| --- | --- | --- | --- |
| Axiom | 1% gross; tier schedule gives 0.95% down to 0.75% net after listed cashback | $20 gross; $19–$15 after that cashback | Cashback is 0.05%–0.25% of trade value. Referral allocation is separately published; full operating allocation is not. |
| Photon, Solana | 1% each buy/sell, collected in SOL | $20 | Reviewed fee page does not disclose a creator/LP/operating split or a cash referral schedule. Do not invent a split or assume 100% profit. |
| GMGN | 1% handling charge per transaction | $20 before applicable discounts, if any | Referral page advertises 10%–30% commissions. It does not establish that the trader receives the same discount or a complete operating allocation. |
| BullX | Docs state 1% each buy/sell, plus separate protocol costs | $20 on the documented platform rate | Current executable trading availability was not established; main site redirected to walletManager. Treat as a published/possibly legacy benchmark. Exact referral/operating allocation was not verified. |

Sources: [Axiom fees](https://docs.axiom.trade/getting-started/fees/axiom-fees), [Photon fees](https://pies-organization.gitbook.io/photon-trading/photon-on-sol/photon-fees-sol), [GMGN fees](https://docs.gmgn.ai/index/gmgn-fees-settings), [BullX fees](https://bullx.gitbook.io/bullx-neo-docs/fees-and-gas). BullX's protocol examples may be stale; consult the underlying venue's own current schedule.

Axiom's complete published net-fee/cashback pairs are Wood 0.95/0.05%, Bronze 0.90/0.10%, Silver 0.875/0.125%, Gold 0.85/0.15%, Platinum 0.825/0.175%, Diamond 0.80/0.20%, Champion 0.75/0.25%. Its referral page lists 30%, 3% and 2% of net fees for three levels and a 10% referred-user fee discount. Exact stacking with cashback and promotions is not established by these pages. Do not calculate an assured best combined rate. [Referral source](https://docs.axiom.trade/getting-started/referral-program).

GMGN's referral commission range is not a proven trader-fee reduction. No verified 0.70% trader rate is inferred from a 30% referrer commission. [GMGN referral source](https://docs.gmgn.ai/index/cooperation-referral-refer-friends-to-earn-rebate-30-rebates-easily-earn-over-usd8000-monthly).

## Launch-market allocations, separate from terminal fees

Percentages here are of traded notional, not shares of the fee.

| Example | Creator | Protocol/Bloom | LP compensation | Reinvestment separately identified | Market total |
| --- | ---: | ---: | ---: | ---: | ---: |
| Pump bonding curve | 0.30% | 0.95% | 0% | Not separately itemized | 1.25% |
| PumpSwap canonical SOL pool, 98,240 SOL market-cap tier and above | 0.05% | 0.05% | 0.20% | Not separately itemized | 0.30% |
| PumpSwap non-canonical pool | 0% | 0.05% | 0.25% | Not separately itemized | 0.30% |
| Bloom Scenario 2 — proposal | 0.03% | 0.10% | 0.12% | 0.05% | 0.30% |

Pump's official page has additional market-cap tiers and pair-specific rules. Its web/mobile platform fee is 0.45%, or 0.40% with a referral, on top; Terminal/third-party interfaces are excluded from that particular surcharge, though their own charges can apply. Referrer share is not fixed publicly there. Thus the illustrated 0.30% pool becomes 0.75% through the standard web/mobile route before other costs; the bonding-curve example becomes 1.70%. [Pump fee schedule](https://pump.fun/docs/fees), updated 17 October 2026. These examples are not a universal Pump rate.

Pools.trade advertises a 0.25% fee, autocompounding liquidity and no separate launchpad fee. Its announcement describes an optional creator allocation with ambiguous wording ('0.05% of the 25bps fee'). Do not treat a precise creator/LP split as independently confirmed from that sentence. Verify configuration before asserting a 0.20%/0.05% split. [Official announcement](https://blog.uniswap.org/pools-trade-a-new-way-to-launch-on-robinhood-chain).

## Perpetuals are another fee category

Axiom states a 0.01% interface fee on its Hyperliquid-powered perpetual trades. This is distinct from underlying venue fees, funding and transfers. [Axiom perpetuals](https://docs.axiom.trade/perpetuals/deposit).

Hyperliquid's standard base tier lists 0.045% taker and 0.015% maker fees; volume/staking/aligned-asset and market settings can change them. Its fee destinations include HLP, the assistance fund and deployers; this is not a universal fixed percentage split. [Hyperliquid fees](https://hyperliquid.gitbook.io/hyperliquid-docs/trading/fees). A hypothetical 0.01% Bloom interface fee would give 0.055% total taker fees at that base rate, before other costs; not an approved Bloom rate.

GMX's usual crypto position fee is 0.04% when the action improves long/short balance and 0.06% when it worsens it; opening and reducing/closing can be charged. Borrowing, funding, conversion, execution and impact are separate. Its borrowing fee allocation is described as 63% pool and 37% protocol receiver; do not equate that with a terminal's revenue split. [GMX fees](https://docs.gmx.io/docs/trading/fees/).

## Interpretation for Bloom

The comparison supports testing a lower-cost offering, but does not prove the proposed 12 bp LP share is enough or that 10 bp funds Bloom's services. Similar 30 bp totals can allocate money very differently. Scenario 2 remains a reasonable modeling candidate, not a demonstrated optimal commercial rate. The external-token terminal fee needs a separate decision; it is not implicitly 30 bp plus every outside pool's charge.

Next verification before pricing claims: fee base, deduction timing, actual route, cashback realization, referral stacking, optional settings, stage and network differences. No on-chain revenue audit or funded test performed. Public missing allocations are marked unknown, not zero.
