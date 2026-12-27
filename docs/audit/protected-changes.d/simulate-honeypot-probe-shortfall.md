# Protected source changes: simulate-honeypot-probe-shortfall

| Region | New SHA-256 | Commit | Reason | Frontier review |
| --- | --- | --- | --- | --- |
| whole:packages/simulate/ | b2922c62495908688cd34cfb90ab51d015536b1ec607bece170a5dfde504007a | self | simulate-honeypot-probe-shortfall (plan-02, #245 follow-up). Code 1 on the probe's own direct transfer is now unknown. The reason is "probe wallet short of tokens". Every other attributed code is unchanged. Code 1 raised elsewhere stays an unattributed high revert (N9). New tests in honeypot.test.ts. sell-qualification.test.ts re-pins its direct code 1 row. It adds Token-2022, hook and venue code 1 rows | frontier review: pending |
| packages/simulate/src/honeypot.ts#classifySimulation | 19addbc150170c8b8f028db504ec4c16e79e2b78cb24bdc277f0a52a58745213 | self | simulate-honeypot-probe-shortfall (plan-02, #245 follow-up). A verified direct failure with code 1 is a short probe. It returns unknown, reason "probe wallet short of tokens". Every other code at that site stays attributed. Code 1 anywhere else stays an unattributed high revert (N9) | frontier review: pending |
