# Cielo: the most complete copy-trading specification in the market

**Confidence:** VERIFIED (documentation, fetched 2026-11-19) / OBSERVED (access model) / INFERRED (engine
reconstruction). No session, no code copied.

## What it is

A freemium wallet-tracking and copy-trading product: it watches wallets, shows their activity, and runs agents
that mirror them. Of the twenty-one named competitors it publishes the **most complete copy-trading
specification** in this research, which makes it the one whose algorithm can be reconstructed rather than
guessed (F48).

## The specification, as documented

| Element | Documented behaviour |
| --- | --- |
| Wallets per agent | **250 on Free, 750 on Pro, 2,000 on Whale** |
| Assets copied | SOL, USDC and **USD1** trades on Solana |
| Token filters | skip by **market cap, age and launch platform** |
| Entry | immediately, or **wait to buy the dip** |
| Exits | copy the wallet's sells, **stop loss, take profit, trailing stop, time limit, break-even** |
| Pre-flight | a new agent can show **how the setup would have performed over the last 7 days** before it is switched on |

## Reconstruction

The engine implied by that table is four stages, in order: **observe** a tracked wallet's fills; **filter** the
token against mcap/age/launchpad rules and the copy-size budget; **enter** at market or on a dip condition;
**exit** by precedence among copied sells and the user's risk rules. The last part is the interesting design:
six exit conditions can fire on the same position, so a real implementation needs a documented precedence
(stop first, then target, then trailing, then time, with break-even modifying rather than triggering).

The **7-day pre-flight** is the honest part. The research literature finds copy trading underperforms (F46); a
product that shows the strategy's recent history before enabling it is responding to that evidence instead of
selling the edge.

## Monetization

Tiered subscription (Free / Pro / Whale) with wallet caps as the metered dimension. Exact prices were not
captured, so **no revenue estimate is made**; the 2,000-wallet tier implies substantial per-user indexing cost.

## Bark's version

| Cielo element | Bark status | Where |
| --- | --- | --- |
| Copy rules and policy gates | **built (planning + policy)** | packages/execution copy-trade, gates |
| Exit rules (SL/TP/trailing/time/break-even) | **built as evaluators** | @bark/orders, packages/execution |
| Multi-wallet fleets | not built | - |
| 7-day strategy pre-flight | **not built** - the honest gap | @bark/eval has the pieces |
| USD1 copying | not built | - |

The pre-flight is the one to build next: the eval package already scores labelled outcomes, and replaying a
rule set over a wallet's last seven days is a smaller feature than the fleet.

## Evidence

- docs.cielo.finance copy-trading specification (F48).
- Wallet-intelligence comparison across Nansen, Arkham, Bubblemaps, Cielo and Kolscan (F16).
- Copy-trading performance literature (F46) - the reason the pre-flight matters.

## What is still unknown

Execution path and latency, per-wallet infrastructure cost, pricing, and whether the 7-day backtest uses
actual historical quotes or approximations. All need a session or a paid account.
