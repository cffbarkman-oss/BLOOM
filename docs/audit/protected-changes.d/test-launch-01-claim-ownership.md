# Protected source changes: test-launch-01-claim-ownership

| Region | New SHA-256 | Commit | Reason | Frontier review |
| --- | --- | --- | --- | --- |
| whole:packages/launch/ | 98c20de6905a7d930c11d275c7f4396cddbda6dcc6916f6735f668dfe53ac66b | self | test-launch-01 test-only checks, characterization not qualification where marked (research-01 launch F5/S10; CLAUDE-money-curve-003 and -006): claims.test.ts pins the post-accrual owner lock, partial claims to the canonical account and the stranded undeclared-bucket accrual; routes.test.ts composes route payouts, generated claim policies, accrual and partial claims, at a 0 bps protocol share too; migration.test.ts adds both zero-share sides of a split fee key and a migration-to-claim ownership fixture; no launch source, amount, rate, split or fee-policy change | frontier review: pending |
