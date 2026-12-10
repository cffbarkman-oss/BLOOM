# Wave 4 — 138: Independent F4 reconciliation oracle

Date: 2026-12-07 (Stockholm). Entry `921f8fe`, lane A
`frontier/round4-sol-2026-12`. Introducing change: `self`
(pending runner commit). Owner decision N8 allows independent test-only
references by a different model. No fee, custody, signing, funded,
procurement, public release or production approval is inferred.

Disposition: pass-with-limitations — independent synthetic F4 reference, bounded state exploration and report-only differential extension; workspace admission, aggregate report integration and full G4 qualification remain held.

## Steps and tests

1. Independent scalar obligations (§4.3 and §5a.2): `docs/oracles/staged/src/f4-scalar.ts`, `f4-scalar.synthetic.ts`, and `test/f4-scalar.test.ts`. 27 fixed synthetic vectors plus the V11 canonical integer wire boundary (28 tests). V01–V10 scalar evidence variants, exact signed deltas including adjacent large integers and ±u64 boundaries, unresolved vs unavailable, wrong-effect vs unbound or unqualified, confirmed progress, missing/duplicate/omitted obligations, and N02 mismatch plus missing residual. This is a normalized obligation-sheet comparison, not a native verifier, conservation proof or an authoritative settlement result. The test initially failed to compile (TS2307 absent modules); all 28 later passed. No floating-point monetary conversion.
   Independent journal and lifecycle reference:
   - `f4-reconcile.ts` and `f4-traces.synthetic.ts` implement the §4.2–4.4
     abstract authority/effect journal: 25 hand-authored traces over 167
     prefixes; `f4-reconcile.test.ts` has 25 `F4 independent journal witness f4.trace.…` cases plus the projection inventory check and the
     independent first empty-journal check (failed TS2307 when the module
     was absent). Unknown, confirmed, timeout, expiry and partial evidence
     retain unresolved authority; positive negative-closure proofs are
     distinct; complete failure posts actual fees, not zero; known breach
     posts actuals but still freezes; prior immutable plans, consumed
     consent/message/milestone, caps, residual-only continuation and
     duplicate witnesses are checked. Original posting remains unchanged
     under later contradiction. A separately derived §5a.4 check found
     that qualified finalized execution followed by negative closure must
     freeze as in the reverse arrival order. Two additional independent
     literal regression traces pin the correction (retain unresolved hold
     before posting; preserve historical posting after closure), not a
     change to align with the implementation.
   - `f4-lifecycle.ts`, `f4-lifecycle.synthetic.ts` and
     `f4-lifecycle.test.ts` contain 10 tests. Failing-first draft-to-hold
     membership test (TS2307). Independent V1 truth sheet: 312 graph/path
     cells (82 members, 230 nonmembers), 60 path-feasible abstract guard
     cases and 252 denied, 2,107 single proof-group mutations;
     234 ordinary admission cells (11 candidate, 223 deny), 21,294
     individual admission denial variants, 234 retry cells (3 candidates),
     234 residual cells and exact-amount variants; exhaustive 4,096 and 256
     graduation/direct abstract group combinations (one positive each).
     Nested holds keep the first operational anchor; terminal stages have
     no outgoing edges. Observations grant no effect or principal release.
     The 224 V2 restoration stimuli deny in the V1 reference. These
     predicates are synthetic verifier abstractions, not proofs by labels.
2. **Exhaustive exploration**: `f4-exploration.test.ts` runs six tests
   named `F4 exhaustive reachable journal: …`. Three named operation/attempt
   slots, up to four observation deliveries per slot (including duplicates
   and denials), fixed finite proof/command alphabets, exact small bigint
   amounts, shared/independent custody keys, original cap/retry limit,
   restart/revocation/integrity controls. DFS canonicalizes only independent
   audit order and removes dominated observation budgets; retains all facts,
   causal comparability, identity, eligibility, posting, hold, freeze,
   revocation and integrity. Every visited state and every examined outgoing
   edge is checked, including stutters; all frontiers empty.

   | Cohort | States | Transitions | Denials |
   | --- | ---: | ---: | ---: |
   | one operation, terminal and progress evidence variants | 2141 | 13713 | 1988 |
   | one operation, incomplete and conflicting evidence identities | 882 | 5758 | 807 |
   | one operation with journal invalidation and revocation interleavings | 276 | 2324 | 1025 |
   | three operations, two aliased custody scopes and one independent scope | 4715 | 75440 | 17482 |
   | three bounded attempts, original retry cap and consumed milestone | 4363 | 69808 | 16334 |
   | three independent scopes permit concurrent eligible work | 1331 | 17303 | 3267 |
   | Total | 13708 | 184346 | 40903 |

   All seven resolution classes reached. Mixed/shared and retry cohorts
   reach four deliveries on each of three slots; independent scopes reach
   three concurrent reservations. No second unresolved conflicting effect,
   no duplicate grant/posting, no scope release on mismatch, no retroactive
   use of a hint as proof, no mutation of prior plan or fact, no authority
   from restart of corrupt state. Unrelated eligible scopes can proceed.
   No pre-existing oracle module existed to exercise the exhaustive tests
   before this change (failing-first compilation above). No random seed.
   The finite-domain model cannot qualify deployed storage or chain behavior.
