# Offline frontier contract kits (wave 3, prompt 57)

These are **development-only, abstract checks of existing scaffold interfaces**.
They do not implement the curve, fee policy, consent gate, reconciliation,
accrual or settlement. All worked amounts are literal synthetic values from
the linked design documents (bigint encoding for integers); no new monetary
oracle or production policy is calculated. Never supply a live provider,
signer, production store, real account or effect-capable implementation.

## Entry points and interpretation

Each package exports a synchronous `runContractKit(impl)` via its explicit
`./test-kit` subpath; the production root exports are unchanged.

| Frontier | Test import | Argument | Cases |
| --- | --- | --- | ---: |
| F1 | `@bark/curve/test-kit` | `CurveEngine` | 32 |
| F3 | `@bark/quote/test-kit` | `{ computeWaterfall, isConsentValid, consumeConsent }` | 53 |
| F4 | `@bark/lifecycle/test-kit` | `{ reconcile, guards: GUARDS }` (future guard verdict may also allow) | 52 |
| F5 | `@bark/ledger/test-kit` | `{ accrue, settle, splitCreatorShare?, holderWeights? }` | 16 |

For example, in an offline test:

```ts
import assert from "node:assert/strict";
import { StubCurveEngine } from "@bark/curve";
import { runContractKit } from "@bark/curve/test-kit";

const results = runContractKit(new StubCurveEngine());
assert.ok(results.length > 0);
assert.ok(results.every(result => result.status === "frontier-pending"));
```

Each independent result has an `id`, source section, status and, where
applicable, reason. The statuses mean:

- **pass** — the stated, observable synthetic check passed; not general
  correctness or financial authorization.
- **fail** — the returned value violated the check or the operation threw
  unexpectedly. A wrong frontier item is a failure, not pending.
- **frontier-pending** — the relevant supplied implementation reaches the
  matching shared frontier error, or the current fail-closed denial sentinel.
  F3's legacy boolean stub is recognized by actual function identity, not
  simply by returning false. F4 uses the exact F4 denial sentinel, not any
  denial. Pending never supplies amounts, eligibility, or a successful check.
- **vector-needed** — the document does not supply a complete independent
  expected vector, or the current interface lacks an observable required
  input/output witness. Probes reach the relevant seam but cannot satisfy the
  check. Where v1 has no typed rejection result, an exception at an explicitly
  invalid/unqualified input cannot by itself establish a compliant refusal;
  that case also remains vector-needed, rather than claiming success.

All 153 cases report frontier-pending against the corresponding current
stub; meta-tests assert the count, unique IDs and status. Wrong scripted
implementations fail named checks, including wrong exact base-unit amounts,
wrong evidence/denomination, and unsafe authorization decisions. The
scripted controls establish that individual assertions can pass or fail and
that unavailable witnesses cannot be counted as passes. They are not
implementations or independently computed oracles.

A future implementer should run the kit on an isolated synthetic adapter,
inspect **every** result (including failures after earlier checks), resolve
the vector-needed cases with reviewed literal vectors and richer interface
observations, then require all applicable cases to pass. The wave-2 property
harnesses (`./harness`) remain complementary and unchanged. These kits
do not satisfy the independent-reference, property-run, durable storage,
qualified provider/runtime, or release acceptance thresholds of the designs.

## Source-to-check map

The source field on every result identifies the relevant section directly.
Fixture identifiers/denominations/time representations adapt the documented
synthetic vectors to the TypeScript interface; they do not represent
qualified evidence or owner-approved policy.

### F1 — `@bark/curve/test-kit`

[Curve design](frontier/curve-engine-and-final-fill.md), §§4, 5, 5a.
All four state fields and exact rational outputs are checked wherever given;
missing witness fields are not inferred from the engine's own output.

