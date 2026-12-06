# G4 — Independent F4 reconciliation and synthetic composition review

Date: 2026-12-06. Reviewer: GPT-6.2-Sol, distinct from GPT-6.2-Astra, author of the implementation. **Verdict: pass-with-conditions (model review)** for the bounded synthetic transfer and composition model. This is not acceptance of the full G4 specification: the vector, independent model, integration and durable recovery conditions below remain outstanding. G4 stays open; native routes, production lifecycle authority and money paths remain disabled.

## Scope and method

Reviewed HEAD `dad7249` on the runner's round-3 branch. Implementation history: A04 STOP `bbc35ea` (missing native protection), A04b `5f341da` (synthetic model), A22 `4498789` (composition), S84 `a7b56bd` (TAP reporter portability), A03c `3fc9af8`, A07c `1229fcc` (integration/regressions), A22c `60d420d` (engine and history), A24 `c052942` (ledger seam). Reviewed current `packages/frontier-reconcile/{src,test}`, manifests, `packages/frontier-e2e/{src,test,test-kit}`, `scripts/frontier-reconcile-mutations.synthetic.mjs`, `scripts/frontier-reconcile-kit.synthetic.mjs` and [composition seams](../frontier/E2E-SYNTHETIC.md). Consulted F3/F5/F8 test ports, lifecycle v1 kit, [F4 design §4.3–5a](../frontier/reconciliation.md), gates, the audit and handoff/status registers, A04/A04b/A22/A22c/S84/A24/S90 handoffs and the round-2 review/questions. No missing Astra implementation blocks the five steps.

Read-only symbol inspection and independent comparison to printed design vectors/closed forms; reran the existing synthetic regression/negative-control suites, mutation harness and kit. No production code, test expectation or mutation modified. No new executable probes or generalized money oracle; N8 permits independent test-only checks, but this prompt is docs-only and limited to printed vectors. Finding attachments are non-executed defensive acceptance specifications on detached synthetic test evidence. No native transactions, network execution, key material, real funds or provider qualification. Synthetic inputs and derived outputs remain simulation-only; internal scalar values are interpreted only within their labelled test context.

## 1. Native guards and fail-closed boundary

| Guard/entry | Source verification and existing controls |
| --- | --- |
| `beginMigration` | `guards.synthetic.ts:evaluate` denies with `native-evidence-required (F6/F7)` before row membership/proof predicates. `Journal.transition` only appends on an allowed result; matched graduation-pending trace still denies this guard. |
| `observeGraduation` | Same unconditional denial; no evidence-only fee/spendable check overrides it. |
| `observeDirectPool` | Same unconditional denial; no direct-path exception. |
| Stage admission | `admissible` default denies migration-entry and migration-continuation; current test covers 234 cells over direct and one curve path, nine ordinary candidates, versus eleven design candidates (two native steps held). |
| Package boundary | Both sealed roots require Q01 on non-test or enabled F04; disabled test root exports no usable runtime capability. Internal synthetic model requires test profile and its three scoped assumptions. Existing composition test verifies `OwnerDecisionPending` on devnet/localnet root and private ports. No non-test profile was activated. |

The guard worksheet iterates 13 states × 12 guards × 3 paths = 468 cells, including 117 native-guard cells requiring the exact denial string and stale-proof negative controls. The ten-seed lifecycle-prefix check covers the same restricted graph. The F8 fixture's synthetic graduation marker is **not** F4's native `observeGraduation`; the F4 lifecycle remains at graduation-pending. These denials pass and must be retained. Eventual native deposit, continuing custody and rights proof, current authority, F6/F7 binding and qualified migration closure remain unavailable.

## 2. Fourteen mutations, two Node runtimes

