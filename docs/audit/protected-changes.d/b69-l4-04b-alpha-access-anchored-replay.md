# Protected source changes: b69-l4-04b-alpha-access-anchored-replay

| Region | New SHA-256 | Commit | Reason | Frontier review |
| --- | --- | --- | --- | --- |
| whole:packages/auth/ | c8920ec48d1d22a16ac3ee3bb09b86d8b93688699a3e660bca5f096a8e95c86d | self | Batch 69, owner approval of 1 Jan 2027 (protected-auth). A cut-off or re-hashed alpha access log passed replay, so a removed person could be active again. Now `fromEvents` takes an anchor: the last sequence number and head, saved by the host apart from the log. The only other choice is the explicit word `unanchored`. Without either it refuses with `anchor-required`. It checks the whole chain and its end before any rule runs, so a shortened, extended or rewritten log fails with `chain-broken`. An unanchored replay gives a marked snapshot and no store, so it can never open a session. The new method `anchor()` gives the values to save. No other auth source file changes. | frontier review: pending |
