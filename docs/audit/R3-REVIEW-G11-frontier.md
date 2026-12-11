# S98 — Independent G11-frontier review: F15, F16 and F17

Date: 2026-12-06. Reviewer: **GPT-6.2-Sol**, independent of the GPT-6.2-Astra implementation. Same-model delegates assisted the source inventory. Base: `1cdc2a3` (clean at entry).

**Gate verdict: fail.** Bounded **pass-with-conditions (model review)** for the isolated F15 synthetic mechanics, strengthened null-status and attribution contracts, Q14 refusals, and the F17 replay comparator. Several F16 local fixes are adequately supported, but incomplete evidence contracts and unresolved audit/qualification items preclude G11 acceptance. No gate passed. Native pause binding and empirical paper calibration are **not reviewable: qualified deployment/layout and matched quote-to-outcome evidence missing**. Operational payment and authorization qualification are also not reviewable. The previously stopped A17 and skipped A06b/stopped A07b have subsequent implementations present; none of those historical dispositions is treated as a pass.

## Scope and method

| Revision | Scope |
| --- | --- |
| `5dec7b6` (A17b), A17 STOP `c44ff5f` | `packages/frontier-solana/src/pause.synthetic.ts`, `packages/frontier-ledger/src/payment-review.synthetic.ts`, `packages/frontier-curve/src/calibration.synthetic.ts`, corresponding tests, sealed exports and `scripts/frontier/{f15-calibration.synthetic,recorded-candidates}.mjs`; support, paper, bags boundary contracts. |
| `8c9e3e7` A06c | Execution, orderentry, orders, runner changes, all 23 protected-change rows; 20 assigned IDs. |
| `1229fcc` A07c and earlier `f237f2b` A07b | Auth, authenticity, CLI, embedded, launch, pumpfun, rewards, simulate, Solana, txbuilder, venues, wallet and test-only frontier-reconcile changes; all 39 protected-change rows and 20 assigned IDs, plus A07b residuals 029/043/184. |
| `571d010`, `f9dd04d`, `8c9e3e7` | F17 comparator history, current stream/replay/store/keeper contracts, `docs/audit/F17-REVIEW.md`. |
| `8853b84` S86 | Shared recon fence inspected for compatibility at Astra call sites; Sol-authored implementation is not different-model qualification of S86. |

Read the handoff, frontier and audit registers, original [audit](2026-12-AUDIT.md), [fix review](2026-12-FIX-REVIEW.md), per-ID [status](WAVE2-STATUS.md), [regression map](regressions.json), [protected changes](protected-changes.md), A06c/A07c/A17/A17b handoffs, F15/F17 designs and owner decisions/questions. Reviewed diffs and located current symbols, then matched the cited mapped test files/names to the compiled offline package suites. No new executable tests, exploit attempts, provider calls outside existing offline tests, signing, sending, funded keys, or general money oracle. Numbers below are existing fixture characterizations or the existing report output, never qualification or owner-selected economics. Findings have non-executed Markdown defensive source-contract acceptance specifications, outside test discovery. Missing evidence stays unknown.

## 1. Per-ID regression and fix judgment

Each row refers to the original AUD entry and the named tests in the regression map; the indicated test file is within the stated package's compiled `dist/test` directory. "Supported" means minimal and complete for the bounded original regression, not independent approval of the wider money path. "Incomplete" means a source-contract or evidence gap remains. Status is not rewritten by this review.

### A06c