| Check IDs | Source | Assertion or gap |
| --- | --- | --- |
| `calibration_toy` | §5a case matrix toy, §5 #3,10 | Opening state and both exact ideal endpoints |
| `calibration_alternate` | §5a generator property groups (S=120, B=80, R=9, M=200) | Distinct literal calibrated opening and ideal endpoint prices |
| `calibration_a` | §4 ideal_a_endpoints / preferred_integer_synthetic_6x6, §5a calibration_a | Exact preferred opening and endpoints, gross cap, received amount, total fee and terminal state with actual surplus |
| `rounding_buy_dust`, `rounding_buy_two`, `floor_output_optimal`, `rounding_sell_one`, `rounding_sell_two` | §5 #1,4–6,8,14–15; §5a A | Documented input/receipt, service-only fee and independent exact net witness; available full state fields |
| `roundtrip_residual` | §4 integer_floor_and_roundtrip, §5 #2,4–6,8; §5a A | Both quotes, exact fractions, returned sold inventory, residual backing, no snap to opening state |
| `final_budget_boundary`, `terminal_one_shot`, `terminal_split` | §4 integer_one_shot_terminal / integer_split_terminal_drift, §5 #5,8–9; §5a A | Literal budget before/after trade and at terminal, preceding legal output, one-shot and split terminal states with separate actual quote |
| `pure_quote_and_request_contract` | §5 #14, §5a mixed_history | Repeated buy-5 equality, unchanged inputs and echoed request/full debit (also checked on other quotes) |
| `recalibration_identity`, `recalibration_delta` | §5 #7,10; §5a E | Zero-delta identity; d=8 fixed M/T/B, allocation targets, changed ideal prices and no mutation |
| `fee_ceiling_boundary`, `fee_tie_dust` | §4 fee_ceiling_boundary, §5 #6; §5a C | Literal 9,999/10,000/10,001 tuples using documented 6x6 allocation with planning rates; gross 1 with 5/5/0/0 tie in toy, only documented fee fields |
| `above_budget_refusal`, `recalibration_infeasible_refusal`, `recalibration_below_domain_refusal`, `recalibration_negative_refusal`, `zero_buy_refusal`, `ceil_sell_refusal`, `oversell_refusal`, `terminal_buy_refusal`, `tampered_state_refusal` | §5 #7,9,14; §5a A/E, rounding_and_dust, final_budget_boundary, recalibration_delta, tampered_state | Returning a value for an expressly invalid request fails; untyped refusal remains vector-needed |
| `full_quote_witnesses` | §4 one-shot/preferred and §5a A | vector-needed: complete exact terminal witnesses, preferred fee component and dust state vectors |
| `standalone_fee_vectors` | §5a C,D | vector-needed: other fee-only vectors need standalone fee port or admissible full curve vectors |
| `calibration_and_other_domains` | §5a calibration_units, minimum_nonzero_curve, coarse_quote_cap, native_width_boundary | vector-needed: other complete unit-resolved params and full quote witnesses |
| `deduction_inverse_and_binding` | §5 #7,10,16; §5a E | vector-needed: distinct gross quote target, deduction inverse/identity and publication binding not in six-method engine |
| `early_quote_target_and_history` | §4 integer_quote_target_before_sale, §5 #9,14,15 | vector-needed: missing complete price/quote inputs and witnesses for early-target and independently generated histories |
| `execution_eligibility_and_snapshot_binding` | §5 #13,15,16 | vector-needed: no eligibility, realized balance or snapshot/effect witness in hypothetical Quote |

