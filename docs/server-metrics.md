# Server metrics

The old read-key JSON percentile endpoint has been replaced with a local
Prometheus text exposition on `GET /metrics`. It is off by default; only
`BARK_METRICS_ENABLED=1` at startup enables it, and even then only a verified
admin-scoped key may scrape it. Read/trade scope alone is not sufficient.

The registry holds lifetime process counters and fixed cumulative request
duration histograms, plus stage and store diagnostics. Fixed route templates
and venue/store vocabularies bound series cardinality. Missing observations
do not create series. Restart resets the registry.

The previous `ServerMetrics` collector still provides bounded local percentile
snapshots programmatically and keeps the completion observer contract. It is
not exposed on the HTTP route. See [observability](observability.md) for
configuration, log/metric inventory, health observations and the runbook.