| AUD | Current recorded state | Regression file / source judgment |
| --- | --- | --- |
| 006 | partial | execution/order-state: the two height-boundary and processed-to-finality cases. Supported missing-status refusal; replacement stays pending N1. See §2. |
| 007 | fixed | execution/order-state, order-store: staging, failed save/rename and acknowledgement ambiguity; publish only after success, fence uncertain persistence. Supported for the local store; not cross-process durable fencing. |
| 008 | fixed | orderentry/entry: generation token and both delivery permutations, old completion cannot occupy new request. Supported; opaque correlation distinct from signing permission. |
| 009 | fixed | execution/order-store: restore duplicate/polling protection and legacy submitted-order expiry. File-store fix supported; general recovery adapter contract incomplete (R3-G11-001). |
| 040 | fixed | execution/settlement: excess debit independently visible alongside short output. Supported for existing exact-unit vector; no native receipt/asset qualification. |
| 041 | partial | execution/copy-trade: four exact-site Q14 refusal tests; unconditionally fenced. |
| 042 | partial | execution/sniper: seven Q14 refusal tests covering configuration/distribution/migration; unconditionally fenced. |
| 045 | fixed | orders/keeper: expiry evaluated before trailing state changes, including missing price. Supported for valid clock. |
| 046 | fixed | orders/orders: invalid prices and invalid recovered high-water marks do not trigger or lose last valid state. Supported. |
| 047 | partial | orders/keeper, orders/orders, runner/market: explicit age, admission and snapshot evidence tests. Incomplete mandatory freshness, denomination and ordering at decision seam (R3-G11-002). |
| 052 | fixed | orders/orders: integral settings, finite positive prices and nonnegative integer clocks/lifetime/fee domains. Supported for typed domain. |
| 100 | fixed | execution/dca: each tranche must contain at least one base unit. Minimal guard; existing sum assertions retained. Supported. |
| 101 | fixed | orderentry/entry: upward whole-bps display bound. Supported by unchanged exact-unit fixture and added fractional-bps regression; not a production quote validator. |
| 106 | fixed | runner/market: explicit unsupported migration evidence independent of graduation. Supported; no migration authority. |
| 151 | fixed | execution/order-state: processed error remains provisional until confirmed/finalized and can reconcile to success. Supported model. |
| 152 | fixed | execution/order-store: clones on ingress/egress, detached history across store and reconciler. Supported for cloneable typed records. |
| 157 | fixed | execution/order-state: same observed status/slot/error/note retains transition time and write count. Supported. |
| 158 | fixed | execution/order-store: invalid root/rows/duplicates mark incomplete and refuse authoritative read/write/recovery, preserve original bytes. Supported for FileOrderStore; size is decoded-row count, not authoritative total (R3-G11-001). |
| 159 | fixed | runner/market: nonempty requested and matching event mint required before graduation attribution. Supported. |
| 160 | fixed | execution/gates: rejects unavailable, nonintegral and inconsistent observations/clock/height. Supported numeric checks, not trusted source authentication. |

### A07c

