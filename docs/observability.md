# Local observability

Prompt 32 adds operational evidence to the private, read-only/synthetic reference
services. There is no external exporter, vendor SDK, network acquisition, or new
third-party runtime dependency. Counters and health observations describe this
process and its local stores; neither a green probe nor a fresh checkpoint proves
chain completeness, finality, trading safety, or production readiness.

## Configuration and privacy boundary

- Structured logs go to local stderr by default (one JSON object per line).
  `@bark/telemetry.createLogger(component, { sink, now })` accepts an optional
  local writer of the already-redacted JSON string and a test clock.
- `BARK_METRICS_ENABLED=1` is the **only** value enabling the Prometheus scrape,
  evaluated at server construction. Unset, empty, or any other value disables it.
  `GET /metrics` always requires an explicitly **admin**-scoped verified key;
  read/trade scope alone is insufficient. The enabled response is
  `text/plain; version=0.0.4; charset=utf-8`, with no-store caching. The former
  HTTP JSON percentile snapshot is replaced; the legacy bounded local collector
  remains available programmatically.
- `BARK_LOG_WALLET_SALT` is an optional, private, high-entropy,
  deployment-specific salt (at least 32 non-whitespace-trimmed characters).
  An explicitly designated address-shaped wallet association is HMAC-SHA256
  under this salt, with domain separation, emitted as `wallet:<hex>`. Without
  a salt, or with a short/invalid value, it is redacted. Host injection of the
  salt is available for deterministic synthetic tests. The salt is never logged
  or committed. Rotation intentionally breaks cross-salt linkage; a pseudonym
  is **not** anonymous data. Addresses, wallet associations, account/user IDs,
  signatures, source IDs and request IDs are never metric labels.
- Mandatory redaction precedes every built-in JSON sink. Known metadata
  vocabularies and numeric diagnostic counters are allowed; arbitrary strings,
  dynamic keys, bodies, headers, auth, credentials, paths, and exceptions are
  omitted or replaced with `[REDACTED]`. The existing support secret detector
  provides an additional rejection check (a negative match does not certify
  safety). Unknown routes collapse to `<unmatched>`; only registered route
  templates may be written. Bounded plain-data projection avoids evaluating
  getters, proxies, custom JSON serialization or recursive cycles. A failure
  in logging or metrics is non-authoritative and cannot change a dispatch or
  persistence result. Hosts must use the redacted logger for any injected sink;
  custom host diagnostics outside these interfaces are not collected or treated
  as safe.
- The demo serving script is a local-only, protected legacy entrypoint; it
  prints an ephemeral dev credential to its operator as documented, not a
  telemetry record. Do not collect its startup output or use it for a shared or
  public deployment. The shared domain repositories and protected money-moving stores are not instrumented
by this local event/label/pipeline change. No production data collection, retention/access schedule,
  identity linkage or export is approved by this change. F14/Q05, Q08/Q09 and
  independent F13 review are still open; do not infer legal or deployment
  clearance from these local tests.

## Log envelope and trace correlation

| Field | Meaning |
| --- | --- |
| `level` | `debug`, `info`, `warn`, `error` (fixed vocabulary) |
| `time` | UTC ISO-8601 timestamp from the logger clock; null if unknown |
| `component` | Fixed component name (server, projection, runner, scheduler, event-store, label-store, pipeline-store, or telemetry/indexer) |
| `requestId` | Server-generated opaque ID or pipeline-run ID; null outside an observed context |
| `event` | Fixed event name below |
| `fields` | Small structured projection of event-specific counts, codes and approved labels only |

A server generates a fresh request ID, sends it as `X-Request-Id`, uses it for
its existing error envelopes and handler ports, and propagates it into
asynchronous local work with `AsyncLocalStorage`. Inbound IDs are not trusted.
A standalone projection or runner batch generates an ID if no request context
exists. The legacy scheduler retains the same trace through retries and durable
marker cleanup, and creates a new one for the next batch.
Correlate stage and local store events by ID, not wallet or message. Local
background work is not a cross-process distributed trace.

## Event inventory

| Event | Component | Fields and meaning |
| --- | --- | --- |
| `request.start` | server | method (GET, POST, or other), registered route or unmatched; admitted/early-rejected request start |
| `request.end` | server | same method/route, observed status or null, durationMs (monotonic elapsed), fixed errorCode or null, outcome finished/aborted; one terminal record per request |
| `pipeline.start` | projection, runner | processing started; runner includes venue, stage legacy-source and delivered count |
| `pipeline.stage` | projection, runner | stage, count, optional allowlisted venue (see metric stages) |
| `pipeline.quarantine` | projection, runner | stage, count, optional venue; decoder quarantine observations, never quarantined contents |
| `pipeline.checkpoint` | projection | stage checkpointed, count newly created/advanced partitions after acknowledged save, checkpointCount total recorded partitions |
| `pipeline.end` | projection, runner | completed run; runner includes venue, stage legacy-persisted and newly added count; does not certify completeness |
| `pipeline.failure` | projection, runner/scheduler | stage failed/legacy-failed/legacy-scheduler-failed and count 1; runner/scheduler include venue, scheduler fixed errorCode internal; no exception text |
| `store.write_failed` | event-store, label-store, pipeline-store | failed I/O operation, original failure propagated to caller; store label; event/label stores also include fixed operation and optional aggregate counts |
| `store.read_failed` | event-store, label-store, pipeline-store | local read/I/O failure; store label; event/label stores also include fixed operation |
| `store.poisoned` | event-store, label-store, pipeline-store | observed corrupt, conflicting, torn, rejected or uncertain data/write; optional malformedRows, conflicts or rejectedRows (counts only) |
| `store.recovered` | event-store, label-store, pipeline-store | observed successful recovery or I/O following failure; not proof of absent historical gaps |

