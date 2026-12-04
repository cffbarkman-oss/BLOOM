# Health

`GET /health` reports local operational status, not a finality, coverage or
safety attestation. A response (HTTP 200) proves that the server answered;
the verdict describes the observed store and any configured components.

| Field | Meaning |
| --- | --- |
| status | degraded upon an observed failure, stopped/stale indexer or known coverage problem; unknown if the store is stale/unavailable or a configured component is starting/unobserved; otherwise ok (absent optional components remain unknown independently) |
| events | observed distinct local event occurrences, null if unavailable |
| newestEventTime | maximum accepted event block time (Unix seconds), null if unavailable or no event; cannot move backwards on historical append |
| lastEventAt | compatibility alias for newestEventTime (previously the time of the last appended occurrence) |
| lastAppendedAt | block time (Unix seconds) of the last accepted persisted JSONL row in append order, including compatible enrichment; may move backwards on backfill. Duplicate no-ops and rejected malformed/conflicting rows do not advance it. Null if unavailable or no accepted row. |
| history | aggregate coverage facts, not signatures/payloads; null if unavailable; unknown status and unverified finality remain explicit |
| indexer | null if no indexer or its status cannot be read; otherwise running, runs, consecutiveFailures, lastSuccessAt (ms, null if invalid or unobserved), lagSeconds, freshnessWindowMs (ms, null if no valid policy), lastError (null or internal), lastBatch, pendingTransactions |
| components.store.state | ok/degraded/unknown/stale-unknown, describing the local read/write view |
| components.indexer.state | ok/starting/stopped/failed/stale/unknown, describing the observed scheduler |
| components.pipeline.state | ok/degraded/unknown, describing local projection processing |
| components.pipeline.lagSlots | explicitly observed matching tip-to-checkpoint distance, or null |
| components.pipeline.lastCheckpointAgeSeconds | time since last acknowledged observed checkpoint advance, or null |

## Store observations and separate writers

The reference JSONL store permits a single writer per path, with one or more
readers. A running reader checks the event file's identity, size and modification
metadata before reads; it does not require a server restart for an ordinary
append by a separate writer. Ordinary growth of the same file within the
16 MiB refresh bound is re-read and validated, then a replacement view is
published as one observation.
A reader does not write, repair or truncate the producer's file as part of
refresh. If a consistent refresh cannot be established (for example a file
disappears, is replaced or truncated, has changed metadata at the same
size, changes while being read, has an incomplete tail or exceeds the bound),
the last verified
view may remain available to data routes, but health reports
`components.store.state: "stale-unknown"` and null event count, recency and
history. Do not interpret such data routes as current. Resolve the storage
problem or deliberately reopen the store; do not start a second writer.
Malformed or conflicting persisted data is degraded, not a healthy
coverage observation. This is a bounded local read mechanism, not a
multi-writer database, a detector for every possible external in-place
rewrite, a power-loss durability guarantee or a pagination snapshot across
requests. Startup loading and writer recovery retain their existing full
journal behavior.

Both recency fields are event times, not the wall-clock time an append reached
disk (the existing journal does not persist an ingest timestamp).
`newestEventTime` is monotonic across accepted appends, including historical
backfill, and reconstructs on reopen. Neither timestamp measures the age of
the remote chain head.

## Indexer observations

An absent indexer is unknown, even if an external writer updates the store.
A configured indexer is:

- **starting**: running, no successful cycle yet and no observed failure;
- **stopped**: explicitly not running after an orderly stop;
- **failed**: an observed retry error, terminal scheduler fault or thrown
  status probe;
- **stale**: otherwise healthy running indexer whose last successful cycle
  exceeds its configured freshness window;
- **unknown**: missing, invalid or contradictory observations, including
  external adapters that supply no valid freshness policy;
- **ok**: running, at least one successful cycle, no observed consecutive
  failures or current error, and a valid observed success timestamp within
  the freshness window (inclusive).

The reference scheduler accepts a positive safe integer
`SchedulerOptions.freshnessWindowMs`. Its default is the larger of 30 seconds
and three times the configured polling interval. External status adapters must
provide a positive integer `freshnessWindowMs` to report current success.
An empty but successfully completed poll counts as a successful cycle.
A failed persistence step does not. The window uses elapsed wall-clock
milliseconds at the server's whole-second clock resolution; a timestamp in
the current second is considered observed, later seconds are unknown. The
legacy indexer `lagSeconds` is rounded wall-clock age since the last
successful cycle, not slot lag. Known coverage problems may degrade the
aggregate even when the indexer itself is ok.

A failed component probe reports degradation without echoing internal
exception text. Pipeline slot lag and checkpoint age cannot be derived from
an event count, requested fixture window or successful poll. Last checkpoint
time is a process-local observation, not reconstructed from persisted slots
on restart.

The legacy lastBatch keeps seen, indexed, failed, unclassified,
unclassifiedReasons, deduped, stored, duplicates, unverifiedMint, versions.
Only aggregate counts and known diagnostic categories (or an aggregate other
bucket) appear. A missing successful batch is null. These exact contract
fields are tested in `packages/server/test/health-contract.test.ts`.

See [observability](observability.md) for the trace, metrics and runbook.
