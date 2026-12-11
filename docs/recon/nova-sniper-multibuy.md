# Nova Light: sniper, multi-buy and wallet management

**Confidence:** VERIFIED (Nova's own documentation) / INFERRED (execution internals).

## What it is

Nova ("Nova Light", light-docs.nova.trade) is a Solana trading client with in-app wallets. Its docs
are public Markdown, which turned the last Shallow target into a documented one without a bundle or a
session.

## Sniper (https://light-docs.nova.trade/modules/sniper.md)

A sniper task has three parts:

| Part | Documented options |
| --- | --- |
| Trigger | symbol match, specific mint, or creator address |
| Buy settings | buy amount (SOL), network fee, optional tip, slippage |
| Lifecycle | start/stop one task, start/stop all, delete one/all, refresh |

That is a task list over a launch feed, with the trigger as the only filter and the buy settings as
an execution policy. No matching engine, latency claim or retry policy is documented.

## Multi Buy (https://light-docs.nova.trade/modules/buy/multi-buy.md)

Fans one order across selected wallets with three distributions: **Equal** (same amount each),
**Split** (total divided), **Custom** (per wallet). The doc is explicit that **each wallet sends its
own transaction**, so partial failure is expected rather than exceptional, and it warns that stale
balances or presets cause failed or partial buys.

## Wallets (https://light-docs.nova.trade/configuration/wallets.md)

Create, import by private key, rename, delete; manage balances and withdraw. A paid **Pro Account**
costs **0.002 SOL per wallet** and, in the docs' words, routes through "top Solana providers" while
optimising priority fee and bribe ratio automatically. Private-key import means the product is
custodial-shaped: it holds the keys.

## Bark's implementation

`packages/execution/src/sniper.ts` is a clean-room planning layer, no signing:

- `validateSniperConfig` checks the trigger (symbol format, base58 mint/creator), positive buy amount,
  non-negative fee/tip and integer slippage in basis points, and warns about a tip with no fee.
- `planMultiBuy` computes per-wallet amounts for equal/split/custom, refuses duplicate wallets and
  mismatched custom lists, and warns when a split does not land on an exact lamport.

## Tests

Five unit tests: trigger validation and malformed inputs, non-positive buy and out-of-range slippage,
equal distribution, split with the lamport warning, and custom length/duplicate refusal.

## What is not knowable from the docs

- The launch feed behind the trigger, its latency, and whether the same task can fire twice for one
  launch.
- The fee and tip values behind the Pro Account's automatic optimisation.
- Whether multi-buy sends sequentially or in parallel, and how partial failures are surfaced.
- Any on-chain program or fee wallet. The docs name none, so execution-path attribution is still open.