Store labels are included in every store diagnostic. Store operations are fixed: load, append, recover, history_gaps, decode_failures,
pending_batch, clear_pending, history_status, save. Pipeline store diagnostics
distinguish failed reads from malformed header/checksum/schema; an invalid
caller candidate rejected before persistence is not a disk-write failure.
The scheduler legacy diagnostic callback receives only a fixed message and bounded
filesystem errno category (otherwise internal), never exception text, stack or
cause. Its local status `lastError` is the same bounded category, or null
when no current failure is observed; the public health projection still
reduces a failure to `internal`. Store coverage conflicts may still have
the pre-existing safe aggregate warning. Retries and repeated observations
may increment diagnostic counters again; they do not represent distinct
incident identities.

## Metric inventory

Scrape from a trusted local operator using an already-authorized admin
credential through an authorization header. Never put credentials in a URL,
CLI argument, log, or example configuration. Exposition follows Prometheus
text format, version 0.0.4. Values are local lifetime-process observations,
reset on restart, and absent series are not implied zeroes. No sampling
reservoir is required for the histograms.

| Metric | Type | Labels | Meaning |
| --- | --- | --- | --- |
| `bark_http_requests_total` | counter | route, status_class | terminal HTTP observations; classes 1xx–5xx or unknown (aborted/no completed status) |
| `bark_http_request_duration_seconds` | histogram | route; le on buckets | cumulative count at <= 0.005, 0.01, 0.025, 0.05, 0.1, 0.25, 0.5, 1, 2.5, 5, 10, +Inf seconds; _sum seconds, _count observations |
| `bark_pipeline_events_total` | counter | stage, venue | work/observations by stage and allowlisted venue (all for aggregate, unknown for unknown/unrecognized) |
| `bark_store_events_total` | counter | store, event | local diagnostic observations: store event/label/pipeline; event write-failed/read-failed/poisoned/recovered |

For `bark_pipeline_events_total` the stage labels are:

| Stage | Count |
| --- | --- |
| source | source snapshot rows read (including out-of-window rows) |
| deduplicated | compatible, already-seen in-window rows skipped |
| decoded / quarantined / unknown-program / disabled-program | newly classified observations, per recognized venue or unknown; attempts, not durable counts |
| persisted | new records admitted after the first durable save |
| checkpointed | partitions newly created or advanced after the second durable save |
| projected | decoded durable records in the rebuilt snapshot (replay workload, not delta) |
| failed | failed runs (one each) |
| legacy-source | transactions delivered to the legacy runner preparation stage |
| legacy-decoded | transactions with decoded trades, from indexer stats.indexed |
| legacy-quarantined | transactions with exhausted decoder attempts (observed zero is recorded) |
| legacy-deduplicated | duplicate envelopes within a batch |
| legacy-persisted | newly added occurrences after event append acknowledgement |
| legacy-failed | failed runner preparation/write attempts |
| legacy-scheduler-failed | failed scheduler attempts, including fetch and marker failures; may overlap legacy-failed, do not sum as distinct incidents |

The venue vocabulary is fixed to pumpfun, pumpswap, meteora-dbc,
meteora-damm-v2, raydium-launchlab, raydium-cpmm, bags, raydium, meteora, bark,
all, and unknown. Other stage/store/event strings collapse to unknown;
arbitrary strings cannot register metric series. HTTP routes have at most
`unique registered route templates + 1` values, each with six status classes
and fourteen histogram series (including sum/count). Pipeline stage/venue
and store/event products are also finite; there is no series allocated per
address, user, request, provider URL or arbitrary path. A single shared
process registry is used by default; a host may explicitly share the same
`createObservabilityMetrics()` instance between server, local stores and
pipeline for test or instance isolation.

## Verification limits

Prompt 56 adds seeded property regressions to
`packages/server/test/observability.synthetic.test.ts`.
They exercise every structured event and level, the default stderr sink,
legacy log formatting, both metric collectors, HTTP error envelopes,
health and scheduler diagnostic boundaries. Fixtures are inert lexical stand-ins:
API and bearer tokens, webhook path/query fragments, RPC URLs with keys,
invented word runs, and repeated base58 symbols. A separate cardinality
regression feeds both collectors 10,000 distinct generated paths and all
registered templates; only templates and the unmatched bucket survive.
These finite regressions do not prove that arbitrary diagnostics are safe.
Local application exceptions still propagate to their in-process callers;
do not print them or bypass the redacted diagnostic boundary.

