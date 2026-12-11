# S92 — Independent G5 F5 claims-ledger review

Date: 2026-12-06. Reviewer: **GPT-6.2-Sol**, not the GPT-6.2-Astra implementation author. Reviewed tree: `718be5d`, runner's round3b worktree. Verdict: **fail** for full G5 acceptance (incomplete qualification evidence), not a finding of demonstrated real payment misuse. The bounded synthetic arithmetic, original A24 regressions and existing tests pass; no gate is passed or changed by this review.

## Scope and method

Read-only inspection of `packages/frontier-ledger/src/{index,exact,holders,bounds,session,clock,replay,delivery.synthetic,payment-review.synthetic}.ts` and the corresponding seven test sources; the public ledger contract kit (`packages/ledger/test-kit/index.ts`, `scripts/frontier-ledger-kit.synthetic.mjs`); existing claim status and composition evidence (`packages/ledger/src/status.ts`, launchpad claim/receipt views, `packages/frontier-e2e/test/flow.synthetic.test.ts`). Design: [F5 claims ledger](../frontier/claims-ledger.md) §§4.2–4.10, 5, 5a; G5, assumptions, OPEN, owner vision, and relevant handoffs. The reviewed scope is F5 and the contract composition; not a global API/UI security or native audit.

| Commit | Scope |
| --- | --- |
| `8ddd5c6` wave3-57 | Published ledger contract kit, the scaffold seam. |
| `d757570` wave3-59 | Scaffold repository parity, not an authoritative multi-writer F5 store. |
| `c4dcdb6` A05 | Initial F5 prototype, recorded STOP. |
| `c510da0` A05b | Synthetic ledger rerun, contract composition, finite vectors and model tests. |
| `1e8c7e4` A16b | F14 hooks on payout-related paths. |
| `5dec7b6` A17b | Synthetic payment-review role witnesses. |
| `60d420d` A22c | Related composition and continuous synthetic balance witness. |
| `c052942` A24 | Shared monotonic clock and detached lane metadata; five new history regressions. |

Method: re-run the two existing benign F13 repros, inspect their stronger compiled regressions, compare only the design's printed finite vectors independently, re-run unchanged normal suites/contract composition, inspect role and recovery boundaries and status representations. Review of historical oracle includes the A05b handoff's attribution to Sol: a separately authored bounded oracle already exists; this review neither authors a general oracle nor treats the existing run as complete qualification. N8 is approved for test-only independent work, not a qualification artifact in itself. The scope override is docs-only. New finding worksheets are **non-executed** defensive acceptance specifications; no new unauthorized-effect probes, exploitation sequences, live transactions, funds, keys, signing, or sending. All runtime evidence is local synthetic simulation (profile test); non-test denial is not positive qualification.

## 1. F13-ASTRA-001 and F13-ASTRA-007

Both original Markdown repros executed verbatim under the test profile after build, each 1/1 pass, no skip/TODO/fail. Original 001 is a static clock-boundary assertion; original 007 only reads empty detached artifacts. Both new corresponding named A24 runtime regressions also passed in the unchanged focused suite.

- **F13-ASTRA-001 — independently confirmed fixed for the original scope.** `TrustedClock.read` checks bigint sample, preserves accepted high-water mark, records advances/rollback incidents and refuses regression before the accounting method. `openSimulation` installs the same time boundary around every exposed operation, including reads and whole batches. `ledgerHistory` uses the shared clock and recorded samples during private replay. The A24 expiry/restart regression preserves the reservation; the 1,000 seeded 16-step schedules passed. Clock-source qualification and selected-store durability are additional requirements, not a reopening of the original shared-fence defect.
- **F13-ASTRA-007 — independently confirmed fixed for the original scope.** `ledgerContract`, `snapshot` and `checkpoint` now carry `synthetic: true`, `profile: "test"`, lane, version and source journal head. History import checks lane and whole metadata/projection equality, and recorded frames against separately retained expected head. Empty artifacts pass the original and stronger A24 tests. No qualified lane can be inferred from these labels. Full state/suffix-store qualification remains separate.

Both IDs retain status fixed with independent synthetic model-review confirmation in [F13-FINDINGS.json](F13-FINDINGS.json); original fix provenance remains A24. Neither indicates human sign-off.

## 2. Conservation and policy/holder boundaries

