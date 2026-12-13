# Protected source changes: test-ledger-02-global-replay-boundary

| Region | New SHA-256 | Commit | Reason | Frontier review |
| --- | --- | --- | --- | --- |
| whole:packages/frontier-ledger/ | a25bb243735eb2fdb330f5327c9bfab711e8643ba51c89865c0e8569f1e4f353 | self | test-ledger-02 test-only characterization, not qualification (research-01/ledger-global-dedupe): history.synthetic.test.ts records that effect dedupe holds inside one session, writer and restored lineage but not across independent writers, project labels or writers restored from one checkpoint; no ledger source, amount, rate, split or accounting-rule change | frontier review: pending |
