# Routes

Generated from the route table in @bark/api. Regenerate with node scripts/routes-doc.mjs.

The CLI column is the counterpart a local operator has, or none with a reason in docs/surfaces.json.

| Method | Path | Auth | Rate limit | Type | CLI | What it does |
| --- | --- | --- | --- | --- | --- | --- |
| GET | /health | none | 600 / 60s | json | none | liveness plus the indexer's last processed slot |
| GET | /tokens/:mint | none | 120 / 60s | json | page | the token page view-model |
| GET | /tokens/:mint/page | none | 60 / 60s | html | page | the token page as one static html document |
| GET | /tokens/:mint/candles | none | 120 / 60s | json | none | candles built from trades for one interval |
| GET | /metrics | key | 60 / 60s | json | none | per-route counts and latency percentiles for a dashboard or scrape |
| GET | /tokens/:mint/metrics | none | 120 / 60s | json | none | derived trade metrics: volume, sides, attribution and concentration |
| GET | /tokens/:mint/chart.svg | none | 120 / 60s | svg | page | the candle chart as SVG, for link previews, OG images and embeds |
| GET | /tokens/:mint/markers | none | 120 / 60s | json | none | launch, fee-change, reserve-release and graduation markers |
| GET | /tokens/search | none | 60 / 60s | json | none | search by mint, symbol or name |
| GET | /trades | none | 120 / 60s | json | none | paginated trades, newest first |
| GET | /launches | none | 60 / 60s | json | none | launches by status, paginated |
| GET | /wallets/:address | key | 30 / 60s | json | none | wallet labels, clusters and realised PnL from deltas |
| POST | /orders | key | 20 / 60s | json | none | request a quote and an unsigned transaction |
| GET | /orders/:requestId | key | 120 / 60s | json | none | the order lifecycle state, never a guess |