Independent finite arithmetic from design §5a.3, with no candidate policy approval:

| Vector | Independently checked expectation | Existing test/inspection evidence |
| --- | --- | --- |
| 1 — fee decomposition | Gross 100 = creator 7 + service 13 + restricted 2 + external 78. Controlled 22 = creator 7 + referral 3 + operating residual 10 + restricted 2. Creator allocations 14/5, 7/2, 7/10 sum to 7. | `accounting.test.ts` §5a.3.1; `contract.synthetic.test.ts` separate creator/service changes. No second custody deposit on split. |
| 2 — exact funded thirds | 30 days of equal thirds yield 10 each; after one unit discharged, rights 9, 10, 10 and backing 29. The compatible example 3/5 + 2/5 = 1; blocked lot doesn't contribute to capacity. | Exact thirds replay and incompatible lot tests; 100-period sale histories under P and P2. |
| 3 — token-time | Alice 3×21600 + 1×43200 + 2×21600 = 151200. Bob 1×21600 + 3×43200 + 2×21600 = 194400. W=345600; shares 7/16, 9/16. H=13 implies 91/16, 117/16. After the documented matched synthetic 5, 7, remaining 11/16 + 5/16 = 1; neither has another unit. | `holderWeights` integral; §5a.3.3 complete token-time, reordering, exact replay and empty denominator test. Parent holder pools' consumed gross source must not be added again to child gross rights. |
| 5 — mid-period notice | 3600+604800=608400; next full 86400 boundary 691200. Old occurrence earning 4 and new earning 5 remain distinct even when old event arrives late. Charity notice 3600+2592000=2595600; next boundary 2678400. | `openSimulation` validates version boundary and delay, `accrue` selects by occurrence; existing immutable future epochs/late ingest and charity replacement tests passed. Full notice/withdrawal/role matrix absent. |
| 3 — proven zero holder | With complete all-excluded W=0, all H=13 stays pending. Unknown history is not evidence of zero. | `close` leaves pool when sum is zero and records closure. Existing test checks exact pending H=13, not a complete funded no-claim P/P2/reopen matrix. |
| 10 — partial batch | 3+5+7=15; matched 3, unresolved 5, verified no-effect 7 leaves outstanding 12, free 7 and reserved 5. Matching 5 then leaves 7 outstanding/free. Separate operating B budget retains 1 reserved of 3 after expense 2. | Existing six outcome orders, separate expense-budget and quarantine tests passed. Not physical multi-vault/store execution evidence. |

The independent worksheet for mid-period and zero-holder is in [R3-G5-002](r3-repros/R3-G5-002.synthetic.repro.md). No new executable test sequence or generally applicable money model was added. `splitCreatorShare` uses exact rational allocation, `accrue` separates earning from custody, `collect` posts within separate nominal classes, and `close` transfers available exact holder-pool remainder to child rights. Evidence is bounded to isolated synthetic project/asset/vault and fixture policy; physically shared backing, adverse corrections, restricted programme spending, and native payout/top-up remain distinct unqualified requirements.

| §5a.5 acceptance area | Current evidence and remaining gap |
| --- | --- |
| Deterministic | Fixed worked amounts above, several exact codec, expiry, partial batch and policy vectors; no complete per-case P/P2 and numeric/temporal/malformed/authorization coverage inventory for all 29 named §5a.2 cases. All seven original scaffold rule names remain TODO registrations in `packages/ledger/test/stubs.test.ts` (debit/credit equality, nonnegative fund classes, creator-only split, vested rights, once-only payment, principal protection, and revenue separation). Direct synthetic tests cover parts of these requirements; the scaffold TODOs are not executed qualification assertions and must not be counted by implication. |
| Pure property / oracle | Ten existing oracle tests (five seeds 13, 29, 20261203, 104729, 2147483647 per P/P2; 2,000 cases each, total 20,000), fixed-seed split property and wave-2 property harness pass. Independent observer compares split cross-products, simple prefixes, two-event holder intervals and isolated bounds. It does not model arbitrary holder pool closure, complete correction/cap/exposure state, all sources and all histories or each required positive/negative magnitude stratum. |
| Histories / scheduling | 100-period sale histories under both profiles, 6 and 20 in-process interleavings, six batch orderings, A24 1,000 short seeded schedules. These are not the specified complete 1–100-command histories for each seed/profile, shared physical backing/authority and cross-asset contention, every explicit durable boundary or all negative controls. |
| Persistence / F10 | In-memory full-history verified replay and mock delivery only. Selected-store/process qualification and actual test-chain delivery parity not present. |

