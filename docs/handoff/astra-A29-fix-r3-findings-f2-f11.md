# A29 — G7 and G8 review fixes

Date: 2026-12-06

Gate: G7 + G8

Assumptions-invoked: ASSUME-Q01-CANDIDATE-A-PROTECTION, ASSUME-Q01-CANDIDATE-PATHS, ASSUME-Q01-CONFIG-A, ASSUME-Q01-GRAD-CROSSING, ASSUME-Q01-QUOTE-ASSET, ASSUME-Q02-EXTERNAL-WALLET, ASSUME-Q03-SYNTHETIC-FEE-SHEET, ASSUME-Q03-ZERO-FEE-PLANNING, ASSUME-Q04-NONE, ASSUME-Q05-DENY-EFFECTFUL, ASSUME-Q09-NO-CALIBRATION-SOURCE

Disposition: pass-with-limitations — Synthetic F2 reporting, F8 receipt history, F11 window provenance and localnet rollback addressed. Native evidence, durable recovery and independent reviews remain open.

## Initial triage

The three Sol reports and all fifteen owner-Astra worksheets were present. This triage preceded code changes. A29 is the first remediation of S93–95. No prior A29 STOP or skip.

| Finding | Triage | Acceptance boundary |
| --- | --- | --- |
| R3-G7a-001 | blocked | Independent permitted Meteora ABI and per-action effects. |
| R3-G7a-002 | blocked | Full permitted Raydium account layout and deployment binding. |
| R3-G7a-003 | fix | Include detached fractional ceilings on both paths and disclose coverage gaps. |
| R3-G7a-004 | blocked, partial fix | Distinguish unscanned discovery from supplied rows. Native admission requires finalized executions. |
| R3-G7b-001 | blocked | Independent runtime rollback and authority boundary evidence. |
| R3-G7b-002 | blocked | Historical native principal and earned-fee rights. |
| R3-G7b-003 | blocked | Independent approved program and toolchain inventory. |
| R3-G7b-004 | decision-needed Q08 | Selected store and cross-process recovery contract. |
| R3-G7b-005 | blocked | Complete independent original and remaining rights at every effect. |
| R3-G7b-006 | blocked, partial documentation | Validator abnormal termination, retention and diagnostics. |
| R3-G8-001 | blocked | Independent approved human-display and custody evidence. |
| R3-G8-002 | decision-needed Q08 | Shared durable authorization and recovery. |
| R3-G8-003 | blocked | A14c executable and independently verified segregated backing. |
| R3-G8-004 | blocked | Pre-registered evaluation and independently certified assigned population. |
| R3-G8-005 | fix | Verify detached synthetic window provenance at consumption and serialization. |

## Implementation and regressions

R3-G7a-003. The initial focused test found no fractional exact-output witness on either default path. Each path now includes Sol's scale-42 case with a literal expected venue debit of 11 quote and receipt of 10 base. Both F1 policies debit 3 quote. The independently reviewed residuals are +51/101 and +1/2 quote. The existing successful trade count increased from 165/160 to 166/161 for DBC/LaunchLab. The exact equality pin now includes that one additional fill per path. Removing the sole fractional witness now yields synthetic-incomplete on either path. The original 120 final fills, 40 migrations, 400 negatives, 40 sells and 40 final fills per mode remain asserted.

| F2 design stratum | Synthetic evidence on each path | Outstanding |
| --- | --- | --- |
| Finishing, reverse and cap | Three buy modes, 40 sells, cap below/equal/above; scale-42 fractional ceiling in both policies | Full opposite-direction mode matrix and native limits |
| Width, threshold and permissions | Zero and u64-adjacent caps, one-sided threshold/inventory and permission refusals | Deployed state, slot and authority binding |
| DBC segments, deductions, time and extensions | One active segment, plain mint and zero trade fees; fixture migration deposit deductions | Multi-segment, actual fee schedules, toggles, extension, boundary and deduction partitions |
| Effects, replay and interruption | Scripted debit and supplied post-state, identity conflict and alias checks | Independent matched full economic effects, interruptions, finality and three resets |

R3-G7a-004. The original assessment lacked discovery status. The standalone assessor now states that it has not scanned the inventory. The report scans expected program directories, checks each available manifest and exposes per-program completeness. Missing directories carry a null count. A missing or stale manifest in a present directory refuses. The synthetic filesystem regression distinguishes unavailable, partial and verified empty. S80 discovery cannot increment admitted counts.

R3-G7b-001. A new localnet regression first failed because simulation returned no confirmed slot. A sealed-controller transaction now exercises an insufficient fixture fee reserve after vault creation and initialization. The test checks the committed instruction error against simulation, then compares seven accounts (including the absent vault) at a bank at or beyond the confirmed failure slot. Successful fixture admission, replacement and claims then exercise recovery. G7b-003 and 006 documentation specifies initial ELF confinement, temporary validator infrastructure identities, normal cleanup and abnormal retention.

R3-G7b-005. A regression initially found no retained post-effect field. The synthetic coordinator now journals a detached receipt and its fixture rights witness on external observation, closure and failure. Missing evidence, a different occurrence or different rights produce an explicit gap. The journal preserves the observed fact and holds later admission and graduation across worker restart. The test double supplies fixture rights. Independent F7 original/remaining rights and chain observations are still unavailable.

R3-G8-005. The original serialized window had no provenance. The synthetic window now retains the same immutable provenance as the opening metrics. The internal detached validator checks the expected profile, synthetic chain and exact provenance fields. The report validator invokes it before and after JSON serialization. The negative tests strip each provenance field and change chain or expected profile. Catalog status is fixed (pending independent review), commit self.

