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
| docs/recon/telegram-wallet-binding.md### The flow | 0ac5d796d2beddab6f187a5263869277d819e46b689ff358b8f4855bdffd645b | self | A07c AUD-183 offline remediation | frontier review: pending |
| docs/recon/telegram-wallet-binding.md### Why the nonce and the expiry are in the message | d9048dba7f5c5b3d7c9b02ac27e2bee9788f0158b5e179e3edc32dc3bc46785a | self | A07c AUD-183 offline remediation | frontier review: pending |
| packages/auth/src/binding-store-file.ts#FileTelegramBindingStore | d1020799953a4f55012ca4c76c196b8846b38e65c140fced895c14f1179cce4c | self | A07c AUD-029, AUD-184 offline remediation | frontier review: pending |
| packages/auth/src/keys.ts#KeyStore | 31778f456d2672bbcb57f6b607b56ac3301d2f8d616988d81d0474510b58f8bc | self | A07c AUD-086 offline remediation | frontier review: pending |
| packages/auth/src/telegram-binding.ts#TelegramBindingStore | 587709acd28bfb470c0c6d6429e7799322d048e8a972bd790c5d0af18f88b146 | self | A07c AUD-087, AUD-183 offline remediation | frontier review: pending |
| packages/auth/src/wallet-proof.ts#bindingMessage | fe3116b216bfe0ec19fefaaead85b854d45acfe006864a88fd361607e319528e | self | A07c AUD-183 offline remediation | frontier review: pending |
| packages/auth/src/wallet-proof.ts#createBindingChallenge | e61197e78c5d36bce97eb6054672ddde83c3bb1aaa20c09961de44eef5fdc7e8 | self | A07c AUD-183 offline remediation | frontier review: pending |
| packages/auth/src/wallet-proof.ts#verifyBindingProof | dacc20976a855a347e90c680e1c4588e06951d7f29fd2197352ba02567ef31e2 | self | A07c AUD-183 offline remediation | frontier review: pending |
| packages/authenticity/src/claims.ts#verifyClaim | 1908a9fcadbf614685f86de6fc16e49f6f00a15712e77e5b105bbff4dee4cfc9 | self | A07c AUD-110 offline remediation | frontier review: pending |
| packages/cli/src/main.ts#runQuote | e84b9c4784017473f681b67bada7f4cc05c80f5bb9cbf63e3648c1c33ee7c185 | self | A07c AUD-048 offline remediation | frontier review: pending |
| packages/cli/src/providers.ts#renderOrder | 042eaba5bc0bd06c11141207094339699945d4651bd596dc3953856385b2e6d2 | self | A07c AUD-048, AUD-102, AUD-103 offline remediation | frontier review: pending |
| packages/embedded/src/cost.ts#estimateMonthlyCost | 76180dd95777bdfdeb64e76af590eb6ff15bd5e9c7e8973e40acb79d34dc17d3 | self | A07c AUD-111 offline remediation | frontier review: pending |
| packages/launch/src/config.ts#validateLaunchConfig | c74b79860e647e2e217483c80ad758d6bdb3d52f4dde7871cfc4976537de611a | self | A07c AUD-050, AUD-105 offline remediation | frontier review: pending |
| packages/launch/src/fee-schedule.ts#feeAtPeriod | abeb981605dcaaf6e8a8b93a80cf251c59650d09dc6ebd27fbead3c65d58459f | self | A07c AUD-105 offline remediation | frontier review: pending |
| packages/launch/src/fee-schedule.ts#isMonotonic | af97438d481a7914645a61bac7027d81b6bf06587f1458ae260512294d352d90 | self | A07c AUD-105 offline remediation | frontier review: pending |
| packages/launch/src/fee-schedule.ts#scheduleTable | d32856b0120f0c7b76a3b29166d0c1a8b5df781912c115fd8da616aac950dcb5 | self | A07c AUD-105 offline remediation | frontier review: pending |
| packages/launch/src/fees.ts#splitFee | 36d25bd41e2d55b3341efd742e410009a98ba34f3a806721b0ad5d084878ae05 | self | A07c AUD-050 offline remediation | frontier review: pending |
| packages/launch/src/migration.ts#MigrationInput | 52527882a194b981c1f448b63541c160009ca5310498b01caeb46bcbbce5aa78 | self | A07c AUD-099 offline remediation | frontier review: pending |
| packages/launch/src/migration.ts#planBalances | 097cd1a6c9ae5ba2ccb4f4a8ab11482b9da4ebba060254a966f7191c77f25af7 | self | A07c AUD-099 offline remediation | frontier review: pending |
| packages/launch/src/migration.ts#planMigration | ef305467c9b1c4f14577a7020bb4c9da13b52ed40832443a325fda1d84eff811 | self | A07c AUD-099 offline remediation | frontier review: pending |
| packages/pumpfun/src/watch.ts#PumpLaunchWatcher.constructor | 65cd71611026a5a99112e9cbfa867fd1217c7787c82c1784a93a48808fb6c706 | self | A07c AUD-149 offline remediation | frontier review: pending |
| packages/pumpfun/src/watch.ts#PumpLaunchWatcher.handle | a1d756aad303b410df52e078f7ad367a457695585fc9c83b3d2e65d30c501b34 | self | A07c AUD-149 offline remediation | frontier review: pending |
| packages/simulate/src/honeypot.ts#classifySimulation | b2daeea61dd5e341b427bbb7aab622ddd618a1d3200f32288593c7263c6badd7 | self | A07c AUD-043, AUD-044 offline remediation | frontier review: pending |
| packages/simulate/src/honeypot.ts#honeypotFactor | c7ea1abb2c7e741577a593b142ececee908a25149c8ea25084b6086e1b810e7c | self | A07c AUD-043 offline remediation | frontier review: pending |
| packages/txbuilder/src/instructions.ts#pubkeyBytes | 06a1dccbc32dbed1a8d8c02e37a5f4c387a76dd1fa5ca8d16921e2af96008673 | self | A07c AUD-104 offline remediation | frontier review: pending |
| packages/venues/src/http.ts#JsonHttpClient | 6eb34f09b7ed2a546cd286fa6ddce58ad41b4eb35294c1cfe747b3778749a788 | self | A07c AUD-049, AUD-168 offline remediation | frontier review: pending |
| packages/venues/src/jupiter-swap-v2.ts#isExpired | 59066e4205e615dc0cd1c93e3b2b711dc04152386ebbfdae1d8d7fcfc3fb0466 | self | A07c AUD-102 offline remediation | frontier review: pending |
| packages/venues/src/jupiter-swap-v2.ts#JupiterSwapV2Venue.execute | f92488058ab5cc92edd9318d18f6205ba1962712db7c7bba55073c440b2a84b5 | self | A07c AUD-049 offline remediation | frontier review: pending |
| packages/venues/src/jupiter-swap-v2.ts#JupiterV2Order | 2e5f22a1ddb1a56d18646b851e8e176e8f32771661cfcc2175a8759e5207245e | self | A07c AUD-048, AUD-102, AUD-103 offline remediation | frontier review: pending |
| packages/venues/src/jupiter-swap-v2.ts#parseOrder | 29f13afadcae7070619dccf3749ce8fd4544a33c3edf785ce1f6ec61ae5d6561 | self | A07c AUD-048, AUD-103 offline remediation | frontier review: pending |
| packages/wallet/src/standard.ts#validateWallet | 3ed4edc7a2b82a746a9d4027072bdac8793301e96ff70613c378b6edf9b0f8d7 | self | A07c AUD-104 offline remediation | frontier review: pending |
| whole:packages/txbuilder/ | 528a1d50049a98195ad274eee4f0ea9de8bc5689c49fd361152a5f62984b6a7d | self | A07c AUD-104 offline remediation | frontier review: pending |
| whole:packages/wallet/ | 7d02de6403df973fbf1e0d46cfb9ca0ae2e0589f1a69d8e2084020a9a5c8001f | self | A07c AUD-104 offline remediation | frontier review: pending |
| whole:packages/launch/ | c84ee8078a4dcff7efe1a71da5d031d47581f7721957b154120604028dcf4e19 | self | A07c AUD-050, AUD-099, AUD-105 offline remediation | frontier review: pending |
| whole:packages/rewards/ | 0749ed3b8f8be5578135d88c997f52c8d7b051c522f611f6317bb449451da966 | self | A07c AUD-112 offline remediation | frontier review: pending |
| whole:packages/simulate/ | 6a11214e93fcfc60a347a9aa4d40292bf6d3733c03734a7a37c6844acdc50050 | self | A07c AUD-044 offline remediation | frontier review: pending |
| whole:packages/embedded/ | e54f5db19366fb6132fafc58860aa2728e9daf672585788551cab0175b933311 | self | A07c AUD-111 offline remediation | frontier review: pending |
| whole:packages/auth/ | 61ce757ea6a60da088e32a66536ff03022c83b0b7dbfb4cac938bab4081ff05f | self | A07c AUD-086, AUD-087, AUD-183 offline remediation | frontier review: pending |
| whole:packages/frontier-reconcile/ | 100646b7ac02c6da12d8b046fca867401bd92a12c759ac2ccaf302cfdafe8339 | self | A07c AUD-049 offline remediation | frontier review: pending |
| docs/execution-gates.md### Seven gates | 319e9b9a1316538fc0f9a7edc2c955ce3fce73ea962c84c2534a9cdca492d8f7 | self | A06c AUD-160 offline remediation and regression coverage | frontier review: pending |
| docs/execution-gates.md### What it does not do | e7025b605cb9854b928468d1e5212050f482b4946649f71289a15863a87df155 | self | A06c AUD-006 offline remediation and regression coverage | frontier review: pending |
| docs/order-store.md### Tests | e566ffb022dfcd516329272c4872d0a7b2303ba91ac0eaab9985617a3cd2c2f7 | self | A06c AUD-158 offline remediation and regression coverage | frontier review: pending |
| packages/execution/src/copy-trade.ts#planCopyTrade | f6ff553a4c9ea502721a83b03b00cac4b0694262071b7aceb6a290d4b0a012a0 | self | A06c AUD-041 offline remediation and regression coverage | frontier review: pending |
| packages/execution/src/dca.ts#planDca | b3fe7c534215bf4c4c57791f7c215163d6509ed6ff2115ec0ba71210de234822 | self | A06c AUD-100 offline remediation and regression coverage | frontier review: pending |
| packages/execution/src/gates.ts#evaluateGates | 652678c223ac0e219c88b816d919d5eaffeb0230bb8a5981ff1f29d820e5211d | self | A06c AUD-160 offline remediation and regression coverage | frontier review: pending |
| packages/execution/src/order-state.ts#OrderReconciler | 20778298f738820b821b9b6e681fdced9492b22cbe34600fea6a455a6d3c1beb | self | A06c AUD-006, AUD-007, AUD-009, AUD-151, AUD-152, AUD-157 offline remediation and regression coverage | frontier review: pending |
| packages/execution/src/order-store.ts#FileOrderStore | 380311fe46a9018195dbf8f8721c31f7bd8d111b0f96eefb165a6a4d5ee39654 | self | A06c AUD-007, AUD-009, AUD-152, AUD-157, AUD-158 offline remediation and regression coverage | frontier review: pending |
| packages/execution/src/settlement.ts#reconcileSwap | df12e5a33286bf098bba86bb876bd32601470e0851dc2bc92c6df9b288b71bea | self | A06c AUD-040 offline remediation and regression coverage | frontier review: pending |
| packages/execution/src/sniper.ts#planMultiBuy | 34295dbbceeaeeafeafa68099b6688d6a77f7c2525e4332099d306875af923ba | self | A06c AUD-042 offline remediation and regression coverage | frontier review: pending |
| packages/orderentry/src/entry.ts#OrderEntry | 7c51efe73f894647b4024e578483c4213c7eaf33dda6b40b294440f5a0eed22c | self | A06c AUD-008 offline remediation and regression coverage | frontier review: pending |
| packages/orderentry/src/entry.ts#preview | c1cd4787163f724a84467383447848ab72bab4526b7801b60105d7f8244b1356 | self | A06c AUD-101 offline remediation and regression coverage | frontier review: pending |
| packages/orders/src/keeper.ts#tick | 4c2a7db1a6b6480d059126a7afad9b388977105ac10602c2d1ae92ebd6d178cd | self | A06c AUD-045, AUD-046 offline remediation and regression coverage | frontier review: pending |
| packages/orders/src/orders.ts#evaluate | 60aa3bac2d27e50fb4f16dd65c570e382fdcb42812f3c457f401d3c370237f43 | self | A06c AUD-045, AUD-047, AUD-106 offline remediation and regression coverage | frontier review: pending |
| packages/orders/src/orders.ts#evaluateTrailing | b98c4fcd9cc2a480f12160f35f2795cc73489ff78d5f0db7a65e0f950474737f | self | A06c AUD-046 offline remediation and regression coverage | frontier review: pending |
| packages/orders/src/orders.ts#Market | 0ea6a98af0a5c2d22626a331cf8af2ae95c0662eb4f54eafc7e1e472f6a6b390 | self | A06c AUD-047 offline remediation and regression coverage | frontier review: pending |
| packages/orders/src/orders.ts#validateOrder | 1e03184faab156efe3304a009fb0b1245fe550bf9bf55dd4485a3689787afda8 | self | A06c AUD-052 offline remediation and regression coverage | frontier review: pending |
| packages/runner/src/market.ts#latestEventOf | 09dd83ebf66c37a75ed369597ceba0bf323fc5acc12d94cabddbd08cbca844a7 | self | A06c AUD-106, AUD-159 offline remediation and regression coverage | frontier review: pending |
| packages/runner/src/market.ts#marketFromStore | 3f53d7361b69a67d24c3378bf75e389c43f0c88e0643b2a4ff5ca2c4958a5d7e | self | A06c AUD-047, AUD-106, AUD-159 offline remediation and regression coverage | frontier review: pending |
| packages/runner/src/market.ts#MarketSnapshot | 0b6d2a18262d20617f0250068fbf418ee6d142b5ef1eebb433992ea9ef6f5334 | self | A06c AUD-047 offline remediation and regression coverage | frontier review: pending |
| whole:packages/execution/ | e9c96db7fb9b59982c8ba38f30fc66eecc3f0d4c0fdd6ccedc014ab35c635eee | self | A06c AUD-006, AUD-007, AUD-009, AUD-040, AUD-041, AUD-042, AUD-100, AUD-151, AUD-152, AUD-157, AUD-158, AUD-160 offline remediation and regression coverage | frontier review: pending |
| whole:packages/orders/src/keeper.ts | cf50bc0086463304bbdf717b258acdd2c574236485fd83a64d1d161bb758046d | self | A06c AUD-045, AUD-046 offline remediation and regression coverage | frontier review: pending |
| whole:packages/runner/src/market.ts | ffcf5d75ffcf795c3f0f5680a92466cb53be7dd57bf4df9ce169798b15d62e61 | self | A06c AUD-047, AUD-106, AUD-159 offline remediation and regression coverage | frontier review: pending |
| whole:packages/frontier-curve/ | 16092c833b468e768cfabc5082c3925a3e9e0bd7f9e86338a5f0c9b5f89e0328 | self | A10c compare both synthetic F1 policies and bind F13 case aliases | frontier review: pending |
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
| whole:packages/frontier-e2e/ | fd415b56396d300ae7f256fbe53cc8de43a1cf0253d3ad4e9f7b1d6d336cae38 | self | A22c synthetic F1 comparison and F13 balance continuity | frontier review: pending |
| whole:packages/frontier-ledger/ | 25078459c3a15e21484715128b1861582e8f66844e3b215cc594f4943cc3146e | self | A24 shared clock, replay and synthetic evidence | frontier review: pending |
| whole:packages/frontier-e2e/ | 7094f9ffcc0291ab068cc6ec6a76289df207a10a88cbb460b861cc9c64b82c42 | self | A24 exact session and clock declaration pins | frontier review: pending |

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
| whole:packages/frontier-solana/ | 02755f2c2d0fd8e0f4d17a6eb69a7b7ade60bc6fc0aef9093b2db2665a02f9af | self | A25 synthetic F11 claim matching, provenance and fee evidence validation | frontier review: pending |
| whole:apps/web/ | 98403e6a33dca849efbfedd20f9df2a1e34643aa7378b29e5eaa17890fb6320e | self | A26 R2 synthetic fixture provenance and observation-bound scenario rendering | frontier review: pending |
| whole:packages/frontier-compliance/ | 94a293962174969dce6bf601cd342854321bf7cb6850f9b77c2f8a8165fc1137 | self | A26 synthetic terms receipt labels and test-only consumption | frontier review: pending |
| whole:packages/frontier-fees/ | d28929f2e111b81042dec8d734b65f9818121c4650042921fa4c602bf3d46c8e | self | A26 explicit history return type preserves the pinned declaration across receipt changes | frontier review: pending |
| whole:packages/frontier-curve/ | 23a9844c2f470198d77be0fa0fa28bc2e7a1c77246ccde2260a89e63dc835852 | self | A28 synthetic reserve diagnostics and boundary witnesses | frontier review: pending |
| whole:packages/frontier-fees/ | b66dd892c5944dff1abec1080d19a768e198675a636604011e90800e381abcbb | self | A28 synthetic expense projections and fee and review witnesses | frontier review: pending |
| whole:packages/frontier-e2e/ | 62a2250503bbac8e9a7d0024424a276389cfecd41f4d96403d876047081d096c | self | A28 synthetic scoped composition and both-route restart witnesses | frontier review: pending |
| whole:packages/frontier-ledger/ | 558f782dc27fe8ba789434c3f2963807808ea49d98f2d744c2290dfc81acd057 | self | A28 synthetic funded zero-holder and replay witnesses | frontier review: pending |
| whole:packages/frontier-curve/ | 190361fa0f40fad7165232514ce61fe0b61414d1f61bb77026deaa670f0afc25 | self | A29 synthetic signed ceiling and recorded inventory | frontier review: pending |
| whole:packages/frontier-solana/ | 234d08fc057594f49f6ca427287fcb0f6f4dc75329efffa81794ea2830267425 | self | A29 detached F11 window provenance | frontier review: pending |
| whole:packages/frontier-liquidity/ | 5014b358e57d1189b801d68e608e07d76db0a5df79f297f10dce3c1f6a7534cb | self | A29 confirmed localnet fee-transfer rollback | frontier review: pending |
| whole:packages/frontier-localnet/ | 3dbb1a15b456e660a0ce75d4f4f4809a58fd0943e897b23fff80301ba8669192 | self | A29 fixture and validator identity retention scope | frontier review: pending |
| whole:packages/frontier-migration/ | 06f16095bd0c0910e77d0c7b14e4c8c5d59df2e4b17c0ec567bb62ddce218d9d | self | A29 synthetic receipt-bound post-effect history | frontier review: pending |
| whole:packages/frontier-e2e/ | 7e6f3e250d6e5141d8b17c4b5167f451969e13d75507454fc97d6eadea7a7c96 | self | A29 pin extended migration receipt declaration | frontier review: pending |
| whole:apps/web/ | a67686d3c59fdbb1b8bdde4847251f7ab1374f5a260d0b57cbdd4bf28ba19885 | self | A30 synthetic UI observation, risk and keyboard disclosure regressions | frontier review: pending |
| whole:packages/frontier-compliance/ | f2914354af16aa959550f5bf742610ff3b2122ad790f58d00a7567fed8d53ca2 | self | A30 synthetic privacy scope checks | frontier review: pending |
| whole:packages/frontier-curve/ | 8a8d9a885b3c2d7e39b56044605ae17bc694052a812ab5f579377ac26bfda6d0 | self | A30 synthetic cohort denomination binding | frontier review: pending |
| whole:packages/frontier-solana/ | cf6a92a2d7df12eaf33ec8f736f773441635de27e80be38a5449da93c4b186be | self | A31 recorded devnet message privileges and ordinal account identity comparisons for two A09b trades | frontier review: pending |
| whole:packages/frontier-curve/ | e5af2d7208c4047a1dd39c9e666a689c3d1c4cb98b282e18d87db73d9354f310 | self | A33 bind third-party S80 candidate provenance before offline parity assessment | frontier review: pending |
| whole:packages/frontier-localnet/ | f95ba11d9e756856148ada80dce38e410aae95d428aafe7cf08b49b31569a3dd | self | A34 guarded finalized transaction read for the localnet F8 receipt | frontier review: pending |
| whole:packages/frontier-migration/ | 9cef71b790a490c9522c862c065b56ccc8a8ee70b365cb8664d9bb45e332b840 | self | A34 single-intent F8 and sealed F7 localnet handoff, restart and denial evidence | frontier review: pending |
| whole:programs/bark-liquidity-controller/ | 16d15c15a2b9ed8f4da95ed93dc30404004deaa735cc36a73e0d810664443813 | self | A35 pin build inputs and exact localnet ELF | frontier review: pending |
| whole:packages/frontier-liquidity/ | 1519694c53ec955a625bb38efff32a7f70838254367dde2c23da45d1c3ba8c1c | self | A35 sealed localnet deployment rehearsal and executable verification | frontier review: pending |
| whole:packages/frontier-wallet/ | ed6b1f38e988f818ae33bf886454fb899797ac904a6baf89f2be7a91533e641f | self | A37 scoped localnet receipt rehearsal | frontier review: pending |
| whole:packages/frontier-localnet/ | c5b615f32e664c8c43e57ac703abf1670d99d495ad716a1d923d2bb75e71d8d4 | self | A37 scoped localnet receipt rehearsal | frontier review: pending |
| whole:programs/bark-wallet-receipt/ | 7450e6466825eee1b20122b2de60e77f77f1144ef86f5bdb66293f592564a265 | self | A37 scoped localnet receipt rehearsal | frontier review: pending |
| whole:packages/frontier-settlement/ | 126b79e388f5d14617a42ebf518aceb965d7e7e2f38d093d3ec9893ea00b5d3e | self | A14c paired synthetic localnet settlement and F5 reconciliation | frontier review: pending |
| whole:programs/bark-settlement/ | 945bc464625f77d4091d6807ea26a49346f77a4c71328caa95a341c92081e762 | self | A14c paired synthetic localnet settlement and F5 reconciliation | frontier review: pending |
| whole:packages/frontier-migration/ | efbad700a9fbc49f648350afe6027ce9148b9e7235b033c0136e5b5b58529922 | self | A14c paired synthetic localnet settlement and F5 reconciliation | frontier review: pending |
| whole:packages/frontier-localnet/ | e88fd2f0a526665fa11aff5c53fe56612bb77aad566d3c8c9f1891faa7447383 | self | A14c paired synthetic localnet settlement and F5 reconciliation | frontier review: pending |
| whole:programs/bark-liquidity-controller/ | a72f35ff04329016da3f9e104de270c2a8308b17c59057f1d00b7539659629af | self | A14c paired synthetic localnet settlement and F5 reconciliation | frontier review: pending |
| whole:apps/web/ | 8a6378c8c321dda2d7096f28c171d4564d52610b13b001db9635d6e234a17fac | self | A38 contract-backed synthetic release screens and accessibility coverage | frontier review: pending |
| whole:apps/web/ | 01cba6ea13d3d4e2183bfc8b9a61b56b619eafdefd6fb325d89cba1f77cc70b8 | self | A41 scoped owner decision references and refusal coverage | frontier review: pending |
| whole:packages/frontier-compliance/ | a371411ef6b5c8055049808557fc1071814b71feaa2ac52d31bae86a86aef584 | self | A41 scoped owner decision references and refusal coverage | frontier review: pending |
| whole:packages/frontier-curve/ | c789f571a9d4b45b0060560b62781d493925029be391e1474635670045c75b22 | self | A41 scoped owner decision references and refusal coverage | frontier review: pending |
| whole:packages/frontier-e2e/ | bcb6488ef8e336f2133331b07c55fe4ca48174563b25d2ce957e526162a2106d | self | A41 scoped owner decision references and refusal coverage | frontier review: pending |
| whole:packages/frontier-fees/ | d3c026e88b68985e0547021265728e7fc3584153bdd5da957c08d37a02731e11 | self | A41 scoped owner decision references and refusal coverage | frontier review: pending |
| whole:packages/frontier-gates/ | 735750a71a3bc523492a5a71449d32696c7a2a235f20a2b3f03c93adc2568a66 | self | A41 scoped owner decision references and refusal coverage | frontier review: pending |
| whole:packages/frontier-ledger/ | f09939085162b663cc0d7807f9cf6d2722d7136eb9bf7f8056d811f038bd4728 | self | A41 scoped owner decision references and refusal coverage | frontier review: pending |
| whole:packages/frontier-liquidity/ | 8ce92d5ebde6f92b7cfe5f9867440fc819815aa4cb5a8e5351ce0d56b27778d4 | self | A41 scoped owner decision references and refusal coverage | frontier review: pending |
| whole:packages/frontier-migration/ | 59761011214084f9e7733a169307068e5b5c99d6dd87fd4eae0aaad513787d45 | self | A41 scoped owner decision references and refusal coverage | frontier review: pending |
| whole:packages/frontier-reconcile/ | bb8991b68673041c439ec1669496468742b8c548ed1a297bc6822372d8a240d6 | self | A41 scoped owner decision references and refusal coverage | frontier review: pending |
| whole:packages/frontier-solana/ | f503913d4f0e751e3f85ee452e0940b54fc3600ef5d0ea9e7c5b684c9026e0db | self | A41 scoped owner decision references and refusal coverage | frontier review: pending |
| whole:packages/frontier-wallet/ | 53d4dde863aa6621830f1d7057158b7b896f3a795b269555b811098dc7017299 | self | A41 scoped owner decision references and refusal coverage | frontier review: pending |
| whole:packages/frontier-localnet/ | 54f60f94bca5a76e7b15c936f21cedc608c27b6757b2aa106b657a2e28cfcc37 | self | A41 scoped owner decision references and refusal coverage | frontier review: pending |
| whole:packages/frontier-settlement/ | 418b4f807313137ce89df02bfbaab8dba68f401d25f0cacaece574aa476dc214 | self | A41 scoped owner decision references and refusal coverage | frontier review: pending |
| whole:packages/frontier-curve/ | e6efb0f4a9616bf56e8afec1c2b2c4cdb333376fc615bef33f4d55940784537c | self | A63 select R and verify both synthetic venue initialization disclosures | frontier review: pending |
| packages/launch/src/config.ts#validateLaunchConfig | 7f80a09d46cf590fe563b999d6228bea97724d5becd66b7a39bf981c27b43d04 | self | A66 notional fee allocation and earned claim carry-forward | frontier review: pending |
| packages/launch/src/fees.ts#assertSplitBalances | b9d43488c8862563106afb0e8d59dd9d2a51d17579ca21d2b774bd2e9f0bc6eb | self | A66 notional fee allocation and earned claim carry-forward | frontier review: pending |
| packages/launch/src/fees.ts#splitFee | 65f3c5b9f5c5375a135b85edec3cd00568debd236f41b2909f65b3423e1031f4 | self | A66 notional fee allocation and earned claim carry-forward | frontier review: pending |
| whole:packages/launch/ | 0a0453fbd0f7d230e041fe03c3ecedf93d650818f48192a419a3ba35d386d840 | self | A66 notional fee allocation and earned claim carry-forward | frontier review: pending |
| whole:packages/frontier-fees/ | f9b2bf19addd40f81bd79c0f40dc61400a87ec3064e43b13a7aaa28502e15668 | self | A66 notional fee allocation and earned claim carry-forward | frontier review: pending |
| whole:packages/frontier-ledger/ | 23663c99dc804576c4453de4dc3510451e9988b55a295b98f34f0b8c74607b1b | self | A66 notional fee allocation and earned claim carry-forward | frontier review: pending |
| packages/execution/src/order-state.ts#OrderReconciler | fd964e42b5c96d91f74a3a42c6ff36ffd042b449e39579f6d7a72af89b31c358 | self | A65 AUD-006 conclusive absence and complete order recovery (G11 pending external reviewer) | frontier review: pending |
| whole:packages/execution/ | 98719a9edef076ba1404f420be26829667006f948b6b7c0a3925637f219c59f1 | self | A65 AUD-006 conclusive absence and complete order recovery (G11 pending external reviewer) | frontier review: pending |
| whole:packages/frontier-liquidity/ | 10097ce8079979f16c5fe86f55fdc4d1fa833ad07b3b32b461a0ce0968dd4935 | self | A64 seal rights per funded launch and verify localnet custody | frontier review: pending |
| whole:packages/frontier-migration/ | f5425dde2e0141ccaea9f34a2f440493ea455ef75342363e9065884a7c0bb443 | self | A64 seal rights per funded launch and verify localnet custody | frontier review: pending |
| whole:packages/frontier-localnet/ | 43e284a5f8254643f4b069d5b123fe31747484afd61ec370c32a4eb48aefc61f | self | A64 seal rights per funded launch and verify localnet custody | frontier review: pending |
| whole:packages/frontier-settlement/ | 03ea046ab1ab4ee6c342e962a956f340e8ed048cd97525b801cd481762b98ca7 | self | A64 seal rights per funded launch and verify localnet custody | frontier review: pending |
| whole:programs/bark-liquidity-controller/ | 4ed97225a06ba60aff288002c72af8d96da8c755d265b4ae2b8a514b348b629b | self | A64 seal rights per funded launch and verify localnet custody | frontier review: pending |
| whole:programs/bark-settlement/ | 272ff5a13495d5514f2030f8149fd1321d5aa0995838010f56b3af546ac2ff80 | self | A64 seal rights per funded launch and verify localnet custody | frontier review: pending |
| whole:packages/frontier-solana/ | b4436cf2a39d0e7ed030bb06db39a0dfd5d559c30ef6b71845fc37babf8334c7 | self | A67 corroborated Q04 conduct previews and Q07 appeal references | frontier review: pending |
| packages/execution/src/copy-trade.ts#planCopyTrade | c1710a84c9d13fddaca12eca10d3b087dda59badfc5d088267ff539ec4f664cf | self | A68 Q14 deferred execution and owner-only informational alerts | frontier review: pending |
| packages/execution/src/sniper.ts#planMultiBuy | ca7385713dbf47f70a0f48b445834f165c7cafd0952206034aa34db60db87044 | self | A68 Q14 deferred execution and owner-only informational alerts | frontier review: pending |
| whole:packages/execution/ | 4f372d48e7827fdd68b683207df9021d000a44ea307fd817ebd2481960f8c151 | self | A68 Q14 deferred execution and owner-only informational alerts | frontier review: pending |
| whole:packages/frontier-ledger/ | 81dfb490ee7d4802fe3f410026766b3f66242539984eb257d428baa61ab5640f | self | A68 Q14 deferred execution and owner-only informational alerts | frontier review: pending |
| whole:packages/frontier-reconcile/ | 56c16b5cd4cc1a202e29f4754ec1bac262dfcc5abff8bb6cce0626bdff9a9ced | self | A68 Q14 deferred execution and owner-only informational alerts | frontier review: pending |
| whole:packages/frontier-solana/ | e06e4bbe1300010fc0c98b1aaf81d1b3d3672598d6c0a2ae51d8c0934c9341b0 | self | A69 internal LaunchLab layouts and signature-bound devnet observations | frontier review: pending |
| whole:packages/frontier-wallet/ | 6a5de5ec59d2fdabb17d372f55b172769c706e34914b9fb6ccedfafb06e69aa4 | self | A71 synthetic wallet port and display-bound consent contract | frontier review: pending |
| whole:packages/frontier-curve/ | 69a53f5276784e2f3110a6a3152f285041845edec37c59ab2c8261dcc8e790a8 | self | A42 per-seed F1 property coverage and reserve floor optimality | frontier review: pending |
| whole:packages/frontier-fees/ | 8db8078440a15b771664e081fb25d81537146489ffdb7fcf91d95a99c09fde34 | self | A43 fee consent refusal matrix and recovery binding | frontier review: pending |
| whole:packages/frontier-e2e/ | f52ca96b134604c36cdfb190820099c7405bb0a6e1f97b46110f8dea097e1fa8 | self | A45 synthetic guard and composition contracts | frontier review: pending |
| whole:packages/frontier-reconcile/ | 34fd79a3dccbf8992e83c7728d3839e6a7b7c0a486300cb2aeda3d8b22dc87a0 | self | A45 synthetic guard and composition contracts | frontier review: pending |
| whole:packages/frontier-ledger/ | 333615710f30487b595e472c7708ffec477abb2deed5fe5b6e30e3bd3027d929 | self | A46 synthetic snapshot and tail recovery | frontier review: pending |
| whole:packages/frontier-e2e/ | 00c1bfb40961b48fa06ac9f1a20b25e32737b6e3179a20a320b611182700a519 | self | A46 synthetic snapshot and tail recovery | frontier review: pending |
| whole:packages/frontier-ledger/ | 226eb4a0ff49fa5b2b6189ac071cecd95ba3675273b45486c1756ba60dbe2467 | self | A47 scoped ledger roles, reads and localnet reconciliation | frontier review: pending |
| whole:packages/frontier-settlement/ | a73b49a00494086ae5ed988b57c16f924c611a068ba7b6c9097f17a14363399e | self | A47 scoped ledger roles, reads and localnet reconciliation | frontier review: pending |
| whole:packages/frontier-e2e/ | 892975725f4723c64b01b440e56510cb6da9a6388a5c71c07ff76d66398695d0 | self | A47 pin role-bound ledger declaration | frontier review: pending |
| whole:packages/frontier-curve/ | 150ef62bcc24000f2c280d88ce4a3e1cc26d6978716b52f7431ea1de85d62fd8 | self | A48 F2 synthetic final-fill boundary coverage | frontier review: pending |
| whole:apps/web/ | 523c9fcbb704bcca5287c7c40261239cfea1fe2fb8fd9bed4aef1904d9dca1e7 | self | fold-12 review fixes rev12-w-301 and rev12-w-003: restore eight ASSUME ids; assumptions resolve while the owner row is answered or unanswered with a note | frontier review: pending |
| whole:packages/frontier-compliance/ | 4b0c61c6c7f2a19baa457dfd0e841d253e8727078c06d7191edee7835c8bca25 | self | fold-12 review fixes rev12-w-301 and rev12-w-003: restore eight ASSUME ids; assumptions resolve while the owner row is answered or unanswered with a note | frontier review: pending |
| whole:packages/frontier-curve/ | f6b83663cd5caffa405594ddf6fa227a5cdb6062ecb104ce656f185d273f60a7 | self | fold-12 review fixes rev12-w-301 and rev12-w-003: restore eight ASSUME ids; assumptions resolve while the owner row is answered or unanswered with a note | frontier review: pending |
| whole:packages/frontier-e2e/ | dd9f2b8010886c9ccde83cde0e55122606ceaf106e23a412a12c879056d6690d | self | fold-12 review fixes rev12-w-301 and rev12-w-003: restore eight ASSUME ids; assumptions resolve while the owner row is answered or unanswered with a note | frontier review: pending |
| whole:packages/frontier-fees/ | 3e2c1183b175901296f0a455ca95d23c33c8c4a185ca5cc47216f5048ab68a93 | self | fold-12 review fixes rev12-w-301 and rev12-w-003: restore eight ASSUME ids; assumptions resolve while the owner row is answered or unanswered with a note | frontier review: pending |
| whole:packages/frontier-gates/ | f693c2a46222c718d195f804a0ad743c7d90b1a0f2419a9d4477d8f847385549 | self | fold-12 review fixes rev12-w-301 and rev12-w-003: restore eight ASSUME ids; assumptions resolve while the owner row is answered or unanswered with a note | frontier review: pending |
| whole:packages/frontier-migration/ | 844e97f053d4e79c5cef1d53f28e0f15da2369d3b6f73c8cd5bbeebc7a965ffc | self | fold-12 review fixes rev12-w-301 and rev12-w-003: restore eight ASSUME ids; assumptions resolve while the owner row is answered or unanswered with a note | frontier review: pending |
| whole:packages/frontier-reconcile/ | 4551472869cc52eb74e22f6ae187362e48866b2371dc7f10283eed598f840f2c | self | fold-12 review fixes rev12-w-301 and rev12-w-003: restore eight ASSUME ids; assumptions resolve while the owner row is answered or unanswered with a note | frontier review: pending |
| whole:packages/frontier-solana/ | 4e04c8e0ffec878341b7e57bc633a07ffaa5eb5768d2384651395ae0c33bc068 | self | fold-12 review fixes rev12-w-301 and rev12-w-003: restore eight ASSUME ids; assumptions resolve while the owner row is answered or unanswered with a note | frontier review: pending |
| whole:packages/frontier-wallet/ | 6112415463374094a6b700712abcc8507f18371d3c80078c127c91c1e6f0b2ce | self | fold-12 review fixes rev12-w-301 and rev12-w-003: restore eight ASSUME ids; assumptions resolve while the owner row is answered or unanswered with a note | frontier review: pending |
| whole:packages/frontier-wallet/ | c4d07d55ca90b67969fb3e2291931488d49a222888070e837fdeb99824d50b8e | self | fold-12 review fixes rev12-w-002 and rev12-w-003 (rev-12b): test-only, consent-hash binding and written-out display text | frontier review: pending |
| packages/launch/src/fees.ts#splitFee | 2206a797111646271a999de556adf670bd6cc4571015e34884869401c7659388 | self | fold-12 review fix rev12-w-002: a 0% Bark fee is priced on every notional (residual not charged); no previously priced amount, rate or split changes | frontier review: pending |
| whole:packages/launch/ | 3ccf93224a65b96421cd7d9d3bf61c286d8fd21fa0f981ac51f45e42fb8411dc | self | fold-12 review fix rev12-w-002: a 0% Bark fee is priced on every notional (residual not charged); no previously priced amount, rate or split changes | frontier review: pending |
| whole:packages/frontier-fees/ | 0ef5e199aba4870aa9dbf6930a9b0f62c0e5c0f2a25e61dc269248dda3475d16 | self | fold-12 review fix rev12-w-002: a 0% Bark fee is priced on every notional (residual not charged); no previously priced amount, rate or split changes | frontier review: pending |
| whole:packages/frontier-fees/ | 63df781c961a984dd31cd1781c3d8dc94820926a582f2e521c79827569ba121a | self | fold-12 review fix rev12-w-002: rename a local in notionalWaterfall (floor aggregate, not a ceiling); no behaviour change | frontier review: pending |
