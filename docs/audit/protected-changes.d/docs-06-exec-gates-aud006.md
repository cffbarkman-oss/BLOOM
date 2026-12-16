# Protected source changes: docs-06-exec-gates-aud006

| Region | New SHA-256 | Commit | Reason | Frontier review |
| --- | --- | --- | --- | --- |
| docs/execution-gates.md### What it does not do | 66cfd096623de4a3a7aa68cef52d19ef53e60dfdf6f5fddcb4c14253b09ec904 | self | docs-06: the AUD-006 bullet describes the merged closure rules in order-state.ts: height closes only an unsigned quote never handed to a wallet; signed, refused, wallet-handed and missing-status orders are held, outcome unknown; only finality or both B2 absence proofs close them; fresh priced review and fresh consent; synthetic-profile and release gaps marked open; docs only | frontier review: pending |