| AUD | Current recorded state | Regression file / source judgment |
| --- | --- | --- |
| 044 | partial | simulate/honeypot: revised literal unattributed, reverts, unsellable, high; direct attributable case separate. Supported N9 contract; E2E assertion incomplete (R3-G11-003). |
| 048 | fixed | venues/providers: distinct fee subtotal, payer-aware native requirement, supplied ExactOut bound. Complete-fixture improvement; missing fee/mode/bound evidence and CLI/documentation contract incomplete (R3-G11-004). |
| 049 | partial | venues/providers, frontier-reconcile/jupiter.synthetic: single write attempt, unknown nonreplaceable on ambiguity, journal remains exposed after restart. Supported offline composition, not durable provider attempt integration; N1 open. |
| 050 | partial | launch/fee-basis.synthetic: existing characterization preserved only under explicit test profile, non-test typed Q03 refusal. See §2. |
| 073 | fixed | solana/units: exact decimal strings, original exact 1.25 vector, numeric input now refused. Supported. |
| 086 | fixed | auth/keys: metadata validation, detached scopes and fixed-width digest comparison. Supported for original case; no actual identity authorization qualification. |
| 087 | fixed | auth/telegram-binding: expired pending records pruned on serialization and restore, issue and confirm. In-memory improvement; durable expiration-only pruning incomplete (R3-G11-006). |
| 099 | fixed | launch/migration: explicit separate pool and receiver inventory vector. Missing pool inventory otherwise becomes zero and balance certification lacks complete input evidence (R3-G11-005). |
| 102 | fixed | cli/order-display.synthetic, venues/providers: inclusive last-valid boundary and text missing-as-unknown. Supported explicit heights; machine-readable absence still lacks explicit unknown (R3-G11-004). |
| 103 | fixed | cli/order-display.synthetic: both supplied swap modes and threshold mint. Supported complete fixture; missing mode/threshold evidence incomplete (R3-G11-004). |
| 104 | fixed | txbuilder/txbuilder, wallet/wallet: exact decoded public-key width in compatibility and encoding; valid width still accepted. Supported typed boundary, not signing authority. |
| 105 | partial | launch/launch: rejects nonintegral/unsafe counts before materialization, rates bounded. Runtime schedule discriminator incomplete (R3-G11-007); Q03 approval remains absent. |
| 110 | fixed | authenticity/claims: omitted clock reads Unix seconds (mocked clock). Minimal supported correction; explicit clock/source policy still independent. |
| 111 | fixed | embedded/cost: invalid observation duration, usage and signature count refused. Supported original invalid-input scope; estimate is not commercial qualification. |
| 112 | fixed | rewards/cashback-precise: centi-bps denominator and integer fixture unchanged. Arithmetic convention corrected; residual unit terminology remains (R3-G11-008). |
| 114 | open | No mapped passing fix. Script evidence allowlist/redaction assigned to Sol, not edited/reproduced here. |
| 126 | open | No mapped passing fix. Startup-output redaction assigned to Sol, not edited/reproduced here. |
| 149 | fixed | pumpfun/watch: malformed event caught and diagnostic; subsequent valid captured event in notification retained. Supported decode-continuation scope only; AUD-068 attribution still open. |
| 168 | fixed | venues/http: retryable reads only delay between remaining attempts. Supported; does not qualify write retry, diagnostics or transport. |
| 183 | partial | auth/telegram-binding, persistence.synthetic: store-bound domain/chat/issuance/time, non-test construction refusal. Standalone proof helpers retain optional chat/issuance compatibility, not store-scoped authority; durable replay/concurrency and Q02/external review pending. |

A07b residuals also inspected in A07c-protected scopes: **AUD-029** file binding staging/rename-before-publication passes failed-write regression; **AUD-043** only explicit null successful execution result can imply sellability, missing result regression supports conservative verdict; **AUD-184** nonmissing file errors propagate, documented corrupt-JSON reset remains unqualified. These remain frontier, not independently closed. No real identity, signature or chain action is required by this review.

### Protected-region checklist

All row selectors from the two prompts' [protected register](protected-changes.md) are covered below, grouping whole-file/package rows with their constituent symbols (including source/tests/manifests changed within the whole scopes).

