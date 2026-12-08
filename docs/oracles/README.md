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
| `opening`, `stateAt`, `quote` (F1 policy R), `graduationBudget` | [§4–§5a](../frontier/curve-engine-and-final-fill.md), Q01 R with venue-exact atomic-unit qualification | `f1-vectors.synthetic.ts`: preferred 6×6 cohort, four trade modes/directions, toy fees/dust, terminal and cap neighbors, minimum and u64 boundaries. `f1-properties.test.ts`: 1,000 small states; independent exhaustive floor maximality and minimum debit, exact witnesses, fee allocation, conserved inventory/backing and product, round trips, directional spot movement, invalid domains. Seeds: 20261203, 1, 42, 314159, 2147483647 (200 states each). 44 fixed synthetic vectors overall; S141 compares the shared test-curve projection (44 agree, 0 disagree). After the trunk merge (fold-11b) the comparison is 43 agree, 1 disagree: the completion latch refuses `f1.preferred.graduated-sell-one`, triaged as an open doc ambiguity. |
| `discloseIntegerInitialization` | Same §4, integer policy and graduation; A02 6×6 vector | Compare proposed integer opening with R in exact fractions; one-shot principal, signed price difference, parity residual and fixed-target sale shortfall. Preferred: −2/3 token and +2/3 quote opening differences, +3 quote principal, 29,334 cross-product residual, 16,001 units unsold at unchanged quote target. Coarse-grid vector: +1 principal. Two of the fixed F1 vectors. |
| `predictFinalFill` (F2 synthetic planning, both paths / both reserve policies) | [curve-engine-and-final-fill.md §4 graduation, §5a A–D](../frontier/curve-engine-and-final-fill.md); [F1 policy comparison](../frontier/F1-POLICY-COMPARISON.md) | `f2-final-fill.synthetic.ts`: 89 distinct synthetic inputs per path and policy (356 total), finite scale range 1–12 rather than random seeds. Cap −1/equal/+1, last unit, partial crossing, nonzero ceil, raw output cap, fee-only and output dust, width and missing rate. `f2-final-fill.test.ts`: rational cross-product and least gross, allocation and stage witnesses. Diff: 176/0 zero-fee F2 parity, 180/0 fee-bearing F1 test engine. |
| `dbcBuy` (DBC documented equation reference only) | [curve-engine-and-final-fill.md §3 DBC, §5a F/G](../frontier/curve-engine-and-final-fill.md); [meteora-raydium-transactions.md §5a.2 F](../frontier/meteora-raydium-transactions.md) | `f2-dbc-vectors.synthetic.ts`: 200 synthetic cases, finite index 0–19, zero and 10% static input fee, exact cap/excess/below/exact-out/crossing; 120 terminal nonzero-ceiling candidates. `f2-dbc.test.ts`: fixed F/G, independent segment floors, output fee and referral split, fee plateau, quantization ambiguity, u64 and conflicting thresholds. Diff: 60 agree, 40 compared disagreements, 100 unavailable (retained as disagree). |
| `waterfall`, `inverse`, `boundedFee`, `referenceGap`, `priorityFee`, `messageFee` (F3 A–B) | [fees-and-consent.md §4.3–4.4, §5a Tables A–B](../frontier/fees-and-consent.md) | `f3-waterfall.synthetic.ts`: 44 fixed witnesses, including all printed grouped and sequential stage amounts, exact fractions, u64 edges, minima and maxima, inverse predecessors, reversed stage order, priority and message fee, impact and Q03 refusal. 10,000 seeded grosses (20261207, 1, 42, 314159, 2147483647; 2,000 per seed), both printed schedules plus constrained Bark residual and bounded-fee probes; exhaustive 0..20,000 gross allocation check. Full A/B/Q03 diff: 19 agree, 25 disagree; 21 additional exposed stage comparisons all agree. |
| `projectOutcomes` (F3 C) | [§4.4, §5a Table C](../frontier/fees-and-consent.md) | 17 fixed vectors in `f3-outcomes.synthetic.ts`: five exclusive branches, per-asset and payer caps, conditional sponsor reserve, output withholding once, separate expense bearer, independent destination minima, unknown, overlap and recovery refusal. No random seed (literal examples). Diff: 3 agree, 14 disagree. |
| `retryTrace`, `retryBound`, `sharedCapacity`, `clockFits` (F3 D) | [§4.5, §5a Table D](../frontier/fees-and-consent.md) | 53 fixed vectors in `f3-retry.synthetic.ts`: every printed retry trace and prefix, consumed consent, hold, terminal actuals, failed gas, no reserve refund credit, attempt exhaustion, u64/unknown/unlisted bounds, cap equality, shared capacity and clock/height/validity. No random seed (literal examples). Diff: 24 agree, 29 disagree. |
| `compareLeg`, `compareLegs`, `decodeUnits` (F4 scalar evidence) | [reconciliation.md §4.3, §5a.2](../frontier/reconciliation.md) | `f4-scalar.synthetic.ts`: 27 fixed obligation vectors plus canonical-string boundary test, signed bigint deltas, unknown/unavailable, finalized binding, mismatch precedence and explicit obligation inventory. No seed (literal examples). Diff: 15 agree, 12 disagree. |
| `step`, `classifyProof`, `trace` (F4 effect journal) | [§4.2–4.4, §5a.1, §5a.3–5a.5](../frontier/reconciliation.md) | `f4-traces.synthetic.ts`: 25 hand-authored traces, 167 prefixes; `f4-reconcile.test.ts` and `f4-exploration.test.ts` check identity, single-effect fence, held/posted accounting, qualified closure and mismatch freeze. Six finite exhaustive cohorts (13,708 states; 184,346 transitions; 40,903 denials, empty frontiers), no random seed. Full trace diff: 0 agree, 25 disagree; classification-only diff: 9 agree, 16 disagree. |
| `lifecycleMembership`, `evaluateLifecycle`, `evaluateAdmission` (F4 V1 lifecycle) | [§4.5 and §5a.4](../frontier/reconciliation.md) | 312 fixed path/graph membership stimuli (82 members, 230 nonmembers); 234 ordinary admission cells (11 candidates), retry/residual and denial variants, 4,096 graduation and 256 direct-pool abstract proof-group combinations, nested hold/terminal checks. No random seed. Membership diff: 312 agree, 0 disagree; ordinary candidate diff: 232 agree, 2 disagree. |
| `allocatePeriod`, `replayHistory` (F5) | [claims-ledger.md §4.4–4.6, §5a.2–5a.3](../frontier/claims-ledger.md), Q03 | `f5-vectors.synthetic.ts`: 24 period vectors; `f5-history.synthetic.ts`: 3 fixed histories, 17 prefixes; `f5-properties.test.ts`: 2,000 histories, 53,652 prefixes, per-owner and aggregate conservation and cold replay. Seeds 20261207, 1, 42, 314159, 2147483647 (400 histories each). Period diff 21 agree/3 disagree; history diff 2 agree/1 disagree. |

