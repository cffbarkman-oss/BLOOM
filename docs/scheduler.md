# The indexer scheduler

`runOnce` indexes one batch when someone calls it. That is enough for a test and useless for a
deployment: the store only grows when a human or a cron job pokes it. This is the loop.

~~~ts
startScheduler({ store, fetchBatch, decode, source, intervalMs, maxBackoffMs?, sleep?, now?, onError? })
  -> { stop(), status() }
~~~

---

## Three properties, each fixing a specific 3am failure

1. **Backoff on failure with a ceiling.** A provider outage should not become a request every 200ms,
   and it should not silently stop either. The delay doubles per consecutive failure and caps at
   `maxBackoffMs` (default: 30s or the configured interval, whichever is larger).
   Both delays must be positive integer timer values no greater than 2,147,483,647ms,
   and the backoff ceiling must be at least the regular interval.
2. **Status that distinguishes running from healthy.** A scheduler that is looping and failing and
   one that is idle look identical from outside until the status says which:
   `{ running, runs, failures, consecutiveFailures, lastRunAt, lastSuccessAt, nextDelayMs, lastError }`.
   `lastError` is a bounded filesystem errno category (otherwise `internal`),
   not an exception message. It is null after a successful cycle.
3. **Stop that waits.** Stopping mid-batch must not write half a batch and must not return before the
   write finished. `stop()` awaits the in-flight run; a batch that was already fetched is stored,
   not dropped.

---

## A bug the tests found - in the tests

The first version of the test suite hung, and the cause was instructive: an injected `sleep` that
resolved immediately let the loop spin on microtasks, which starved the timers the test's
`waitFor` helper needed. The scheduler was correct; the fixture was not.

The fix was to make every fake `sleep` yield a macrotask. It is worth recording because "make the
test faster by resolving instantly" is exactly how a real timer-starvation bug would hide.

---

## What it does not do

- **No pagination or cursor.** `fetchBatch` returns what it returns; the caller owns where the next
  batch starts. A persisted cursor is database work.
- **No leader election.** Two instances would index the same range twice. The store tolerates it only
  as far as its dedupe does; a real deployment needs one writer or an idempotency key.
- **No metrics.** `status()` is a snapshot for a health endpoint; wiring it to `/metrics` is the
  next step, not this one.

---

## Tests

Four, with a fake clock and a yielding sleep: batches indexed until stopped, backoff doubling and
capping on repeated failures, status separating running from healthy after a recovery, and a stop
that waits for an in-flight batch rather than dropping it.