| Prompt | File/package | Symbols / whole scopes inspected | Judgment |
| --- | --- | --- | --- |
| A06c | docs/execution-gates.md; docs/order-store.md | Seven gates; What it does not do; Tests | Matches offline refusal and file-backed scope, not recovery qualification. |
| A06c | execution | planCopyTrade; planDca; evaluateGates; OrderReconciler; FileOrderStore; reconcileSwap; planMultiBuy; whole:execution | Per-ID rows above; Q14 sealed, durability caveat. |
| A06c | orderentry/src/entry.ts | OrderEntry; preview | Generation and ceiling supported. |
| A06c | orders | tick; evaluate; evaluateTrailing; Market; validateOrder; whole:keeper.ts | Explicit price-age checks and trailing sequencing supported; legacy freshness gap. |
| A06c | runner/src/market.ts | latestEventOf; marketFromStore; MarketSnapshot; whole:market.ts | Mint, timestamp and unsupported migration correctly exposed; F17 decision evidence incomplete. |
| A07c | docs/recon/telegram-wallet-binding.md; auth | The flow; Why the nonce and the expiry are in the message; FileTelegramBindingStore; KeyStore; TelegramBindingStore; bindingMessage; createBindingChallenge; verifyBindingProof; whole:auth | Standalone versus stored scope distinguished; local storage improvements, Q02 gate; retention and operational auth incomplete. |
| A07c | authenticity/src/claims.ts; embedded | verifyClaim; estimateMonthlyCost; whole:embedded | Bounded clock and validation fixes supported. |
| A07c | cli; venues | runQuote; renderOrder; JsonHttpClient; isExpired; JupiterSwapV2Venue.execute; JupiterV2Order; parseOrder | Complete metadata improvements and single-attempt model; missing evidence/display follow-up. |
| A07c | launch | validateLaunchConfig; feeAtPeriod; isMonotonic; scheduleTable; splitFee; MigrationInput; planBalances; planMigration; whole:launch | Q03 refused outside explicit test characterization; schedule and inventory qualifications incomplete. |
| A07c | pumpfun/src/watch.ts | PumpLaunchWatcher.constructor; PumpLaunchWatcher.handle | Narrow decode recovery supported. |
| A07c | simulate | classifySimulation; honeypotFactor; whole:simulate | N9 conservative; legacy E2E contract remains. |
| A07c | txbuilder; wallet | pubkeyBytes; validateWallet; whole:txbuilder; whole:wallet | Width checks supported; no transaction authority. |
| A07c | rewards; frontier-reconcile | whole:rewards; whole:frontier-reconcile | Correct denominator fixture, residual terminology; F4 changes are test/development dependencies only, no production provider composition. |

The Solana units change (AUD-073), recon dependency/reference changes, and regression/test-contract changes were also read even where not individual protected symbol rows.

## 2. Required decision and verdict contracts

**AUD-006:** Old test asserted `pending` before and `expired` after a null lookup. The new mapped test asserts `unknown-pending-reconciliation` at both heights with explicit `replaceable: false`, nonterminal/in-flight, plus missing evidence and late positive finality checks. `OrderReconciler.applyChainStatus` does not use height for missing status: it enters only the unknown transition, and `expireStale` acts only on quoted/signed records. A null lookup cannot *produce a new* expired state or true replacement flag on an in-flight order. Already terminal records are returned unchanged (including a prior legitimate quote expiry); that is not an inference of absence. File-store decoding rejects non-false serialized replacement flags and normalizes legacy post-submission expiry histories to unknown. General adapter recovery still needs the explicit contract noted above. N1 remains unresolved; no replacement policy inferred.

**AUD-044:** Prior unattributed custom-error fixture asserted an affirmative honeypot. N9 authorizes the semantic correction, not weakening the warning. New test asserts literal `"unattributed"`, `reverts`, false sellability, retained custom-code detail, high severity and distinct attribution wording. Verified direct-token case requires matched instruction/program/error evidence; unknown attribution stays unknown. Tracked TypeScript/JS consumer search found no production branch treating unattributed as safe; `honeypotFactor` handles it as high severity. The existing offline E2E truthiness assertion still cannot prove this distinction. The correction is not a positive safety/market claim. See R3-G11-003.

**AUD-041/042/050:** The common `requireOwnerDecision` reads the packaged decision register, refuses invalid/unavailable/unanswered evidence and denies even matching metadata absent independently authorized implementation; no profile bypass within the fence. The first statement of each of the five Q14 configuration/planning sites refuses in all profiles (including test); all eleven exact-site regressions rerun under test, localnet and devnet with local inputs. AUD-050's `splitFee` is intentionally different: explicit `test` allows characterization of the old divisible vector, not approved economics. It invokes Q03 before reading amounts in *every other* profile, including missing or unrecognized values. Its existing test checks devnet, localnet and production; source inspection covers unset. Thus the fence itself always throws when invoked; claiming the test characterization calls and passes the fence would be incorrect. Q03/Q14 no decision. No new tests or changed expectations in this review.

