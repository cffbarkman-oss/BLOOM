# Health

`GET /health` reports local operational status, not a readiness, finality or
safety attestation. It retains aggregate `events`, `history`, `lastEventAt`,
and `indexer` and adds `components` with independent store, indexer and
projection pipeline observations.

| Field | Meaning |
| --- | --- |
| status | degraded upon observed failure or a known coverage problem; unknown if the local store or a configured component state cannot be observed; otherwise ok (absent optional components remain unknown independently) |
| events, lastEventAt | observed local store count and last event time; null if unavailable |
| history | aggregate coverage facts, not signatures/payloads; null if unavailable; unknown status and unverified finality remain explicit |
| indexer | null if no indexer or status cannot be read; otherwise running, runs, consecutiveFailures, lastSuccessAt (ms, null if invalid or unobserved), lagSeconds, lastError (null or internal), lastBatch, pendingTransactions |
| components.store.state | local read/write/poisoning observation |
| components.indexer.state | local scheduler observation (degraded when stopped or failing; unknown when absent, starting or unobserved) |
| components.pipeline.state | local projection processing observation (unknown if absent/unobserved) |
| components.pipeline.lagSlots | explicitly observed matching tip-to-checkpoint distance, or null |
| components.pipeline.lastCheckpointAgeSeconds | time since last acknowledged observed checkpoint advance, or null |

Component states are ok/degraded/unknown. A failed component probe reports
degraded without echoing an internal exception. The legacy indexer lagSeconds
is wall-clock age since its last successful batch, not slot lag. Pipeline
slot lag and checkpoint age cannot be derived from an event count, requested
fixture window, or successful poll. Last checkpoint time is a process-local
observation, not reconstructed from persisted slots on restart.

The legacy lastBatch keeps seen, indexed, failed, unclassified,
unclassifiedReasons, deduped, stored, duplicates, unverifiedMint, versions.
Only aggregate counts and known diagnostic categories (or an aggregate other
bucket) appear. A missing successful batch is null. These exact contract fields
are tested in `packages/server/test/health-contract.test.ts`.

See [observability](observability.md) for the trace, metrics and runbook.