The internal domain check, Euclidean divisor and cross-product helper
implement the same section. All arithmetic uses bigint, no binary
floating-point conversion. The foundation operates on nonnegative
rational magnitudes; signed differences must carry an explicit sign
outside this domain. No provider-width truncation or money allocation
is implemented by these primitives. The arithmetic smoke vectors are fixed.
F1 adds fixed vectors and seeded small-state searches. F2 has separate finite boundary cohorts.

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
No F1 differential verdict is included in that original report. S141 adds
a separate F1 report with the fixed shared projection, described below. The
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

## F4 synthetic reconciliation reference and comparison

The F4 effect journal is a pure finite-state model with immutable reviewed
intents, consumed identities, separate hold and posting state, qualified
closure classes and resource-scoped incident freezes. Typed proof groups
are abstract verifier outputs, not an evidence verifier. One synthetic
payer/asset compartment per operation and canonical conflict keys stand
in for the larger dependency and custody graph. The 6 state-space
cohorts have bounds of 3 slots and 4 deliveries per slot, including
duplicates and denials. Their fixpoint uses
audit-order equivalence and dominated observation budgets; it retains
safety-relevant identities, facts, holds, postings and authority flags.
The test log records the visited/transition/denial counts for each cohort;
all six frontiers are empty. No random seed or network is used.

V2 restoration rows and provider-specific/native rows:
**out of scope (native evidence)**. The V1 abstract lifecycle checks
neither fabricate restored authority nor authorize principal release.
Actual complete native witness semantics, the scheduled async model,
full shared-source accounting, selected-store durability and the
remaining independent §5a.5 qualification matrix are not proved.

Run after building:

```sh
node scripts/oracle-diff-f4.mjs
node scripts/oracle-diff-f4.mjs --check
```

[F4 report](f4-diffs.synthetic.json), 623 rows:

