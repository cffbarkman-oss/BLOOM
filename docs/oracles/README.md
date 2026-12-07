# Independent test-only oracles

Owner decision N8 (5 December 2026) allows independent test-only money
oracles authored by a different model. This foundation is authored by
Sol from the design text, not the frontier arithmetic implementation.
It has no runtime entry point, no imported money helpers and no effectful
behavior. All inputs and comparisons here are synthetic; they establish
neither native parity nor economic qualification.

## Function provenance

| Function | Design section | Vectors and properties |
| --- | --- | --- |
| `rational` | [docs/frontier/curve-engine-and-final-fill.md §4](../frontier/curve-engine-and-final-fill.md), Configuration A | Reduced positive-denominator fractions, canonical zero; exact preferred opening reserves. |
| `add` | Same §4, Configuration A | Common-denominator arithmetic; large value add/subtract identity. |
| `subtract` | Same §4, Configuration A | Exact reserve differences within nonnegative domain; reject negative result. |
| `multiply` | Same §4, Configuration A | Exact reserve products; multiply/divide identity and reduction. |
| `divide` | Same §4, Configuration A | Exact price ratio; zero divisor refused. |
| `compare` | Same §4, Configuration A | Cross-products; equal/reversed and adjacent large numerators. |
| `floor` | Same §4, Configuration A | Exact divisible, zero, nonzero remainder and u64-magnitude examples. |
| `ceil` | Same §4, Configuration A | Same remainder boundaries and exact upward rounding. |
| `opening`, `stateAt`, `quote` (F1 policy R), `graduationBudget` | [§4–§5a](../frontier/curve-engine-and-final-fill.md), Q01 R with venue-exact atomic-unit qualification | `f1-vectors.synthetic.ts`: preferred 6×6 cohort, four trade modes/directions, toy fees/dust, terminal and cap neighbors, minimum and u64 boundaries. `f1-properties.test.ts`: 1,000 small states; independent exhaustive floor maximality and minimum debit, exact witnesses, fee allocation, conserved inventory/backing and product, round trips, directional spot movement, invalid domains. Seeds: 20261203, 1, 42, 314159, 2147483647 (200 states each). 44 fixed synthetic vectors overall; F1 differential integration pending. |
| `discloseIntegerInitialization` | Same §4, integer policy and graduation; A02 6×6 vector | Compare proposed integer opening with R in exact fractions; one-shot principal, signed price difference, parity residual and fixed-target sale shortfall. Preferred: −2/3 token and +2/3 quote opening differences, +3 quote principal, 29,334 cross-product residual, 16,001 units unsold at unchanged quote target. Coarse-grid vector: +1 principal. Two of the fixed F1 vectors. |
| `waterfall`, `inverse`, `boundedFee`, `referenceGap`, `priorityFee`, `messageFee` (F3 A–B) | [fees-and-consent.md §4.3–4.4, §5a Tables A–B](../frontier/fees-and-consent.md) | `f3-waterfall.synthetic.ts`: 44 fixed witnesses, including all printed grouped and sequential stage amounts, exact fractions, u64 edges, minima and maxima, inverse predecessors, reversed stage order, priority and message fee, impact and Q03 refusal. 10,000 seeded grosses (20261207, 1, 42, 314159, 2147483647; 2,000 per seed), both printed schedules plus constrained Bark residual and bounded-fee probes; exhaustive 0..20,000 gross allocation check. Full A/B/Q03 diff: 19 agree, 25 disagree; 21 additional exposed stage comparisons all agree. |
| `projectOutcomes` (F3 C) | [§4.4, §5a Table C](../frontier/fees-and-consent.md) | 17 fixed vectors in `f3-outcomes.synthetic.ts`: five exclusive branches, per-asset and payer caps, conditional sponsor reserve, output withholding once, separate expense bearer, independent destination minima, unknown, overlap and recovery refusal. No random seed (literal examples). Diff: 3 agree, 14 disagree. |
| `retryTrace`, `retryBound`, `sharedCapacity`, `clockFits` (F3 D) | [§4.5, §5a Table D](../frontier/fees-and-consent.md) | 53 fixed vectors in `f3-retry.synthetic.ts`: every printed retry trace and prefix, consumed consent, hold, terminal actuals, failed gas, no reserve refund credit, attempt exhaustion, u64/unknown/unlisted bounds, cap equality, shared capacity and clock/height/validity. No random seed (literal examples). Diff: 24 agree, 29 disagree. |

The internal domain check, Euclidean divisor and cross-product helper
implement the same section. All arithmetic uses bigint, no binary
floating-point conversion. The foundation operates on nonnegative
rational magnitudes; signed differences must carry an explicit sign
outside this domain. No provider-width truncation or money allocation
is implemented by these primitives. The arithmetic smoke vectors are fixed.
F1 adds fixed vectors and seeded small-state searches. F2/F4/F5 cohorts remain separate later work.

