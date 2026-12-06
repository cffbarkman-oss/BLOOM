# S93 — Independent G7a F2/F6 review

Date: 2026-12-06. Reviewer: **GPT-6.2-Sol**, independent of the GPT-6.2-Astra implementation author; same-model review delegation for the three evidence streams. Reviewed HEAD: `c3bbe51` (runner's round3b worktree).

Verdict: **pass-with-conditions (model review)** for the bounded fixture, data-only decoder and synthetic parity review. The fresh finalized Meteora reads reproduce A08b; all three Raydium projections decode as reported; existing planner denials and F13 identity regression pass. Full G7 qualification is **not established**: no admitted native economic corpus, no complete ABI binding, no selected route. This is review evidence, not gate approval.

## Scope and method

| Commit | Files reviewed |
| --- | --- |
| `2f69c60` A08b (A08 STOP `33a75c6`) | `scripts/frontier/meteora-probe.mjs`, `meteora-diff.mjs`, both diff tests, `scripts/verify-meteora-idls.mjs`, `packages/frontier-solana/test/fixtures/recorded/devnet/meteora-probe.2026-12-05.json`, [IDL report](../frontier/F6-METEORA-IDL-DIFF.md) |
| `9a7e905` A09b (A09 STOP `462723d`) | `packages/frontier-solana/src/{instruction-data,index}.ts`, package manifest, `test/{instruction-data,parity,partial-plan.synthetic}.test.ts`, the three recorded Raydium trade fixtures; `scripts/frontier/raydium-parity.mjs`, MIT source/notice register and retained IDL excerpts |
| `1c935aa` A10b; `d8d99bf` A02c; `c62521e` A10c | `packages/frontier-curve/src/{corpus,parity.synthetic,model.synthetic,engine,policy,index}.ts`, `test/parity.synthetic.test.ts`, `test/fixtures/{corpus.synthetic.ts,sdk.synthetic.json}`, `scripts/frontier/{f2-parity.synthetic,recorded-candidates,sdk-quotes.synthetic}.mjs`, [F1 comparison](../frontier/F1-POLICY-COMPARISON.md), [F2 design](../frontier/curve-engine-and-final-fill.md) |
| Current tree | [F6 design](../frontier/meteora-raydium-transactions.md), [dependency register](../frontier/DEPENDENCIES.md), manifests/lockfile, A08b/A09b/A10b/A10c handoffs, [F13-ASTRA-003](f13-repros/F13-ASTRA-003.repro.md), gate/status/audit registers. No `F6-LAUNCHLAB-OBSERVED.md` at this HEAD; A31 has not landed. |

Used independent byte parsing and hashing of public evidence, compared the actual compiled decoder on the existing recorded data, reviewed fail-closed contracts, and checked only existing synthetic output and design closed forms. No generalized money oracle, executable new tests, transaction construction, signing, sending, mainnet read or funded access. No reviewed implementation or test changed. All F2 money-model and synthetic planner-case results are synthetic/test-profile, never execution qualification. Offline replay of recorded observations retains recorded/devnet labels.

## 1. A08b — Discriminators, counts and fresh finalized account reads

Independently loaded the recorded JSON with Python, computed SHA-256 prefixes of `global:<name>`, checked both declared discriminator values and matched all 78 instruction rows of the Markdown table, including the argument/role/type comparison categories. Counted ordered roles directly in each side's arrays (not unique role names or transaction message indices). All shared instructions have equal role counts, **not necessarily equal role constraints or argument layouts**.

| Venue | Union / SDK / published instructions | Shared unknown / SDK-only / published-only / bound | SDK / published instruction-role entries |
| --- | --- | --- | --- |
| DAMM v2 | 41 / 39 / 39 | 37 / 2 / 2 / 0 | 349 / 358 |
| DBC | 37 / 35 / 34 | 32 / 3 / 2 / 0 | 391 / 394 |

DAMM SDK-only `update_delegate_permission` (5) and `withdraw_dead_liquidity_reward` (9), published-only `claim_protocol_fee` (14) and `zap_protocol_fee` (9). DBC SDK-only `close_token_badge` (6), `create_config2` (8), `create_token_badge` (8); published-only `claim_protocol_fee` (15) and `zap_protocol_fee` (10). Missing sides are absent, not zero-argument instructions. All eight `account:<name>` discriminator derivations and field counts checked:

| Account | SDK / published fields | Structural comparison |
| --- | --- | --- |
| DAMM Config | 12 / 11 | different |
| DAMM Pool | 36 / 35 | different |
| DAMM Position | 14 / 13 | different |
| DBC ConfigWithTransferHook | 3 / 3 | different nested definition |
| DBC PoolConfig | 47 / 43 | different |
| DBC TransferHookPool | 1 / 1 | same |
| DBC VirtualPool | 1 / 1 | same |
| DBC VirtualPoolMetadata | 5 / 5 | same |

**Reproduced live (read-only):** A08b was an account observation, not a historical transaction capture. The environment variable BARK_RPC_URL was absent; the runner explicitly supplied the public endpoint [Solana public devnet RPC](https://api.devnet.solana.com/). A separate Python urllib JSON-RPC reader used `getGenesisHash` (matches devnet pin) and finalized `getMultipleAccounts` for the three recorded addresses in each venue. It did not invoke the original fixture-writing probe. For both responses, the loader owner/executable state, executable-to-ProgramData link, ProgramData deploy slot/authority, ELF payload digest, metadata owner/header/program target, canonical IDL-account digest and inflated JSON digest matched the recorded values exactly.

| Venue | A08b finalized bank | Fresh finalized bank | Deploy slot (unchanged) | Executable, IDL account and inflated IDL digests |
| --- | ---: | ---: | ---: | --- |
| DAMM v2 | 529723125 | 529948517 | 503166267 | exact match |
| DBC | 529723127 | 529948519 | 508712305 | exact match |

This is a later finalized observation, not a claimed historical-state RPC read at the original slot. The original fixture retains projections and hashes, not full raw historical accounts. Independently verified pinned MIT SDK archives (Python hashlib SHA-512, tarfile manifest/notice and sourcemap IDL SHA-256), compared every raw signature, ordered role/privilege fingerprint, argument and recursive type closure, and all eight account layouts from the SDK and fresh inflated IDLs to the fixture. Exact match. Scanned the fresh payloads for all 74 SDK-declared eight-byte strings; zero present, zero classified bound. This neither proves instruction absence nor establishes dynamic dispatch. A byte-string hit alone would not prove a binding either. The external vault token ownership, mint, extension, authority and action permission observations remain unresolved, and `UnqualifiedDeployment` remains in force. No transaction evidence generated.

## 2. A09b — Three recorded finalized trade bytes

Independent Python strict Base64 decoding, SHA-256 discriminator check and unsigned little-endian 64-bit unpacking; compared to the internal compiled decoder on the same files. All three fixtures carry recorded=true, synthetic=false, profile=devnet, commitment=finalized. These are instruction argument units, not actual wallet receipts or a fee calculation. Coordinate is slot / finalized transaction index / outer instruction index; inner index is null.

| Action / fixture | Coordinate | Bytes / discriminator | Input argument | Minimum output argument | Share fee rate argument |
| --- | --- | --- | ---: | ---: | --- |
| buy_exact_in | 529704124 / 13 / 4 | 32 / faea0d7bd59c13ec | 5000000 | 63448605407 | 0 |
| sell_exact_in | 529703924 / 6 / 4 | 32 / 9527de9bd37c981a | 133699975505 | 9169407 | 0 |
| swap_base_input | 529727164 / 16 / 0 | 24 / 8fbe5adac41e33de | 8376088483 | 597628676 | absent |

Every compiled result is decoded/unqualified; ordered message index associations agree with the fixture, including repeats. Both LaunchLab arrays have 18 positions (15 fixed, three unnamed: 15→9, 16→6, 17→7); CPMM has 13 fixed positions and no remaining positions in the sample. Repeated indices are retained, never treated as proof of identical role privileges. No further role names or privileges inferred. This is offline replay of A09b's captured bytes/index projection, not a fresh Raydium RPC capture. Finality label and byte equality are not evidence of actual debit/receipt, token decimals, authority, or full executable correspondence.

## 3. Plan fences

The internal `planLaunchLabTrade` describes the pinned 15-position prefix only, returning state `unqualified-partial` with `incomplete-account-list` and `g7-binding`. `planCpmmBaseInputSwap` always returns `unqualified-partial` with `g7-binding`. They expose only expected role/index/argument descriptions, not resolved instruction metas or bytes. Existing compiler type and runtime refusal tests pass. Unsupported action, malformed widths or indices are tested. No public planner export; package export map exposes only the root, which is inert with all flags off (empty runtime exports in test, localnet, devnet). Fresh-process imports with F06 enabled in each supported profile and with the Raydium-specific devnet flag refused with OwnerDecisionPending/Q01; unsupported production profile also refuses. The internal assumption is for read-only candidate descriptions, not permission to plan a money path. F2 root separately refuses on all non-test profiles and enabled test F01/F02. No activation condition or owner record changed.

## 4. F2 — Delta direction, coverage and lane separation

`node scripts/frontier/f2-parity.synthetic.mjs` completed offline. Each report separately labels synthetic=true, profile=test, lane=synthetic. All amounts below are hypothetical base-unit observations or model projections.

| Path | Verdict | Final fills / migrations / negatives | Successful trade rows / trade comparisons | Fills per mode / sells |
| --- | --- | --- | --- | --- |
| DBC → DAMM | synthetic-pass | 120 / 40 / 400 | 165 / 445 | 40 / 40 |
| LaunchLab → CPMM | synthetic-pass | 120 / 40 / 400 | 160 / 440 | 40 / 40 |

Independently checked all non-null reported debit/receipt differences and sign labels: left minus right, input asset for debit, output asset for receipt. Higher debit costs more input; smaller receipt gives less output. Each reported exact-input capped/floor residue was in (−1,0] and each exact-output/ceil residue in [0,1). No sign or bound discrepancy. DBC, each policy: 40 zero-ceiling-debit, 85 zero-floor-receipt, 120 negative-floor-receipt; LaunchLab R: 40 / 85 / 115; LaunchLab I: 40 / 84 / 116. The rest are explicit refusal/domain states without rounding witnesses. A positive cross-model receipt delta is not itself a rounding error (reverse row 3 has I−R = +1 quote unit, outside-intent); refusal/unknown comparisons have null rather than fabricated zero differences.

Checked only the printed closed forms and existing fixture: scale-42 DBC SDK-model synthetic buy debit 45, adapter receipt 38. F1 design's exact opening reserves 525/2 and 63 yield continuous receipt 875/8; conservative integer reserves 262 and 63 yield 655/6. Both floor to 109, residuals −3/8 and −1/6 respectively, adapter minus either engine −71; adapter minus continuous exact ideal −571/8. A10c separately documents an exact-output example: the stated unrounded debits 252/101 and 5/2 both ceil to 3, residues +51/101 and +1/2 quote. Those are correct hand checks of the supplied examples; the latter is not a row of the default cohort. Every default exact-output ceiling was integral, so that cohort alone does not demonstrate fractional ceiling coverage. Neither the per-step capped reference nor the cross-model delta is a tolerance on native parity. R3-G2-001 through 003 remain open.

**F13-ASTRA-003:** ran the original benign static Markdown assertion (1/1) and the existing package alias-binding regression (included in 21/21). Reviewed the separate byId binding before semantic deduplication; existing tests cover aliases, conflicting identity/replay and noninflation of coverage. Confirmed fixed within original synthetic scope; catalog reviewStatus updated. No new adversarial reproduction executed.

Synthetic validator requires matching path, lane, profile, and source; recorded assessment requires recorded/devnet labels, absent native evidence fields and explicit missing-bound-state-and-intent. Existing tests reject cross-lane/localnet labels. The recorded report is unqualified with 0 admitted fills / migrations / negatives and deficits 100 / 20 / 30 **on each path**; no synthetic, SDK-model or localnet row can accrue recorded coverage. However A10c intentionally stopped scanning the S80 discovery directory and passes an empty candidate array (see its script diff). The directory is absent here. The empty array is not a verified inventory count; inventory was not scanned by this report. A33 should preserve that distinction and validate any separate discovery intake without qualifying it. Full §5a coverage remains unavailable: per selected pinned family ≥100 distinct executed final fills, ≥20 migrations, ≥30 negatives, both directions, ≥10 per supported mode, boundary/fee/time/width/permission/interruption partitions, three independent resets and exact same-execution economic and state witnesses. Synthetic models do not satisfy those requirements.

## 5. Licence and source boundary (N3)

Reviewed the actual imports, scripts, lockfile and retained notices as well as documentation. No restricted Meteora program-repository material, Raydium GPL SDK V2 import/dependency/copied implementation, or CC-BY layout usage observed in the reviewed change scope. Meteora uses the two pinned MIT SDK tarballs as data and the test-only SDK-declaration arithmetic generator with pinned MIT bn.js; no installed venue SDK runtime closure. The existing archive verifier independently passed both pins and four selected excerpts. For Raydium, recomputed both local cached exact MIT IDL JSON SHA-256 digests: they match the two pins in the dependency register for revision `2d040c47`. Compared retained notice to cached archive licence (identical) and both checked-in Raydium notices (identical). Independently matched all fixed role names/order/expected signer and writable bits, three discriminators and 3/3/2 u64 argument widths directly to those MIT artifacts. The CC-BY documentation reference in the register explicitly records its exclusion from layout implementation; the missing trailing roles were not filled from it. Git grep of reviewed source/scripts/manifests/lockfile found no forbidden source or dependency. This is scoped content/provenance evidence, not a claim about unseen author activity or a legal opinion. SDK dependency closure, N3 and the missing BR-2026-12-01-016 require owner/counsel or external review before further reliance; no forbidden source accessed in this review.

## Findings and required follow-up

These are defensive evidence/coverage findings, not demonstrations of operational misuse. All stay open with owner astra; the linked Markdown acceptance specifications are non-executed, outside build/test discovery.

| ID | Severity | Finding and acceptance evidence |
| --- | --- | --- |
| [R3-G7a-001](r3-repros/R3-G7a-001.recorded.repro.md) | medium | Meteora byte/layout observations reproduce but cannot bind dispatch, privileges, actual vault custody or action permission. Require independent, licence-permitted same-deployment ABI and complete per-action finality/effect evidence, with drift invalidation. |
| [R3-G7a-002](r3-repros/R3-G7a-002.recorded.repro.md) | medium | Raydium fixed-prefix evidence is exact but incomplete for full LaunchLab and native G7 semantics for both programs. Require a verified allowed full layout, actual account/authority and economic effect observations, independently bound to deployment. Keep descriptors unqualified. |
| [R3-G7a-003](r3-repros/R3-G7a-003.synthetic.repro.md) | medium | Default F2 parity suite lacks nonzero ceiling residual cases and the design's complete boundary matrix; require independently checked labelled design-case witnesses in both policies/paths with sign, denomination, cap/refusal status and per-stratum coverage. |
| [R3-G7a-004](r3-repros/R3-G7a-004.synthetic.repro.md) | medium | Recorded discovery inventory is not scanned in the current parity report; native corpus admission and same-execution evidence remain missing. Distinguish unknown/not-scanned from measured empty discovery, preserve fail-closed lane separation and qualification deficits. A33 needs independently admitted full corpus and provenance verification. |

## Commands and results

- Read-only git status/log/show/diff/grep and inspection: clean input tree, source and history verified. No git writes.
- Independent Python json/hashlib/tarfile (fixture rows/counts and archive/IDL fingerprints), urllib finalized devnet reads (one genesis and two account batches), strict base64/struct trade parsing: all comparisons matched as above. Node inline read-only decoder comparison, report subtraction/residue tally, cached Raydium IDL/notice comparison and SHA-256 checks: all matched.
- `node scripts/verify-meteora-idls.mjs /tmp/bark-meteora-idls`: exit 0, both archives and four selected excerpts.
- `node --test scripts/frontier/meteora-diff*.test.mjs`: 2/2, 0 fail/TODO.
- `npm run build`; `node --test packages/frontier-solana/dist/test/*.test.js`; `node --test packages/frontier-curve/dist/test/*.test.js`: exit 0, 16/16 and 21/21, zero fail/TODO. Fresh-process flag imports expected refusals and inert exports as above.
- `node scripts/frontier/f2-parity.synthetic.mjs`: exit 0 with the cohort counts and deficiencies above. Original F13 Markdown static assertion as documented: 1/1. Existing fixture SDK JSON SHA-256 matched A10c. No SDK vectors regenerated.
- Full runner check and counts: see [S93 handoff](../handoff/wave4-93-review-g7a-f2-f6.md).

## Remaining sign-offs and gate verdict

The bounded model review passes with conditions; G7 is open (F2/F6/F7/F8). Required: independent native ABI binding and coverage accepting the specific pinned route/config/asset/fee policies; human review of account/authority roles, qualified finality, actual same-execution deltas and drift invalidation; G2 qualification and independent full native F2 corpus; external F7 principal/authority audit, F8 integration/interruptions and clean-state lifecycle including both direct routes unless Charlie narrows scope. N5 and N7 reviewer acceptance remain owner decisions; this different-model review is not a substitute for them or an external signature. Q01, Q03, Q09 remain undecided; applicable Q02/Q04/Q05/Q06/Q08 remain effect/recovery release requirements. N2 native clone licensing, N3 CC-BY facts and N6 public mainnet read are not approved; no clone or mainnet read performed. Counsel/licence review, T3 human and Charlie authorization are still required. No supplied full research brief, no funded key, no new devnet execution or native localnet evidence; nothing in this report enables a money path.

## 2026-12-06 — S100 closure verdict (A29)

Reviewed A29 `3a1c4ce` against its parent, and current HEAD `59a7f8d`. **G7a remains open; no native qualification.** All four original R3 findings remain open; none was marked fixed pending independent review.

| Finding | Verdict and independent evidence |
| --- | --- |
| R3-G7a-001 | Open — permitted complete native ABI, deployment and per-action effect evidence still absent. |
| R3-G7a-002 | Open — full allowed Raydium layout, authority and same-execution economic effect binding still absent. |
| R3-G7a-003 | Open, partial fix confirmed — `both default paths retain the scale-42 ten-base exact-output ceiling witness` passes. Fresh offline F2 report has 166/161 trades (DBC/LaunchLab), 120 final fills, 40 migrations, 400 negatives and 40 sells per path. Each ceiling witness has target 10, adapter debit 11 and receipt 10, both engine debits 3, and residual +51/101 and +1/2 respectively. Full boundary, deduction and native partitions are not established. |
| R3-G7a-004 | Open, partial fix confirmed — `unscanned F2 discovery carries no measured inventory count` and `F2 inventory distinguishes missing, partial and manifest-verified empty directories` pass. Both recorded inventories are incomplete, with unavailable-directory counts null, zero admitted cases and deficits of 100 fills/20 migrations/30 negatives per path. Discovery is not admission. |

`packages/frontier-curve/dist/test/parity.synthetic.test.js` and `scripts/frontier/recorded-inventory.synthetic.test.mjs` ran in the 40/40 passing A29 focused suite; the F2 report was regenerated to stdout only. F13-ASTRA-003's original bounded script passed again. All evidence is synthetic/test or static read-only; no native execution or funded evidence. The wider worksheets require missing independently attributable evidence, so an executable failing-first qualification test is unavailable. See [S100 handoff](../handoff/wave4-100-review-closure-r3-fixes.md).