Native/provider-only F2 checks (§5 #11–13 and associated §5a matrix)
remain outside F1 and the current prompt. See the existing recorded-transaction
transport and provider TODOs; these fixtures are not provider fills.

### F3 — `@bark/quote/test-kit`

`runContractKit({ computeWaterfall, isConsentValid, consumeConsent })`
returns separate case results from the existing interface. Resolve synthetic
sheet IDs to the exact common (60,3,5,12 bps) or sequential (68 then 12 bps)
test policy in [fees-and-consent.md](frontier/fees-and-consent.md) §5a A/B;
these are test identities, not production policies.

| Check IDs | Source section | What is checked |
| --- | --- | --- |
| `waterfall-common-*` (except common-six) | §5 #1–2; §5a A table | Literal payable allocation amounts in the four fields, same asset; exact component fractions additionally at gross 126 |
| `waterfall-sequential-six`, `waterfall-common-six`, `waterfall-sequential-two` | §5 #1–3; §5a B table | Literal integer allocation and LP exact charge including fractional two-decimal LP |
| `waterfall-sheet-unknown`, `waterfall-sheet-unavailable` | §5 #4; §5a every_category_evidence | Required policy-dependent projections must stay unknown when sheet unavailable; existing FeeWaterfall has no explicit applicability/denial type |
| `consent-clock-*` | §5 #9; §5a D clock fixture | Local advisory eligibility at 189, refusal before grant at 100 and at/after expiry 190/191 |
| `consent-hash-mismatch`, `consent-scope-*`, `consent-changed-*` | §5 #8–10; §5a canonical_review_and_projection/scope_expiry_and_revocation; A row values | Existing reviewed quote hash, scope and changed local recipient/receipt bindings |
| `consent-consumed`, `consent-unknown-*`, `consent-attempt-cap`, `consent-retry-over-gas-cap` | §5 #4,9–11,13–14; §5a D and every_category_evidence | Necessity of unconsumed/known history, attempt limit, Table D excessive G bound (refusal on incomplete fee data; not cap-specific positive control) |
| `consent-consume-expired` | §5 #9,11; §5a D clock fixture | Must not return consumed after expiry; an unconsumed result or untyped exception stays vector-needed until typed refusal and durable no-effect evidence are observable |
| `waterfall-exclusive-charge-graph`, `waterfall-complete-rounding-inverse`, `waterfall-branch-expense-reserve`, `waterfall-referral-and-ledger`, `waterfall-evidence-qualified-sheet`, `waterfall-benchmark-and-message` | §5 #1–6,15,17–19; §5a A–C and named matrix rows | vector-needed: missing graph/gross/net/total, other independent exact fraction vectors, inverse, full branch, per-payer, lineage, evidence and benchmark/cost ports |
| `consent-consume-durable-reservation`, `consent-domain-canonical-hash`, `consent-stored-review-immutable`, `consent-height-hash-revocation`, `consent-trusted-authority`, `consent-linearizable-reservation`, `consent-retry-equality-and-ledger`, `consent-unknown-effect-fence`, `consent-native-outcome-limits`, `consent-plan-handoff-fences` | §5 #7–20; §5a C/D and named matrix rows | vector-needed: full immutable envelope, durable reservation/journal/holds, authority context, native evidence, fence and concurrency API absent (see §4.1) |

The clock test is a narrow local projection using literal Table A amounts and
the §5a D clock fixture. A future test adapter must install the remaining
qualified synthetic facts independently, since the current v1 context cannot
carry them. Fee and policy observations in the adapter's isolated synthetic
test domain do not constitute qualified live policy. No positive
`consumeConsent` claim is made from an incomplete v1 context; the blocked
case probes only the known inert consumption stub, not a possible side
effect of an implemented port. Table D retry bound gives exact cap and gas
facts but no complete fee-category map, hence the equality/durable budget
case cannot be certified. The over-cap probe is a necessary refusal only.

The vectors' total and net columns are retained literally but not recomputed
or treated as checked; the fee projection lacks those fields. No unspecified
monetary expected value has been derived. Remaining named properties are
represented as explicit vector-needed cases (not pass) and retain TODO
qualification. Existing shared F3 pending errors and the actual unchanged
fail-closed validation function are the only pending verdicts. Arbitrary
false validators or exception messages do not earn this status.

### F4 — `@bark/lifecycle/test-kit`

[Reconciliation design](frontier/reconciliation.md) §§4.5, 5, 5a.
Only scalar comparisons and necessary negative guards fit the current
interfaces; positive guards for complete conjunctions need richer inputs.

| Check IDs | Source section | Assertion or gap |
| --- | --- | --- |
| `V01-*` through `V09-*` | §5 #4, §5a.2 V01–V09 | Signed exact delta, >safe-integer comparisons, both known zeros, unknown/unavailable both sides, cross-asset noncomparability; preserve input IDs/evidence |
| `N01-*`, `N02-*`, `N03-*`, `N05-*`, `N08-*` | §5 #4, §5a.2 N01, §5a.3 N02,N03,N05,N08 | Literal scalar projections of off-by-one, under-receipt, wrong residual and unapproved partial (not whole-effect conservation) |
| `confirmed-publication-unfinalized`, `unproven-graduation`, `unproven-direct-pool`, `unverified-departure`, `unverified-terminal-failure`, `funding-without-proof` | §4.5, §5 #1–2,6–8,15, §5a.1/5a.3/5a.4 | Named guards must not allow conclusive transition or funding from absent proof / confirmed-only observations |
| `scalar-codec-range-and-scope`, `ratio-and-branch`, `complete-obligation-conservation`, `negative-proof-not-timeout`, `retry-budget-and-residual`, `three-receipts-independent`, `external-effects-not-assumed-exclusive`, `payer-boundary-and-shared-backing` | §5 #3–5,12–13,16,18; §5a.2 V09–V12/N01, §5a.3 N02–N04/N07–N08 | vector-needed: scope/codec, ratio/branch, whole manifest, history/closure, hold/caps, independent receipt and custody witnesses |
| `no-second-effect-on-unknown`, `complete-graduation-conjunction`, `complete-direct-pool`, `no-principal-release`, `graph-and-recovery-strict`, `replay-pure-and-idempotent`, `atomic-admission-and-posting`, `stable-identity-and-projection-separation`, `policy-and-environment-fence`, `completed-milestone-not-reissued`, `handoff-revocation-and-snapshot-continuity`, `corrections-and-downstream-eligibility` | §5 #1,6–11,14–15,17,19–21; §5a.1,5a.3,5a.4 | vector-needed: full effect/protection proof, recovery anchors, durable journal, identity/qualification, milestone, handoff and correction witnesses |

### F5 — `@bark/ledger/test-kit`

Takes existing `accrue` and `settle` signatures, optionally
`splitCreatorShare` and `holderWeights`. All tests use synthetic fixtures.
The first four checks inspect only a necessary returned-record condition, not
financial acceptance. Numeric expectations are literal worked-vector values
in `test-kit/vectors.synthetic.ts`; no exact-rational or payout calculation
is supplied. If the optional split/holder methods are missing the relevant
case probes accrue and returns vector-needed unless that probe itself is
frontier-pending.

| Check ID | claims-ledger.md source | What is checked / missing |
| --- | --- | --- |
| unknown-source-not-observed | §5 nos. 9, 20; §5a.3(7) | Supplied unknown earning evidence is not promoted to observed entitlement, synthetic provenance retained. No assertion of known-zero totals. |
| zero-creator-no-credit | §5 nos. 3, 23; §5a.3(1) | Explicit zero creator source yields no nonzero returned allocation. |
| invalid-split-no-credit | §5 nos. 3, 23; §5a.2 split_vector_invalid_preserves_source; §5a.4 | Explicit rate totals 999999 and 1000001 create no nonzero returned direct allocation. Pending-source state not exposed. |
| native-receipt-binding | §5 nos. 9, 18, 28; §5a.3(9, 11) | Returned raw receipt stays bound to synthetic claim, beneficiary, project and owed asset; no assertion of finalized disbursement. |
| fees-and-splits-exact | §5 nos. 3, 15, 23; §5a.3(1) | vector-needed: exact rational allocations, pending pool and residual operating source absent. |
| fractions-carry-and-lots | §5 nos. 4, 7, 10; §5a.3(2), §5a.4 | vector-needed: exact fractions (1/3 cannot be encoded in v1 millionths), compatible/blocked lots, discharge and reopen witnesses absent. |
| holder-history-and-coverage | §5 nos. 5, 6, 7, 23; §5a.3(3) | vector-needed: complete timed ownership, exclusions, coverage and pot balances absent. |
| claim-threshold-and-charge-bounds | §5 nos. 10, 24; §5a.3(4) | vector-needed: approved price/charge/time/min-net and aggregate retry cost absent. |
| notice-epochs | §5 nos. 7, 16; §5a.3(5) | vector-needed: canonical occurrence timing and notice/approval versions absent. |
| boost-window-and-role-fence | §5 nos. 17, 25; §5a.3(6) | vector-needed: budget across assets, restricted backing, roles and generation clock absent. |
| earning-collection-and-effect-identity | §5 nos. 8, 9, 23; §5a.3(7) | vector-needed: canonical reconciled effects, finality, backing and attribution manifests absent. |
| custody-and-principal-segregation | §5 nos. 1, 2, 14, 22; §5a.3(8) | vector-needed: committed journal groups, actual exclusive balances/reserves and protected principal absent. |
| once-only-reservation-and-discharge | §5 nos. 11, 12, 19, 25, 27; §5a.3(9) | vector-needed: actual disbursement witnesses, atomic reservations/consent, unresolved-effect fence absent. |
| partial-batch-and-cumulative-costs | §5 nos. 12, 13, 24; §5a.3(10) | vector-needed: per-leg matched/held/failure and shared retry state absent. |
| mismatch-and-funded-topup | §5 nos. 18, 21, 24, 26; §5a.3(11) | vector-needed: whole-effect deltas, correction and exclusive funded top-up proof absent. |
| authorization-recovery-and-status | §5 nos. 19, 20, 25, 27, 28, 29; §5a.3(12) | vector-needed: scoped read, authority/generation, atomic commit/recovery and admitted work absent. |

The exact signature limitations are stated in claims-ledger.md §4.1. The
existing `runLedgerProperties` harness is complementary; its richer abstract
observations are not synthesized from these raw facts. All deferred checks
probe the relevant declared stub, which throws the typed F5 pending error.
A normal return from a probe with missing witnesses reports vector-needed;
unexpected exceptions fail. Raw synthetic receipt records are never treated
as payment evidence. The full acceptance TODO remains registered.

For F5, refusal of an invalid split, unknown earning evidence or an
unqualified claim may be legitimate, but without a typed denial result an
exception alone leaves the narrow case vector-needed. The kit asserts
necessary returned-record properties, not delivery or availability.
See [wallet signing §§5–5a](frontier/wallet-signing.md#5-invariants-and-property-tests)
and [on-chain settlement §§5–5a](frontier/onchain-settlement.md#5-invariants-and-property-tests)
for additional authority and delivery constraints. These seams are deliberately
unimplemented and no positive assertion from a raw claim receipt replaces
their acceptance gates.

## Execution and remaining work

Run `npm run build && node --test packages/<pkg>/dist/test/contract-kit.synthetic.test.js`
or the package suite. The tests import the public `./test-kit` exports,
exercise the current stubs and wrong fakes, and leave one explicit full
acceptance TODO per frontier. The synthetic vector modules live in the
four package `test-kit/vectors.synthetic.ts` files; see the
[frontier TODO registry](frontier-todos.md) for unresolved boundaries.
No F1/F3/F4/F5 implementation or audit finding is closed.
