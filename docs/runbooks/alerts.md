# Reference SLOs and alert response

[Metric inventory](../observability.md),
[health contract](../health.md), [program drift](program-drift.md) and
[indexer](indexer.md). No vendor SDK, collector, pager, background job,
deployment or production service is installed by this change.

## Synthetic design and interpretation

The objectives below describe **synthetic test dimensions**, not a shipped SLO
policy, measured production SLAs or approved field-specific freshness limits.
Deployable policy, rule and dashboard artifacts are blocked by S115 scope and
require a separately authorized Sol prompt. Numeric limits are supplied by the local test fixture, not defaults or
extrapolations from the [offline benchmarks](../performance.md). Q09 and independently qualified
availability, coverage and freshness evidence remain necessary for real release
policy. Do not activate money paths or change a fail-closed default to clear
an alert.

| Objective | Good observation | Budget basis |
| --- | --- | --- |
| HTTP availability (each of health, trades, token search) | terminal 2xx response | observed requests |
| HTTP duration, per route | within the selected emitted histogram bucket | observed durations (p95) |
| Ingest lag | at or below the supplied slot limit | observed evaluation minutes |
| Journal-events freshness | at or below the supplied age limit | observed evaluation minutes |
| Indexer-cycle freshness | at or below the supplied age limit | observed evaluation minutes |
| Projection-checkpoint freshness | at or below the supplied age limit | observed evaluation minutes |
| Devnet drift report freshness | validated enabled complete report within supplied age limit | observed evaluation minutes |
| Frontier register freshness | validated current register observation within supplied age limit | observed evaluation minutes |

Availability is HTTP transport/application response availability, not health
readiness: a degraded health payload still answers 200. All non-2xx outcomes,
including 4xx, aborted and unknown HTTP statuses, are misses for this reference
slice. The synthetic health check independently requires an observed healthy
store. No encountered successful class in measured traffic is a zero good fraction.
Each encountered counter needs at least two scrape samples; a single
sample has an unknown delta. Reject incomplete class sums.
**No traffic or no observations is unknown**, never a passing fraction.
Latency uses the selected cumulative histogram bucket and count for the
error-budget fraction; histogram quantile interpolation estimates p95 on
five-minute rates. API budgets use counter increases accounting for resets.
Gauge budgets use one-minute evaluations of the threshold, with explicit
missing alerts. Sparse history and missing observations do not establish a
30-day SLO pass; the ratios describe observed traffic or observed minutes
only. A dashboard budget remaining value of 1 is the full observed budget,
0 is exhausted, negative is over budget; missing is not 1. No ratio is a
finality, coverage, provider-quality or safety claim.

Ingest lag is the latest explicit matching source/chain finalized tip to
checkpoint distance known to the projection observer, not the age of an
independently queried chain head. Journal freshness is local maximum accepted
event time, not per-token or per-field freshness and not wall-clock append
time. Indexer freshness is the age of the last successful cycle, including
empty cycles; it is not slot lag. Projection freshness is the age of the last
acknowledged checkpoint advance, lost on process restart. Inconsistent,
unhealthy or unavailable observations omit samples; do not substitute zeros.
These are the three currently observable local views; route-specific or
product-specific data freshness needs qualified source observations and Q09.

## Offline verification and prospective operator wiring

```sh
npm run build
node --test --test-reporter=tap scripts/slo.synthetic.test.mjs scripts/synthetic-check.synthetic.test.mjs scripts/ops-status-metrics.synthetic.test.mjs
```

The compiler is exercised using explicitly synthetic policy input. Tests
check deterministic rule and panel rendering, drift detection in temporary
test directories, known metric/route/view inventories and coverage of every
reference alert heading in this runbook. No deployable policy, rules or
dashboard files are shipped; the verification command does not generate
repository artifacts. No Prometheus server or rule evaluator is bundled.

The following assumptions describe a future compatible local test collector;
they do not enable or configure a collector now. The reference design assumes
**one target per named job**, a labelled
synthetic/localnet service, and scrapes at least once per minute; separate
deployments/instances need separately reviewed per-instance missing-data
and aggregation rules. Reference rule expressions persist conditions for
five minutes; missing windows are five minutes; the 30-day budget calculations need a
suitable history store. No history store, collector or alert transport is
configured by these definitions. Supply these trusted target labels rather
than inferring provenance from a URL or from metric values:

- `job="bark-read-api",synthetic="true"`: reference synthetic/localnet API;
  `/metrics` still requires exact `BARK_METRICS_ENABLED=1` and verified admin
  scope. Never place admin credentials in URLs/arguments, scrape config
  committed to this repository, output or logs. See [metrics](metrics.md).
- `job="bark-program-drift"`: validated devnet-only report exporter.
  Exported `synthetic="false"` marks a report observation rather than a
  simulated fixture; the reference rule expressions exclude the synthetic lane.
  No chain call is made by the exporter and no report is qualification.
- `job="bark-frontier-status"`: validated local register exporter;
  actual repository metadata is labelled `synthetic="false"`. This is
  recorded status, not an independent approval or gate verdict.
- `job="bark-synthetic-check"`: synthetic probe exporter; all samples have
  `synthetic="true"`. Neither these samples nor synthetic API scrapes
  qualify real service availability.

Keep scrape targets private and separate lanes; preserve exporter provenance
labels (do not overwrite them). Reference expressions use no customer, address,
key, arbitrary path, provider URL or request ID labels. Configure authenticated
restricted access locally; reference expressions detect absent samples,
never converting them to a passing zero. Run the
offline status exporters manually or from a separately authorized local
report collector (stdout only):

```sh
node scripts/ops-status-metrics.mjs drift /tmp/devnet-drift-report.json --max-age-seconds 900
node scripts/ops-status-metrics.mjs frontier
```

The report command illustrates an explicit synthetic-reference observation
window, not an approved maximum age or deployment SLO. A missing or invalid
numeric limit emits unavailable and no comparison counts; where trustworthy,
the report timestamp and age remain visible. The limit must be a positive
safe integer in seconds. Without an explicitly supplied limit no report is
classified as available.

Use the drift monitor's opt-in devnet read-only report workflow only if
authorized; do not run it against mainnet. Reports missing, invalid,
disabled, stopped, incomplete or too old are unavailable; observed
unavailable comparisons also remain visible. The report and frontier
observation timestamps detect repeated stale files. The frontier register
must be current, committed, valid and nonempty; historical non-pass rows
are expected until the relevant work is resolved and are a review cue, not
a page requiring automatic repair.

The only networked synthetic check requires explicit opt-in and a known
synthetic service:

```sh
BARK_SYNTHETIC_CHECK=1 BARK_SYNTHETIC_BASE_URL=http://127.0.0.1:8080 node scripts/synthetic-check.mjs
```

Without exact opt-in or with invalid configuration it refuses without
network. Only a literal loopback HTTP(S) origin is accepted. Fixed public GET
checks for health, trades and token search use a sentinel synthetic mint,
one-item limits, bounded responses (64 KiB) and 3-second per-request
deadlines, no redirects or credentials. Empty sentinel reads are valid
responses, not evidence of live data or coverage. Nonempty response rows
must explicitly carry synthetic provenance; the current derived token
search DTO does not, so keep the sentinel absent for that reference route.
An unlabelled nonempty result fails the probe rather than inventing provenance. Exit 0 means all accepted,
1 means an attempted check failed, 2 means disabled or invalid invocation.
The output is Prometheus text; collect failed-run samples too. No raw
response/URL/exception is emitted. Failed and missing probes are distinct:
failed result is an observed zero; absent or stale result remains unknown.
Never wire network probes into the ordinary offline gate.

## Response procedure

For any alert: record time, synthetic/reference lane, job, aggregate
metric and alert ID; check sample presence, clocks, collector configuration,
and the matching health and storage evidence. Follow the
[incident template](incident-template.md). Do not publish raw journal data,
credentials, URLs or unredacted logs. Stop advancement if evidence is
uncertain, preserve the journal, and investigate using synthetic replay
before a local recovery. An alert clear does not authorize money-moving
operations, deployment, deletion, or an owner-dependent decision.

## BarkHealthAvailabilityLow

**Meaning:** The recent observed fraction of 2xx responses for `/health` is below the reference objective.

