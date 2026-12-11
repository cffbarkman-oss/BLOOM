# Wave 4 — 137: Independent F3 fee waterfall oracle

Date: 2026-12-07 (Stockholm). Entry `2119fd6`, lane A
`frontier/round4-sol-2026-12`. Introducing change: `self`
(pending runner commit). N8 authorizes independent test-only arithmetic;
Q03 preserves earned claims and limits residual to Bark's own approved
allocation. No fee sheet is approved; 0.68% remains provisional.

Disposition: pass-with-limitations — independent synthetic Table A–D witnesses, seeded properties and a report-only F3 extension are implemented; package admission, original aggregate report integration and qualification remain held; printed allocation and Bark-only residual cannot both apply at every gross.

## Steps and tests

1. **Exact reference**: `docs/oracles/staged/src/f3-waterfall.ts`, with
   data-driven ordered common or sequential stages, per-component rational
   witnesses, aggregate ceiling, independent bounded rational fees, impact,
   priority and full-message fee, and minimal positive inverse by bounded
   binary search. The inverse checks candidate and predecessor and refuses
   unreachable or unproven domains. `f3-waterfall.test.ts` test
   `F3 Table A exact aggregate charge and documented rounding` failed
   compilation (TS2307 absent module) before implementation. That initial
   probe is now one of the 44 fixed vectors.
   The historical printed largest-remainder sheet is distinct from
   the constrained Bark-only synthetic policy: at gross 126 the printed fee
   is 2, while Bark's exact fee is 7560/10000 with ceiling 1.
   Allocating the entire residual to Bark cannot fit. Q03 policy preserves
   declared protected integer legs plus their exact fractions; it sends
   residual only to Bark and refuses on own ceiling or cap violation.
   No prospective synthetic fraction is an accrued claim. Explicit
   refusal tests: `F3 Table A and Q03 conflict is explicit; no approval or reduced recipient allocation`
   and `F3 explicit invalid synthetic fee domains refuse`.
   Independent receipt minima are covered by the Table C tests below.
2. **Fixed design witnesses.** In `docs/oracles/staged/src/`:
   `f3-waterfall.synthetic.ts`, `f3-outcomes.ts`,
   `f3-outcomes.synthetic.ts`, `f3-retry.ts`,
   `f3-retry.synthetic.ts`. Corresponding tests in `test/`:
   - `f3-waterfall.test.ts`: 44 `F3 independent printed/synthetic witness f3.…`
     tests pin all Table A and B rows and exact fractions, ties, zero/near-one
     rates, u64 and inverses, capped/minimum rational fees, both printed
     resolutions, reversed explicit stage order, 99,999 predecessor, adverse
     and favourable benchmark, priority, full-message charge and unknown gas.
     Plus `F3 Table A derived exact numerators and Table B derived stage bases`.
   - `f3-outcomes.test.ts`: 17 `F3 Table C independent synthetic vector f3.c.…`
     tests and `F3 Table C fixed vector and literal expected IDs match`.
     All five branch amounts, payer XY/G attribution, recipient net, withheld
     output expense and sponsor expense/reserve caps, partial shortfall and
     unreviewed partial, distinct recipient minima (1,001/994 fails),
     exclusivity, changed or unknown recovery, duplicated effect, unknown
     gas/minimum and amount validation.
   - `f3-retry.test.ts`: 53 `F3 Table D independent synthetic vector f3.d.…`
     tests and `F3 Table D independent expectations cover every fixed vector`.
     Every printed retry trace and all event prefixes (18 trace vectors), 15
     cap probes, 4 shared-resource probes, 16 clock probes. Reserve consumes
     once, replay, no-dispatch fence, gas-only failure, remaining held amounts,
     exact equality and one-over, no credit for returned reserve, truthful
     breach/unlisted debit and unresolved evidence, partial continuation,
     attempt cardinality/identity, and clock/height/hash validity.
     Both C and D modules failed first at compile time on absent synthetic
     vector module (TS2307), then passed. All fixed vector inputs/expectations
     were written independently before inspecting any frontier source.
     No durable journal or real authorization is implemented here.
