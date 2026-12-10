# Wave 4 — 139: Independent F5 claims ledger oracle

Date: 2026-12-07 (Stockholm). Entry `5bf3b25`, lane A
`frontier/round4-sol-2026-12`. Introducing change: `self`
(pending runner commit). N8 authorizes test-only independent oracles.
Q03 preserves creator/beneficiary rights, including below any payout
minimum; Bark may keep disclosed residual only within its approved
allocation. No approved fee sheet, custody, payments, or release.

Disposition: pass-with-limitations — independent exact F5 period and history reference, 2,000 seeded histories and report-only comparison; workspace admission, aggregate entry integration and complete G5 qualification remain held.

## Steps and tests

1. **Exact accrual, direction split, holder allocation.**
   `docs/oracles/staged/src/f5-ledger.ts` implements §4.4–4.6 from
   the design before inspecting implementation source. Creator share
   alone enters exact reduced bigint fractions; valid direction
   millionths sum to a whole. Invalid, ambiguous and missing versions
   retain the whole affected source pending, with no default direction.
   Eligible balances integrate across half-open intervals, including
   same-time ordering, and exact shares go to beneficiaries or pending
   pools. No residual is taken from beneficiary rights. Verified-empty
   and unknown weights retain the holder-purpose amount. The synthetic
   effective-time split fixture follows §2 option B as requested,
   not a production notice activation. In `f5-vectors.synthetic.ts` and
   `test/f5-vectors.test.ts`, named `F5 independent period vector`
   cases cover 7 and 30 creator portions, thirds, 7/5 with weights 2/5,
   unequal integrals, same-owner accounts, split version at occurrence,
   invalid vectors and u64 odd allocation. These fixed expectations
   were authored from the design without loading the implementation.
   Failing-first compile: TS2307 for absent oracle/vector modules.
2. **Full-history replay.** `src/f5-history.synthetic.ts` and
   `test/f5-history.test.ts`: three literal histories (17 prefixes),
   `F5 full history exact prefix` cases for three thirds and discharge,
   sale with empty-holder period, overlap and effect reuse. The replay
   reference tests economic period-close events with supplied complete
   earning manifests and positive, synthetic already-finalized claim
   discharges. It conserves accrued = claimed + outstanding rights +
   pending pools, at every prefix, including denial and exact replay.
   One compatible claim group per beneficiary is in scope. The
   independent lattice witness in `test/f5-properties.test.ts` (tests
   `F5 every-prefix exact accrual minus claimed across 400 histories seed ...`) runs
   400 histories each for seeds 20261207, 1, 42, 314159, 2147483647:
   2,000 histories and 53,652 event prefixes; 22,055 closes, 6,375
   claims, 13,680 denials, 11,542 replays. Each prefix compares per-owner
   rights minus discharge, pending pools, aggregate conservation and
   reduced canonical fractions; cold replay reproduces each history.
   Includes 2,000 sale/carry and whole-from-carry cases each, 2,405
   empty periods, 2,000 known-zero and 2,395 unknown-holder periods,
   4,667 mid-split and 9,910 mid-holding changes, and 1,251 earnings
   beyond 2^53. All five seed tests passed. An isolated pre-change
   source copy failed TS2307 for the missing reference; an isolated
   mutation directing a holder award to creator failed seed 20261207
   at history 0 despite preserving aggregate conservation. No tested
   claim threshold deletes rights; real threshold eligibility and
   evidence verification are not implemented by this principal model.
3. **Edges.** Same vector suite: `starting-boundary-event`,
   `ending-boundary-event`, `next-period-boundary-event`,
   `same-timestamp-zero-duration`, `single-holder-noninteger`,
   `empty-earnings-with-holders`, `known-zero-holder-period`,
   `unknown-history-holds-observed-subset`, and
   `unknown-opening-not-zero-holders`; an additional empty-period
   regression was the failing-first compilation witness in step 1.
   24 period vectors + 1 empty-period test, all passing.
