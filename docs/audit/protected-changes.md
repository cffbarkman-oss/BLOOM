# Protected source changes

The baseline in [protected-regions.json](protected-regions.json) records source
boundaries for money-moving findings, not permission to implement them.
Whole-path seals for recon packages, keeper.ts and market.ts remain unchanged. Each frontier package, program crate, and app has a separate
whole-path protection, so an approval cannot cover an unrelated package.
A matching digest means only that the protected region is unchanged; adjacent
edits still require scope review. F17 remains in effect.

The gate does not authorize any change. A separately authorized frontier
change must have an explicit row below identifying the registry region,
the exact new SHA-256, the literal `self` for a new row, a nonempty reason, and
the literal pending-review disposition. The approval is scoped to that digest;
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
Explicit historical commit references are also checked: the committed
region must have the exact recorded digest and differ from its parents.

Audit `fixed` disposition rows can likewise use `self` for their introducing
commit, subject to a changed cited finding source in that same worktree or
commit. These checks establish local change provenance, not the correctness
of a fix, independent frontier review, or permission to enable an effectful
path. The literal reference may remain in the register after the runner
commits; it is not replaced with a guessed base commit.

## Round-3 migration

S85 replaces the coarse frontier and apps regions with per-package, per-crate
and per-app regions. Their baseline digests are computed from the original
baseline commit `245cc88` (each of these roots was empty then); the protected
recon baselines are untouched. The historical changed-region mapping uses
`git show --stat`, exact committed hashes (sorted file names and per-file
digests for whole paths), and a comparison to the parent. No package is
included solely because it already existed in a coarse region.

Most old approval references predated the actual edit. All 30 legacy rows'
original digests were verified at unique introducing changes in reachable
first-parent history, and the actual commit references used in the active
rows below. Their original tuples are retained under Historical records,
with reasons and the corrected references for provenance. The newly covered
program crate's original addition is recorded at A12b; this is not a new
approval of its behavior or qualification of a deployment.

## Active approvals

