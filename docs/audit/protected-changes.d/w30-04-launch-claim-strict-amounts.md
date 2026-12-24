# Protected source changes: w30-04-launch-claim-strict-amounts

| Region | New SHA-256 | Commit | Reason | Frontier review |
| --- | --- | --- | --- | --- |
| whole:packages/launch/ | 07ff9d3ef1d08c6f04b7739517ec066e674f69e7625f146b24583066cef7e932 | self | w30-04: ClaimLedger refuses with a TypeError every accrued amount that is not a bigint and every given claim amount that is not a bigint, before any balance changes; before, the text 5 joined onto a balance of 7 as 75 and a null claim paid out the whole bucket; an omitted amount still claims everything, a wrong bucket, claimer or destination is still refused first and every bigint amount behaves as before; no fee amount, rate or split changes and the Bark fee stays 0 bps | frontier review: pending |
