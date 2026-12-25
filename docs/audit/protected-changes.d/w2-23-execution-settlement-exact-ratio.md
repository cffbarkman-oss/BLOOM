# Protected source changes: w2-23-execution-settlement-exact-ratio

| Region | New SHA-256 | Commit | Reason | Frontier review |
| --- | --- | --- | --- | --- |
| whole:packages/execution/ | 662b99eb37eebadc056688166285365e055a1b19aebaaf1521e8b6c42085ca4e | self | Add the exact realised quote ratio to SettlementReport. Synthetic tests cover rounding and invalid quotes. Compare 10,000 seeded swaps with the previous implementation. | frontier review: pending |
| packages/execution/src/settlement.ts#reconcileSwap | 89901874d3e5d869d9e4877cf3cdeb615d282c22bed349bffcf4a5b01237443e | self | AUD-040. Preserve received and quoted base units in every settlement status. Invalid quotes yield two null fields. Settlement thresholds and fees stay unchanged. | frontier review: pending |
| whole:packages/execution/ | 1b2200d15de560696cd2692b5105794fdd404f7c45d828c46d616f8ca34c30e2 | self | Merge main (exec-06) with w2-23 settlement exact ratio changes; combined package digest verified by check-protected. | frontier review: pending |