Fixed vectors agree within tested boundaries. The broader source conservation and physical custody obligations, enumerated independent state coverage, and missing deferred contract witnesses prevent G5 acceptance.

## 3. Authorization

The documented authority boundary includes verified policy/notice, separately authorized qualification of observations, complete holder scope, scoped consent, identity, compliance, custody roles, and independently verified historical effect/closure. It is not synonymous with possession of a synthetic observation struct.

| State-changing surface (session) | Existing authority boundary / negative evidence |
| --- | --- |
| `accrue`, `collect` | Synthetic finalized/matched canonical occurrence and project/asset/custody evidence admission. Existing invalid/unknown/duplicate evidence and class tests. This is a fixture observation-processing lane, not an independently authenticated observation role. |
| `close` | Complete project/mint/period history and configured exclusions, time fence and closure identity. Missing/contradictory history must not distribute new holder rights. No independently qualified holder verifier role in this prototype. |
| `reserve`, `reserveBatch` | F14 matrix, one-use bound grant, request/beneficiary/destination/price/time, compatible rights/backing and batch atomicity. Existing missing-matrix refusal and unchanged-state tests; each batch leg routes through reserve. |
| `handoff` | Matrix recheck, prior reservation/terms, exclusive expiry, one-use synthetic handoff witness; existing refusal, replay and expiry tests. No external dispatch. |
| `reserveExpenses` | F14 matrix and approved fixture budget; existing no-matrix refusal and unchanged state. |
| `settle`, `recordExpense`, `release` | Qualified-by-fixture delivery or closure evidence, retained holds on uncertainty, existing mismatch/finality/receipt and cost checks. Independent real evidence authority and full role/scope case matrix are absent. Historical recognition must remain separate from permission to initiate a new effect; do not solve this by suppressing historical evidence on a new eligibility change. |

`canClaim` is a read, not authority to reserve. Separate `paymentReviewStore` tests verify assessment/preparation/approval actor distinctions, aliases, revision and one-use checks; approve/execute remain Q06-denied. Direct ledger operations require a test profile and assumptions; public root exposes no qualified runtime values and activation requires Q03. The existing compiled compliance and review tests exercised the available negative controls; no new attempts to perform unauthorized effects were created. Step 3 is **limited**: the all-state-changing-call role matrix is not demonstrated because the prototype does not define independently authenticated role/evidence interfaces for every observation operation and no reviewed full matrix exists. Retain all current refusals and request an independent defensive deny/positive report for the qualified interfaces. No real role policy selected.

## 4. Recovery and lane mismatch

`restoreHistory` replays full serialized frames privately, including time observations/refusals, reconstructs the clock, and compares exact bytes/head before exposing operations. `importSnapshot` compares a detached snapshot with replay of the associated complete checkpoint. Existing A24 tests check mismatched/missing lane refusal, metadata and accounting mismatch, independent expected head, provenance, expiry/restart and 1,000 deterministic schedules. Existing §5a.3.12 tests cover torn prefixes and acknowledged framing; exact replay and one-use restoration passed.

A snapshot **plus separately persisted tail** is not a defined interface here: import requires entire checkpoint journal, restore requires full bytes. Standalone snapshot source digest binds policy and movement journal, while history snapshots bind the acknowledged frame chain; don't treat the standalone digest as a full persisted economic-history anchor. Historical eligibility decisions are not persisted as separately qualified versioned authority evidence in the in-memory journal; replay depends on supplied matrix. The current tests do not qualify recovery through eligibility revisions, fresh-process crash/atomic outbox or physical shared backing. These are contract/evidence gaps, not demonstrated corruption. Step 4 limited to full-history replay and matching snapshot import; independently reviewed Q08 store, checkpoint/tail contract, latest external head and durable history/authority evidence required.

## 5. Delivery, status and ledger contract composition