3. **Properties.** `f3-waterfall.test.ts`:
   `F3 seeded gross conservation, monotone total/net, allocation ceilings and inverse …`
   (five tests, 2,000 grosses per seed, xorshift64 seeds 20261207, 1, 42,
   314159, 2147483647; 10,000 grosses, alternating small and u64-wide).
   Each gross probes both printed schedules (20,000 schedule evaluations
   plus next-gross and inverse witnesses), bounded min/max and Bark-only
   residual. Verifies gross = net + sum of fee legs, per-stage charge,
   monotone net and fee, component floor/ceil, inverse predecessor and
   refusal on residual beyond own allocation. Each seed admits and refuses
   Q03 cases. Protected leg amounts are not reduced to fit rounding in the
   Bark-only policy. `F3 Table A exhaustive gross 0..20000 uses exact independent integer witness`
   checks 20,001 grosses against a separate integer numerator allocation
   and monotone net. Individual printed allocations cannot be monotone:
   pool 208→209 changes 1→0 (explicit regression). The property tests were
   authored with the new reference; a prior runnable F3 reference was
   absent (failing-first compile above), so no previous implementation
   could run them.
4. **Differential.** After independent oracle source and fixed expectations
   passed, inspected current lane's frontier-fees implementation and added
   new `scripts/oracle-diff-f3.mjs` with
   `scripts/oracle-diff-f3-outcomes.mjs`, `scripts/oracle-diff-f3-retry.mjs`.
   Uses existing `buildReport` and `updateReport` from S135, preserves
   exact bigint tagging, clones inputs, marks unsupported results explicitly
   and writes `docs/oracles/f3-diffs.synthetic.json`.
   `f3-diff.test.ts` test
   `F3 differential extension report is current and covers all synthetic vector IDs`
   failed before adapter/report completion (missing module), then passed.
   Freshness mode does not fail merely because disagreements exist.

   | Cohort | Agree | Disagree |
   | --- | ---: | ---: |
   | A full rows | 11 | 18 |
   | B full rows | 8 | 4 |
   | Q03 full rows | 0 | 3 |
   | Supplemental A/B exposed stage witnesses | 21 | 0 |
   | C full rows | 3 | 14 |
   | D full rows | 24 | 29 |
   | Total | 67 | 68 |

   114 fixed vectors, 135 report rows. All 21 supplemental exposed stage
   comparisons agree, but full rows retain the unavailable ideal composition
   witness; zero-target inverse differs, and explicit Bark-only residual
   policy is unsupported. Table C branch arithmetic matches where
   representable, but principal projection, alternative cap aggregation,
   independent recovery/partial/physical-effect bindings and distinct
   unknown refusal classes are missing from the narrow comparison port.
   Table D compares actual synthetic in-memory journal prefixes and scalar
   cap/clock arithmetic; 18 complete traces differ on fence, receipt
   identity, observation/F4 qualification or other state facets, 10 scalar
   probes have no matching qualified unknown/unlisted/ordinal/unresolved
   inputs, and one independent authority expiry is not represented.
   These are comparison-surface gaps and/or behavioral differences for Astra,
   not evidence of an active production defect. No expectation or frontier
   implementation was modified to match the other. The original runner's
   nine arithmetic results remain 9 agree, 0 disagree.
5. **Provenance.** `docs/oracles/README.md` rows record all functions,
   design sections, vectors, properties, seeds and report counts. Static
   documentation cannot have a failing-first runtime assertion; the
   independent witness and report coverage test support it.

## Limitations and removal evidence

blocked: outside lane A — npm workspace admission to `packages/oracles`
remains blocked exactly as S135/S136: registration requires the generated
workspace architecture graph update, and `docs/architecture.md` is
forbidden. The staged test project is already built and tested by root
commands. Removal requires scope authorization for that graph, private
manifest/lock/solution admission, moving the staged project and green
gates. No packaging or architecture check bypassed.