Other A06c named replacements: original valid/invalid copy and sniper inputs now require exact typed Q14 refusals before sizing or policy evaluation; empty snapshot now explicitly declares unsupported migration. A07c decimal-string conversion preserves the old exact assertion and strengthens the numeric TODO to refusal; centi-bps names replace inaccurate terminology with the same numeric assertions; binding/fee characterizations explicitly select test. These directly reflect the implemented contracts, not removal of coverage.

## 3. F17 — replay ordering is not keeper authority

Keep `compareEvents` for replay, as reviewed by Astra. Git history confirms 571d010 removed the same-slot occurrence-only sort in favor of the shared comparator. The comparator orders by slot, known transaction position (unknown last), signature, numeric occurrence and canonical ID. The current `marketFromStore` sorts a filtered copy. Existing runner regression agrees with the store's ordered trades; both delivery permutations exercise known positions and the unknown-last branch. This corroborates the 2.2 vs 1.5 selections in [F17-REVIEW](F17-REVIEW.md) as synthetic replay evidence, not actual chain prices. Signature order/occurrence ordering cannot prove native chronology for missing/conflicting positions or disagreeing payloads.

A06c adds time and slot; admission validates an explicit price-age limit and bounded evaluation preserves trailing state on stale/future/absent evidence. Yet `usablePrice` accepts omitted age policy, and the snapshot does not establish denomination or chain-order certainty. Legacy offline E2E and integration replay call sites still omit the limit. No order permission follows from deterministic replay. Keep AUD-016 frontier and AUD-047 partial; R3-G11-002 records the necessary qualification boundary. G1b independent acceptance still required.

## 4. F15 — three isolated slices

### Pause decoder

`pauseLayoutRegistry` validates artificial layout keys, owner/account, IDL, byte bounds, discriminator, single action bit and nonnegative slot-age bound; duplicate identity is refused. Default registry empty. Matching requires exact executable hash and IDL, affirmative synthetic/test evidence and fresh complete bytes. Unknown executable hash cannot enter the recognized-state branch; the existing test exercises changed hash, different version, wrong owner/account, unknown bit, truncation, extended bytes, stale and future slot, plus known artificial paused/unpaused controls. Return always labelled `unqualified-synthetic`. Internal module refuses non-test profiles; no root runtime export. This is a **pass-with-conditions (model review)** of synthetic negative decoding, not an authenticated observation or qualified deployment registry. No underlying DAMM-v2 action layout, independent executable/IDL/account/action binding, finality, paired pause/unpause or upgrade drift evidence supplied. Production must remain unknown, not infer unpaused from pool status. G7 external native qualification unavailable.

### Roles

The synthetic review store checks role order, effective principal uniqueness after alias resolution, current attestation review, immutable terms, proposal generation and revision; prior witnesses invalidated on term change. Existing tests cover alias/role conflict, revoked witness, same-process competing revision, term changes, restart and Q06 throwing approval/execution. `approvePayment` and `executePayment` in both internal rehearsal and public support boundary always throw Q06; no payment artifact or exported execution capability. Test-only store and fixture verifier are not a trusted identity or durable approval system. Independent executor, authoritative revocation, restart and multi-writer replay, funding and per-obligation reconciliation not established. **Pass-with-conditions (model review)** for rehearsal and refusal, not payment authorization. Q06 assignment needed; Q02/Q03/Q05/Q08 and G8 external review apply.

### Calibration