F1 retains fractional opening reserves and changes actual backing and sale
position only in integer base units. Exact-in previews floor receipts; exact-out
previews require the least integer debit. Dust is hypothetical, not executable.
The fee rates are explicit synthetic inputs, including zero fees; no fee sheet
or venue configuration is approved. Integer initialization disclosure compares
a supplied pair of proposed integer reserves to the R reference, without
admitting it or inferring a cumulative drift allowance. Mathematical
graduation means no remaining sale inventory; it is not migration readiness.

## Report-only comparison

After building:

```sh
node scripts/oracle-diff.mjs
node scripts/oracle-diff.mjs --check
node --test docs/oracles/staged/dist/test/*.test.js scripts/oracle-diff.synthetic.test.mjs
```

Only the report tooling loads both built models, by file path.
It applies the same synthetic vectors to each, independently
clones each input, and encodes bigint as tagged decimal strings
(`{"$bigint":"7"}`). A textual `"7"` cannot conceal a type
disagreement. Object keys are sorted for reproducible comparisons.
Unknown values require explicit representation; undefined and numeric (including floating-point)
comparison outputs are rejected; `$bigint` and `$evaluation` are reserved
report tags. Expected domain refusals should be
returned explicitly by adapters; unexpected throws become disagreement
rows rather than shared successes. The report has stable vector IDs,
synthetic labels, both canonical values and an agree/disagree verdict.
It writes [R4-ORACLE-DIFFS.json](../audit/R4-ORACLE-DIFFS.json) in vector
order. `--check` compares the current bytes to the regenerated report,
without modifying it. Disagreement alone does not fail either mode.
A changed result requires regeneration and review; disagreements are
for Astra triage, not a reason to tune an oracle to the implementation.

S135 arithmetic smoke: **9 agree, 0 disagree**. The original report remains
limited to those nine arithmetic vectors. The independent S136 F1
reference and its 44 fixed vectors are retained and tested, but integrating
them into the report requires explicit authorization to change
`scripts/oracle-diff.mjs` and `scripts/oracle-diff.synthetic.test.mjs`.
No F1 differential verdict is included in the retained report. The
independent full qualification matrix and external review remain
outstanding; R3-G2-002 stays open.

## F3 policy distinction and differential extension

The printed §5a examples use largest remainder allocation. The
owner's Q03 direction instead permits disclosed residual only in
Bark's own allocation and preserves accrued creator/beneficiary claims.
These are not interchangeable policies: at gross 126 printed aggregate
fee is two units, but Bark's exact leg is 7560/10000 (ceiling one).
Putting the entire residual on Bark would exceed its ceiling.
At gross 208→209, the printed pool allocation falls (1→0) while gross
and net increase. Therefore the historical witness
reproduces the printed numbers; it is not a Q03-approved fee sheet.
The separate synthetic Bark-only policy preserves each other recipient's
declared integer floor and exact fractional witness, routes the residual
only to Bark, and refuses if Bark's own ceiling or explicit allocation
cap would be exceeded. No synthetic fraction is an earned or funded
claim. Net and aggregate fee monotonicity, conservation including net,
and component ceilings are tested. Individual printed allocation
monotonicity is expressly false. No inverse is supplied for a residual
policy whose feasible domain is unproven. Independent rational min/max
bounds are applied before rounding; Table C enforces per-destination
minimum receipts. The provisional gross 0.68% is not approved.

The additional report-only extension reuses the original runner's
`buildReport` and `updateReport` without altering restricted existing
scripts or the original arithmetic report:

```sh
node scripts/oracle-diff-f3.mjs
node scripts/oracle-diff-f3.mjs --check
```

[F3 report](f3-diffs.synthetic.json): **67 agree, 68 disagree** (135
rows, including 21 additional exposed-stage witness comparisons). All
114 fixed input IDs retain full rows. Disagreements include missing
ideal composition in the implementation's complete waterfall result
(all 21 comparable exposed stage witnesses agree), an unrepresentable
Bark-only policy, zero-target inverse, missing outcome-level maxima and
bindings, and missing retry/clock/terminal evidence semantics. The
narrower exposed-stage rows are supplementary; they do not erase full
disagreements. Table C compares individual branch results where
representable; Table D compares complete trace prefixes, scalar bounds
and clock probes via the synthetic in-memory store. Unsupported
facets stay explicit, not derived from the independent witness.
No expectations were adjusted after comparing. These are Astra
triage inputs, not independent qualification or permission to execute.
R3-G3-004 remains open pending review, approved economics and the
remaining §5a stratified/fault/durability and V2 kit coverage.

## Isolation and staged admission

`docs/oracles/staged/src/` is independent even of other recon packages.
The staged project test examines its imports, type references and re-exports
with a positive local-source allowlist; planted disallowed references
are rejected. The new offline tests run in the normal workspace test
command. The test-only compiler project is staged in this authorized
documentation area rather than installed under `packages/oracles`. Existing packaging
tests require every directory under `packages/` to have a manifest;
registering that private manifest requires regeneration of the mandatory
workspace graph in `docs/architecture.md`, an explicit runner-forbidden
path. The staged directory has a private, dependency-free manifest
with no public exports. Until separate authorization no npm workspace
manifest, link, or lockfile entry is introduced. Move the staged
project into the intended package only when the graph update can be made. See the S135 handoff.
