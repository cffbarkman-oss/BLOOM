# 10wh-token-metrics: keep one running metrics result per recently read mint

The event view gains `tradeFolds`: for at most 64 recently read mints with 256 trades or more, the
running result of `GET /tokens/:mint/metrics`. It lives in memory only and goes with the view. A
`TokenMetricsFold` holds counts, sums and, per trader address, a net balance. It also holds detached
copies of trades: each trader's first one, the first and last per quote token, and, until the order of
the trades is found to be unknown, all of them. Beside it the store keeps, per trade the result has
read, references to the trade and its payload and a copy of its time, slot and transaction position, to
compare on the next read. All of it comes from trades the same view already retains, so it adds no new
subject, field or file. It goes with that view, is never written to disk or logged, and is replaced on
the next read of the mint after one of those trades changes, or dropped if the mint then has fewer than
256 trades. Before this change the same copies and per-trader balances were built and dropped on every
request.

| Store group(s) | Reviewed source | Storage-surface fingerprint |
| --- | --- | --- |
| `market-data, evidence` | `packages/market-intel/src/metrics.ts` | `965aa65802c6506e-30446d2d0ada24be-96ce2bc7e8960e36-374248ba24c53df4` |
| `runner-events` | `packages/runner/src/store.ts` | `e25db66d390d530b-9a75ad7b06ec28d9-21b11b6e82291136-24f1e6d007ae74c0` |
