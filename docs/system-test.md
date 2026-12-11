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

---

## Where it runs in CI, and why there

The pipeline is ordered by **time to signal**, not by convention:

| Step | Typical time | What it catches |
| --- | --- | --- |
| build | ~30s | a type error anywhere |
| claims check | <1s | a "built" claim without tests |
| index check | <1s | a stale generated package index |
| **selftest** | **~1s** | **a guard that stopped guarding** |
| **system test** | **~2s** | **a broken seam between packages** |
| e2e dry run | ~1s | a broken import chain across all 30 packages |
| full suite | ~90s | a broken function |

A seam break is the most expensive class of failure to debug, and the system test finds it in two
seconds. Running it before the 461-test suite means the failure that matters most arrives first,
while the developer still remembers what they changed.

The two generated-artifact checks run before either test step because they are the cheapest of all:
under a second each, and they catch the two things that make a green build a lie - a claim without
code, and a document that no longer matches the repository.


---

## Failure injection

The happy-path scenario proves the stages connect. The failure scenario proves the pipeline **keeps
going** when they don't - which is a different claim, and the one that matters at 3am.

| Injected failure | Required behaviour | Asserted |
| --- | --- | --- |
| a reverted transaction | skipped, never indexed as a trade | 1 skipped, 1 stored |
| a trade with a zero price | counted as malformed, extraction survives | 1 malformed |
| an order past its expiry | reported expired while a live order still fires | expired: [expired], fired: [live] |
| a claim tampered after signing | fails with a *specific* reason | bad-signature |
| a label with no source | rejected before storage | >0 rejected, 0 stored |

The interesting assertion is the third: an expired order and a live one are ticked **together**, so a
regression where expiry swallows the whole batch fails here rather than in production.

A pipeline that throws on the first bad transaction is as broken as one that stores it, and only a
combined scenario can tell the difference.


---

## The step list is a contract

The harness reports sixteen steps and each one can fail loudly. What it could not catch is a step
being **renamed, removed or replaced by one that trivially passes** - the run would stay green while
proving less.

`--check` compares the step names to `docs/e2e-golden.json` and prints the difference:

```text
e2e step list changed:
  + chart: candles from trades
  - a step that no longer exists
  if this is intentional, run: node scripts/e2e.mjs --dry-run --golden
```

CI runs `node scripts/e2e.mjs --dry-run --check`, so the suite fails if the coverage of the harness
shrinks. **A step that disappears is a guarantee that disappears**, and a green run is exactly when
nobody looks.


---

## One harness, not two

`scripts/runner-demo.mjs` printed a demonstration and asserted nothing. Its two genuinely unique
properties - **replaying a batch stores nothing twice**, and **a page composed from what the runner
stored** - are now steps in `scripts/e2e.mjs`:

| Step | Asserts |
| --- | --- |
| runner: replaying a batch stores nothing twice | second pass stores 0, counts 2 duplicates, store stays at 2 |
| runner: a page composed from the store | phase is curve, one candle, highest risk surfaced |

The demo script is deleted. **A demonstration that cannot fail belongs in a document, not in the
repository's scripts** - and two harnesses mean two places to keep honest.


---

## The skip is in the summary, not just the scrollback

`scripts/validator.mjs` reports that the write path has never run on a validator. That is the
repository's largest unverified claim, and a skip buried in a log is a skip nobody reads.

In CI it now emits a **warning annotation** and writes a line into the run summary:

```text
::warning title=Write path unverified::write path not verified on chain: missing solana, ...
## Unverified in this run
- **write path not verified on chain: missing solana, solana-test-validator, solana-keygen**
```

So a **green pipeline visibly carries the caveat**. The step still exits 0 - a missing toolchain is
not a code failure - but it can no longer be mistaken for a pass.

The distinction this protects is the same one the health endpoint makes with `indexer: null`:
**"not verified" and "verified fine" must never look alike**, and the pipeline is the easiest place
for them to collapse.

