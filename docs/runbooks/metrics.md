# Metrics and structured logs: local evidence

See [observability](../observability.md) for the metric and event inventory,
[server metrics](../server-metrics.md) for the scrape contract and
[health](../health.md) for the meaning of observations. This runbook does
not select a monitoring stack, alert thresholds, external exporter or
production retention schedule.

## Verify a synthetic instance

With the workspace built, first use the tested in-process handler rather
than a live service or an external collector:

```sh
npm run build
node --test packages/server/dist/test/observability.synthetic.test.js \
  packages/server/dist/test/health-contract.test.js
```

For an interactive loopback synthetic instance, the
[serve runbook](serve.md) applies; start with the environment setting
`BARK_METRICS_ENABLED=1` if testing the enabled surface. This exact
value is read at server construction. Absent, empty or other values leave
the scrape disabled. Use an already-authorized local synthetic admin
credential via a trusted local client's Authorization header, never a URL,
command-line argument, example file or log. Do not capture the standalone
launcher's startup output (it contains an ephemeral dev credential).

Expected contract:

| Request | Expected |
| --- | --- |
| Disabled scrape with verified admin grant | 404, no metric exposition |
| Enabled scrape without authentication | 401 |
| Enabled scrape with verified read or trade grant only | 403 |
| Enabled scrape with verified admin grant | 200, Prometheus text version 0.0.4, no-store |

Do not make the route public to fix a failed scrape. The legacy bounded
percentile collector is a programmatic interface, not the HTTP scrape
content. Structured logs use the existing redacted JSON sink (stderr by
default). No external exporter is part of this reference service.

## Diagnose

Record process uptime and a local observation interval. Compare changes
only within the same running process and same stage/venue or route/class;
counters reset on restart. A missing metric series is unavailable, not
zero. Never use these observations as account or settlement totals.

| Observation | Investigation |
| --- | --- |
| HTTP errors or latency | Check deltas of `bark_http_requests_total` by route template and status class and `bark_http_request_duration_seconds` cumulative buckets, count and sum. A low request count or reset cannot establish a meaningful latency trend. Correlate with the corresponding server-generated request ID in local logs. |
| Ingest lag or stale checkpoint | Inspect component health, observed source tip, acknowledged checkpoint age, and `bark_pipeline_events_total` stage counts. Poll success is not slot completeness or freshness of the chain. |
| Rising quarantine or pipeline failures | Compare attempt-stage counts for the same venue, registry version and process. Retries and overlapping legacy failure stages are not distinct incident counts. Preserve quarantined evidence and test synthetic decoder regressions. |
| Store read/write failures or poisoned state | Check `bark_store_events_total` and local health, then isolate the writer and preserve the store. A recovered event does not settle unrelated uncertainty. Follow [indexer](indexer.md) and [replay](replay.md). |
| No scrape | Check the startup setting, verified admin scope, target loopback service and response status. Do not broaden authentication or access. |
| No logs | Check local sink wiring and process state. Logging failure is non-authoritative; consult durable outcomes. |

Use bounded metric labels and existing redacted metadata only. Do not add
IDs, addresses, raw URLs, request bodies or arbitrary strings as labels.
Request IDs may correlate local logs, not distributed operations, and
must not be published as identity evidence. Wallet association hashes
are pseudonyms, not anonymous data. Do not print the optional wallet
salt or configure a sample real value. Keep logs and scrapes restricted.
If exposure is suspected, follow [secret-scan failures](secret-scan.md)
and the [incident template](incident-template.md).

No numeric SLO, pager destination, incident owner, production sink,
real-data policy or retention period has been approved here. Q05/Q06/Q08/Q09
and independent F13 review remain open; [product analytics](../product-analytics.md)
is a separate synthetic contract.

S115 exercises synthetic/localnet reference SLO thresholds and rule
expressions in tests, without shipping a policy or generated operator
artifacts. Those require a scope-authorized follow-up. See
[reference alert definitions and first actions](alerts.md) for the new local ingest
and freshness gauges, report-only drift/frontier gauges, synthetic probe
opt-in and explicit missing-evidence behavior.
