# The runner

The smallest thing that can be called a system: events in, a page out, and the only durable state is
a file.

It exists to answer one question before any infrastructure is bought: **does the chain of contracts
actually produce a product when connected?**

---

## Three pieces

| Piece | Does | Does not |
| --- | --- | --- |
| FileEventStore | appends events idempotently to JSONL, reloads, serves trades per mint | index, validate or aggregate |
| runOnce | indexes a batch and persists it | schedule, retry or poll |
| pageFromStore | builds candles from stored trades and composes a token page | fetch, score or recommend |

---

## Two decisions worth stating

**Bigints are stored as decimal strings.** JSON has no integer type wide enough for lamports, and a
store that silently rounds token amounts is worse than no store. The round trip is tested.

**A torn final line is skipped, not fatal.** A process killed mid-append leaves a partial line;
refusing to load the store because of it would turn a crash into data loss.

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

- **Not a server.** There is no HTTP here; @bark/api defines the routes and nothing serves them yet.
- **Not a scheduler.** No polling, no websocket, no backfill.
- **Not durable in any serious sense.** A JSONL file is a proof of concept that survives a restart,
  not a store with transactions, indexes or retention.

Those three are exactly the "now" items in the build plan, and they are cheaper to build once this
loop has shown the contracts connect.

---

## Tests

Five tests cover the append/reload round trip with bigint preservation, idempotent replay, filtering
and ordering trades by mint and slot, recovery from a torn line, and composing a page from stored
trades.
