# Protected source changes: localnet-01-harness-flake-hardening

| Region | New SHA-256 | Commit | Reason | Frontier review |
| --- | --- | --- | --- | --- |
| whole:packages/frontier-localnet/ | 7968e30d74912cf79c333a9264ba2201ca190924c3778590150f48eee3548453 | self | localnet-01 for research-09 F2-F5 and its typed-exit note: per-session RPC, readiness, confirmation and build budgets (RPC, readiness and confirmation defaults unchanged; build now stops after 5 min with a process-group kill); host RPC bind retries on EADDRINUSE (validator ports fixed inside its private namespace); relay stdin watchdog so no validator outlives a SIGKILLed harness; ToolchainUnavailable kind missing or blocked with exit code 2; self.localnet.mjs covers each; F6 solana CLI probe left open (controller.localnet.mjs is outside the item areas) | frontier review: pending |
