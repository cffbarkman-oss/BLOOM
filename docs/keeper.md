# The keeper loop

An evaluator with no caller is a claim; a tick with a caller is a system.

~~~ts
tick(orders, market, state) -> { fired, expired, refused, waiting, state }
~~~

Pure: no clock, no feed, no database. The only state that must survive between ticks is the
trailing high-water mark, which is why the whole function can be replayed in a test.

Source: `packages/orders/src/keeper.ts` (`tick`, `emptyState`), with the evaluator in
`packages/orders/src/orders.ts` and the market snapshot in `packages/runner/src/market.ts`
(`marketFromStore`).

---

## A fire is an alert, not a trade (B1)

Owner decision B1 (8 Dec 2026) sets the contract for every caller of `tick`:

- **A fire is an alert.** It says the order's condition was met on this input. It is not a signed
  or sent transaction.
- **The order then waits for the user's signature, or it expires.** Bark never signs or sends for
  the user, and never uses a venue mode that takes custody of the user's funds.
- **A stop is not protection.** A stop or trailing stop that fires still needs the user to sign.
  Before that the price can move further, the order can expire, and the signed sell can fail or
  fill worse than the trigger. Nothing here guarantees an exit price.

What the merged code does today:

- `tick` returns decisions and nothing else. It signs nothing, sends nothing and changes no order's
  status. Whatever happens after a fire belongs to the caller.
- The only package that depends on `@bark/orders` is `@bark/integration`, and its scenario only
  reads which ids fired. No package passes a fire to a signer, `packages/execution` or
  `packages/orderentry`.
- `OrderStatus` is `open`, `fired`, `cancelled` or `expired`. It has no separate "triggered,
  waiting for the user's signature" status yet. A caller that marks an order `fired` must still
  treat it as waiting for the signature.

---

## The tick result

| List | What is in it |
| --- | --- |
| `fired` | Orders whose condition was met on this input. Each comes with a reason. |
| `expired` | Orders whose `expiresAt` has passed (`now > expiresAt`). Expiry is decided on the clock alone, before any price check. |
| `refused` | Orders this tick would not decide. Each comes with a reason. A refusal never fires, expires or moves trailing state, and waiting would not fix it. |
| `waiting` | Orders that wait, each with an `evaluation.state` that says why (below). |
| `state` | The trailing high-water marks to carry to the next tick. |

Closed orders (status exactly `fired`, `cancelled` or `expired`) are in none of these lists.

### Why an order waits

Missing evidence is not a checked condition, so `waiting` keeps them apart:

| `state` | Meaning |
| --- | --- |
| `not-met` | The input was usable and the condition was checked. It is not met. |
| `no-price` | The input has no usable price. |
| `stale-price` | The price is older than the order's own `maxPriceAgeSeconds`. |
| `price-age-unknown` | The price has no valid observation time or slot, or is dated after the clock. |
| `source-cannot-observe` | The market source cannot see the order's event (today: verified migration). |

Only `not-met` means the condition was looked at.

### Why an order is refused

- **Mint.** The market input describes exactly one mint (`market.mint`). An order for any other
  mint is refused before anything else is looked at. So is every order on an input with a missing
  or empty mint. One token's price or event can never fire, expire or move another token's order.
- **Quote, venue and pool.** A price is raw quote units per raw token unit, from one trade in one
  pool. A price-dependent order (a price trigger or a trailing stop) names the quote it was set
  against in `order.quote`: `quoteMint`, `venue` and `pool`. It is decided only on a price whose
  `quoteMint`, `venue` and `pool` are all named by the input and equal its own. A price from
  another quote asset, venue or pool, or one that does not say which, is refused, so it never
  fires the order and never sets its trailing mark. A price-dependent order with no quote binding
  is refused too. An input with no price at all has nothing to compare, so the order waits on
  `no-price`.
- **Price age.** A price-dependent order with no `maxPriceAgeSeconds` is refused. It used to fire
  on a price of any age.
- **Trailing buys.** A buy with `trailing` set is refused in v1 (Money 16 A, 11 Dec 2026). Trailing
  stops on sells are unchanged.
- **Bad input.** An input with no valid clock (`now` not a non-negative whole number of seconds),
  or a last event with no valid time or dated after the clock, is refused for every order.
