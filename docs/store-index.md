# The event store, indexed

The store is a single append-only JSONL file. That is the right shape for proving a loop without
choosing a database, and the wrong shape for answering a query: `tradesFor` used to scan every event
and sort on each call, and `all()` copied the whole array for every request that touched it.

---

## What changed

| Method | Before | After |
| --- | --- | --- |
| `tradesFor(mint)` | scan all events, filter, sort | map lookup, sort within the mint |
| `all()` | copy always | unchanged; it is the safe API |
| `snapshot()` | - | **new**: the internal array, documented read-only |
| `lastEvent()` | `all().slice(-1)` | **new**: one index, no copy |
| `tradeCountFor(mint)` | - | **new**: count without building trades |

The mint index costs one map because appends are already in slot order, and it is rebuilt from the
file on construction - so a restart is correct by construction, not by a repair step.

---

## Why snapshot() exists

`all()` copies, which is correct and O(n) per call. The server calls it on every `/trades` and
`/metrics` request, so a read path needs a way to avoid the copy.

Handing out the internal array is an invitation to mutate it, so the method is named for what it is,
typed `readonly`, and documented. `all()` remains the safe default; `snapshot()` is the escape hatch
for code that has no business writing.

---

## What it does not do

- **No eviction.** The file and the index grow forever. A real deployment needs retention or a
  database; this is deliberately still a file.
- **No write batching.** `append` writes synchronously per call; the scheduler calls it once per
  batch, which is the natural unit.
- **No concurrency control.** Two processes appending to one file will interleave. The scheduler doc
  already says one writer.

---

## Tests

Six, on the index rather than the file format: per-mint ordering, rebuild on reload, duplicate
suppression, snapshot-versus-copy semantics, `lastEvent` including the empty case, and non-trade
events staying out of the mint index.