**First actions:** Inspect bounded status classes, read-only route quota and local request logs; check the synthetic route and component health. Do not loosen authorization or retry effectful operations.

## BarkHealthAvailabilityBudget

**Meaning:** The 30-day observed availability fraction for `/health` is below the target.

**First actions:** Inspect the time window, counter resets, sample coverage and recent misses by status class. Confirm whether client mistakes or a server problem consumed the observed budget.

## BarkHealthAvailabilityMissing

**Meaning:** No usable recent request observations for `/health`; scrape or traffic may be absent.

**First actions:** Check the private admin scrape, target labels, runtime uptime and whether a read request was observed. Run the opt-in synthetic check only against a known loopback fixture.

## BarkHealthLatencyHigh

**Meaning:** The estimated recent p95 duration for `/health` exceeds the reference threshold.

**First actions:** Inspect histogram counts, quota and local CPU/I/O/load. Reproduce with the offline read benchmark; do not skip validation to improve timing.

## BarkHealthLatencyBudget

**Meaning:** The cumulative threshold bucket fraction for `/health` is below 95% over observed history.

**First actions:** Check reset-aware increases and observation coverage, inspect timing changes and repeat the local synthetic benchmark.

## BarkHealthLatencyMissing

**Meaning:** Histogram count, threshold bucket or usable recent p95 for `/health` is missing.

**First actions:** Verify scrape authorization, fixed bucket registry, traffic and sample intervals. Missing or NaN p95 is not low latency.

## BarkTradesAvailabilityLow

**Meaning:** The recent observed fraction of 2xx responses for `/trades` is below the reference objective.

**First actions:** Inspect bounded status classes, read-only route quota and local request logs; check the synthetic route and component health. Do not loosen authorization or retry effectful operations.

## BarkTradesAvailabilityBudget

**Meaning:** The 30-day observed availability fraction for `/trades` is below the target.

**First actions:** Inspect the time window, counter resets, sample coverage and recent misses by status class. Confirm whether client mistakes or a server problem consumed the observed budget.

## BarkTradesAvailabilityMissing

**Meaning:** No usable recent request observations for `/trades`; scrape or traffic may be absent.

**First actions:** Check the private admin scrape, target labels, runtime uptime and whether a read request was observed. Run the opt-in synthetic check only against a known loopback fixture.

## BarkTradesLatencyHigh

**Meaning:** The estimated recent p95 duration for `/trades` exceeds the reference threshold.

**First actions:** Inspect histogram counts, quota and local CPU/I/O/load. Reproduce with the offline read benchmark; do not skip validation to improve timing.

## BarkTradesLatencyBudget

**Meaning:** The cumulative threshold bucket fraction for `/trades` is below 95% over observed history.

**First actions:** Check reset-aware increases and observation coverage, inspect timing changes and repeat the local synthetic benchmark.

## BarkTradesLatencyMissing

**Meaning:** Histogram count, threshold bucket or usable recent p95 for `/trades` is missing.

**First actions:** Verify scrape authorization, fixed bucket registry, traffic and sample intervals. Missing or NaN p95 is not low latency.

## BarkTokenSearchAvailabilityLow

**Meaning:** The recent observed fraction of 2xx responses for `/tokens/search` is below the reference objective.

**First actions:** Inspect bounded status classes, read-only route quota and local request logs; check the synthetic route and component health. Do not loosen authorization or retry effectful operations.

## BarkTokenSearchAvailabilityBudget

**Meaning:** The 30-day observed availability fraction for `/tokens/search` is below the target.

**First actions:** Inspect the time window, counter resets, sample coverage and recent misses by status class. Confirm whether client mistakes or a server problem consumed the observed budget.

## BarkTokenSearchAvailabilityMissing

**Meaning:** No usable recent request observations for `/tokens/search`; scrape or traffic may be absent.

**First actions:** Check the private admin scrape, target labels, runtime uptime and whether a read request was observed. Run the opt-in synthetic check only against a known loopback fixture.

## BarkTokenSearchLatencyHigh

**Meaning:** The estimated recent p95 duration for `/tokens/search` exceeds the reference threshold.

