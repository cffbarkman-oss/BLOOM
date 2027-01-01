# Protected source changes: w2-17-embedded-cost-rank-ties

| Region | New SHA-256 | Commit | Reason | Frontier review |
| --- | --- | --- | --- | --- |
| whole:packages/embedded/ | c5d4e4ccb34d48fb1662ed44013d1f80307a2c41fab5f80b6f9a301abb9c9e93 | self | rankByCost breaks price ties by vendor name in code-unit order. It refuses a vendor listed twice, a hole and a non-list. It reads the usage once. estimateMonthlyCost, COST_TERMS and every price are unchanged. No keys, signing, network or Bark fee code. | frontier review: pending |
