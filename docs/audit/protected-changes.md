# Protected source changes

The baseline in [protected-regions.json](protected-regions.json) records source
boundaries for money-moving findings, not permission to implement them. Entire
packages and the keeper and market files retain their broader protection.
A matching digest means only that the protected text is unchanged; adjacent
edits still require scope review. F17 remains in effect.

The gate does not authorize any change. A separately authorized frontier
change must have an explicit row below identifying the registry region,
the exact new SHA-256, an existing Git commit, a nonempty reason, and the
literal pending-review disposition. The approval is scoped to that digest;
a subsequent digest requires a new row. No approvals are needed for prompt
40's pure move. No existing region hash may be updated to hide a change.

| Region | New SHA-256 | Commit | Reason | Frontier review |
| --- | --- | --- | --- | --- |
| whole:packages/frontier-*/ | ae0e32718dbb679c5841fbead19bfdb7ffb7c2adde4389c239ed86e3479d4e88 | c8878f5 | A01 private profile, cluster, decision and signer guards on the runner base | frontier review: pending |
| whole:packages/frontier-*/ | dac45bf812406478ed9502bce2db0db05d88c26933159ff3b8d9c2849b5fa2c5 | bbc35ea | A05 isolated synthetic ledger and worked-vector tests on the runner base | frontier review: pending |
| whole:packages/frontier-*/ | 7a1aa22d07c9add916c7cdcb4186088c3c752517b86d237d36d77ebdbbd47030 | 33a75c6 | A09 private Raydium argument decoder, refusal gate and synthetic fixtures on the runner base | frontier review: pending |
| whole:packages/frontier-*/ | 3bc5e4973b11c1b2d4475290d20377f15b333731892962862f3b96c41bf05299 | 9f964ff | A11 isolated wallet session, exact signed-return gate and durable synthetic exposure tests on the runner base | frontier review: pending |
| whole:packages/frontier-*/ | a7df551d9709543d1cdb1be7aa0316b61e0ae4e47f97f39493a7a01dc8604ccf | 4204b40 | A15 guarded F6 options and offline F11 evidence replay | frontier review: pending |
| whole:packages/frontier-*/ | e3ae075a47d27e1362f42f0edcf74ec7bf1f8d28d818320ed221444cced33d9d | a1c5e60 | A16 scoped terms and retention simulation plus fail-closed eligibility checks at F9 rehearsal boundaries | frontier review: pending |
| whole:apps/ | 63495096976b2e0915b48474bf06b1801215072819c04cd6769b1df3937887f3 | c44ff5f | A18 fixture-only Night Orchard workspace on the runner base | frontier review: pending |
| whole:apps/ | 9ceec4f9ad406579e96eae93dc1871452f655eb9463621ef48a68d1bb36fe0ab | 4141261 | A19 synthetic launchpad screens, fixture reads and disclosure journey checks on the runner base | frontier review: pending |
| whole:apps/ | a719e3931aaadda570b9b3a8710f3d2f79fea4af63cece423ac3bdabb08f6553 | 2bd3e62 | A20 synthetic release-two screens, scoped fixture reads, isolated paper history and disclosure tests | frontier review: pending |
| whole:packages/frontier-*/ | feeae569dcea239016cf36f93659d5607497e246613b630503fba5d6b7457f4d | d5b5a37 | r2: apps/web fixtures send the Cache-Control: no-store header that wave-3 prompt 61 made required | frontier review: pending |
| whole:apps/ | 2f2fd515f578d7bd0ba710a4ce58b97b4e5d4f98cb1c22b645c51cdf7bf8320a | d5b5a37 | r2: apps/web fixtures send the Cache-Control: no-store header that wave-3 prompt 61 made required | frontier review: pending |
| whole:packages/frontier-*/ | 02e568a84dea933b4137f8b868e0a0edc1da505be8295383c12f957826104d8a | b21318d | A03b synthetic fee waterfall and atomic consent store on runner base | frontier review: pending |
| whole:packages/frontier-*/ | 004c63081771dcca8423203f0f27284393fcddb3626a4bb36ae16e0865938de5 | e085a1f | A04b synthetic F4 reconciliation and shared F3 resource fencing on runner base | frontier review: pending |
| whole:packages/frontier-*/ | 957b178269855f5c3402e49da827fbccd89b9603bcf6d38fda26aad1f6ef16a7 | a0b606f | A05b test-profile F5 ledger, versioned claims, segregated expenses and independent synthetic oracle | frontier review: pending |
