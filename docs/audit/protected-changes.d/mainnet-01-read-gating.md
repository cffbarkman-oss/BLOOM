# Protected source changes: mainnet-01-read-gating

| Region | New SHA-256 | Commit | Reason | Frontier review |
| --- | --- | --- | --- | --- |
| packages/pumpfun/src/watch.ts#PumpLaunchWatcher.constructor | 552793fbb5fd6185b1031f33f48a01f09cb565e390cf80f2a6f6154d31fd9c09 | self | mainnet-01-read-gating CLAUDE-decoders-013, CLAUDE-web-embed-cli-003, CLAUDE-gates-docs-004 (same-model review plus owner sign-off, not an outside audit; owner Q8 7 Dec 2026 and Q21 10 Dec 2026; picks N4, N8, G1): the watcher has no default endpoint, so a missing or empty url is refused before any subscriber or socket exists, and the given url reaches each subscriber unchanged; the host picks devnet or localnet, or mainnet only behind its own BARK_MAINNET_READ=1 opt-in (public read-only data); program selection, event attribution, deduplication and handle are unchanged; no fee amount, rate or split changes | frontier review: pending |
