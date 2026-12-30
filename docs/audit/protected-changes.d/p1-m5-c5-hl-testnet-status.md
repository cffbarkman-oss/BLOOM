# Protected source changes: p1-m5-c5-hl-testnet-status

The `orderStatus` query sends a public account address and numeric order ID to the testnet `/info` endpoint.
The reader checks the final URL and refuses redirects.
It returns the requested ID, coin, network and status.
Unknown results include a reason without raw venue or transport text.

The reader logs nothing and keeps no account data.
It disables HTTP caching.
There is no new store or retention policy.
The privacy inventory has no storage fingerprint for this source.

| Region | New SHA-256 | Commit | Reason | Frontier review |
| --- | --- | --- | --- | --- |
| whole:packages/embedded/ | f337422df55d12e68f1b036510241d3e768fc9e50d9cc022e1b1738ed2242c96 | self | Add the read-only Hyperliquid testnet perpetual status reader and synthetic tests. A fill requires a matching venue ID, coin and explicit status. Ambiguous evidence stays unknown. | frontier review: pending |