`calibrate` admits only explicit synthetic test-lane rows for one path/side, unique IDs and validated nullable targets/receipts; training strictly before cutoff, boundary and future in held-out set. Missing pairs stay assigned, observed rejection receipt zero remains observed. Fit only when both windows meet the predeclared two-row/90% fixture coverage rule; max held-out absolute error is in synthetic receipt units, not provider error bound. The existing exact fixture pins the ratio 9/18, floored prediction and maximum error 4, reverse-order invariance, insufficient coverage and synthetic-only guard. The command groups A10b seed blocks at synthetic second 360, validates parity first and uses S80 reader separately; recorded candidates never enter training or validation. No calibrated release/public paper path: reference disclosure remains `reference-naive`, calibrated simulator Q09 throws.

Fresh script output (synthetic, test; counts are usable/assigned):

| Route | Buy training / validation | Sell training / validation | Held-out maximum absolute error (buy / sell, fixture units only) |
| --- | --- | --- | --- |
| DBC–DAMM | 240/240; 160/165 | 24/24; 16/16 | 30064771070 / 0 |
| LaunchLab–CPMM | 240/240; 160/160 | 24/24; 16/16 | 30064771070 / 0 |

Both recorded intakes report zero candidates, zero admitted, verdict unqualified. An artificial zero error is not market evidence. **Pass-with-conditions (model review)** for isolated fixture training/intake separation; typed cohort has path/side but no independently bound explicit output mint/precision or real time and outcome provenance. No qualification statistic established (R3-G11-009). Q09, permitted timestamped matched quote/intention, outcomes/partial/reject/missing coverage, historical state, fees, per-denomination cohort identity, independently specified validation criteria and an independent held-out reviewer required. A33/S80 future records cannot be silently mixed with fixture lanes. BR-2026-12-01-016 is unavailable.

## Findings and required follow-up

All findings open, owner Astra, with integration/script work referred to the authorized Sol follow-ups where required. These are defensive source-contract observations; no new behavioral failure or exploit is claimed.