F10 delivery explicitly remains unavailable in A05/A05b, the design and synthetic composition records. `F10DeliveryEvidence` exposes only a synthetic fixture source; `fixtureDeliveryEvidence.read` requires synthetic provenance and refuses non-test profiles. Session receipts preserve the synthetic effect manifest and detached accounting has synthetic/test/lane/version. The reviewed kit returns a synthetic raw claim receipt with unknown evidence status; its native-receipt-binding case checks identity, not payment. `packages/ledger/src/status.ts` distinguishes unknown/unavailable/observed raw facts, not paid. The launchpad claim/receipt views retain raw evidence and synthetic marker on the relevant rows; they do not infer claimability from raw presence. Existing E2E explicitly asserts terminal claim status synthetic, not paid or qualified. No paid promotion identified in these reviewed paths. This conclusion is limited to the scoped code, not exhaustive independent F5/API/UI read authorization/provenance integration. Genuine F10 finality/delta parity is not available; no synthetic evidence can stand in for it.

The unchanged kit command exited 0: 16 cases — four pass, twelve vector-needed, zero fail/frontier-pending (hard assertions in the composition). Four pass IDs: unknown-source-not-observed, zero-creator-no-credit, invalid-split-no-credit, native-receipt-binding. The following twelve are deferred, **not passing**:

| Deferred ID | Missing contract witness |
| --- | --- |
| fees-and-splits-exact | Exact rational allocations, pending pools, policy and service residual. |
| fractions-carry-and-lots | Compatible/blocked lot identity, exact carry and reopen. |
| holder-history-and-coverage | Complete ordered integral, exclusions and pending pot. |
| claim-threshold-and-charge-bounds | Qualified price/charge, expiry, payer, policy. |
| notice-epochs | Occurrence, versions and approved notice. |
| boost-window-and-role-fence | Restricted funds, shared cap, actor/time/revision. |
| earning-collection-and-effect-identity | Earning vs collection, finality, physical effect and manifest. |
| custody-and-principal-segregation | Complete atomic posting, exclusive reserves and principal. |
| once-only-reservation-and-discharge | Consumed consent, unresolved exposure, actual payment evidence. |
| partial-batch-and-cumulative-costs | Independent outcomes, aggregate costs and holds. |
| mismatch-and-funded-topup | Qualified deltas, correction and exclusive funding. |
| authorization-recovery-and-status | Scoped role/read, generations, atomic recovery, admission. |

The richer direct-package tests do not run these deferred witnesses through the v1 kit shape. Both unchanged P13 harness planning configurations independently report 14 scenarios, 4 passes, 22 checked assertions and 10 not-covered; the F5 claim-settlement and cross-fund-enforcement assertions remain not-covered, as do related F4/F3 recovery, unknown-outcome and consent cases. The P13 scaffold must not be confused with the separate F5 P/P2 profiles or the A22c composition.

## Findings and required follow-up

All five R3 IDs open, owner Astra; [catalog](R3-FINDINGS.json) and non-executed defensive acceptance worksheets. These entries record incomplete contract/evidence qualification; not new executable vulnerability reproductions or a claim of real effects. F13-ASTRA-001 and 007 are confirmed fixed for their original scope.

| ID / severity | Finding / evidence to close |
| --- | --- |
| [R3-G5-001](r3-repros/R3-G5-001.synthetic.repro.md) / medium | Twelve ledger kit vectors remain deferred; supply reviewed richer typed contract and actual independently verified case results without treating missing data as passing. |
| [R3-G5-002](r3-repros/R3-G5-002.synthetic.repro.md) / medium | Incomplete independent conservation/history and edge qualification; require independently checked §5a.2–5a.5 full witnesses including funded zero-holder, split notice, complete prefix state and explicit coverage strata under both profiles. |
| [R3-G5-003](r3-repros/R3-G5-003.synthetic.repro.md) / medium | Incomplete independent role/qualified evidence matrix for all state-changing and observation processing surfaces. Require approved scoped role and evidence interfaces, independent positive/refusal results and retained-state evidence; distinguish historical reconciliation from permission for new effect. |
| [R3-G5-004](r3-repros/R3-G5-004.synthetic.repro.md) / medium | Snapshot-plus-tail, independent latest-head and durable historical authority/recovery qualification incomplete; require Q08 selected-store process-isolation and all-boundary recovery contract, including historical policy/evidence and complete prefix equality. |
| [R3-G5-005](r3-repros/R3-G5-005.synthetic.repro.md) / medium | F10 and scoped read/status qualification absent despite no paid promotion in the reviewed lane. Require full read and labelled provenance matrix, P13 claim/fund-class integration and independently attributed actual finalized F10 parity, with authority and all deltas. |