- **Unreadable order.** An order whose fields cannot be read is refused: for example a trigger `op`
  that is not exactly `"above"` or `"below"`, an unknown trigger kind, `trailing: null`, a missing
  creation time, a status that is not one of the four exact strings, or an entry that is no order
  at all. None of these can throw away the tick for the other orders.
- **Duplicate id.** An id passed more than once in one tick refuses every entry with that id that
  is not closed, so two orders never share one high-water mark.
- **Trailing state that does not belong to the order.** A carried mark that names another mint,
  another quote binding, no mint, no binding, or no valid high-water mark is not used. The order
  is refused and the entry is left as carried for the caller to repair.
- **Invalid trailing distance.** A distance that is not a whole number from 1 to 10,000 bps is
  refused. A running stop's mark still rises on usable prices, so a repaired distance measures the
  drawdown from the true peak. Nothing fires from it.

---

## Three decisions

**Results are ordered by creation time, then id.** A keeper that reports in a different order each
tick produces non-deterministic logs, and non-deterministic logs are why people stop trusting a
trading system. An entry with no whole-number creation time sorts last and is refused.

**A trailing order's exit condition is the trailing stop - its base trigger is not evaluated.** The
first version let a trailing sell fall through to its immediate trigger when the stop had not been
hit, which would have fired a sell on the first tick. A test caught it; the fix is to continue after
the trailing branch.

**State is returned, never mutated.** The input state object is unchanged after a tick, so a caller
can retry, fork or replay without corrupting the previous run.

---

## What crosses a tick boundary

| Value | Carried? | Why |
| --- | --- | --- |
| trailing high-water mark, with the mint and the quote binding it was built from | **yes** | cannot be derived from one price reading |
| order status | no | the caller owns order lifecycle |
| last event | no | supplied fresh each tick by the market snapshot |

`KeeperState.trailing` maps an order id to `{ highWater, distanceBps, mint, quote }`. A mark is used
only for an order with the same mint and the same `quoteMint`, `venue` and `pool`. A closed order's
mark is dropped in the first tick that is passed that order closed, alone under its id, with a mark
built from its own mint and binding. A later order that reuses the id then starts from a fresh mark.
A mark is never dropped for an order that is not passed: the caller ticks one mint at a time, so an
absent id is not a closed one.

Putting anything else in the state would make ticks order-dependent, and order-dependent ticks are
how two keepers in one process drift apart.

---

## The market snapshot

`marketFromStore(store, mint, now, quote?)` builds the input from stored events, never from a feed:

- It carries the `mint` it was asked for. Every field is read from that mint's events only. An empty
  mint gives a snapshot the keeper refuses for every order.
- The price is the last stored trade's price at or before `now`, with its observation time and
  slot. It carries the trade's `quoteMint`, `venue` (the event's source) and `pool`, each only when
  the trade names it. An absent or `"unknown"` label stays absent, and the keeper never matches an
  order to it.
- With `quote`, only trades from that quote mint, venue and pool are read, so an order's own pool
  can be priced while other pools of the mint trade. The caller names the pool (the order's own).
  No pool is ranked or merged.
- `lastEvent` is the latest graduation at or before `now`. `migrationSupport` is always
  `"unsupported"`, so a migration order waits on `source-cannot-observe`.

---

## What it does not do

- **No signing, no sending.** A fire is an alert (B1, above). Building, signing and sending a
  transaction are not part of the keeper, and nothing in the repository wires a fire into them.
- **No persistence.** The caller stores orders and trailing state.
- **No scheduling.** The caller decides the cadence, because a keeper's cadence is a cost decision
  measured in RPC calls per second. The caller ticks each mint's orders with that mint's own input.

---

## Tests

`packages/orders/test/keeper.test.ts` covers firing, ordering, expiry, closed orders, the high-water
mark across ticks, the no-price wait, the trailing-without-fallthrough rule, immutability of the
input state and the empty tick. It also pins the refusals above: another mint's input, an input with
no mint or no valid clock, unreadable orders and statuses, a price-dependent order with no age limit
or no quote binding, a price from another quote asset, venue or pool, a trailing buy, a duplicate id,
a carried mark from another mint or binding, and an invalid trailing distance. It checks that each
waiting order says why it waits.