| ID | Severity | Finding / evidence needed |
| --- | --- | --- |
| [R3-G11-001](r3-repros/R3-G11-001.synthetic.repro.md) | medium | Recovery completeness is not mandatory for supplied order persisters. AUD-009/158: FileOrderStore validates recovery; the general OrderPersister contract leaves all and complete optional. A configured durable adapter must not interpret missing recovery evidence as an empty authoritative history. Require explicit validated complete recovery evidence at durable construction and before new work; test-only nonrecoverable adapters must be distinguished. Preserve the successful file-backed restart, ambiguity and original-byte assertions. Independently qualify durable multi-writer recovery. |
| [R3-G11-002](r3-repros/R3-G11-002.synthetic.repro.md) | medium | Keeper replay lacks mandatory freshness, chronology and denomination evidence. AUD-047/F17: MarketSnapshot includes observation time and slot but not a qualified denomination or ordering-certainty witness; usablePrice permits omitted age policy in legacy replay. Comparator determinism is not chain chronology. Require explicit price age, quote identity/units and established ordering at every price decision; migrate the named offline callers while retaining F17 deterministic replay. Unknown, stale or incomparable evidence must wait and preserve trailing state. |
| [R3-G11-003](r3-repros/R3-G11-003.synthetic.repro.md) | medium | Offline E2E does not pin the N9 unattributed verdict contract. AUD-044: the new unit contract is conservative and correct, but the E2E truthiness assertion does not distinguish unattributed from confirmed token attribution. Replace the legacy assertion with explicit unattributed, reverts, unsellable and high-severity expectations. Preserve the separately attributed positive control and require conservative treatment at all consumers. |
| [R3-G11-004](r3-repros/R3-G11-004.synthetic.repro.md) | medium | Quote normalization and display do not preserve all missing monetary evidence. AUD-048/102/103: explicit mode/bound and payer evidence have better display semantics; the parser still normalizes absent fees, mode and threshold to concrete defaults. Text expiry says unknown but machine-readable absence remains a concrete sentinel; provider documentation still describes fee subtotal as the wallet balance requirement. Use presence-aware quote and display contracts, with missing fee/mode/bound/validity marked unknown rather than precise amounts or a mode. Align CLI JSON, text and documentation; keep complete-fixture payer/mode and inclusive-height regressions. |
| [R3-G11-005](r3-repros/R3-G11-005.synthetic.repro.md) | medium | Migration inventory completeness is not established by optional pool amount. AUD-099: the explicitly separate pool and receiver vector is correct; MigrationInput makes pool inventory optional and planning/balance checking normalize omission to zero. The resulting balance check is not proof of complete inventory. Require affirmative independent inventory evidence, or typed unknown/refusal when inventory is unspecified. Retain separation and conservation of the existing complete synthetic vector and independently review actual inventory provenance before qualification. |
| [R3-G11-006](r3-repros/R3-G11-006.synthetic.repro.md) | low | Expired binding retention is only pruned in the in-memory or next-write contract. AUD-087: snapshot/restore and lifecycle pruning remove expired entries from in-memory state. FileTelegramBindingStore only publishes on successful mutations; idle expired records are not independently removed from retained file bytes. Demonstrate approved bounded retention and expiration-only durable cleanup, with crash-safe publication, bounded diagnostics, and preservation of unrelated current records. Require independent privacy and storage review. |
| [R3-G11-007](r3-repros/R3-G11-007.synthetic.repro.md) | low | Fee schedule preview lacks affirmative runtime mode admission. AUD-105: integer period/rate bounds remedy the named fractional-count defect; the runtime mode discriminator is not affirmatively validated by the shared schedule guard. Preview cannot establish approved fee policy. Require explicit known runtime schedule types and validated applicable rate/period domain before preview. Preserve the existing discrete endpoint and refusal assertions. Q03 and independently reviewed economic policy remain necessary. |
| [R3-G11-008](r3-repros/R3-G11-008.synthetic.repro.md) | low | Adjacent rewards documentation retains inconsistent rate terminology. AUD-112: corrected implementation names and existing numeric expectations establish centi-bps convention, but adjacent current rewards descriptions and test commentary retain milli-bps terminology. Audit current descriptive surfaces for consistent centi-bps units and the established denominator, distinguishing historical quotations. Preserve all numerical assertions; a distinct unit requires a separately reviewed explicit conversion. |
| [R3-G11-009](r3-repros/R3-G11-009.synthetic.repro.md) | medium | F15 calibration report lacks native cohort binding and qualification provenance. F15: the bounded synthetic report correctly separates lanes and applies fixture coverage. Its sample identity binds path/side but not independent explicit output mint/precision, real quote/time/outcome provenance or qualified adverse-outcome coverage. Fixture sufficiency is not empirical validity. Keep synthetic-only report and paper reference label. Before empirical qualification, require permitted matched intent, denominator/asset identity, historical state, time, representative outcomes and independently approved held-out coverage/error criteria without merging lanes. Retain Q09 denial until qualification. |

## Qualification sign-offs remaining

- G1b/F17: independent keeper/native ordering, price denomination, freshness and replay/caller migration acceptance. AUD-016 and AUD-047 stay unresolved.
- G7/F15: independent licensed deployed executable/IDL/action account binding and matched finalized observations, plus independently reviewed calibration admission and uncertainty. Q01/Q09 and Q03 where economics apply. No devnet transaction evidence; no key or funded signer, no devnet sign/send. No substitute from synthetic/localnet.
- G8/F16/F15: independent external authorization, security, identity, storage, payment and settlement reviewer; validated multi-writer recovery, authoritative absence evidence and actual receipt/obligation matching. Q02/Q03/Q05/Q06/Q08/Q14 and N1 required. Q14 paths remain fenced; Q06 roles unassigned. N9 is answered and implemented locally, not a pending question. N8 allows isolated checker under its constraints; no new money oracle used.
- G11: close/review findings, receive Charlie's documented release and remaining applicable owner decisions, qualified external/human/counsel signatures (N7), and independently verified earlier gates. The review is not release acceptance. AUD-044/047 existing E2E/integration contract changes and AUD-114/126 script work remain assigned to authorized follow-ups. No gate or existing AUD changed status.

