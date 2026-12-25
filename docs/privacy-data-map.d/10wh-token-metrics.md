# 10wh-token-metrics: keep one running metrics result per recently read mint

The event view gains `tradeFolds`: for at most 256 recently read mints, the running result of
`GET /tokens/:mint/metrics`. It lives in memory only and goes with the view. A `TokenMetricsFold`
holds counts, sums and, per trader address, a net balance and a reference to that trader's first
retained trade. All of it is derived from trades the same view already retains, so it adds no new
subject, field or file. It cannot outlive those trades, and nothing of it is written to disk or logged.
Before this change the same per-trader balances were built and dropped on every request.

| Store group(s) | Reviewed source | Storage-surface fingerprint |
| --- | --- | --- |
| `market-data, evidence` | `packages/market-intel/src/metrics.ts` | `cd8ee0862ac999a6-2d94103afe932559-aa5204f758cd6fc3-7641cf1a40e993a6` |
| `runner-events` | `packages/runner/src/store.ts` | `3739f7de10359096-750fbc17d5654920-780e1a6e1f78fe7b-0709e284f32bd9c8` |
