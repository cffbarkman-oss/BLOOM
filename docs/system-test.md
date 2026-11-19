# The system test

Every package has its own tests. What none of them prove is that the outputs actually **feed the
next stage**. This runs the whole chain on shared fixtures, in one process, with no network, no
database and no clock:

~~~text
index two trades → store them → build candles → extract fills → compute a position
     ↘ derive a creator label → store and resolve it
     ↘ sign a claim by the same wallet → verify it
     ↘ snapshot the market → tick a keeper → compose a page
~~~

If this file needs infrastructure to run, the seams were designed wrong.

---

## Why one scenario instead of more unit tests

A unit test proves a function works on inputs someone chose. It cannot catch the case where stage
three expects a field stage two stopped producing - that failure appears at runtime, in a screenshot,
or in a user report.

The scenario asserts the joins:

| Assertion | What it catches |
| --- | --- |
| 2 events stored | indexing and persistence agree |
| candles ≥ 1 | the chart reads the same trades |
| 2 fills, 500 realized | PnL reads the same events and gets the arithmetic right |
| label matches /^creator of DezXAZ/ | labels derive from the launch, not from a heuristic |
| claim verifies | the **same wallet** that traded can prove it created the token |
| keeper fires o-1 | the snapshot came from the stored price |
| page phase is curve | the page composes from the same store |

That fifth assertion is the reason the scenario exists. It only holds if the trader address is the
keypair's own public key - the first version hard-coded an address, and the claim correctly failed to
verify. A unit test of either half would have passed.

---

## Determinism

The scenario runs twice and compares the reports. A pipeline whose output changes between identical
runs is not testable, and in a trading product it is not trustworthy either.

---

## What it still does not prove

- **Nothing live.** No RPC, no validator, no provider. This proves the code composes, not that it
  works against the network.
- **No concurrency.** One trader, two trades, one order. Race conditions and ordering under load are
  not exercised.
- **No failure injection.** Every stage succeeds; the error paths are tested individually, not
  together.

---

## Tests

Two tests: the full chain's eight assertions, and a determinism check that runs it twice.
