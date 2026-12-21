# Protected source changes: w2-23-execution-settlement-exact-ratio

| Region | New SHA-256 | Commit | Reason | Frontier review |
| --- | --- | --- | --- | --- |
| whole:packages/execution/ | 662b99eb37eebadc056688166285365e055a1b19aebaaf1521e8b6c42085ca4e | self | Add the exact realised quote ratio to SettlementReport. Synthetic tests cover rounding and invalid quotes. Compare 10,000 seeded swaps with the previous implementation. | frontier review: pending |
| packages/execution/src/settlement.ts#reconcileSwap | 89901874d3e5d869d9e4877cf3cdeb615d282c22bed349bffcf4a5b01237443e | self | AUD-040. Preserve received and quoted base units in every settlement status. Invalid quotes yield two null fields. Settlement thresholds and fees stay unchanged. | frontier review: pending |