| Region | New SHA-256 | Commit | Reason | Frontier review |
| --- | --- | --- | --- | --- |
| whole:packages/frontier-curve/ | 36261c23f20aa847eace2292614d59f0ad4f1647425cf3c6904ce323a8b9ad23 | self | A02c test-only F1 reserve policies and contract coverage | frontier review: pending |
| whole:packages/frontier-liquidity/ | 5508144d5422e2496ad1c0a9a2c5fe8b80e5e4c3c909f7d5298a445f9386917e | self | A23c test-only localnet harness and controller integration | frontier review: pending |
| whole:packages/frontier-localnet/ | 35ee089909f47a1a00b06cc6487b5bc790fbe20116a7657c4f297be39857d739 | self | A23c test-only localnet harness and controller integration | frontier review: pending |
| whole:programs/bark-liquidity-controller/ | b588d4f0ea7c615bdef3c94b790c3940164386b60cef84b107193a52fb714223 | self | A23c test-only localnet harness and controller integration | frontier review: pending |
| whole:packages/frontier-gates/ | ae0e32718dbb679c5841fbead19bfdb7ffb7c2adde4389c239ed86e3479d4e88 | ae651ed | A01 private profile, cluster, decision and signer guards on the runner base | frontier review: pending |
| whole:packages/frontier-ledger/ | 030a0c962cdb8fe4c2ef1e563393602044ed686ddee5674c0dc1e5cb443e24b7 | c4dcdb6 | A05 isolated synthetic ledger and worked-vector tests on the runner base | frontier review: pending |
| whole:packages/frontier-solana/ | 0c9ff941ac7e6b46ead88b5e1e7b8b3f532c358297cdb27fa90279aca2d946db | 462723d | A09 private Raydium argument decoder, refusal gate and synthetic fixtures on the runner base | frontier review: pending |
| whole:packages/frontier-wallet/ | 55c8f1cb40d6f179a514b8e839bc41417b7b52de90e0fd624c596a51c3889d28 | e19abe0 | A11 isolated wallet session, exact signed-return gate and durable synthetic exposure tests on the runner base | frontier review: pending |
| whole:packages/frontier-solana/ | 4a05af53d36c78fd4cd92fb53f158e17694f69c68e51da823017b38c233665a5 | a1c5e60 | A15 guarded F6 options and offline F11 evidence replay | frontier review: pending |
| whole:packages/frontier-compliance/ | 875a19a861773f1d02a519b1e086bb843ce13f523d0462f166187e1fc1d448fc | 73ff9c9 | A16 scoped terms and retention simulation plus fail-closed eligibility checks at F9 rehearsal boundaries | frontier review: pending |
| whole:packages/frontier-wallet/ | 310d9c63634b65d391567eb8ce05758cdd6bdb86dd986fc28ade336518abc597 | 73ff9c9 | A16 scoped terms and retention simulation plus fail-closed eligibility checks at F9 rehearsal boundaries | frontier review: pending |
| whole:apps/web/ | 63495096976b2e0915b48474bf06b1801215072819c04cd6769b1df3937887f3 | 4141261 | A18 fixture-only Night Orchard workspace on the runner base | frontier review: pending |
| whole:apps/web/ | 9ceec4f9ad406579e96eae93dc1871452f655eb9463621ef48a68d1bb36fe0ab | 2bd3e62 | A19 synthetic launchpad screens, fixture reads and disclosure journey checks on the runner base | frontier review: pending |
| whole:apps/web/ | a719e3931aaadda570b9b3a8710f3d2f79fea4af63cece423ac3bdabb08f6553 | 2cfae50 | A20 synthetic release-two screens, scoped fixture reads, isolated paper history and disclosure tests | frontier review: pending |
| whole:packages/frontier-gates/ | 2af99b02973b551e4878ef48338835b76fc03b4303e4a0cba4c4b276391ce26f | d5b5a37 | r2 adaptation: literal environment-key reads for the wave-3 review-surface gate | frontier review: pending |
| whole:apps/web/ | 2f2fd515f578d7bd0ba710a4ce58b97b4e5d4f98cb1c22b645c51cdf7bf8320a | d5b5a37 | r2: apps/web fixtures send the Cache-Control: no-store header that wave-3 prompt 61 made required | frontier review: pending |
| whole:packages/frontier-fees/ | 633408c09448aed146af998818cb5c529c82ff1181b08d33b8e6797430232f23 | dbc3281 | A03b synthetic fee waterfall and atomic consent store on runner base | frontier review: pending |
| whole:packages/frontier-fees/ | 36a6ff9b53236c233ba0cab4f7b25bbdb52dfea340653eabb682710ca93ed626 | 5f341da | A04b synthetic F4 reconciliation and shared F3 resource fencing on runner base | frontier review: pending |
| whole:packages/frontier-reconcile/ | 95be47f145cc2860eb438391e69b52fae65bcc0e2fb87a6c74f37fc9943942d7 | 5f341da | A04b synthetic F4 reconciliation and shared F3 resource fencing on runner base | frontier review: pending |
| whole:packages/frontier-ledger/ | d930bf9323ff8113118c6c50b7150ee64f2cdf9699809dd5630b05bb1eab1919 | c510da0 | A05b test-profile F5 ledger, versioned claims, segregated expenses and independent synthetic oracle | frontier review: pending |
| packages/auth/src/binding-store-file.ts#FileTelegramBindingStore | 8efb673a1ca0d7c34c489b5a23658188cd7ca97bb937cf0d531d9bfe9e902a1c | f237f2b | AUD-029 stages mutations and AUD-184 propagates read errors | frontier review: pending |
| packages/simulate/src/honeypot.ts#classifySimulation | a4e92e060936b6cb7ada0c8b4ad1347b0dffe2d5fa534136f1bc04d688d762b0 | f237f2b | AUD-043 requires an explicit success result | frontier review: pending |
| whole:packages/auth/ | 4bec5f047efb33b7bf90267edb03646842c1500f791178bd64d6d8abc43f78ac | f237f2b | AUD-029 and AUD-184 synthetic binding storage checks | frontier review: pending |
| whole:packages/simulate/ | 358425cffad5b60ce3ed9da36a248ae28149e7a280b8cc896094a71609244148 | f237f2b | AUD-043 missing execution result regression | frontier review: pending |
| whole:packages/launch/ | 45eb682d4c08ebab8a1d5248f7390c73065468fb9ff3e56215d5504f58c847d5 | f237f2b | AUD-050 Q03 characterization of residual on the collected fee | frontier review: pending |
| whole:packages/frontier-solana/ | b07fd759b2ec20cc6a7105cf19fd599fd239522eaf4aac1383019259c687ec9e | 2f69c60 | A08b recorded read-only devnet IDL and ProgramData comparisons for independent G7 review | frontier review: pending |
| whole:packages/frontier-solana/ | 56794ec15dc37e9268eea5baaf1b5bea59930c89a8fa6fc8e3c8fed3c8b4f381 | 9a7e905 | A09b disabled Raydium fixed-account plans and finalized devnet instruction parity | frontier review: pending |
| whole:packages/frontier-curve/ | a93407c7284ea211e3bee3d2d1c726d7d1fb28657aabe3088da634b664842844 | 1c935aa | A10b test-profile synthetic curve models and parity corpus on runner base | frontier review: pending |
| whole:packages/frontier-liquidity/ | e9901cca67b9639dc0959b6cebde0413029a1f24ec0c8628106cf0ee20d67bba | fa5ddf5 | A12b test-profile controller verifier and isolated SPL custody corpus | frontier review: pending |
| whole:packages/frontier-migration/ | d6440b5bd9a2a4fcc8cfe29ce0400e72136798e1dcc2b2bbd16a14de0ab5b5d7 | 9754aa2 | A13b sealed synthetic coordinator, F10 denial and migration recovery tests | frontier review: pending |
| whole:packages/frontier-compliance/ | 15043390c7c822a45bf4292ac80b432e5769e828b200dcbdb84799913413ef86 | 1e8c7e4 | A16b synthetic Q05 hooks at effect and publication boundaries | frontier review: pending |
| whole:packages/frontier-fees/ | f7ad09094a1d61296f6db9f0644b9ca97a299941b796979f267a47a6158b87e4 | 1e8c7e4 | A16b synthetic Q05 hooks at effect and publication boundaries | frontier review: pending |
| whole:packages/frontier-ledger/ | 15e377e24e4df0f714127ab58781974793108c458225ad6e03fb72589dec67db | 1e8c7e4 | A16b synthetic Q05 hooks at effect and publication boundaries | frontier review: pending |
| whole:packages/frontier-wallet/ | fb27df699808b248ec3cedb5abc66d3d1533b97aee34141daac9d28b0aa01f92 | 1e8c7e4 | A16b synthetic Q05 hooks at effect and publication boundaries | frontier review: pending |
| whole:packages/frontier-curve/ | f0f4c0bfc4084bc45b4f0b97995a6d24b397ae286b525f680d312d676f8b2a06 | 5dec7b6 | A17b sealed synthetic pause, payment review and calibration models and tests | frontier review: pending |
| whole:packages/frontier-ledger/ | 3071862658db3518a374ce28f2751fbdbf9d8c887708a542dd6bc36eff429b43 | 5dec7b6 | A17b sealed synthetic pause, payment review and calibration models and tests | frontier review: pending |
| whole:packages/frontier-solana/ | c5798ae8a9f5f33566476c8652f703b93a3ff0d1b2cddb9951a43f9001fca1d1 | 5dec7b6 | A17b sealed synthetic pause, payment review and calibration models and tests | frontier review: pending |
| whole:apps/web/ | 257edc575bfe09b000417b5cf9d3a3d5118db5924ed87bc3178ec40759a79752 | 9ae2178 | A19b R1 fixture states, immutable transfer review and browser matrix | frontier review: pending |
| whole:packages/frontier-fees/ | 2dd4644605816c77955ec720e49793b36a47b8f55c8d9ac314adbd78dfd8a05f | 9ae2178 | A19b parameterized aggregate cap in F3 test fixture for exact UI bounds | frontier review: pending |
| whole:apps/web/ | d1734b645685050be0a8e61e668efd3d9d40c8c2ef678e2f331f2a757aebbdac | bb1774d | A20b test-profile listing history, disabled appeal and disclosure checks | frontier review: pending |
| whole:packages/frontier-e2e/ | b34758e0dd28d101da26de69c319fd41a49835fc5fa86b68b3592b74243f33ee | 4498789 | A22 sealed synthetic curve-to-claim composition and denominated F3 test fixture | frontier review: pending |
| whole:packages/frontier-fees/ | 185c5cf05bad354dbc5e749f50489e6cce134cf74a76b1db81361a2a4fccb714 | 4498789 | A22 sealed synthetic curve-to-claim composition and denominated F3 test fixture | frontier review: pending |
| whole:programs/bark-liquidity-controller/ | 534236f454cab345fe43f0156c87cdc2b9f75a0e76a478c2f9f306f9a94b5601 | fa5ddf5 | A12b immutable localnet controller and synthetic property tests; program crate newly included in S85 protected coverage | frontier review: pending |
| whole:packages/frontier-fees/ | b09d39052e4f54e35a71e703012c2960a7fbf1d86172097c10bf1ceb72c3c94a | self | A03c conflict provenance and legacy checkpoint regression | frontier review: pending |
| whole:packages/frontier-e2e/ | 6861bea1c6145ea81100518abfb11b5f5f0868f8f9b92633b7f2fe790639e679 | self | A03c refresh the exact fees declaration pin for conflict provenance | frontier review: pending |

