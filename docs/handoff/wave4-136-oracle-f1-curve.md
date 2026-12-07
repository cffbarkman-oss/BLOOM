# Wave 4 — 136: Independent F1 curve oracle

Date: 2026-12-07 (Stockholm). Entry `96e6989`, lane A
`frontier/round4-sol-2026-12`. Introducing change: `self`
(pending runner commit). N8 and Q01 authorize a test-only independent R
reference with venue-exact atomic-unit qualification. No provider approval,
runtime money path, transaction, key, signing or chain operation.

Disposition: pass-with-limitations — the independent F1 reference, 1,000-state floor and ceil properties, 44 fixed vectors are implemented and tested; npm workspace admission and F1 differential integration are blocked by path restrictions.

## Steps and tests

1. **Reference and disclosure.** `docs/oracles/staged/src/f1.ts` derives
   exact R opening reserves, structural state validation, both directions
   and modes, minimal graduation budget, explicit aggregate synthetic fee
   rounding and per-component allocation from the design §§4–5a. Updates
   are exact rational reserve changes with integer sale and backing
   deltas. Exact-in output floors (and caps only at finishing inventory);
   exact-out payment ceils and is independently checked for minimality.
   A zero receipt is a non-executable hypothetical quote. No provider
   state/width qualification or approval is inferred. The separate
   `discloseIntegerInitialization` compares a supplied representable
   opening pair with R in exact signed fractions, including one-shot
   principal, terminal price and cross-product residual, and inventory
   shortfall at target. `f1-domain.test.ts` test
   `F1 §4 rejects infeasible calibration and unsupported inputs` failed
   compilation before the new module existed (TS2307), then passed.
   Independent vector tests in step 3 pin both disclosure cases.
2. **Independent floor optimality and minimum payment.**
   `docs/oracles/staged/test/f1-properties.test.ts`:
   `F1 R exhaustive small-state floor optimality and ceil minimality seed …`
   (five cases) and `F1 R refuses invalid configuration, inconsistent reserve
   and nonpositive requests`. A separate common-denominator integer
   search enumerates every candidate output and establishes the largest
   amount satisfying the product inequality (before inventory cap);
   enumerates candidate debits for the inverse; verifies exact witnesses,
   fee split, supply partition, actual backing, reserve product,
   directional price and no-profit round trips. The generator independently
   constructs algebraically valid small states, including fractional
   reserves, extra gross inventory and team allocation, without relying
   on the oracle's own output. It does not certify reachability of every
   algebraic prestate. Seeds 20261203, 1, 42, 314159, 2147483647; 200
   states each, xorshift128plus. Every seed has nonempty required coverage
   partitions and all five fee tuples. Aggregate observations:

   | Observation | Cases |
   | --- | ---: |
   | States | 1,000 |
   | Buy exact-in floor checks (positive receipt) | 3,234 (2,210) |
   | Sell exact-in floor checks (positive receipt) | 2,028 (1,230) |
   | Buy exact-out minimum debit | 890 |
   | Sell exact-out minimum debit | 666 |
   | Positive non-cap buys | 1,320 |
   | Caps (raw cap excess) | 890 (44) |
   | Positive-budget predecessor comparisons | 887 |
   | Positive-receipt round trips | 1,947 |

   Counts and the seed/state index of any failure are printed by the
   suite. The small-state search is finite and exhaustive for each
   generated request; it is not the §5a proposed full high-run review.
3. **Fixed vectors.** `docs/oracles/staged/src/f1-vectors.synthetic.ts`,
   `docs/oracles/staged/test/f1-vectors.test.ts`: 44 named
   `F1 hand-derived synthetic vector f1.…` tests and
   `F1 fixed synthetic vector inputs and independent expectations have identical coverage`.
   All results, including fees, exact witnesses, states and refusals,
   are pinned to independently computed literal fractions and integers.
   Preferred 1bn supply / 200m net pool / 25k quote in synthetic 6×6
   units: opening `3200000000000000/3` and `25000000000/3`; small
   buys/sells, exact-out one unit, one-shot completion, final split
   completion (+1 actual quote unit), graduated budget zero and buy
   refusal. One-shot R finishes at exactly 25,000,000,000 backing and
   price 1/8000. A02 integer disclosure: +3 actual quote, parity residual
   29,334, 16,001 unsold at unchanged target. Additional toy fee and
   dust, coarse rounding, minimum one-unit and u64-neighbor vectors.
   The wide arithmetic is not a native field encoding test.
   The source and tests of steps 2–3 were developed concurrently, so a
   preexisting callable reference was absent for failing-first runs.
   Negative controls on the new compiled oracle instead prove the
   tests' sensitivity: reduce positive buy floor by one (all five
   seeded properties and 16 fixed-vector tests fail: 21/51);
   increase exact-out buy payment by one (all five seeded properties
   and four fixed-vector tests fail: 9/51). Restore the compiled
   artifact. The retained independent tests pass without the rejected
   differential extension.
