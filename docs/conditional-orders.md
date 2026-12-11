# Conditional orders

Two products document automation (F52, F53) and converge on four trigger types. None documents all
five Bark needs, and none of them treats the trigger as a *property of an order* - each has a
separate feature, which is how a product ends up with a TP/SL engine beside a limit-order engine
disagreeing about whether a position closed.

packages/orders is one entity with a discriminant.

---

## Four triggers, one evaluator

| Trigger | Fires when | Competitor evidence |
| --- | --- | --- |
| immediate | always | GMGN Auto Buy, Axiom Market / Instant Trade |
| price | spot crosses a level | Axiom limit orders, GMGN limit sell |
| event | a chain event occurs after the order existed | GMGN Migrated Snipe, Axiom Migration Actions |
| time | a timestamp passes | not documented by either - Bark's addition |

The evaluator is pure: the keeper supplies the market (price, last event, now), the order decides.
Nothing reads a clock or a feed, which is what lets every branch be tested without a scheduler.

---

## The event rule that matters

An event order only fires on an event **after the order was created**:

> "the migration happened before this order was created" -> wait

This encodes GMGN's rule that a migration snipe must be set before the DEX adds liquidity, and it is
not pedantry: a snipe entered after the pool exists is a market order wearing a different name, and
reporting it as a snipe would flatter the product's latency statistics.

---

## Trailing stops keep their state outside the order

~~~ts
evaluateTrailing({ highWater, distanceBps }, price) -> { updated, fire }
~~~

A trailing stop needs a high-water mark, which only the keeper can maintain. Putting it inside the
order would mean recomputing from a single price reading - which is not a trailing stop, it is a
fixed stop that moves for no reason.

---

## Position binding

A protective order carries a positionId and must be a sell. That single validation rule prevents the
most common modelling error: a take-profit modelled as a free-standing buy that can fire twice.

---

## What this does not do

- **No keeper.** No polling, no persistence, no retry. The evaluator answers a question; running it
  is a scheduler's job.
- **No execution.** A "fire" decision is an intent, not a transaction.
- **No partial fills or laddering arithmetic.** Splitting an order into N tranches over time is DCA,
  which is a scheduler concern layered on the time trigger.

---

## Tests

Ten tests cover each trigger's fire and wait paths, the missing-price case, the event-after-creation
rule, the wrong-event-kind case, expiry winning over everything, closed orders not re-evaluating,
validation of size, slippage, price and position binding, and the trailing stop's high-water
behaviour including the exact drawdown that triggers it.