## Health

`GET /health` includes legacy aggregate event/history/indexer fields and
`components.store`, `components.indexer`, `components.pipeline`. Component
states distinguish store `stale-unknown` and indexer
`starting`, `stopped`, `failed`, `stale`, `unknown` and `ok`. Missing
observations are unknown (null for unavailable numeric values). An independent
failing probe reports failure without returning internal error strings or
diagnostic payloads; public lastError is null or the fixed `internal` indicator.
The aggregate status is local operational observation, not a chain coverage or
finality guarantee. A configured indexer must have successfully completed a
cycle within its configured freshness window to be ok. An absent optional
component does not invalidate a healthy reader-only local store. A separate
writer's appends are refreshed on read, or health marks the store stale-unknown.
See [health contract](health.md).

A host may pass `pipeline: observer` or a `ProjectionPipelineFeed` to the server.
Retain one `PipelineObserver` across runs (pass as `PipelineOptions.telemetry`).
For slot lag, a caller must explicitly pass `observedTip: { chain, slot }`
from an observed finalized tip for the run's source; no background tip query
or inferred tip from a requested window. Lag is the maximum observed distance
to checkpoints in that matching source/chain among known partitions.
Absent/inconsistent tip, absent checkpoint or failed run means unknown.
`lastCheckpointAgeSeconds` measures wall-clock age of the last acknowledged
checkpoint advance in this process, not age since a poll/replay. No-op
replays do not refresh it; restart loses the time observation, and unknown or
invalid time yields null. The scheduler's legacy `lagSeconds` reports age
since last successful batch, not slot lag.

## Operator runbook (local read paths)

1. **Lag or stale checkpoint.** Check whether the source/chain tip and
   checkpoint time are available; unknown is not current, and polling success
   is not finalized coverage. Compare lag/age trends with process uptime,
   recent stage counts and failure logs. Inspect known gaps, source bounds and
   configuration locally; leave reads marked incomplete while investigating.
   Retry only the bounded synthetic source with the existing replay contracts.
   Do not move checkpoints forward by hand, restart blindly, or infer finality.
2. **Quarantine growth.** Compare deltas of classified quarantine versus
   decoded/unknown-program/disabled-program attempts for the same venue.
   Review decoder registry and provenance in the restricted local source
   data, never paste records, private messages, keys or URLs into logs.
   Treat retries and resets separately. Keep records quarantined; use
   reproducible synthetic decoder regressions before replaying, never drop
   evidence to improve counts.
3. **Store poisoning or write failure.** Stop the affected writer/consumer
   from advancing on an uncertain result; inspect local disk health, capacity,
   permissions and known aggregate history gaps without publishing filenames
   or payloads. Preserve the affected snapshot/journal for authorized review.
   Use existing validated reopen/recovery/replay contracts in a separate
   synthetic data directory first. Recovery logs acknowledge local observations
   only; reconcile counts and gaps before resuming local work. Do not delete
   corrupt rows, promote a checkpoint, or convert unknown history into zero
   events.
4. **No scrape or no logs.** Verify the exact env setting at process startup,
   admin scope, route window and the local sink. Missing telemetry does not mean
   an operation failed or succeeded; inspect the authoritative durable outcomes.
   Rotate credentials/salt out of band if exposed; restrict local log access
   and decide any retention policy only under F14/Q05.

Product analytics (consented categorical observations, not operational or
financial metrics) has a separate [synthetic event and count contract](product-analytics.md).

## Reference SLOs and alert rules (S115)

The admin scrape also samples the same independently validated local health
observations when requested. These are gauges, not lifetime counters:

| Metric | Labels | Meaning |
| --- | --- | --- |
| `bark_ingest_lag_slots` | none | Latest explicitly observed matching source/chain tip-to-checkpoint lag, when pipeline state is ok |
| `bark_view_freshness_age_seconds` | view | Local age of an observed view: journal-events (newest accepted event time), indexer-cycle (last successful cycle, including stale successful cycle) or projection-checkpoint (last acknowledged advance) |

Unavailable, contradictory, failed or unobserved inputs omit the sample;
a restart does not reconstruct lost observation times. No per-token or
per-product freshness or contemporaneous chain-head claim follows from
these local views. Synthetic/localnet API scrapes require the trusted
`synthetic="true"` collector target label; the server's existing metric
wire format does not infer source provenance. The [alert runbook](runbooks/alerts.md)
describes the synthetic reference design and first actions, manual offline
drift/frontier status metrics and a separate opt-in synthetic check. Reference
thresholds and rule expressions are verified with synthetic test inputs only;
deployable policy, rule and dashboard artifacts require a scope-authorized
follow-up. No vendor dependency, production policy, external service or
qualifying evidence is added.
