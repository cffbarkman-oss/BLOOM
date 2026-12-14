# Protected source changes: prot-10-localnet-harness-lows

| Region | New SHA-256 | Commit | Reason | Frontier review |
| --- | --- | --- | --- | --- |
| whole:packages/frontier-localnet/ | 178bc25f3de5778c8ac15a59965a693a352a56dac416bed7e95da029b525f5bb | self | prot-10 (owner picks N4, N8 and G1 of 8 Dec 2026; one-at-a-time order relaxed by T3 t246): CLAUDE-programs-006, SIGHUP stops a session like SIGINT and SIGTERM, an exit hook kills the running build or validator process group, and start() reports left-over session folders on stderr; CLAUDE-programs-009, an explicit BARK_VALIDATOR_BIN is the only candidate, with no fallback to the cache or PATH (the repository has no approved validator digest list to compare with); selection and self.localnet tests; localnet only, no fee, amount or key change | frontier review: pending |