## Commands and results

Node 22.23.5/npm 10.9.9. All tests offline synthetic; package installation from npm cache/registry only.
- `npm ci` and `npm run build`: exit 0.
- `node --test packages/frontier-ledger/dist/test/*.test.js`: 45 registered, 45 pass, 0 TODO/fail/skip/cancel (including 10 oracle tests, 5 history tests, compliance and payment review).
- Original [001](f13-repros/F13-ASTRA-001.repro.md) and [007](f13-repros/F13-ASTRA-007.repro.md) documented fenced-block extraction commands with `BARK_FRONTIER_PROFILE=test node --input-type=module -`, both exit 0, 1/1 each.
- `BARK_FRONTIER_PROFILE=test node scripts/frontier-ledger-kit.synthetic.mjs`: exit 0, four pass/twelve vector-needed by hard assertions.
- `node scripts/launchpad-harness.mjs` and `node scripts/launchpad-harness.mjs --config packages/harness/config/alternate.synthetic.json`: exit 0 each, 14/4/22/10 as above.
- Full required verification (without fetch): see [S92 handoff](../handoff/wave4-92-review-g5-f5.md). Runner owns post-commit rerun.

## Remaining sign-offs (not granted)

Independent human accounting reviewer must confirm source/lot/custody conservation, role/evidence controls, full state history and durable qualification; F3/G3, F4/G4 evidence admission and atomic coordination, F6/F7/F8/G7 and F9/F10/G8, including external custody/settlement and authority review, still require their own reviewers. F14 counsel must approve eligibility/retention and permissible claim reporting; G5 itself is not deployment approval. Charlie's Q01 (route, asset, authority), Q02 (beneficiary/wallet identity and instruction authority), Q03 (fee sheet, allowed directions, holder exclusions, notice, threshold/cost/funding/cap/correction and settlement policy), Q05 (counsel/eligibility/retention), Q06 (payment/incident roles), Q08 (store, isolation and recovery), Q09 (qualified complete holder/price/evidence sources) remain open. No option selected. F5-O1 assessment against supplied vision still needs approved detailed menu/policies, and research BR-2026-12-01-016 is unavailable. No funded devnet qualification or transaction evidence is available; no signing/sending authorized; localnet/synthetic results never qualify real delivery. G5 remains open.

## 2026-12-06 — S100 closure verdict (A28)

Reviewed A28 `97ed2ee` against its parent and current HEAD `59a7f8d`. **G5 remains open; no R3 item was submitted for closure.** R3-G5-001 needs the richer contract and twelve deferred witnesses; R3-G5-002 has funded zero-holder fixture coverage but lacks independent full-history per-source conservation/authority/notice/width evidence under both policies; R3-G5-003 (Q06) needs approved roles and qualified historical recognition; R3-G5-004 (Q08) needs a selected trusted checkpoint, latest head, tail, history and fresh-process recovery contract; R3-G5-005 needs independently attributed F10 delivery, scoped reads and P13 integration. All five stay open.

A28 focused `packages/frontier-ledger/dist/test/{history,compliance,payment-review,contract}.synthetic.test.js` tests passed as part of 50/50. This evidence is synthetic/test only, not a failing-first qualification test for unavailable native/durable inputs. See [S100 handoff](../handoff/wave4-100-review-closure-r3-fixes.md) for decision fences and removal evidence.

Decision fence evidence: `payout reservation, replay, batch, expense and handoff each recheck the matrix` and `current effective principals separate assessment, preparation and review across aliases` pass (Q06). Payment approval and effect remain decision-denied; localnet/devnet imports/calls of the payment-review and ledger simulation/history entry points each refuse `OwnerDecisionPending`. Q08 bounded tests `snapshot import verifies lane, checkpoint, accounting and independent head`, `rollback after an expiry read preserves the reservation through restart` and `1,000 seeded schedules fence writes and reads across recovery` pass. Durable historical authority and latest-head recovery across fresh processes are still not provided by the in-memory fixture. No decision was exercised as approved.
