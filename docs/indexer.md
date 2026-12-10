# The reference indexer

The event contract was defined before anything produced it, which is the wrong order for an
interface: a contract nobody implements is a guess. packages/indexer is a deliberately small
implementation that turns RPC transaction responses into envelopes, so the contract is proven
against something real before a database, a queue or a streaming tier is chosen.

---

## What it does

~~~ts
indexTransactions(transactions: RpcTransaction[], { source, decode }): { events, stats }
~~~

Three decisions carry most of the value:

1. **Failed transactions are skipped, not indexed with an error payload.** A reverted swap moved no
   funds; a "trade" event for it would put volume on a chart that never happened.
2. **Null block times are not indexed.** An event without a block time cannot be placed on a chart,
   and inventing one would corrupt every candle after it.
3. **Duplicate ids collapse to one.** Replaying a batch is normal; the stats report how many
   duplicates were seen, so a replay storm is visible rather than silent.

The output is ordered by slot and deduplicated by id using the helpers in @bark/stream, so the
indexer cannot disagree with the contract about identity or ordering.

---

## Stats are part of the API

~~~ts
{ seen, indexed, failed, unclassified, deduped }
~~~

An indexer that reports only "indexed" hides the interesting cases. "Unclassified" is the number
that grows when a new program launches and the decoder does not know it yet - the earliest signal
that Bark's coverage is drifting.

---

## What it deliberately is not

- **Not persistent.** No database, no schema, no migrations. Storage is a deployment decision and
  the shape of the data does not depend on it.
- **Not scheduled.** No polling loop, no websocket, no retry policy. Those belong to a runner.
- **Not a decoder.** The caller supplies a decode function; this package owns the plumbing, not the
  program knowledge.
- **Not complete.** It handles trades only. Launches, graduations, settlements and claims are in the
  event contract but not in this implementation, because a reference implementation that tries to
  cover everything stops being a reference.

---

## Tests

Seven tests cover envelope construction, skipping failed transactions, counting unclassified ones
with a callback, deduplicating a replayed batch, ordering by slot, refusing a null block time, and
the accuracy of the stats object.
