# Protected source changes: w30-04-launch-claim-strict-amounts

| Region | New SHA-256 | Commit | Reason | Frontier review |
| --- | --- | --- | --- | --- |
| whole:packages/launch/ | 07ff9d3ef1d08c6f04b7739517ec066e674f69e7625f146b24583066cef7e932 | self | w30-04: ClaimLedger refuses with a TypeError every accrued amount that is not a bigint and every given claim amount that is not a bigint, before any balance changes; before, the text 5 joined onto a balance of 7 as 75 and a null claim paid out the whole bucket; an omitted amount still claims everything, a wrong bucket, claimer or destination is still refused first and every bigint amount behaves as before; no fee amount, rate or split changes and the Bark fee stays 0 bps | frontier review: pending |
| whole:packages/launch/ | 55302f1f2044e92c16ce06888743b3de9c165d1886e293b83c29faf761c3156d | self | w30-04 money check, test-only: over generated sequences in all eight buckets, accrued equals claimed plus remaining after every step, against separate books kept in the test, with untyped amounts mixed in and refused; no launch source, fee amount, rate or split changes | frontier review: pending |
