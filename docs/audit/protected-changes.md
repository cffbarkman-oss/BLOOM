# Protected source changes

The baseline in [protected-regions.json](protected-regions.json) records source
boundaries for money-moving findings, not permission to implement them. Entire
packages and the keeper and market files retain their broader protection.
A matching digest means only that the protected text is unchanged; adjacent
edits still require scope review. F17 remains in effect.

The gate does not authorize any change. A separately authorized frontier
change must have an explicit row below identifying the registry region,
the exact new SHA-256, an existing Git commit or the literal `self`, a nonempty reason, and the
literal pending-review disposition. The approval is scoped to that digest;
a subsequent digest requires a new row. No approvals are needed for prompt
40's pure move. No existing region hash may be updated to hide a change.

A runner-owned commit cannot cite its own hash. Use `self` in a new row's
Commit column when the row and the protected edit are introduced together.
Before the runner commits, the gate compares the prospective worktree region
or whole-path digest with HEAD. Afterwards it resolves the row to the commit
that introduced it in reachable first-parent history. The recorded digest
must be present at that introduction and differ from every parent. A row
added later to document an already existing digest, a row accompanying only
an adjacent unprotected edit, or an ambiguous introduction fails the gate.
The existing explicit-commit rows keep their original references.

Audit `fixed` disposition rows can likewise use `self` for their introducing
commit, subject to a changed cited finding source in that same worktree or
commit. These checks establish local change provenance, not the correctness
of a fix, independent frontier review, or permission to enable an effectful
path. The literal reference may remain in the register after the runner
commits; it is not replaced with a guessed base commit.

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
| packages/auth/src/binding-store-file.ts#FileTelegramBindingStore | 8efb673a1ca0d7c34c489b5a23658188cd7ca97bb937cf0d531d9bfe9e902a1c | 213eff7 | AUD-029 stages mutations and AUD-184 propagates read errors | frontier review: pending |
| packages/simulate/src/honeypot.ts#classifySimulation | a4e92e060936b6cb7ada0c8b4ad1347b0dffe2d5fa534136f1bc04d688d762b0 | 213eff7 | AUD-043 requires an explicit success result | frontier review: pending |
| whole:packages/auth/ | 4bec5f047efb33b7bf90267edb03646842c1500f791178bd64d6d8abc43f78ac | 213eff7 | AUD-029 and AUD-184 synthetic binding storage checks | frontier review: pending |
| whole:packages/simulate/ | 358425cffad5b60ce3ed9da36a248ae28149e7a280b8cc896094a71609244148 | 213eff7 | AUD-043 missing execution result regression | frontier review: pending |
| whole:packages/launch/ | 45eb682d4c08ebab8a1d5248f7390c73065468fb9ff3e56215d5504f58c847d5 | 213eff7 | AUD-050 Q03 characterization of residual on the collected fee | frontier review: pending |
| whole:packages/frontier-*/ | 6b5e934a8d9fd52c42054dccd3910c57a6ad293107ac5845dacf6f270f960905 | f1824cc | A08b recorded read-only devnet IDL and ProgramData comparisons for independent G7 review | frontier review: pending |
| whole:packages/frontier-*/ | f910fbe200492b673d1dddc3b697d60b2c9f1ce26ce8673325ec662288916ec8 | 016c161 | A09b disabled Raydium fixed-account plans and finalized devnet instruction parity | frontier review: pending |
| whole:packages/frontier-*/ | 4dc09c2e7fb569955b0a52205b9ce4806868b5284964168800a1b2f7dde0a9a7 | 80a9ab5 | A10b test-profile synthetic curve models and parity corpus on runner base | frontier review: pending |
| whole:packages/frontier-*/ | 45f2404e704301447bf995baba9e286650f65f70d93825cf03b5cf6714c8a0b2 | 8ab11ae | A12b test-profile controller verifier and isolated SPL custody corpus | frontier review: pending |
| whole:packages/frontier-*/ | 919b7a601e79fcd1923412a068b49221812fc1d3413e2a4d0dab231ed0ca2320 | 3694656 | A13b sealed synthetic coordinator, F10 denial and migration recovery tests | frontier review: pending |
| whole:packages/frontier-*/ | f6dfe1a391162c4ed5143d30382344e6ff6a79c540ec20c41e09de6accb3c421 | 1061b76 | A16b synthetic Q05 hooks at effect and publication boundaries | frontier review: pending |
| whole:packages/frontier-*/ | 8b1a7e12ccd038a610426a9af3e7be302fd48c8f9c20b863d7c35b913d582836 | 0ecb9ab | A17b sealed synthetic pause, payment review and calibration models and tests | frontier review: pending |
| whole:apps/ | 257edc575bfe09b000417b5cf9d3a3d5118db5924ed87bc3178ec40759a79752 | ed6b54c | A19b R1 fixture states, immutable transfer review and browser matrix | frontier review: pending |
| whole:packages/frontier-*/ | 81db4e2a665dbc60b188fa41b8294e1e9dfbc4432a99d87627ebb90c8c6e482c | ed6b54c | A19b parameterized aggregate cap in F3 test fixture for exact UI bounds | frontier review: pending |
| whole:apps/ | d1734b645685050be0a8e61e668efd3d9d40c8c2ef678e2f331f2a757aebbdac | ebbc260 | A20b test-profile listing history, disabled appeal and disclosure checks | frontier review: pending |
| whole:packages/frontier-*/ | 282816f97ce1ffc090e9df711b14df7977cb7f3b4542fe346d2d86dc26fb1b4e | 3a5cdcc | A22 sealed synthetic curve-to-claim composition and denominated F3 test fixture | frontier review: pending |