Executed the existing isolated compiled-copy harness unchanged under Node 22.23.5 and Node 24.22.1, the latter matching S84's reported failing runtime (temporary npm-distributed runtime outside the checkout). Both exit 0, all fourteen trace names reported, with restored controls passing. The script asserts a unique replacement site, mutant exit 1 and `ERR_ASSERTION`, then restored exit 0 and exactly one TAP pass; it removes temporary copies. Reviewed each selected test's relevant safety invariant (not just the script's exit code). No claim that these mutants cover all possible failure modes or prove qualification.

| Existing mutation | Selected safety assertion (symbol/test family) | Node 22 / 24 |
| --- | --- | --- |
| missing-finality | Finality/coverage vector: confirmed is not matched. | killed / killed |
| timeout-as-proof | Two-project reservation trace: transport/candidate/expired ref remains unresolved and checkpoint unchanged. | killed / killed |
| missing-obligation | N02 transit: absent movement/balance evidence stays unreconciled. | killed / killed |
| lossy-amount | Per-leg signed difference at 2^53 boundary retains one unit. | killed / killed |
| first-wins | Contradictory finalized evidence in both orders yields incident. | killed / killed |
| reset-retry-budget | F3 Table D committed-only trace retains failed-cost spend in retry cap. | killed / killed |
| duplicate-post | F3 Table D terminal replay spends once. | killed / killed |
| release-mismatch | Mismatch on one launch fences shared funding reservation. | killed / killed |
| stale-snapshot | Restart at each effect boundary refuses stale checkpoint/writer. | killed / killed |
| reset-anchor | Pre-exposure prevention and nested holds restore the original stage only. | killed / killed |
| infer-spendability | Publication requires independent known destination spendability. | killed / killed |
| alias-source | Two-project reservation race permits only one conflicting effect. | killed / killed |
| reissue-milestone | Publication milestone satisfied once; repeat refused even with later fresh request. | killed / killed |
| fee-only-protection | Fee-only evidence cannot graduate the launch. | killed / killed |

The existing harness checks the error class, not a separate assertion identifier/line. Mapping the selected trace to its source assertion is supporting review evidence; the output does not establish minimized independent counterexamples for all other state dimensions. S84's specific mutation runner portability is confirmed, not a claim of full Node 24 CI execution.

## 3. Synthetic lane and composition

Inspected all seams, including the private test-kit import map and the existing negative controls; exercised the unchanged positive, candidate, mismatch, consent replay, split and restart tests on both runtimes. No synthetic result promoted to paid, qualified or final in this bounded flow. The terminal exact-object assertion excludes all three labels, even though the additional explicit negative assertion names only paid and qualified.

| Hop | Label/currentness and negative-control observations |
| --- | --- |
| Curve → quote | Both F1 policies assert `synthetic:true`, profile test and policy name; the A10b adapter operates on synthetic state. Fee grant and quote remain provisional. Derived scalar values stay inside the test fixture. |
| F3 → F4 | One-use reservation, bound effect digest and separate witness source. F4's `Result` union contains matched/incident/unresolved states, not delivery or qualification states; `result` includes fixed synthetic/test/genesis label. Receipt requires current matched non-quarantined evidence and adds scoped occurrence IDs. A candidate reference cannot post accounting, progress migration or claim, nor acquire a new conflicting reservation. |
| F4 → F5 | Matched receipt requires synthetic flag, profile and project; earning and collection use different reconciled leg occurrences. The signed-difference trace retains unassigned incident and shared fence across worker restart; no ledger lot. |
| F4 → F8 | F4 stops at graduation-pending. Separate fixture F8 node closures, labelled marker and original project/mint are required for delivery; fixture phases such as graduated refer only to F8's synthetic journal. They are not native finality or qualification. |
| F8 → claim | Synthetic delivery receipt verifies project, source debit and spendable credit; fixed projection is frozen with synthetic flag, test profile, project, amount and literal status synthetic. No F10 native delivery or production posting. |
| Intermediate output contract | Scalar arithmetic/projection fields, guard decisions, bare state/phase strings and private adapter projections are not individually self-describing. The in-process parent/envelope supplies their scope. Before any future consumption outside the fixture, require explicit lane-preserving envelopes and negative output assertions at every seam, including detached serialization/replay. No API-facing lifecycle projection authority is present. |

The positive test spans both candidate routes and all three calculation columns. Candidate negative tests cover DBC, the mismatched observation spans LaunchLab, each across the three columns. Exact grant replay cannot turn a prior consent into a second authorization. Non-test root/port imports fail. This is bounded negative-control evidence, not an exhaustive lane/claims/API contract; R3-G4-003 records the outstanding composition evidence. No newly observed successful promotion is claimed.

## 4. Balance-history witness and conservation

Independently checked current A22c `checkHistory` and `balanceHistory` against the F4 transfer-only specialization of §4.3 (O+I−D=C, no mint/burn). The key is physical account plus asset; explicit fixture genesis defines coverage; paired bigint movements must debit and credit known rows without negative funded balance. Each frame is labelled synthetic/test, ordered, has every row once, opening equals previous closing and closing equals replay. Missing rows or boundary do not establish zero; partial history coverage is unknown. `record` additionally checks touched observation coverage and disallows a changed replay.

| Printed synthetic worksheet | Agreement in existing trace |
| --- | --- |
| Final fill quote | 10,000 = 9,920 + 60 + 12 + 5 + 3; actual principal matches each F1/adapter prediction for this fixture (zero disclosed overshoot). |
| Base | 9,920 opening = 4,960 sold + 4,960 reserved for migration; migration deposits and both deductions accounted for separately. |
| Gas | Payer 120→110→100→90; network 0→10→20→30 across setup and matched fill; fill scoped 40 cap spends 10, leaving 30 unspent. |
| Creator liability | Separate 3-unit earning and collection, vault receives 3, same vault delivers 3; no synthetic entitlement inferred from principal. |
| Migration | Transfer frames include both deposit deductions and both operator cost receipts; project and mint unchanged. |

A22c regression rejects a repeated locally balanced gas opening, missing account and missing boundary. **F13-ASTRA-002 independently confirmed fixed for its original bounded defect**, no reopening. The nine frames are curve, quote, initial-funding, publish-curve, consent, matched, ledger, migration and claim. Existing interruption test runs seven stage scenarios × three columns on DBC (two discarded pure-planning attempts plus five completed-stage interruptions), restarts journal workers and compares each frame to an uninterrupted run; one claim receipt, one lot, two migration reservations and one graduation remain. The focused suite passed on both Node versions. Stale writer/latest-head checks also exist in independent F4 store schedules.

Limits: authoritative stores, history closure and ledger book remain in process. Cuts are not a fresh OS process or every atomic boundary across F3/F4/F5/F8; the interruption matrix omits the other candidate route. Migration observations are fixture plans/proofs and matched cost receipts, claim observation is fixture delivery. This is coherent fixed-trace accounting, not independent native balances, full state-effect attribution, or selected-store process-loss continuity. R3-G4-004 records the remaining recovery condition without treating the closed F13 regression as missing.

## 5. Contract vectors and model coverage

The unchanged v1 contract kit invocation exits 0 with its hard assertions 52 cases, 32 pass and no fail/frontier-pending. All twenty deferred IDs remain **vector-needed** (8 scalar + 12 guard cases in `packages/lifecycle/test-kit/index.ts`). Richer direct package tests do not pass these through the v1 contract seam.

| Deferred ID | Missing contract evidence |
| --- | --- |
| scalar-codec-range-and-scope | V09–V12 qualified recipient/scope, canonical wire/u64 declaration, unknown/unavailable distinctions. |
| ratio-and-branch | N01 ratio and reviewed rule/config branch witness. |
| complete-obligation-conservation | N02–N03 full manifest, compartments, paired transfers, fees, reserves and closure. |
| negative-proof-not-timeout | §5a.1 exposure/history/failure proof and gross actual accounting. |
| retry-budget-and-residual | N04/N07–N08 original cap, history/hold and approved partial branch. |
| three-receipts-independent | N02/N07 independent receipt and custody outputs. |
| external-effects-not-assumed-exclusive | N02 attributable effect and changed-source backing. |
| payer-boundary-and-shared-backing | N04 payer alias, shared holds and physical resources. |
| no-second-effect-on-unknown | N04/C02–C06 durable attempt history, dispatch and conflicting-resource fence. |
| complete-graduation-conjunction | N05 full fill/reserve/protection and permit/posting witness; 4096 group combinations and leaf negatives; native evidence unavailable. |
| complete-direct-pool | N06 path, deposit provenance, complete closure and protection; 256 group combinations and leaf negatives; native evidence unavailable. |
| no-principal-release | N07 protected compartments/journal and departure/recovery prefixes. |
| graph-and-recovery-strict | §5a.4 restoration event/anchor and reducer seam. |
| replay-pure-and-idempotent | §5a.1 persistent event/effect journal and replay accounting. |
| atomic-admission-and-posting | C01–C10 atomic reserve/post and scheduled store observables. |
| stable-identity-and-projection-separation | §5a.1 projection/source cutoff and cross-launch identity. |
| policy-and-environment-fence | §5a.1 expected policy/environment and current qualification generation. |
| completed-milestone-not-reissued | N05–N08 consumed milestone and admission/readback. |
| handoff-revocation-and-snapshot-continuity | C04–C06/C10 handoff fence, durable generation/predecessor. |
| corrections-and-downstream-eligibility | C08–C10 correction journal, freeze and downstream eligibility. |

Finite-vector review: N01 exact 4/6 = 2/3 and 2/3 < 666667/1000000, denominator-zero refusal; V05 one-unit signed difference above 2^53 and u64 boundary checks agree. N02 returned-reserve variant agrees (payer 22, destination 90, gross 103 and payer net decrease 98); it does not cover all independently attributed native/closure variants. N03 literal split of 10 into 9 and 1, zero/entire withheld controls agree, but native wrapping and authority semantics are not exercised. N04 shared fence/cap and N08 partial vs full matching are represented by bounded model cases; full design prefix/branch evidence is not independently established. N05–N07 native entry/observation intentionally denied. No independent general reconciliation arithmetic was written.

| §5a.5 acceptance area | Current bounded evidence / remaining distinction |
| --- | --- |
| Deterministic/graph | 468 v1 guard cells, 234 admission cells, two native candidates held; not full 494 V2 graph + restore/224 anchor + 4096 graduation + 256 direct combinations with leaf-wise evidence and all positive native rows. Role, scope, exact wire, known/unknown and correction variants need the richer independent contract. |
| Scalar/flow/cap/rational | Four property families with ten pinned seeds, 10,000 cases each per seed. Checked loops in vectors/kit; generated scalar/rational domains mainly valid, explicit negatives separate. No all-strata executed coverage table or independent full monetary state comparator. |
| Lifecycle/scheduling | 10,000 simple lifecycle-prefix sequences and 10,000 two-worker admission schedules; latter vary disjoint/reverse/restart/revoke booleans. Not up-to-100 command complete scheduled monetary histories. |
| Fixpoint | Five-state D/R/E/M/X attempt abstraction, 21 shared and 25 disjoint states per A04b, 210/250 extensions. Full tiny amount/authority/anchor/evidence/correction state and independent per-prefix C/H/backing/posting comparison absent. No claim that the abstraction proves every case. |
| P13 | Executed both default and alternate harness: each 14 scenarios, 4 passing, 22 checked assertions, 10 not-covered; F4 abandonment-transition, recovery and provider-effect-quarantine remain frontier. Real route, F3/F5/F6 and other items also remain labelled not-covered. |
| V2 and selected store | V1 API seam/legacy scalar does not carry all evidence; in-memory joint reservation/reconciliation is not durable cross-process qualification. |

No independent full-state oracle authored separately from Astra's reducers exists in this scope. N8 resolves permission, not the evidence; independent reviewed finite-vector and state-model artifacts are still needed. The ten existing F4 seeds are unchanged: 104729, 104759, 104761, 104773, 104779, 104789, 104801, 104803, 104827, 104831.

## Findings and required follow-up

All entries open, owner astra, in [R3-FINDINGS.json](R3-FINDINGS.json). These are evidence/contract coverage findings, not claims of demonstrated production exploits. No native guard or terminal lane promotion was observed. Remediation must preserve all current denials.

| ID / severity | Finding and closure evidence |
| --- | --- |
| [R3-G4-001](r3-repros/R3-G4-001.synthetic.repro.md) / medium | Full deterministic vector, V2 guard/admission/recovery and contract-kit matrix incomplete. Supply reviewed typed evidence schema and case-by-case independent positive/refusal report; all twenty vector-needed cases resolved without enabling native guards prematurely. |
| [R3-G4-002](r3-repros/R3-G4-002.synthetic.repro.md) / medium | No independent complete monetary-state reference and scheduled-prefix comparison; restricted generator/fixpoint domains. Require separately authored test-only reference, explicit coverage strata and full per-prefix evidence against §5a.5. |
| [R3-G4-003](r3-repros/R3-G4-003.synthetic.repro.md) / medium | Intermediate lane evidence and API/P13 integration not fully asserted, despite terminal synthetic label and passing bounded controls. Require independently checked labelled boundary records and all F4 synthetic scenario assertions in both configs; no qualified status generated from synthetic data. |
| [R3-G4-004](r3-repros/R3-G4-004.synthetic.repro.md) / medium | A22c continuity confirmed but only bounded, in-process completed-stage restart coverage. Require both candidate routes, fresh selected-store recovery, each participating-store cut, independent balance/effect history and latest-tail/duplicate/correction checks. |

## Commands and results

All commands offline synthetic tests except npm package installation. Node 22.23.5 / npm 10.9.9; TypeScript 5.9.3, fast-check 4.11.0, pure-rand 8.4.2 (lockfile).
- `npm run build`: exit 0.
- `node --test --test-reporter=tap packages/frontier-reconcile/dist/test/*.test.js packages/frontier-e2e/dist/test/*.test.js`: 34/34, 25 reconcile + 9 composition, zero fail/skip/TODO on each of Node 22.23.5 and 24.22.1 (same compiled tree).
- `node scripts/frontier-reconcile-mutations.synthetic.mjs`: fourteen killed/restored pairs, exit 0 on each runtime. No new mutants or attack traces created.
- `node scripts/frontier-reconcile-kit.synthetic.mjs`: exit 0 on Node 22 with 52/32/20 hard count assertions and integration/property checks.
- `node scripts/launchpad-harness.mjs` and `node scripts/launchpad-harness.mjs --config packages/harness/config/alternate.synthetic.json`: exit 0 each; not-covered counts above.
- Full required verification on Node 22: see [handoff](../handoff/wave4-91-review-g4-f4-e2e.md). Runner owns post-commit rerun.

## Remaining sign-offs (not granted)

Independent human G4 reviewer must review the same source and case inventory, complete F4 independent model, V2 schemas, P13/projection, correction and durable participating-store evidence. F3/G3 and F5/G5 store/ledger qualification, F2/F6/G7 route and independently decoded finalized execution, F7 lifetime principal control external audit, F8 native migration, F9/G8 identity/signing/execution and F10 delivery evidence require their own reviewers. Counsel on F14 and conduct sign-off on F11 apply before real use. Owner decisions Q01 (route/curve/protection/asset), Q02 (identity/authority), Q03 (fee/funding), Q04 (conduct), Q05 (eligibility/retention), Q06 (incident/recovery owner), Q08 (store/continuity), Q09 (evidence/freshness) and N1 (replacement evidence) remain outstanding; native protection authority decision N4 also remains open. See design R1–R21. No candidate, datastore, source or policy selected. Devnet transaction evidence is unavailable (no funded key or permitted send); no localnet or synthetic fixture substitutes for it. Research BR-2026-12-01-016 unavailable. No G gate passed by this review.

## 2026-12-06 — S100 closure verdict (A28)

Reviewed A28 `97ed2ee` against its parent and current HEAD `59a7f8d`. **G4 remains open; no R3 item was submitted for closure.** A28 augments detached balance-frame scope and both-route in-process cuts, but does not supply the independent V2 guard/restore matrix (R3-G4-001), full independent scheduled prefix model (R3-G4-002), complete detached evidence and P13 integration (R3-G4-003), or selected-store process-loss recovery (R3-G4-004, decision-needed Q08). Missing contracts and durable/native witnesses prevent a full failing-first qualification test.

F13-ASTRA-002's original static fenced reproduction passed again. `F13-ASTRA-002 rejects a locally balanced gas reset, missing account, or missing boundary` in `packages/frontier-e2e/dist/test/flow.synthetic.test.js` passed with the A28 50/50 scoped suite. Preserve the prior S91 bounded closure of A22c `60d420d` — no wider R3-G4 finding closes by inheritance. See [S100 handoff](../handoff/wave4-100-review-closure-r3-fixes.md).

Q08 fence evidence: `in-process stage interruption resumes from the journals and produces one claim`, `a one-unit mismatch fences the shared scope across restart` and `package root and internal synthetic ports fail closed outside test` passed. Both candidate paths/three columns have fixture cut coverage, not selected-store recovery. Root imports under both non-test profiles refuse Q01. Independent historical F13-ASTRA-002 static assertion against `60d420d^` failed on the repeated locally balanced gas reset; original current reproduction passed. The reviewed current history does not imply persisted recovery.
