# Protected source changes: w17-07-frontier-liquidity-timer-audit-hardening

| Region | New SHA-256 | Commit | Reason | Frontier review |
| --- | --- | --- | --- | --- |
| whole:packages/frontier-liquidity/ | 71ca52ac954dc62a13c4d2ecfa9902ae824654995241cd21e90db188c863149b | self | Synthetic timer audit refuses list holes, malformed amounts and any split that does not multiply back to the basis. Verifiers, rates and the cliff are unchanged. | frontier review: pending |
