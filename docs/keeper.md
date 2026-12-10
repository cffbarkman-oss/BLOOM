# The keeper loop

An evaluator with no caller is a claim; a tick with a caller is a system.

~~~ts
tick(orders, market, state) -> { fired, expired, waiting, state }
~~~

Pure: no clock, no feed, no database. The only state that must survive between ticks is the
trailing high-water mark, which is why the whole function can be replayed in a test.

---

## Three decisions

**Fires are ordered by creation time, then id.** A keeper that reports in a different order each tick
produces non-deterministic logs, and non-deterministic logs are why people stop trusting a trading
system.

**A trailing order's exit condition is the trailing stop - its base trigger is not evaluated.** The
first version let a trailing sell fall through to its immediate trigger when the stop had not been
hit, which would have executed a protective sell on the first tick. A test caught it; the fix is to
continue after the trailing branch.

**State is returned, never mutated.** The input state object is unchanged after a tick, so a caller
can retry, fork or replay without corrupting the previous run.

---

## What crosses a tick boundary

| Value | Carried? | Why |
| --- | --- | --- |
| trailing high-water mark | **yes** | cannot be derived from one price reading |
| order status | no | the caller owns order lifecycle |
| last event | no | supplied fresh each tick by the market snapshot |

Putting anything else in the state would make ticks order-dependent, and order-dependent ticks are
how two keepers in one process drift apart.

---

## What it does not do

- **No persistence.** The caller stores orders and trailing state.
- **No execution.** A fire is an intent; sending belongs to the execution layer, which already has a
  state machine and a settlement reconciler.
- **No scheduling.** The caller decides the cadence, because a keeper's cadence is a cost decision
  measured in RPC calls per second.

---

## Tests

Nine keeper tests plus the ten evaluator tests cover firing, ordering, expiry, closed orders, the
high-water mark across three ticks, the no-price wait, the trailing-without-fallthrough rule,
immutability of the input state, and the empty tick.