## Commands and evidence

Node 22.23.5 / npm 10.9.9. Baseline from S97: workspace 3,958 registered / 3,824 pass / 134 TODO / 0 fail; system 76 pass. No test changes.

- `npm ci && npm run build`: exit 0.
- `node --test packages/{execution,orderentry,orders,runner,simulate,auth,authenticity,launch,rewards,solana,embedded,cli,venues,txbuilder,wallet,pumpfun,frontier-reconcile,frontier-solana,frontier-ledger,frontier-curve,support,paper,bags,frontier,stream}/dist/test/*.test.js`: 1,370 registered / 1,343 pass / 27 TODO / 0 fail; zero cancelled/skipped. All 59 existing regression-map test references for the assigned fixed/partial IDs matched passing TAP names, and the F17 and five F15 regressions passed. Existing TODOs remain TODO.
- `BARK_FRONTIER_PROFILE=<test|localnet|devnet> node --test packages/execution/dist/test/{copy-trade,sniper}.test.js`: 11/11 each, exit 0; profile selection only, no network. AUD-050's explicit test vector and non-test refusal tests passed in focused suite.
- `node scripts/frontier/f15-calibration.synthetic.mjs`: exit 0, report above; no recorded qualification candidates.
- Full runner check (without read-only Git fetch): `npm ci && npm run build && npm run typecheck && npm test && npm run test:system && node scripts/e2e.mjs && npm run check`. Exit 0 on the first complete run: install, build, typecheck, workspace 3,958 / 3,824 / 134 / 0, system 76/76, offline E2E 19/19, all 64 aggregate gates OK. Zero skipped or cancelled workspace/system tests. See [S98 handoff](../handoff/wave4-98-review-g11-f15-f16-f17.md).

## 2026-12-06 — S100 closure verdict (A30)

Reviewed A30 `59a7f8d` against `3a1c4ce`. **G11-frontier remains open; all nine R3 findings remain open.** No recon package changed in A30.

- R3-G11-001/002/003/005/007: persister recovery completeness, keeper replay chronology/freshness/denomination, N9 offline E2E assertion, migration inventory completeness and affirmative preview mode still require runner-authorized recon changes and caller regression evidence. N9 is an owner decision, not an open question.
- R3-G11-004 is a partial provider-guide correction: `totalLamportCost` described as a fee subtotal, but existing parser defaults remain; require independent authorized normalizer/CLI tests for missing fee, payer, mode, bound and validity.
- R3-G11-006, decision-needed Q05: `FileTelegramBindingStore` non-test construction refuses Q02 before reading, and `AUD-183 non-test file binding refuses before reading the provided path` and `AUD-087 prunes expired pending records during serialization and restore` pass. Idle retained bytes still lack expiration-only durable cleanup; no blanket retention compliance, approved schedule or processor disposal asserted.
- R3-G11-008: documentation now uses centi-bps; legacy comment in `axiom-programs.test.ts` still inconsistent. Runner-authorized correction outstanding.
- R3-G11-009 partial repair confirmed: `calibration.synthetic.test.js` rejects mixed output denomination/precision; non-test imports refuse; fresh F15 report has four synthetic path/side cohorts with output asset base for buy and quote for sell and zero fixture decimals. Both recorded paths have zero admitted, unqualified candidates. Need matched historical intent/state, asset/precision/time and representative held-out native outcome evidence with approved coverage/error criteria.

A30 focused 69/69 tests included auth binding/persistence and curve calibration; `scripts/frontier/f15-calibration.synthetic.mjs` ran offline. An independent failing-first test for selected retention/native cohort qualification is unavailable pending the approved and attributable inputs. No code or existing test expectation changed by S100. See [S100 handoff](../handoff/wave4-100-review-closure-r3-fixes.md).
