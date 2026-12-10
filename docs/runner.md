# The runner

The smallest thing that can be called a system: events in, a page out, and the only durable state is
a file.

It exists to answer one question before any infrastructure is bought: **does the chain of contracts
actually produce a product when connected?**

---

## Three pieces

| Piece | Does | Does not |
| --- | --- | --- |
| FileEventStore | validates restored envelopes, appends and enriches canonical occurrences in JSONL, serves trades per mint | decode chain data or certify finality |
| runOnce | indexes a batch and persists it | schedule, retry or poll |
| pageFromStore | builds candles from stored trades and composes a token page | fetch, score or recommend |

---

## Two decisions worth stating

**Bigints are stored as decimal strings.** JSON has no integer type wide enough for lamports, and a
store that silently rounds token amounts is worse than no store. The round trip is tested.

**A torn final line is skipped, not fatal.** A process killed mid-append leaves a partial line;
refusing to load the store because of it would turn a crash into data loss. Read-only opens keep the
file unchanged and report malformed rows as unknown coverage; the next append isolates the torn tail.

## Replay and incomplete history

The [replay contract](replay-contract.md) defines identities, enrichment, conflict handling and legacy
migration. Full persisted envelopes are validated before deduplication; direct typed callers must
supply valid envelopes (the bundled indexer validates them). A compatible replay can append an
enriched observation without adding another logical event. Contradictions preserve first evidence
and record unknown history. Neither an envelope nor this store attests finality.

`startScheduler` and `runOnce` accept `maxDecodeAttempts` (1–10, default 2). A repeatedly throwing
decoder is quarantined by source/signature/slot and stable reason; healthy records in the batch
still proceed. Both consumers record attached fetch gap evidence. The scheduler retains pending
batches in memory and persists identity-only markers before preparation and writes; it clears
the marker only after the event and diagnostic writes succeed. A failed append retries the
prepared write, not the decoder. Pending markers left by a stopped process and append-only gap
journals remain visible after restart. The scheduler rejects orderly stop if delivered work or
known gap evidence remains unpersisted, including a late batch that cannot be written after the
shutdown deadline.

`FileEventStore.historyStatus()` reports unknown inclusive slot ranges, unknown extent, malformed
rows, conflicts, decoder quarantines and ordering uncertainty; see the [server read contract](server.md#read-history-replay-and-pagination).
These are conservative observations, not a certificate of complete history. No automatic success
on a subsequent good batch clears earlier missing evidence. Restore/replay from finalized history
in a separate store and review the evidence before adopting it.

---

## What the demo shows

~~~text
first pass : stored 3, duplicates 0
replay     : stored 0, duplicates 3
store size : 3 events
page       : phase=curve, candles=2, risks=1
~~~

Three transactions in, three events stored, a replay that changes nothing, and a page composed from
what was stored. No database, no queue, no server.

---

## What this is not

- **Not a server.** The runner is library plumbing; @bark/server serves the read APIs.
- **Not a complete backfill.** Scheduling uses an injected recent-window fetcher; complete history requires provider replay.
- **Not a production durability guarantee.** A single-writer JSONL store and sidecars survive ordinary restart, not a qualified transactional database or power-loss proof.

Those three are exactly the "now" items in the build plan, and they are cheaper to build once this
loop has shown the contracts connect.

---

## Tests

Five tests cover the append/reload round trip with bigint preservation, idempotent replay, filtering
and ordering trades by mint and slot, recovery from a torn line, and composing a page from stored
trades.