## Historical records (not active approvals)

The original coarse or stale-reference tuples below are preserved for audit
traceability only. They cannot authorize any changed digest.

- `whole:packages/frontier-*/`, `ae0e32718dbb679c5841fbead19bfdb7ffb7c2adde4389c239ed86e3479d4e88`, `c8878f5`: A01 private profile, cluster, decision and signer guards on the runner base (frontier review: pending). Cited commit did not introduce this digest; exact matching change in reachable history at ae651ed. Mapped to active rows above.
- `whole:packages/frontier-*/`, `dac45bf812406478ed9502bce2db0db05d88c26933159ff3b8d9c2849b5fa2c5`, `bbc35ea`: A05 isolated synthetic ledger and worked-vector tests on the runner base (frontier review: pending). Cited commit did not introduce this digest; exact matching change in reachable history at c4dcdb6. Mapped to active rows above.
- `whole:packages/frontier-*/`, `7a1aa22d07c9add916c7cdcb4186088c3c752517b86d237d36d77ebdbbd47030`, `33a75c6`: A09 private Raydium argument decoder, refusal gate and synthetic fixtures on the runner base (frontier review: pending). Cited commit did not introduce this digest; exact matching change in reachable history at 462723d. Mapped to active rows above.
- `whole:packages/frontier-*/`, `3bc5e4973b11c1b2d4475290d20377f15b333731892962862f3b96c41bf05299`, `9f964ff`: A11 isolated wallet session, exact signed-return gate and durable synthetic exposure tests on the runner base (frontier review: pending). Cited commit did not introduce this digest; exact matching change in reachable history at e19abe0. Mapped to active rows above.
- `whole:packages/frontier-*/`, `a7df551d9709543d1cdb1be7aa0316b61e0ae4e47f97f39493a7a01dc8604ccf`, `4204b40`: A15 guarded F6 options and offline F11 evidence replay (frontier review: pending). Cited commit did not introduce this digest; exact matching change in reachable history at a1c5e60. Mapped to active rows above.
- `whole:packages/frontier-*/`, `e3ae075a47d27e1362f42f0edcf74ec7bf1f8d28d818320ed221444cced33d9d`, `a1c5e60`: A16 scoped terms and retention simulation plus fail-closed eligibility checks at F9 rehearsal boundaries (frontier review: pending). Cited commit did not introduce this digest; exact matching change in reachable history at 73ff9c9. Mapped to active rows above.
- `whole:apps/`, `63495096976b2e0915b48474bf06b1801215072819c04cd6769b1df3937887f3`, `c44ff5f`: A18 fixture-only Night Orchard workspace on the runner base (frontier review: pending). Cited commit did not introduce this digest; exact matching change in reachable history at 4141261. Mapped to active rows above.
- `whole:apps/`, `9ceec4f9ad406579e96eae93dc1871452f655eb9463621ef48a68d1bb36fe0ab`, `4141261`: A19 synthetic launchpad screens, fixture reads and disclosure journey checks on the runner base (frontier review: pending). Cited commit did not introduce this digest; exact matching change in reachable history at 2bd3e62. Mapped to active rows above.
- `whole:apps/`, `a719e3931aaadda570b9b3a8710f3d2f79fea4af63cece423ac3bdabb08f6553`, `2bd3e62`: A20 synthetic release-two screens, scoped fixture reads, isolated paper history and disclosure tests (frontier review: pending). Cited commit did not introduce this digest; exact matching change in reachable history at 2cfae50. Mapped to active rows above.
- `whole:packages/frontier-*/`, `feeae569dcea239016cf36f93659d5607497e246613b630503fba5d6b7457f4d`, `d5b5a37`: r2: apps/web fixtures send the Cache-Control: no-store header that wave-3 prompt 61 made required (frontier review: pending). Obsolete coarse digest mapped to exact changed granular region(s) above.
- `whole:apps/`, `2f2fd515f578d7bd0ba710a4ce58b97b4e5d4f98cb1c22b645c51cdf7bf8320a`, `d5b5a37`: r2: apps/web fixtures send the Cache-Control: no-store header that wave-3 prompt 61 made required (frontier review: pending). Obsolete coarse digest mapped to exact changed granular region(s) above.
- `whole:packages/frontier-*/`, `02e568a84dea933b4137f8b868e0a0edc1da505be8295383c12f957826104d8a`, `b21318d`: A03b synthetic fee waterfall and atomic consent store on runner base (frontier review: pending). Cited commit did not introduce this digest; exact matching change in reachable history at dbc3281. This row is superseded by the active frontier-fees row for dbc3281.
- `whole:packages/frontier-*/`, `004c63081771dcca8423203f0f27284393fcddb3626a4bb36ae16e0865938de5`, `e085a1f`: A04b synthetic F4 reconciliation and shared F3 resource fencing on runner base (frontier review: pending). Cited commit did not introduce this digest; exact matching change in reachable history at 5f341da. Mapped to active rows above.
- `whole:packages/frontier-*/`, `957b178269855f5c3402e49da827fbccd89b9603bcf6d38fda26aad1f6ef16a7`, `a0b606f`: A05b test-profile F5 ledger, versioned claims, segregated expenses and independent synthetic oracle (frontier review: pending). Cited commit did not introduce this digest; exact matching change in reachable history at c510da0. Mapped to active rows above.
- `packages/auth/src/binding-store-file.ts#FileTelegramBindingStore`, `8efb673a1ca0d7c34c489b5a23658188cd7ca97bb937cf0d531d9bfe9e902a1c`, `213eff7`: AUD-029 stages mutations and AUD-184 propagates read errors (frontier review: pending). Cited commit did not introduce this digest; exact matching change in reachable history at f237f2b. Mapped to active rows above.
- `packages/simulate/src/honeypot.ts#classifySimulation`, `a4e92e060936b6cb7ada0c8b4ad1347b0dffe2d5fa534136f1bc04d688d762b0`, `213eff7`: AUD-043 requires an explicit success result (frontier review: pending). Cited commit did not introduce this digest; exact matching change in reachable history at f237f2b. Mapped to active rows above.
- `whole:packages/auth/`, `4bec5f047efb33b7bf90267edb03646842c1500f791178bd64d6d8abc43f78ac`, `213eff7`: AUD-029 and AUD-184 synthetic binding storage checks (frontier review: pending). Cited commit did not introduce this digest; exact matching change in reachable history at f237f2b. Mapped to active rows above.
- `whole:packages/simulate/`, `358425cffad5b60ce3ed9da36a248ae28149e7a280b8cc896094a71609244148`, `213eff7`: AUD-043 missing execution result regression (frontier review: pending). Cited commit did not introduce this digest; exact matching change in reachable history at f237f2b. Mapped to active rows above.
- `whole:packages/launch/`, `45eb682d4c08ebab8a1d5248f7390c73065468fb9ff3e56215d5504f58c847d5`, `213eff7`: AUD-050 Q03 characterization of residual on the collected fee (frontier review: pending). Cited commit did not introduce this digest; exact matching change in reachable history at f237f2b. Mapped to active rows above.
- `whole:packages/frontier-*/`, `6b5e934a8d9fd52c42054dccd3910c57a6ad293107ac5845dacf6f270f960905`, `f1824cc`: A08b recorded read-only devnet IDL and ProgramData comparisons for independent G7 review (frontier review: pending). Cited commit did not introduce this digest; exact matching change in reachable history at 2f69c60. Mapped to active rows above.
- `whole:packages/frontier-*/`, `f910fbe200492b673d1dddc3b697d60b2c9f1ce26ce8673325ec662288916ec8`, `016c161`: A09b disabled Raydium fixed-account plans and finalized devnet instruction parity (frontier review: pending). Cited commit did not introduce this digest; exact matching change in reachable history at 9a7e905. Mapped to active rows above.
- `whole:packages/frontier-*/`, `4dc09c2e7fb569955b0a52205b9ce4806868b5284964168800a1b2f7dde0a9a7`, `80a9ab5`: A10b test-profile synthetic curve models and parity corpus on runner base (frontier review: pending). Cited commit did not introduce this digest; exact matching change in reachable history at 1c935aa. Mapped to active rows above.
- `whole:packages/frontier-*/`, `45f2404e704301447bf995baba9e286650f65f70d93825cf03b5cf6714c8a0b2`, `8ab11ae`: A12b test-profile controller verifier and isolated SPL custody corpus (frontier review: pending). Cited commit did not introduce this digest; exact matching change in reachable history at fa5ddf5. Mapped to active rows above.
- `whole:packages/frontier-*/`, `919b7a601e79fcd1923412a068b49221812fc1d3413e2a4d0dab231ed0ca2320`, `3694656`: A13b sealed synthetic coordinator, F10 denial and migration recovery tests (frontier review: pending). Cited commit did not introduce this digest; exact matching change in reachable history at 9754aa2. Mapped to active rows above.
- `whole:packages/frontier-*/`, `f6dfe1a391162c4ed5143d30382344e6ff6a79c540ec20c41e09de6accb3c421`, `1061b76`: A16b synthetic Q05 hooks at effect and publication boundaries (frontier review: pending). Cited commit did not introduce this digest; exact matching change in reachable history at 1e8c7e4. Mapped to active rows above.
- `whole:packages/frontier-*/`, `8b1a7e12ccd038a610426a9af3e7be302fd48c8f9c20b863d7c35b913d582836`, `0ecb9ab`: A17b sealed synthetic pause, payment review and calibration models and tests (frontier review: pending). Cited commit did not introduce this digest; exact matching change in reachable history at 5dec7b6. Mapped to active rows above.
- `whole:apps/`, `257edc575bfe09b000417b5cf9d3a3d5118db5924ed87bc3178ec40759a79752`, `ed6b54c`: A19b R1 fixture states, immutable transfer review and browser matrix (frontier review: pending). Cited commit did not introduce this digest; exact matching change in reachable history at 9ae2178. Mapped to active rows above.
- `whole:packages/frontier-*/`, `81db4e2a665dbc60b188fa41b8294e1e9dfbc4432a99d87627ebb90c8c6e482c`, `ed6b54c`: A19b parameterized aggregate cap in F3 test fixture for exact UI bounds (frontier review: pending). Cited commit did not introduce this digest; exact matching change in reachable history at 9ae2178. Mapped to active rows above.
- `whole:apps/`, `d1734b645685050be0a8e61e668efd3d9d40c8c2ef678e2f331f2a757aebbdac`, `ebbc260`: A20b test-profile listing history, disabled appeal and disclosure checks (frontier review: pending). Cited commit did not introduce this digest; exact matching change in reachable history at bb1774d. Mapped to active rows above.
- `whole:packages/frontier-*/`, `282816f97ce1ffc090e9df711b14df7977cb7f3b4542fe346d2d86dc26fb1b4e`, `3a5cdcc`: A22 sealed synthetic curve-to-claim composition and denominated F3 test fixture (frontier review: pending). Cited commit did not introduce this digest; exact matching change in reachable history at 4498789. Mapped to active rows above.
