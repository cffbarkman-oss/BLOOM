# Protected source changes: rewards-milestone-01

| Region | New SHA-256 | Commit | Reason | Frontier review |
| --- | --- | --- | --- | --- |
| whole:packages/rewards/ | 76af213b8f8cf94406fa6a30a33c72b91a703c897f045b97efad4d171c1ba7f0 | self | rewards-milestone-01: validateCreatorFeeSchedule refuses a later milestone threshold that is not a bigint (1.5, 5, "5", NaN, Infinity), which validated before; no rate, amount or payout rule changed, and every valid schedule pays the same | frontier review: pending |
