# Competitive paper capital and resets

22 October 2026. Option 2 approved by the owner, with the $10,000 monthly paper bankroll as a provisional pilot setting. No implementation or spending.

## Confirmed foundations

The owner approved unlimited/custom practice alongside assessed paper runs, separate paper/live results, configurable tournaments and monthly leagues ranked by net cash profit. The latest request asks whether competitive paper funding should differ from unrestricted practice and whether gas or other costs apply. The owner subsequently approved Option 2, including the provisional $10,000 seasonal paper bankroll, and explicitly reaffirmed separately configurable tournaments with starting amounts such as 10, 1,000 or 10,000 in the event-defined denomination. These are examples, not a closed menu.

See [paper accounting](PAPER-TRADING-AND-PERFORMANCE-PROPOSAL.md) and [monthly leagues](MONTHLY-PNL-LEAGUES-DIRECTION.md).

## Options

1. Monthly funding allowance: permit scheduled or user-requested refills up to a total monthly allowance. More chances to participate after losses, but timing and access to capital complicate cash-profit comparison; replenishment can reward repeated extreme bets. Funding flows must never count as profits.
2. Equal fixed seasonal bankroll, recommended: unrestricted practice stays separate; each official paper league participant receives the same one-time seasonal bankroll, without eligible refills or resets. Each tournament has its own separately funded paper account and published configuration.
3. Multiple capital divisions: separate $1,000, $10,000 and $100,000 competitions with identical capital within each. Useful later as tournament formats, but making them official league divisions now fragments participation and complicates the approved four-league ladder.

## Approved Option 2 package

- Practice remains freely refillable/resettable with supported virtual assets and recorded history. Custom practice balances do not qualify for the official monthly paper league ranking. Learning milestones and separate assessed runs retain their approved treatment.
- Start every official paper league participant, in all four league tiers, with $10,000 of virtual USD-equivalent capital per calendar month as a provisional pilot setting. This is a starting allocation, not a maximum balance. A profitable account can exceed it.
- Use one total bankroll across supported networks and strategies, not a new grant per chain, wallet or AI bot. Use a uniform initial asset mix and valuation basis; native gas reserves come from the same budget. Final denominations and conversion implementation remain open.
- No eligible refills, paid top-ups, transfers from practice or tournament accounts, or restart attempts during the season. Keep losses and liabilities. An exhausted participant can continue practising or join separately configured events without resetting league results.
- Next month starts a fresh equal bankroll. Preserve prior results, league placement and permanent earned achievements; prior profits do not enlarge next month's competitive starting capital. Existing positions must be settled/valued under published season-end rules without deleting open losses or liabilities.
- Keep the approved net-cash-PnL ranking. For a no-external-flow account, net profit is final net equity minus starting capital, after all simulated costs. A $14,000 final equity means +$4,000; $8,000 means -$2,000. Equal paper capital does not change the separate live-league capital policy.
- Each tournament receives an independent paper account. The owner/developer can configure starting capital, denomination, duration, markets, manual/AI eligibility and other approved dimensions. Standard events use equal starting conditions and no refills; explicitly different formats must be separately labelled and scored. Examples: a 1-paper-SOL target race or a $100,000 portfolio event. Event configuration does not silently alter official league rules.
- One eligible league entry per person per season, with proportionate duplicate-account controls. No paid advantage in virtual capital, fill quality, scoring or eligible resets. Existing paid intelligence/automation entitlements remain separate; equal capital alone does not establish equal access to tools. Publish permitted assistance for each competition.
- Apply the same simulation assumptions to comparable entries: liquidity, size-dependent impact, spreads, fees, gas, latency, failed/partial fills, bridge delays and relevant funding/borrowing/liquidation. Restrict assessed execution where faithful simulation is unavailable; this is a delivery gap, not permission to pretend support exists. Manipulable or unsupported prices cannot create prize-winning equity.

## Why provisionally $10,000 rather than $100,000?

$10,000 provides room for diversification while making small-token position sizing easier to relate to modest portfolios. $100,000 can suit deeper-liquidity or institutional-style events but requires realistic larger-order impact. Neither amount is empirically optimal yet. Validate candidate amounts against representative Solana/Ethereum and other supported-chain costs and routes before freezing public season rules. Expensive Ethereum actions may be impractical at $10,000; record that outcome rather than waive costs. Change future season capital transparently, not mid-season.

## Actual versus simulated costs

Recommended architecture: paper balances and fills are off-chain simulation records, not transferable mainnet tokens. Creating/refilling such balances or recording a simulated trade incurs no blockchain transaction fee. Real Solana transactions require fees, but no real transaction is needed for this design. Testnets are not required for ordinary paper competitions and do not reproduce live market liquidity.

Virtual gas and trading costs still reduce paper results. Separately, Bloom pays for market data/API or RPC reads, simulation compute, storage, AI usage and operations. The nominal balance itself does not make $100,000 ten times as expensive as $10,000; actual activity and simulation complexity drive costs. Exact per-user cost is not yet measured. Usage quotas can limit computational load without imposing arbitrary practice wealth limits or changing competitive fill quality. Real prize payouts or optional real entry payments have their own payment/network costs.

Sources checked 22 October 2026:
- [Solana transaction fees](https://solana.com/docs/core/fees): actual transactions require SOL fees.
- [Alpaca paper trading](https://docs.alpaca.markets/us/docs/paper-trading): illustrates simulated rather than exchange-routed orders and explicitly lists differences from live execution. Its $100,000 default is an example, not evidence of an optimal Bloom bankroll; its liquidity assumptions are not proposed for Bloom competitions.

## Still open

Precise initial asset mix, simulator acceptance criteria, season-end valuation and late-entry treatment. Public launch must address those details as one competition specification, without another extended sequence of minor governance decisions. No live account, prize funding, paid service or implementation is authorized here.

## Fixed-capital live account question

The owner asks how to stop extra funding in fixed-capital paper and live competitions. See [competition accounts](COMPETITION-ACCOUNTS-AND-FUNDING-PROPOSAL.md) for the subsequently approved dedicated-account product direction. Technical implementation and provider selection remain open. The paper approval does not impose equal starting capital on the official live leagues.


## Founding paper qualification approved — 23 October 2026

Before official league activation, a separate founding paper account starts with one provisional $10,000 allocation, no eligible refills/resets, and accumulates net cash PnL for initial placement. Unlimited practice remains separate. After placement, use the approved fresh monthly paper bankroll. See [founding qualification](INITIAL-LEAGUE-PLACEMENT-PROPOSAL.md).