3. **Differential extension**: after the independent reference and
   expected vectors were written, loaded the current branch's test-profile
   implementation via `scripts/oracle-diff-f4.mjs` and adapters
   `oracle-diff-f4-scalar.mjs`, `oracle-diff-f4-trace.mjs` and
   `oracle-diff-f4-lifecycle.mjs`. The existing S135 report machinery
   retains exact bigint tags, isolates inputs and compares canonical
   outputs. The new report at `docs/oracles/f4-diffs.synthetic.json`
   includes all 167 trace prefixes, their raw implementation labels,
   store events and explicit unrepresented facets. The class projection
   compares the decision and per-attempt classification at every
   prefix, not just the last. `F4 differential extension report is current and retains each independent vector`
   in `test/f4-diff.test.ts` failed before the script existed, then passed
   while checking all IDs and prefix-array lengths.

   | Cohort | Agree | Disagree |
   | --- | ---: | ---: |
   | Scalar normalized verdict/difference | 15 | 12 |
   | Full journal traces | 0 | 25 |
   | Supplemental trace classifications | 9 | 16 |
   | V1 membership | 312 | 0 |
   | Ordinary candidate grid | 232 | 2 |
   | Total | 568 | 55 |

   Scalar rows compare the exposed scalar verdict and exact delta
   (reason codes are not exposed; wrong effect uses the denomination
   variant). Unavailable vs unknown, lack of scope/finality, explicit
   invalid input refusal vs unresolved, and missing aggregate manifest
   comparison account for the 12 disagreements. V1 membership uses the
   actual lifecycle graph; the separate 234-cell candidate comparison
   invokes frontier-reconcile's ordinary admission function. Its two
   disagreements are migration-entry and migration-continuation.
   Full-state trace rows drive the actual Journal operations using the
   existing instrumented synthetic store fixture, not an independent
   SUT substitute. The fixture lacks exact held units, original cap,
   attempt count and generic consumed milestone state. For the narrower
   synthetic paired-transfer manifest, full gross is pinned to the hold
   and the failure fee is the N04 example (3); variable approved gross
   is not fully comparable. Missing negative-history, progress-event,
   partial/residual leaf evidence, static-catalog identity and authority
   ports are explicit limitations. All 25 full rows and the 16 differing
   supplemental classification rows are retained for Astra review.
   Neither narrower agreements nor unsupported facets constitute
   qualification. No reference expectation was tuned to the SUT.
4. V2/native rows: **out of scope (native evidence)**. No synthetic proof bit, lifecycle candidate or abstract outcome is evidence about an actual program, controller, wallet, provider or store. No failing-first runtime test is appropriate for excluding evidence that does not exist.
5. Provenance: `docs/oracles/README.md` records design sections, vectors, properties, absence of random seeds and differential results; static prose cannot itself have a failing-first runtime assertion.

## Limitations and removal evidence

blocked: outside lane A — npm workspace admission to `packages/oracles` remains blocked as S135–S137. Registering the private package requires regeneration of the mandatory architecture graph in forbidden `docs/architecture.md`. The staged test project is already included in root build/typecheck/test. Removal requires scope authorization for that graph and admission of the staged package, then green workspace inventory/graph checks. No bypass.

blocked: needs scope grant for existing `scripts/oracle-diff.mjs` and `scripts/oracle-diff.synthetic.test.mjs` — these existing files were rejected by the S136 runner and remain unchanged. The separate extension uses the original exported report machinery and runs in the existing staged test glob. Removal requires explicit grant for the aggregate entry and coverage test.

blocked: R3-G4-002 full independent qualification — the local finite state abstraction and trace comparison do not establish the full scheduled async model, complete evidence envelopes, all §5a.5 strata and full-state comparisons, native V2 proofs or durable-store/executor behavior. Removal requires Astra triage, all remaining independent qualification suites and appropriate reviewed evidence under the documented independent proof contracts, with a named external reviewer. No R3 finding closed and no gate passes; G4 remains pending external reviewer.

## Registers and gates to register after rebase

The new offline deterministic report freshness/coverage test is in the existing staged test glob. The privacy data map classifies the new script footprints as nonstore: the report and test fixture contain only synthetic results. Register its report-only extension alongside the aggregate runner once the existing-script scope grant is available. No change to `scripts/check-all.mjs`, runtime behavior, existing tests, test expectations, dependency set, keys, owner decisions or non-test profile fences. All fixtures and results are synthetic.

## Verification

Baseline: S137. Runtime leaf counts, not source declarations.

| Suite | Before registered / pass / TODO / fail | After registered / pass / TODO / fail |
| --- | --- | --- |
| Workspace runtime | 4455 / 4314 / 141 / 0 | 4527 / 4386 / 141 / 0 |
| System (included in workspace) | 82 / 82 / 0 / 0 | 82 / 82 / 0 / 0 |
| Offline E2E steps | 19/19 | 19/19 |
| Aggregate gates | 73/73 | 73/73 |

Runner command (fetch intentionally omitted):

```sh
npm ci && npm run build && npm run typecheck && npm test && npm run test:system && node scripts/e2e.mjs && npm run check
```


The first exact command passed install, build, typecheck, workspace,
system and offline E2E. The aggregate scan flagged ordinary prose in
the README. Reworded it; the gate and scanner configuration remain
unchanged. The complete command was then rerun.

**Final exact command: exit 0.** Node v22.23.5; workspace 4,527
registered, 4,386 pass, 141 TODO, 0 fail. System: 82/82; E2E: 19/19.
All 73 aggregate checks succeeded, including both repeated test suites,
scope, workspace graph, protected regions, privacy inventory, secret scan
and generated registers. The runner owns post-commit verification.

Focused F4: 72/72 (28 scalar, 27 journal, 10 lifecycle, 6
exhaustive exploration, 1 report freshness). All 3 comparison
commands with `--check` exited 0: original 9/0; F3 67/68;
F4 568/55 (agree/disagree).
