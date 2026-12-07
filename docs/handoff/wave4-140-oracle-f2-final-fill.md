# Wave 4 — 140: Independent F2 final-fill oracle

Date: 2026-12-07 (Stockholm). Entry `ea4e5a4`, lane A
`frontier/round4-sol-2026-12`. Introducing change: `self`
(pending runner commit). N8 permits independent test-only oracles.
No fee sheet, venue, funds, custody, production or release approval.

Disposition: pass-with-limitations — independent final-fill equations, finite cap and dust cohorts and report-only comparison; package/aggregate admission, unresolved native arithmetic, fee-bearing parity coverage and qualification remain held.

## Steps and tests

1. **Predictions from design text.** Before inspecting frontier
   implementation source, authored
   `docs/oracles/staged/src/f2-final-fill.ts` (explicit synthetic
   R/I reserve calibration, exact-out, bounded exact-in and partial
   finishing, gross/fee/principal, reduced exact principal cost, stage
   and capped floor; §4 and §5a A–D) and `f2-dbc.ts` (separate
   documented Q64.64 DBC equation reference, §3 and §5a F/G, F6 §5a.2 F).
   Fee-free and nonzero explicit rates are inputs. Both planning path
   labels are conditional synthetic F1 maths, not native LaunchLab
   predictions. DBC input or output fee uses the specified static
   numerator, disjoint fee split and segment-local rounding; unknown
   fee/extension/referral and conflicting threshold do not quote.
   Failing-first staged compile TS2307 for missing reference modules.
   `test/f2-final-fill.test.ts`: `F2 section 5a A last-unit and
   nonzero principal ceiling`, `F2 section 5a B excess raw output
   remains visible at cap`, `F2 section 5a D u64-scale finish and
   missing fee differ from known zero`. `test/f2-dbc.test.ts`:
   documented caps/exact-out, per-segment floors, output fee/split,
   known-zero vs unknown, threshold, width, extension, fee plateau,
   coarse exact-out ambiguity and u64 witness (eight tests).
2. **Cohorts.** `f2-final-fill.synthetic.ts` provides 356 distinct
   synthetic rows: 89 for each path/policy (12 scales times seven
   neighbor/mode cases plus five fixed cases). Per path/policy:
   37 nonzero exact-out principal ceiling witnesses, 25 exact-cap
   terminal quotes, 24 one-remaining-unit finishes, 2 dust quotes,
   25 positive unused caps, 26 successful fee-bearing quotes, 12
   refusals and 24 outside-intent diagnostics. Finite enumeration
   (no RNG seed); a separate bounded search constructs coherent
   backing and minimal gross neighbors. The test `F2 synthetic
   boundary inventory and independent discrete witnesses for both
   paths and policies` checks distinct IDs/inputs, counts, exact
   cross-products and discrete predecessor inequalities, fee
   conservation, cap, output floor, remaining inventory and dust.
   `f2-dbc-vectors.synthetic.ts` provides another 200 explicitly
   synthetic cases: 20 geometries times two explicit fee rates times
   five partitions, including 120 terminal nonzero-ceiling
   candidates. `DBC finite boundary cohort: minimal cap, nonzero
   ceil, final unit and dust` checks independent hand-derived
   expected principal/output and cap search.
3. **Diff.** After the reference code/tests were written, inspected
   the checked-out F2 parity implementation and added new
   `scripts/oracle-diff-f2.mjs` and `oracle-diff-f2-dbc.mjs` using the
   original `buildReport` and `updateReport`. The zero-fee cohort calls
   F2 `compareTrade` for both reserve policies using the supplied
   planning state. Its adapter comparison is explicitly not evaluated
   in this projection, not a fabricated observation. Nonzero
   planning fees are compared separately with the actual F1 test
   engine because the F2 runner hardcodes zero fees. The DBC equation
   cohort calls the actual F2 single-segment test adapter on
   stipulated integer virtual reserves, comparing consumed debit,
   receipt, unused cap, actual principal and output deltas and post
   sqrt and inventory/raised. No synthetic row is admitted to recorded
   evidence. The generic limit code is normalized only as refusal
   with unchanged synthetic quantities; precise oracle refusal
   reasons remain tested separately. The report has 176 zero-fee
   planning agreements, 180 fee-bearing planning agreements, 60
   DBC adapter agreements, 40 actual DBC adapter disagreements and
   100 unavailable DBC fee-bearing comparisons retained as
   disagreements. Total 416 agree, 140 disagree. All rows preserved
   in `docs/oracles/f2-diffs.synthetic.json`; exact-cap and
   partial-excess rows disagree on sqrt bound after rounded quote
   consumption, e.g. `f2.dbc.synthetic.0.0.exact-cap` where
   expected 3Q/2 vs actual Q+floor(2Q/3) at L=3Q, Q=2^64
   and cap2. Refer all 40 rows to Astra; no implementation or oracle
   correction to make results agree. `test/f2-diff.test.ts`:
   report freshness, complete ID inventory, explicit outcomes and
   non-test profile fence; both failed before the new script.