| Cohort | Agree | Disagree |
| --- | ---: | ---: |
| Scalar verdict/difference | 15 | 12 |
| Full journal prefix traces | 0 | 25 |
| Supplemental classification prefixes | 9 | 16 |
| V1 graph membership | 312 | 0 |
| Ordinary admission-candidate grid | 232 | 2 |
| Total | 568 | 55 |

The scalar comparison normalizes exposed verdicts and signed differences,
not reason codes. Wrong-effect is represented by a different synthetic
denomination. Unavailable vs unknown, scope/finality, invalid-input
refusals and unsupported complete obligation manifests account for the
12 disagreed scalar rows. The V1 membership comparison invokes lifecycle
table membership; the candidate grid calls the frontier-reconcile
synthetic admission function. The latter lacks the two named migration
step candidates in this vocabulary.

The full trace comparison drives the actual test-profile
frontier-reconcile journal and instrumented existing synthetic store
fixture, retaining every prefix and actual store call. That port cannot
supply the full original gross cap, held amount, attempt count,
negative-history and residual proofs, arbitrary gross within the bound,
or generic consumed-milestone state. The narrower transfer manifest pins
synthetic full gross at the input ceiling and uses the N04 failed-fee
witness; this is not a policy comparison of arbitrary allowed gross.
Timeout, expiry and null progress events without a port stay unavailable;
static-catalog identity limits and synthetic authority/partial-proof
limitations are recorded. Full rows preserve those gaps and decisions,
including disagreement; the classification-only rows are supplemental
and do not replace any full trace. Classification compares each prefix's
decision and named attempts' normalized outcomes; the full rows retain
the original implementation outcome labels. Differences are Astra triage
inputs, not native qualification or a gate pass. R3-G4-002 remains open.

## F5 exact synthetic accrual and replay

The reference starts with a reconciled creator-share manifest, not a
gross fee or projected service revenue. The Q03 residual belongs only
within Bark's approved allocation; every fraction of creator share
remains a beneficiary right or purpose pool. Neither a payout minimum
nor a sale deletes it. Effective split changes are prequalified fixture
facts (including the §2 option B mid-period case), not an approved live
notice policy. Holder inputs are normalized eligible owner snapshots
under the §4.5 half-open period rule. Coverage absent means weights
unknown, distinct from a verified empty set; neither can distribute
the holder pool. No implicit rollover or transfer to another purpose.

The histories exercise period-close events carrying complete supplied
earning manifests, and principal-only, synthetic finalized claim
events, in one project/fee asset and compatible group per owner. Exact
earned principal equals all remaining rights and pending pools plus
recognized discharge at each prefix. Seeded tests use an independent
integer lattice witness for each owner and purpose. The oracle itself
uses reduced bigint fractions. These histories
cover 22,055 closes, 6,375 claims, 13,680 denials and 11,542 replays,
including unclaimed carry after sale, re-accrual, same-effect replay,
mid-period split/weight changes, empty periods and magnitude edges.
No threshold valuation, custody, actual finality, notice proof,
cross-version grouping, correction or authority semantics is proved.

Run after building:

```sh
node scripts/oracle-diff-f5.mjs
node scripts/oracle-diff-f5.mjs --check
node --test docs/oracles/staged/dist/test/f5-*.test.js
```

[F5 synthetic report](f5-diffs.synthetic.json), 27 rows: 23 agree,
4 disagree. The period adapter calls the actual synthetic
frontier-ledger session, with its constant-supply transfer manifest
constructed from the supplied normalized owner snapshots. It reduces
actual original and descendant lots and holder weights; it does not
reuse the oracle to produce implementation amounts. Account identity,
excluded-account proofs and raw boundary-event ingestion are not
compared by this owner-level adapter. It passes all earning occurrences,
including the end boundary, but prepartitions holder transfers to the
closing interval as the implementation port requires. Differences:
missing opening cannot exercise the close port; the session refuses
the mid-period effective version and absent initial version. The
incomplete-history case exercises an actual refused close and retained
pending pool; known-zero weight is a distinct successful closure.

The history adapter drives accrual, collection, closure, synthetic
reservation, handoff and matched-delivery fixtures, restoring the
actual test journal at every prefix. Its normalized output compares
accrued, discharged, outstanding and pending amounts plus decisions
for constant-policy integer-funded histories. In the overlap/effect
reuse history, a late contradictory earning quarantines the session;
the independent mathematical reference denies the conflict and can
still admit a later disjoint period. This difference is preserved,
not a direction to remove the implementation's quarantine. Distinct
implementation commands are not atomic close events; this limited
comparison does not prove the complete journal, backing or evidence
contract. All four differences are Astra triage inputs. The original
aggregate script is unchanged pending the existing-script grant.
R3-G5-002 remains open; G5 remains pending external reviewer.