blocked: needs a Sol prompt to change scripts/oracle-diff.mjs and scripts/oracle-diff.synthetic.test.mjs — original aggregate entry point and its existing coverage test remain byte-identical, as the S136 runner rejected edits. The separate new extension already uses the same exported report machinery and is continuously exercised through the staged test glob. Removal requires explicit scope grant to compose both reports into the existing entry point, freshness test and data map.

blocked: Q03 approved fee sheet and compatible residual/minimum/rounding policy — the historical Table A at gross 126 and 208→209 proves incompatibility with all-leg monotonicity and unconstrained Bark-only residual. The synthetic conservative policy refuses excess rather than invent allocation or reduce claims. Removal requires an approved sheet specifying the actual stage/recipient rounding, ceilings, funding, entitlement treatment and a proven feasible domain (including inverse), consistent with Q03.

blocked: R3-G3-004 full qualification — independent deterministic witness and seeded coverage now exist, but disagreements and remaining §5a stratified matrix, complete fault/durable histories, qualified native and V2 kit evidence, and named external review remain open. Requires the approved policy, Astra triage of the retained report, complete independent qualification and review. No ID closed. No gate passes; G3 remains pending external reviewer.

## Registers and gates to register after rebase

Run handoff, frontier, audit, package/counts, TODO, review-surface and
verification-index generators. New script classifications in the privacy
map are nonstore: only synthetic arithmetic/trace rows, no subject data.
No dependencies, new environment variables, signing, network calls,
transaction building, custody, keys or real funds. Existing tests and
expectations unchanged. The new `f3-diff.test.ts` under the existing test
glob checks all report IDs and freshness; `node scripts/oracle-diff-f3.mjs --check`
is offline, deterministic and report-only. After rebase consider registering
the extension with the aggregate report tooling under the scope grant above;
no change to `scripts/check-all.mjs`.

## Verification

Baseline from S136; runtime leaf case counts (not source declarations):

| Suite | Before registered / pass / TODO / fail | After registered / pass / TODO / fail |
| --- | --- | --- |
| Workspace runtime | 4329 / 4188 / 141 / 0 | 4455 / 4314 / 141 / 0 |
| System (included in workspace) | 82 / 82 / 0 / 0 | 82 / 82 / 0 / 0 |
| Offline E2E steps | 19/19 | 19/19 |
| Aggregate gates | 73/73 | 73/73 |

Runner command (fetch intentionally omitted):

```sh
npm ci && npm run build && npm run typecheck && npm test && npm run test:system && node scripts/e2e.mjs && npm run check
```

Focused F3: 126/126 pass (125 oracle tests and one report coverage test).
Both report commands `node scripts/oracle-diff.mjs --check` and
`node scripts/oracle-diff-f3.mjs --check` exited 0.
The initial exact run passed install, build, typecheck, workspace,
system and E2E; the aggregate scanner flagged ordinary README prose.
Reworded that sentence; the standalone unchanged secret scan passes.
No scanner, allowlist or test change.

**Final exact full command: exit 0.** Node v22.23.5; workspace
4,455 cases (4,314 pass, 141 TODO, 0 fail); system 82/82;
E2E 19/19; aggregate 73/73, including repeated unit and system
suites, secret scan, protected regions and commit scope. Runner owns
post-commit verification.

Runner verification retry: the first independent run had one non-TODO
failure in the existing `RPC retry backoff is bounded and the rate limit
applies to every request, including retries` test (a lower-bound timing
assertion in `packages/projection/test/rpc-source.synthetic.test.ts`).
The required unchanged rerun passed that test and all workspace cases
(4,314 pass, 141 TODO, 0 fail), system tests (82/82), and E2E (19/19).
The complete retry command exited 0, including all 73 aggregate checks.
No production code, test, or timing tolerance was changed for this retry.