**First actions:** Inspect histogram counts, quota and local CPU/I/O/load. Reproduce with the offline read benchmark; do not skip validation to improve timing.

## BarkTokenSearchLatencyBudget

**Meaning:** The cumulative threshold bucket fraction for `/tokens/search` is below 95% over observed history.

**First actions:** Check reset-aware increases and observation coverage, inspect timing changes and repeat the local synthetic benchmark.

## BarkTokenSearchLatencyMissing

**Meaning:** Histogram count, threshold bucket or usable recent p95 for `/tokens/search` is missing.

**First actions:** Verify scrape authorization, fixed bucket registry, traffic and sample intervals. Missing or NaN p95 is not low latency.

## BarkIngestLagHigh

**Meaning:** The explicit matching tip-to-checkpoint slot distance exceeds the reference threshold.

**First actions:** Verify matching source/chain tip, durable checkpoint acknowledgement, known gaps and quarantine; never advance a checkpoint manually.

## BarkIngestLagBudget

**Meaning:** The explicit matching tip-to-checkpoint slot distance misses the observed-minute budget.

**First actions:** Verify matching source/chain tip, durable checkpoint acknowledgement, known gaps and quarantine; never advance a checkpoint manually. Review history completeness and the duration of observed misses before drawing conclusions.

## BarkIngestLagMissing

**Meaning:** The explicit matching tip-to-checkpoint slot distance is not observed.

**First actions:** Verify matching source/chain tip, durable checkpoint acknowledgement, known gaps and quarantine; never advance a checkpoint manually. Inspect the explicit observation source; keep unavailable values unknown.

## BarkJournalEventsFreshnessHigh

**Meaning:** The local accepted journal event-time age exceeds the reference threshold.

**First actions:** Check store health, event-time clock, recent appends, external writer refresh and coverage; old block times may be historical backfill.

## BarkJournalEventsFreshnessBudget

**Meaning:** The local accepted journal event-time age misses the observed-minute budget.

**First actions:** Check store health, event-time clock, recent appends, external writer refresh and coverage; old block times may be historical backfill. Review history completeness and the duration of observed misses before drawing conclusions.

## BarkJournalEventsFreshnessMissing

**Meaning:** The local accepted journal event-time age is not observed.

**First actions:** Check store health, event-time clock, recent appends, external writer refresh and coverage; old block times may be historical backfill. Inspect the explicit observation source; keep unavailable values unknown.

## BarkIndexerCycleFreshnessHigh

**Meaning:** The last successful scheduler cycle age exceeds the reference threshold.

**First actions:** Check scheduler state, bounded error indicators, poll interval and durable persistence outcome; an empty successful poll does not establish freshness of the chain.

## BarkIndexerCycleFreshnessBudget

**Meaning:** The last successful scheduler cycle age misses the observed-minute budget.

**First actions:** Check scheduler state, bounded error indicators, poll interval and durable persistence outcome; an empty successful poll does not establish freshness of the chain. Review history completeness and the duration of observed misses before drawing conclusions.

## BarkIndexerCycleFreshnessMissing

**Meaning:** The last successful scheduler cycle age is not observed.

**First actions:** Check scheduler state, bounded error indicators, poll interval and durable persistence outcome; an empty successful poll does not establish freshness of the chain. Inspect the explicit observation source; keep unavailable values unknown.

## BarkProjectionCheckpointFreshnessHigh

**Meaning:** The last acknowledged projection checkpoint age exceeds the reference threshold.

**First actions:** Check observer uptime, checkpoint persistence and replay progress; restart and no-op replay cannot manufacture a checkpoint time.

## BarkProjectionCheckpointFreshnessBudget

**Meaning:** The last acknowledged projection checkpoint age misses the observed-minute budget.

**First actions:** Check observer uptime, checkpoint persistence and replay progress; restart and no-op replay cannot manufacture a checkpoint time. Review history completeness and the duration of observed misses before drawing conclusions.

## BarkProjectionCheckpointFreshnessMissing

**Meaning:** The last acknowledged projection checkpoint age is not observed.

**First actions:** Check observer uptime, checkpoint persistence and replay progress; restart and no-op replay cannot manufacture a checkpoint time. Inspect the explicit observation source; keep unavailable values unknown.