4. **Differential (blocked integration).** The guard rejected edits to
   the existing S135 differential runner and its synthetic test. Both
   files were restored byte-for-byte to HEAD. The report was regenerated
   by the restored runner and contains only the nine S135 arithmetic
   results (**9 agree, 0 disagree**). No F1 differential verdict is
   retained. The independent reference was complete and passed its
   property tests before frontier source inspection; the separate vector
   author never inspected frontier code. Neither the F1 oracle nor its
   tests depends on the reverted edits. No expected value was tuned
   against the engine.
5. **Provenance.** `docs/oracles/README.md` records F1 functions,
   sections, fixed cohorts, properties and seeds. A static
   authorship/provenance row has no failing-first runtime behavior;
   the independent vector tests cover the numerical claims.

No existing tests or expectations changed. No new dependency,
runtime consumer, or gate promotion.

## Limitations and review

blocked: outside lane A — installing the intended `packages/oracles`
workspace remains blocked exactly as in S135. The existing packaging
tests require a manifest and the architecture graph gate includes all
workspaces; the generated `docs/architecture.md` path is forbidden.
The staged zero-dependency project is built and tested by the existing
root commands. Removal evidence: runner permission for the architecture
graph regeneration, move the staged project into the workspace, add
workspace entry/reference and regenerate the graph and registers with
green checks. No test or gate is bypassed.

blocked: needs a Sol prompt to change scripts/oracle-diff.mjs

Removal evidence: a runner-authorized scope grant to extend the existing
runner with the F1 comparison adapter, regenerate R4-ORACLE-DIFFS.json,
and verify deterministic report freshness.

blocked: needs a Sol prompt to change scripts/oracle-diff.synthetic.test.mjs

Removal evidence: a runner-authorized scope grant to add the F1 coverage
regression (one report row per fixed vector, all labelled synthetic) to
the existing differential test, and pass the offline suite.

R3-G2-002 remains open. The independent small-state proofs and fixed
vector expectations address independent-floor and reference coverage in
S136, but F1 differential integration, the wider design §5a high-run
mixed-history and mutation matrix, native unit encoding/venue parity, and
the independent external
review remain outstanding. Neither a green report nor this handoff
passes G2. Critical gates remain pending external reviewer.

## Registers and gates to register after rebase

Handoff, frontier status, audit status, index/counts, TODO registry,
review attack surface and verification index generators were rerun.
The privacy map retains the original nonstore fingerprint of the
restored S135 differential script. F1 tests are included via the existing
staged project test glob. `node scripts/oracle-diff.mjs --check` remains
deterministic and offline for the unchanged nine-vector arithmetic report.
No change to the aggregate gate. After rebase, register the oracle
independence and report checks as appropriate; F1 report coverage requires
the script scope grants above. No new data subjects, network, environment
variable, licence or secret allowlist change.

## Verification

Baseline from S135 (entry `96e6989`); runtime leaf counts:

| Suite | Before registered / pass / TODO / fail | After registered / pass / TODO / fail |
| --- | --- | --- |
| Workspace runtime | 4277 / 4136 / 141 / 0 | 4329 / 4188 / 141 / 0 |
| System (included in workspace) | 82 / 82 / 0 / 0 | 82 / 82 / 0 / 0 |
| Offline E2E steps | 19/19 | 19/19 |
| Aggregate gates | 73/73 | 73/73 |

Runner command (fetch intentionally omitted):

```sh
npm ci && npm run build && npm run typecheck && npm test && npm run test:system && node scripts/e2e.mjs && npm run check
```

Focus: Node v22.23.5, 65/65 combined staged and unchanged differential
tests. The restored scripts, arithmetic report and privacy map have no
diff against HEAD. The offline report freshness check
`node scripts/oracle-diff.mjs --check` exited 0 (9 agree, 0 disagree).

Final exact full guard-fix command: **exit 0**. Install, build and
typecheck passed; 4,329 workspace cases (4,188 pass, 141 TODO, zero
failures), 82 system cases, 19 E2E steps and all 73 aggregate checks
passed. The aggregate runner repeated the workspace and system tests.
The commit-scope and protected-region checks passed; no gate was weakened.
These check results do not authorize any critical gate. Runner owns
the post-commit verification.