## F2 final-fill boundary reports

Run after building:

```sh
node --test docs/oracles/staged/dist/test/f2-*.test.js
node scripts/oracle-diff-f2.mjs --check
```

The extension uses the original report engine, but the existing aggregate
entry is unchanged pending its scope grant. The
[F2 synthetic report](f2-diffs.synthetic.json) preserves all 556 rows:
416 agree and 140 disagree, including 100 explicitly unavailable
comparisons. It is not an execution corpus. The planning comparisons
use sold inventory and actual backing at the fixture's stipulated
state, not reconstructed native reserves. Both path labels use the
same explicitly synthetic F1 planning convention; neither is a
LaunchLab-native formula. The zero-fee stratum executes the F2 parity
runner's per-trade engine projections. It compares debit, receipt,
status and signed reduced rounding residue. The fee-bearing stratum
executes the F1 test engine directly and compares its fee parts,
principal, stage, raw floor and incremental excess; F2's current
projection fixes rates to zero. The two strata remain separately
identified in each row. No fee-bearing result is described as F2
native parity.

The DBC equation stratum exercises the actual single-segment synthetic
provider adapter with integer virtual reserves, zero trade fees and
compatible cap/minimum intent. The independent document oracle
retains the migration sqrt-price maximum, even when it takes a
rounded-up quote unit to reach it. For each of the 20 finite geometry
strata, the exact-cap and partial-excess fill disagree on post-trade
sqrt price: for example `f2.dbc.synthetic.0.0.exact-cap` has Q=2^64,
L=3Q, sale=1, bound=3Q/2, required quote=3/2, consumed quote=2.
The oracle ends at 3Q/2; the adapter advances to Q+floor(2Q/3).
Debit, receipt and unused cap alone would miss this discrepancy.
All 40 such rows remain for Astra; no oracle adjustment or native
claim follows. The 100 nonzero-fee rows remain unavailable since the
adapter has no fee-bearing branch. The independent fixed tests
retain DBC limit/dust reasons even though the adapter reports a
generic limit. No rejected attempt implies an observed zero effect.

Native Raydium reserve mapping, exact integer mode/fee ordering,
threshold and clipping semantics are explicitly unresolved in
§3/§4 O11 and F6-16; no DBC clipping or CPMM successor kernel was
substituted. DBC dynamic fees, extension handling, exact-out
quantization gaps and deployment-specific rounding need additional
qualified inputs and execution evidence. R3-G7a-003 is not closed:
the added boundary witnesses are synthetic, and complete deduction,
sell and execution partitions and independent named review remain
outstanding. G7 remains pending external reviewer.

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

## S141 combined review

The original nine-row arithmetic report and all five per-area reports
remain separate: the earlier scope restriction on the existing aggregate
script and its test remains in force. The new F1 wrapper compares the 44
fixed vectors with actual test-curve arithmetic. Exact-in uses the exposed
receipt and reserve-stage witnesses; exact-out continuous debit is not
compared because the exposed implementation witness is in different units.
The independent oracle test still pins it. The port groups the sell
inventory/backing refusal diagnostic and confines the integer-policy
disclosure to supplied conservative seeds and fee-free input.

After building, run:

```sh
node scripts/oracle-diff-f1.mjs
node scripts/oracle-diff-round4.mjs
node scripts/oracle-diff-round4.mjs --check
node docs/audit/r4-repros/check-reported-evidence.synthetic.mjs --check
```

The combined [review index](round4-diff-index.synthetic.json) checks all
six report files for byte freshness before summarizing, rejects duplicate
rows, requires exactly one triage category per disagreement and refuses
changed cohort counts until reviewed. There are 1,394 report rows including
the nine rational smoke cases: 1,126 agree and 268 disagree (S141 recorded
1,127 and 267; the F1 completion-latch row was added by the trunk merge). Supplementary
projections overlap full input rows, so these are not independent
qualification cases. The five R3 dispositions separately count full
vectors. See [S141](../handoff/wave4-141-oracle-diff-findings.md) for the
review, outstanding questions, limitations and verification. The recorded
evidence checker does not execute retry, recovery, admission, claim or
transaction paths. No finding is closed or gate promoted.