## Outstanding acceptance evidence

blocked: R3-G7a-001 requires independently bound Meteora dispatch, deployment, actual vault rights and finalized effects per action.
blocked: R3-G7a-002 requires an allowed complete Raydium layout, matched authorities and same-execution economic effects on a pinned deployment.
blocked: R3-G7a-003 needs independent review of the complete F2 boundary and deduction partitions listed above. Sol's scale-42 defect is covered on both paths.
blocked: R3-G7a-004 needs independently admitted finalized pre/post executions with native predictions and complete partitions. The discovery directories are absent here. Each path still needs 100 fills, 20 migrations and 30 negatives.
blocked: R3-G7b-001 needs independent review of the sealed binary's full integer/authority and committed-failure matrix beyond the single confirmed SPL rollback.
blocked: R3-G7b-002 needs independently witnessed native all-prefix principal, vesting, earned-fee rights and complete L01–L18 evidence.
blocked: R3-G7b-003 needs approved toolchain digests and independent session-wide program and effect admission evidence.
decision-needed: Q08 Which durable store should R3-G7b-004 exercise across workers with chain-derived migration observations and consumer deduplication?
blocked: R3-G7b-005 needs qualified F4/F7 rights, lineage and custody proof at every actual receipt including external and failed effects, plus F10 completion evidence.
blocked: R3-G7b-006 requires an independently verified abnormal-exit cleanup, isolated retention and diagnostics policy covering infrastructure files.
blocked: R3-G8-001 needs an approved independent wallet/device matrix, served-review display, explicit user approval and custody/exit proof.
decision-needed: Q08 Which shared durable authorization store should R3-G8-002 qualify for consumed grants, physical budgets and process-loss recovery?
blocked: R3-G8-003 requires A14c source/binary, independently verified segregated funding, replay and authority controls and matched F4/F5 settlement receipts.
blocked: R3-G8-004 requires certified matched outcomes, a complete assigned-population denominator and independent pre-registered evaluation under an approved Q04 policy.

The fourteen IDs above remain open. The fifteen original worksheets are non-executed acceptance specifications. Sol wave4-100 owns the independent rerun. Human and external F7/G8 sign-offs are outstanding. Native funding and devnet transaction evidence are unavailable. BR-2026-12-01-016 was unavailable.

## Verification and files

F2 synthetic seeds were 20261203, 1, 42, 314159 and 2147483647. The new synthetic vector uses literal scale 42. The F11 window uses the deterministic opening fixture. Localnet uses a fresh genesis and ephemeral fixture identities. The controller fixture funds its own payouts and proves mechanics only. All F2/F11 test evidence carries synthetic/test labels. Only independently retained discovery data can carry recorded/devnet provenance. G7 and G8 remain open.

The F7 host properties used seeds 7, 42, 20261203, 314159 and 2147483647 across 10,000 sequences and 240,000 prefixes. The opt-in Agave 2.3.13 run passed the reset test and the confirmed rollback test. The sealed controller SHA-256 was 167d25210bcfa3b6cba387c3b1906b6b544cc0e7c86a8833eb773f605b8622e4. The successor held 100 synthetic units, with 10 claimed and 5 quarantined. F8 used the same five seeds as F2.

Changed implementation and tests are in frontier-curve (corpus, fixture and parity), frontier-liquidity (localnet controller regression), frontier-migration (journal, fixture and coordinator regressions) and frontier-solana (F11 measurement and regressions). The F2 report and recorded inventory reader/test are under scripts/frontier. Documentation includes their package guides, the localnet guide and runbook, F1 policy comparison, findings catalog, protected-change rows, assumption mapping, generated registers and test counts. The root test list includes the manifest inventory regression.

The six scoped packages passed 94/94 (baseline 88/88, derived from the unchanged parent suites and six added package tests). The additional root inventory regression passed 1/1. All four original F13-ASTRA-003 through 006 review assertions passed separately. The F8 migration kit, F2 parity report, F11 measurement and offline Meteora archive/layout verification completed. The F11 report retained eight unmatched issues and an incomplete verdict. The Raydium capture entry refused the test profile before RPC. Its three recorded projections replayed in the offline Solana suite.

The initial full run exercised the red regression for removing the sole positive ceiling witness. The corrected synthetic completeness check requires at least one matched positive ceiling for each policy. The focused rerun passed for both paths.

The next full run found one stale declaration pin in the frontier-e2e composition test. The previous exact migration digest was b88fef8d53d88d6e14b8f9e66a3083eaccd3d6eabdeb1b2de7ba78555b4104a3. The extended receipt-witness contract pins eaa698e5aea72b18876b72bdb578c372b204c716369eb4b8b8e01024c764ac81. The same SHA-256 equality and workspace version assertions still apply.

| Suite | Before (registered / pass / TODO / fail) | After |
| --- | --- | --- |
| Workspace runtime | 3968 / 3834 / 134 / 0 | 3975 / 3841 / 134 / 0 |
| Six scoped packages | 88 / 88 / 0 / 0 | 94 / 94 / 0 / 0 |
| System | 76 / 76 / 0 / 0 | 76 / 76 / 0 / 0 |

The offline E2E run passed 19/19 steps. The review-surface generator registered the inventory test and detached-window validator. The runner owns the commit and post-commit verification.

Final full runner command exited 0 on Node 22.23.5. Clean installation, build, typecheck, workspace and system suites, offline E2E and all 64 aggregate checks passed.