4. **Report-only differential.** After authoring the reference and
   fixed expectations, inspected only this branch's implementation and
   added `scripts/oracle-diff-f5.mjs`, `oracle-diff-f5-period.mjs`
   and `oracle-diff-f5-history.mjs` using the existing report engine
   and actual test-only frontier-ledger session/history APIs. Output
   `docs/oracles/f5-diffs.synthetic.json`:

   | Cohort | Agree | Disagree |
   | --- | ---: | ---: |
   | Period allocation and weight projection | 21 | 3 |
   | Full history prefix economic projection | 2 | 1 |
   | Total | 23 | 4 |

   Missing opening lacks a holder close port (actual pending retain);
   the session refuses a mid-period effective split and a missing
   initial version. Unknown coverage separately exercises an actual
   denied close, while known-empty successfully closes and retains
   pending. The transfer-only manifest uses normalized eligible owner
   rows, with synthetic constant-supply transfers and one account per
   owner; this is not a raw token-account history/evidence comparison.
   End-boundary earning is sent to the actual session; end-boundary
   holder change must be partitioned by the caller. Notice validity
   presupposed in the fixture is not qualified by this comparison.
   Original source lots are counted once; holder descendant lots
   redistribute them, not earn a second time. The fixed history port
   runs actual synthetic accrual/collection/close and claim fixtures
   (reserve, handoff, matched-delivery evidence); at each prefix the
   existing history export is restored and compared. In the third
   history the implementation quarantines a late conflicting accrual,
   then refuses a subsequent otherwise disjoint period; the oracle
   denies conflicting events but does not model quarantine. This
   difference is recorded, not grounds to weaken the production fence.
   The port is constant-policy and integer-funded; no new source
   manifest, real authorization, or payment is implied by this adapter.
   `test/f5-diff.test.ts`: report freshness and complete ID/prefix
   inventory initially failed with missing adapter; both it and
   non-test-profile refusal now pass. Guard runs before loading the
   fixture modules. No reference expectations were adjusted to SUT.
5. **Documentation.** `docs/oracles/README.md` provenance row
   includes function names, sections, vectors, properties, seeds,
   report totals/limitations and reproducible commands. Static prose
   cannot itself have a failing-first executable assertion.

## Limitations and removal evidence

blocked: outside lane A — as S135–S138, admission of the staged private project under `packages/oracles` requires the gate-mandated workspace graph update in forbidden `docs/architecture.md`. The staged module is compiled and included in npm test; remove limitation with explicit scope for graph regeneration and package admission, then green graph and workspace inventory checks.

blocked: outside lane A — the existing aggregate `scripts/oracle-diff.mjs` and `scripts/oracle-diff.synthetic.test.mjs` were rejected in S136 and remain unchanged. The new offline deterministic extension invokes the original report engine and is tested by the existing staged glob. Remove with an explicit existing-script grant and aggregate-entry registration.

blocked: R3-G5-002 complete independent qualification — the principal-only synthetic history is not the complete per-source/lot, reservation, custody, authority, threshold and notice, P/P2 and durable recovery qualification at §5a. Remaining independent full-state/history strata, Astra triage of retained differences, qualified evidence, and a named external review are required. No R3 finding closed; G5 remains pending external reviewer.

## Registers and gates to register after rebase

New test modules are included via the existing staged test glob; no
new dependency or runtime export and no altered existing tests.
Register the F5 report extension alongside the aggregate oracle runner
once the existing-script grant is available. The privacy inventory
classifies its new script footprints as synthetic nonstore; no live
data, key material, network requests or transaction operations. All
F5 fixture and report files are synthetic, and non-test profiles remain
fail-closed.

## Verification

Baseline: S138, runtime leaf counts (not code declarations).

| Suite | Before registered / pass / TODO / fail | After registered / pass / TODO / fail |
| --- | --- | --- |
| Workspace runtime | 4527 / 4386 / 141 / 0 | 4562 / 4421 / 141 / 0 |
| System (included in workspace) | 82 / 82 / 0 / 0 | 82 / 82 / 0 / 0 |
| Offline E2E steps | 19/19 | 19/19 |
| Aggregate gates | 73/73 | 73/73 |

Runner command (fetch intentionally omitted):

```sh
npm ci && npm run build && npm run typecheck && npm test && npm run test:system && node scripts/e2e.mjs && npm run check
```

Focused F5: 35 new test registrations (25 period, 3 fixed history, 5
seed properties and 2 report/fence). Report-only F5 check exited 0
(23 agree, 4 disagree).

**Final exact command: exit 0.** Node v22.23.5; workspace 4,562
registered, 4,421 pass, 141 TODO, 0 fail. System 82/82 and E2E 19/19.
All 73 aggregate checks passed, including repeated unit/system tests,
scope, protected regions, privacy data map, secret scan and registers.
A separate early scan flagged ordinary README prose; clarified the
sentence before aggregate verification, without changing the scanner
or its allowlist. The runner owns the post-commit verification.
