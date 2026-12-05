# Execution: from quote to settled trade

The report's recommendation was to "reconcile signing and settlement before chasing speed". This
is that boundary, implemented as a network-free state machine so it can be reasoned about and
tested before it is trusted with money.

---

## Why one "failed" state is not enough

A quote can expire before submission. After submission, the poller tracks the signature until it has enough evidence to resolve the order.

| State | Evidence | User action |
| --- | --- | --- |
| expired | Quote or signed order passed its validity height before submission | Request a fresh quote |
| rejected | Sender refused before submission | Inspect the refusal |
| unknown-pending-reconciliation | A lookup returned no usable status | Keep polling the same signature and hold replacement |
| pending | Transaction observed at processed commitment | Await confirmation, including after the height deadline |
| failed | Confirmed or finalized execution error | Inspect the error |
| landed | Confirmed or finalized success | Reconcile settlement |

The last valid block height bounds new inclusion. A lookup after that height can still reveal a transaction included earlier. N1 reserves the definition of an acceptable absence receipt for the owner.

---

## The lifecycle

~~~text
quoted or signed -> expired or rejected
signed -> submitted -> pending or unknown-pending-reconciliation
submitted, pending or unknown-pending-reconciliation -> landed or failed
~~~

Every transition is timestamped and kept in the record's history, because the useful production
question is "how long did it sit in pending" - which is a provider latency measurement disguised
as order state.

Two deliberate restrictions:

1. **Terminal states are final.** A landed or failed order cannot be re-marked. Reading a terminal
   order again is idempotent, so a poller can run without side effects.
2. **State order is enforced.** You cannot submit an unsigned order, and you cannot sign twice.
   Cheap checks now, expensive incidents later.

---

## Settlement

"Landed" is not "did what you were told". reconcileSwap(intent, observed) compares the intent
against balance deltas and returns one of:

- **filled** - output met the minimum and input matched the intent
- **shortfall** - output below the minimum; a guarantee broken, never normal
- **partial** - less input consumed than requested
- **excess-input** - input debit exceeded the intent while output met the minimum
- **empty** - no balance movement in either mint

The report carries the excess input in base units even when the output also falls short.

The report also asks for realised slippage, so the result carries realisedFractionOfQuote when the
caller supplies the quoted output.

---

## What this does not do

- It does not poll. Callers feed it getSignatureStatuses results; that keeps the state machine
  usable in a browser, a worker, or a test, and lets Bark choose its own cadence.
- It does not hold keys. Signing happens in the wallet; this records that it happened.
- It does not claim settlement from a provider response. A Jupiter execute result is a status,
  not a fact about balances - which is exactly why reconciliation is separate.

---

## Restart

The single-writer file store restores orders and signatures into the reconciler before it accepts new requests. Duplicate request IDs remain reserved, and unresolved signatures return to the poller. [Order store](order-store.md)
