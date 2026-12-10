# Indexer invariants, and the one that had to stay a diagnostic

A decoder bug that files a trade under the wrong mint corrupts a chart quietly. The obvious guard is
"the mint must appear in the transaction's account keys" - and it is **wrong for real data**, which is
why it is a counter rather than a gate.

---

## The check

```text
for each decoded trade:
  if the transaction has account keys and the mint is not among them
    stats.unverifiedMint += 1        // counted
    trade is still indexed           // not skipped
```

---

## Why it does not gate

A PumpSwap swap event names a **pool**, not a mint: the decoder resolves it through a caller registry
(F68). A correctly decoded PumpSwap trade can therefore have **no mint in its account list at all**.

Skipping on that signal would discard valid trades at exactly the moment a token graduates - the seam
the whole read path is built around. A check that is right most of the time and destroys the
interesting case is not a check.

So it counts. A stream where `unverifiedMint` is most of `indexed` means a decoder is producing mints
from nowhere; a stream where it is zero means every mint was also a key. Both are facts, and neither
is an error.

---

## The other invariants, for contrast

| Invariant | Gate or count | Why |
| --- | --- | --- |
| reverted transaction | **gate** | it never happened |
| expired order | **gate** | it cannot land |
| missing trader | **count** | a trade without a wallet is still a trade |
| unknown pool | **count** | the mint is unknown, not the trade |
| unverified mint | **count** | a pool-named trade is valid |

The rule the table encodes: **gate when being wrong means acting on something false; count when a
false negative costs data.**

---

## Tests

Two new ones: a mint present in the keys scores zero and indexes; a pool-named trade scores one and
**still indexes**, which is the assertion that matters - the diagnostic must never become a silent
filter.