4. **Ambiguities/limitations.** Below, no native formula is guessed.
5. **Documentation.** `docs/oracles/README.md` lists design sections,
   functions, finite strata (no seed), tests, commands, report
   summary and limitations. Static prose cannot itself have a
   failing-first executable assertion.

## Limitations and removal evidence

blocked: outside lane A — as S135–S139, actual package admission under `packages/oracles` requires the gate-mandated workspace graph change in forbidden `docs/architecture.md`. The staged private project compiles and runs in npm test. Remove with explicit scope to regenerate the graph and admit the workspace, then green workspace/graph checks.

blocked: outside lane A — the existing aggregate `scripts/oracle-diff.mjs` and its test remain out of scope. The new extension shares the original report engine and is tested by the staged glob. Remove with an exact existing-script scope grant and aggregate entry registration.

blocked: doc ambiguity — LaunchLab effective-reserve mapping, native rounding and fee ordering/inversion, threshold and actual modes/clipping, deduction semantics and extensions (curve O11, F6-16); require reviewed independent public-fact specification and matching pinned execution evidence. Only conditional synthetic planning results are available, not a competing native integer rule.

blocked: doc ambiguity — DBC exact-out sqrt-grid jumps that make gross output differ from request, dynamic/point/amount-dependent fee and transfer-extension branches need a complete versioned binding with independent exact integer and fee-stage execution evidence. The oracle refuses unsupported or ambiguous domains and does not choose a clipping rule.

blocked: F2 fee-bearing adapter parity — existing F2 projections/adapter are zero trade fee only; the separate independent DBC fee-bearing equations cannot compare against it (100 explicitly unavailable rows). Require a test-only implementation port respecting documented fee side, inverse, segment/threshold and bound fee eligibility; no fee policy permission inferred.

blocked: R3-G7a-003 complete boundary qualification — nonzero ceiling, cap, dust, last-unit and path/policy coverage added, but the 40 DBC sqrt-bound discrepancies require Astra triage, remaining deduction and reverse trade strata, qualified recorded execution corpus and named external review. Devnet transaction evidence needing SOL is unavailable, no signing or sending. R3-G7a-003 remains open; G7 stays pending external reviewer. No finding or gate closed.

## Registers and gates to register after rebase

The staged module glob already runs all new offline tests in npm test.
Register F2 report extension alongside aggregate runner when grant
is available. Privacy data-map candidate digests generated and both
new scripts classified synthetic nonstore; no live data, network,
funds, keys, or transaction operations. No test deleted, skipped,
weakened or changed in the existing suite. No new dependencies,
runtime exports, effectful inputs or gate promotions.

## Verification

Baseline S139 runtime leaf counts.

| Suite | Before registered / pass / TODO / fail | After registered / pass / TODO / fail |
| --- | --- | --- |
| Workspace runtime | 4562 / 4421 / 141 / 0 | 4576 / 4435 / 141 / 0 |
| System (included in workspace) | 82 / 82 / 0 / 0 | 82 / 82 / 0 / 0 |
| Offline E2E steps | 19/19 | 19/19 |
| Aggregate gates | 73/73 | 73/73 |

Focused F2: 14 new tests pass. Report-only diff 556 rows, 416 agree
and 140 disagree (100 explicitly unavailable).

Runner command (fetch intentionally omitted):

```sh
npm ci && npm run build && npm run typecheck && npm test && npm run test:system && node scripts/e2e.mjs && npm run check
```

**Final exact command: exit 0.** Workspace 4,576 registered, 4,435
pass, 141 TODO, zero failed. System 82/82, offline E2E 19/19.
All 73 aggregate gates passed, including the repeated unit/system runs,
protected regions, commit scope, privacy data map, secret scan and
registers. The explicit F2 report check also exited 0. The runner
owns post-commit verification.