## BarkProgramDriftUnavailable

**Meaning:** The devnet report is missing, disabled, stopped, invalid or unavailable.

**First actions:** Check report source, explicit devnet opt-in, full inventory and freshness. Do not retry with a credential, mainnet or a changed pin.

## BarkProgramDriftStale

**Meaning:** The report timestamp is older than the monitor limit or contradictory.

**First actions:** Check the report time and local clock. If authorized, collect a new read-only devnet report; do not refresh the old timestamp.

## BarkProgramDriftFreshnessBudget

**Meaning:** The fraction of observed evaluation minutes with a validated, fresh devnet report is below the reference target.

**First actions:** Review collection continuity, report timestamp, unavailable observations and the drift report validation. Do not infer qualified pin parity from report freshness.

## BarkFrontierStatusFreshnessBudget

**Meaning:** The fraction of observed evaluation minutes with a valid, fresh register observation is below the reference target.

**First actions:** Review collector continuity, clocks, committed register validation and missing observations. Preserve pending rows and never change a gate solely to clear an operational alert.

## BarkProgramDriftDetected

**Meaning:** A validated report records an executable, authority or IDL discrepancy.

**First actions:** Follow the [program drift runbook](program-drift.md); preserve comparison evidence, keep the affected decoder unqualified and request independent review of the pin.

## BarkProgramDriftEvidenceMissing

**Meaning:** A complete report contains unavailable comparison rows.

**First actions:** Inspect sanitized reason categories and pinned devnet bindings; do not equate unavailable with unchanged or an immutable authority.

## BarkFrontierStatusUnavailable

**Meaning:** The local register is absent, invalid, stale, pending or lacks committed evidence.

**First actions:** Run the offline register check and review reachable HEAD, handoffs and skip records. Regenerate only using the documented script; never manually promote a gate.

## BarkFrontierStatusStale

**Meaning:** The collector validation timestamp is stale or future-dated.

**First actions:** Check collector scheduling, clock and register provenance; validate the current repository again.

## BarkFrontierStatusPending

**Meaning:** The current register contains one or more non-pass prompt dispositions.

**First actions:** Read the actual limitation and unresolved owner decision; identify the missing evidence and assign review. This is a review cue, not a gate failure or approval.

## BarkSyntheticHealthFailed

**Meaning:** An attempted synthetic check of `/health` was not accepted.

**First actions:** Verify the synthetic loopback service, check the fixed failure category and expected response contract. For health, inspect degraded/unknown components; for reads, verify the sentinel fixture and stale-history status. Never send credentials or broaden the probe.

## BarkSyntheticHealthMissing

**Meaning:** The synthetic probe observation for `/health` is missing, stale or future-dated.

**First actions:** Check explicit opt-in, local scheduler/collector and clock; rerun only against the known synthetic loopback target and preserve failures. Do not treat a missing result as success.

## BarkSyntheticTradesFailed

**Meaning:** An attempted synthetic check of `/trades` was not accepted.

**First actions:** Verify the synthetic loopback service, check the fixed failure category and expected response contract. For health, inspect degraded/unknown components; for reads, verify the sentinel fixture and stale-history status. Never send credentials or broaden the probe.

## BarkSyntheticTradesMissing

**Meaning:** The synthetic probe observation for `/trades` is missing, stale or future-dated.

**First actions:** Check explicit opt-in, local scheduler/collector and clock; rerun only against the known synthetic loopback target and preserve failures. Do not treat a missing result as success.

## BarkSyntheticTokenSearchFailed

**Meaning:** An attempted synthetic check of `/tokens/search` was not accepted.

**First actions:** Verify the synthetic loopback service, check the fixed failure category and expected response contract. For health, inspect degraded/unknown components; for reads, verify the sentinel fixture and stale-history status. Never send credentials or broaden the probe.

## BarkSyntheticTokenSearchMissing

**Meaning:** The synthetic probe observation for `/tokens/search` is missing, stale or future-dated.

**First actions:** Check explicit opt-in, local scheduler/collector and clock; rerun only against the known synthetic loopback target and preserve failures. Do not treat a missing result as success.
