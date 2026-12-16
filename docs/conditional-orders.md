# Conditional orders

Two products document automation (F52, F53) and converge on four trigger types. None documents all
five Bark needs, and none of them treats the trigger as a *property of an order* - each has a
separate feature, which is how a product ends up with a TP/SL engine beside a limit-order engine
disagreeing about whether a position closed.

packages/orders is one entity with a discriminant.

---

## A fire is an alert, not a trade (B1)

Owner decision B1 (8 Dec 2026): when an order's condition is met, the keeper reports a fire. That
fire is an alert. The order waits for the user's signature, or it expires. Bark does not sign or
send for the user and never uses a venue mode that takes custody of the user's funds.

**A stop is not protection.** A stop or trailing stop only says a price was reached on the input the
keeper was given. The user still has to sign, the price can move further before that, and the
signed sell can fail or fill worse than the trigger. Nothing here guarantees an exit price.

The evaluator and the keeper return decisions only. Nothing in the repository passes a fire to a
signer or to the execution packages. See [keeper.md](keeper.md) for the full tick contract.

---

## Four triggers, one evaluator

| Trigger | Fires when | Competitor evidence |
| --- | --- | --- |
| immediate | always | GMGN Auto Buy, Axiom Market / Instant Trade |
| price | spot reaches or crosses a level (`below`: price <= level; `above`: price >= level) | Axiom limit orders, GMGN limit sell |
| event | a chain event occurs after the order existed | GMGN Migrated Snipe, Axiom Migration Actions |
| time | a timestamp is reached (`now >= at`) | not documented by either - Bark's addition |

~~~ts
evaluate(order, market) -> { decision: "fire" | "wait" | "expire" | "cancelled" | "refuse", reason }
~~~

The evaluator is pure: the keeper supplies the market (mint, price, last event, now), the order
decides. Nothing reads a clock or a feed, which is what lets every branch be tested without a
scheduler. Every `wait` also carries a `state` that says why it waits (`not-met`, `no-price`,
`stale-price`, `price-age-unknown`, `source-cannot-observe`). Only `not-met` means the condition was
checked; the others say which evidence was missing. `cancelled` is the answer for an order that is
already closed.

---

## What is refused, never decided

`evaluate` checks its input and the order before it decides anything. A refusal never fires,
expires or waits:

- **Another mint.** `market.mint` names the one mint the input was observed for. An order for any
  other mint, or any order on an input that names no mint, is refused. This comes before expiry, so
  another mint's input does not even expire the order.
- **Another quote, venue or pool.** A price-dependent order (a price trigger or a trailing stop)
  must carry `quote: { quoteMint, venue, pool }`, the quote the user set it against. It is decided
  only on a price whose quote mint, venue and pool are all named by the input and equal its own.
  A missing label is unknown, and unknown is never a match. With no price at all the order waits on
  `no-price`.
- **No price age limit.** A price-dependent order needs `settings.maxPriceAgeSeconds`.
- **Trailing buys.** A buy with `trailing` set is refused in v1, whatever the trailing value is
  (Money 16 A, 11 Dec 2026). Trailing stops on sells are unchanged.
- **No valid clock or event time.** `now` must be a non-negative whole number of seconds, and a last
  event must have a valid time no later than `now`.
- **Unreadable fields.** Every field is checked by its value, because an order read back from
  storage can hold anything: an `op` that is not exactly `"above"` or `"below"`, an unknown trigger
  kind, `trailing: null`, a status that is not one of the four exact strings, and so on.

`validateOrder(order, "keeper")` holds the rules that apply on every tick; `evaluate` reports their
failure as a refusal. `validateOrder(order)` (the creation boundary) also checks the trailing
distance and the position-binding rule below.

---

## The event rule that matters

An event order only fires on an event **after the order was created**:

> "the migration happened before this order was created" -> wait

This encodes GMGN's rule that a migration snipe must be set before the DEX adds liquidity, and it is
not pedantry: a snipe entered after the pool exists is a market order wearing a different name, and
reporting it as a snipe would flatter the product's latency statistics. An event at the creation
second itself also waits.

---

## Trailing stops keep their state outside the order

~~~ts
evaluateTrailing({ highWater, distanceBps }, price) -> { updated, fire }
~~~

A trailing stop needs a high-water mark, which only the keeper can maintain. Putting it inside the
order would mean recomputing from a single price reading - which is not a trailing stop, it is a
fixed stop that moves for no reason. It fires when the price is at or below
`highWater * (1 - distanceBps / 10000)`.

The keeper carries each mark with the mint and the quote binding it was built from, and uses it only
for an order with the same mint, quote mint, venue and pool (see [keeper.md](keeper.md)). Trailing
stops are sells only in v1.

---

## Position binding

An order with a `positionId` must be a sell; a buy with a `positionId` is refused when the order is
created. That single validation rule prevents the most common modelling error: a take-profit
modelled as a free-standing buy that can fire twice. Binding a sell to a position does not make it
protection (B1): it is still an alert that waits for the user's signature.

---

## What this does not do

- **No keeper.** No polling, no persistence, no retry. The evaluator answers a question; running it
  is a scheduler's job.
- **No execution.** A "fire" decision is an alert, not a transaction (B1).
- **No partial fills or laddering arithmetic.** Splitting an order into N tranches over time is DCA,
  which is a scheduler concern layered on the time trigger.

---

## Tests

`packages/orders/test/orders.test.ts` covers each trigger's fire and wait paths, the missing-price
case, the event-after-creation rule, the wrong-event-kind case, expiry winning over everything,
closed orders not re-evaluating, validation of size, slippage, price, price age, numeric domains and
position binding, and the trailing stop's high-water behaviour including the exact drawdown that
triggers it. It also pins the refusals above: an input with no valid clock or event time, unreadable
orders, a trailing buy at creation and at the keeper, and a price-dependent order with no quote
binding or a price from another quote.
