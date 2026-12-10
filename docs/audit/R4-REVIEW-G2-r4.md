# R4 independent review — G2-r4 / F1 curve and re-integration

Date: 2026-12-07. Reviewer **GPT-6.2 Sol**; reviewed implementation
author GPT-6.2 Astra. Entry `238e80c6`, lane A. This report: `self`
(pending runner commit).

**Verdict: fail for full G2-r4 acceptance.** The bounded F1 synthetic
projection and signed F2 planning comparisons and A22c engine
integration merit **pass-with-conditions (model review)**. Existing
F2 synthetic DBC price-bound disagreements are confirmed independently;
the native evidence, full independent F1 qualification matrix and
external review are not satisfied. G2-r4, G2, G7/G7a and G4 remain
**pending external reviewer**. No gate passes or provider admission
result from this review.

## Scope and method

Read the branch-local registers, A02c, A10c, A22c, A28, S136, S140 and
S141 handoffs, [prior G2 review](R3-REVIEW-G2.md),
[curve design](../frontier/curve-engine-and-final-fill.md) §§3–5a, and
[F1 comparison](../frontier/F1-POLICY-COMPARISON.md).
Reviewed the current checkout, not another branch:

| Introducing commit | Reviewed symbols/files |
| --- | --- |
| `d8d99bfc` (A02c), `97ed2ee3` (A28) | `packages/frontier-curve/src/{engine,policy,rational}.ts`, engine and finite review synthetic tests; v1 contract wrapper, F1 comparison |
| `1c935aad` (A10b), `c62521e5` (A10c), `3a1c4ce4` (A29), `4cc0bc8d` (A33) | `packages/frontier-curve/src/{parity.synthetic,model.synthetic,corpus}.ts`, parity synthetic tests, fixture corpus, F2 parity report script; recorded lane only to distinguish qualification |
| `60d420d6` (A22c), `97ed2ee3` (A28) | `packages/frontier-e2e/test-kit/ports.synthetic.mjs`, `test/{flow,history}.synthetic.ts`, F1 policy comparison, E2E synthetic report |
| `2119fd63` (S136), `4229cb3f` (S140), `981c6e85` (S141) | Frozen test-only references under `docs/oracles/staged/src/`, staged tests, `scripts/oracle-diff-{f1,f2,f2-dbc}.mjs`, synthetic reports |

S136 implementation and vectors were frozen independently from
frontier source inspection. This review uses the already existing
reference, not an oracle adjusted to match the engine. The requested
`packages/oracles` workspace was not admitted (S136 path restriction);
its staged project is built and discovered by the ordinary test suite.
No reviewed implementation, dependency, runtime path or test
expectation changed. All commands here operate on synthetic offline
inputs in the test profile; no chain reads, signing, sending, or funds.

## 1. F1 and F2 differential

After `npm ci && npm run build`, run the existing report-only
freshness commands (`BARK_FRONTIER_PROFILE=test`):

| Command | Exit | Result |
| --- | ---: | --- |
| `node scripts/oracle-diff.mjs --check` | 0 | Original rational smoke 9 agree / 0 disagree; does not run F1/F2 |
| `node scripts/oracle-diff-f1.mjs --check` | 0 | 44 agree / 0 disagree |
| `node scripts/oracle-diff-f2.mjs --check` | 0 | 416 agree / 140 disagree; split below |
| `node --test packages/frontier-curve/dist/test/*.test.js packages/frontier-e2e/dist/test/*.test.js docs/oracles/staged/dist/test/f1*.test.js docs/oracles/staged/dist/test/f2*.test.js` | 0 | 108/108, no TODO, fail or skip |
| `BARK_LONG_PROPERTIES=1 node --test packages/frontier-curve/dist/test/*.test.js` | 0 | 31/31; no TODO, fail or skip |
| `node scripts/frontier/f2-parity.synthetic.mjs` | 0 | Both candidate synthetic lanes pass; unqualified recorded lane |
| `node --test packages/frontier-e2e/dist/test/*.test.js` | 0 | 9/9 |

F1: 3 opening, 4 graduation budgets, 35 quote/refusal and 2 integer
disclosure rows. The shared projection compares discrete debit, receipt,
fees, principal, reserve stage and resulting state. Exact-out
continuous debit is not exposed in the comparable engine field; sell
inventory/backing refusal is grouped. The independent R reference
includes 1,000 small algebraic states; 3,234 buy and 2,028 sell floor
checks, 890 and 666 minimal debit checks, respectively. The independent
proof uses integer inequalities, not the engine's own witness. These
properties validate the reference; the 44 fixed comparisons do **not**
compare the whole seeded state set or full mixed histories.

Hand derivation for Configuration A (§4): for sale S, successor B and
net quote target R, terminal equality and constant product imply
`x=S²/(S−B), y=RB/(S−B)`. At S=800,000,000,000,000,
B=200,000,000,000,000, R=25,000,000,000, rational reserves are
3200000000000000/3 and 25000000000/3. Completion costs R, terminal
price 1/8000. For the integer comparator, floor x and ceil y:
1066666666666666 and 8333333334. Ceil(yS/(x−S))=25,000,000,003,
terminal cross-product 8000 times terminal y minus terminal x=29,334,
and at R the sale shortfall is 16,001. No discrepancy with the
comparison table. The five consecutive I-minus-R history debit,
receipt, cumulative backing rows are (0,−13,0), (0,0,0), (0,0,0),
(0,0,0), (2,13,2); A28 pins them. Price parity residual is not an
allowance and does not bound cumulative drift. Q01 chooses R for the
model and requires exact disclosure and venue atomic-unit
qualification of representable integer initializations.

F2 accounting (556 rows, no native observations):

| Compared basis | Agree | Disagree | Interpretation |
| --- | ---: | ---: | --- |
| Zero-fee F2 policy planning | 176 | 0 | Both paths and both policies |
| Fee-bearing F1 planning | 180 | 0 | F1 engine, not provider fee parity |
| Zero-fee single-segment DBC equation | 60 | 40 | Price coordinate discrepancy |
| Fee-bearing DBC equation | 0 | 100 | Explicitly unavailable comparison |

The F2 oracle uses an independent planning model or the documented
DBC equations, not a second copy of the adapter. The 40 compared
disagreements and 100 unavailable rows have already been registered as
R4-ORACLE-001 and R4-ORACLE-002 in S141. The
[complete finite-family hand calculation](r4-repros/G2-r4-dbc-boundaries.synthetic.repro.md)
accounts for every disagreement: a common formula applies to the
20 geometries and two differing terminal modes per geometry, and a
separate 20-by-five fee-bearing coverage family. A read-only check of
the retained report confirmed the price-coordinate difference on
all 40; all remaining compared fields agree. The 100 fee-bearing
implementation rows state unavailable, so none can be called an
observed arithmetic defect. No unexplained difference is waived. Both existing report-only finding
checks exit 0; the three-test round-four register suite also passes.

## 2. A10c signed delta and rounding review

`parity.synthetic.ts::policyQuote` derives each policy's seed from
the calibration and uses the fixture's sold and actual backing
rather than feeding the engine the adapter's price. It compares
debit/receipt to an independent closed-form integer witness; an
unrepresentable state has no amount comparison. For each positive
denominator d, exact-in residual is rounded receipt minus continuous
reference (cap the buy reference at remaining inventory), hence
−d < numerator ≤ 0. Exact-out residual is rounded debit minus
continuous required debit, hence 0 ≤ numerator < d. The signed
reference is in the **receipt asset** for exact-in and **debit asset**
for exact-out, including sell's reversed asset directions. These
match the F1 oracle floor and least-debit inequalities. F2 planning
fixed comparisons agree on all rounding fields; the 180 fee-bearing
rows directly compare the F1 engine, not the zero-fee parity wrapper.

`compareTrade` uses left-minus-right, not an absolute magnitude.
Positive adapter-minus-engine debit would cost more input, negative
receipt means less output. Cross-model difference can be positive,
zero or negative irrespective of the within-model rounding
direction: their seed geometries differ. Outside-intent amounts
remain explicitly marked, not accepted trades; when amounts are
unavailable delta is null. Tests check residual ranges for both modes,
reverse asset labels, width refusal, null on unrepresentable states,
and exact residual signs; A29 adds the exact-out scale-42 witness.

Verified report inventory, signed subtraction of each exposed
cross-column pair, both directions' denomination, and each residual
sign and magnitude (read-only report analysis, no new executable
reproduction):

| Current synthetic path | Trade rows | Rounding residuals (ceil / floor) | Cross-column pairs |
| --- | ---: | ---: | ---: |
| DBC/DAMM | 446 | 492 (82 / 410) | 578 |
| LaunchLab/CPMM | 441 | 482 (82 / 400) | 563 |

In addition, the independent staged F2 planning oracle checked every
in-width buy-policy row from the current A10c fixture inventory:
732 DBC and 722 LaunchLab policy projections. For each path the
40 rational reverse exact-in projections were checked with S136
quote at the supplied state, and 40 integer reverse projections
with the independently derived floor of y*t/(x+t) at the
disclosed integer seeds and supplied backing/sold amounts. Status,
debit, receipt and signed reference residuals agree for all of
these. The 80 out-of-width policy projections per path were
explicitly outside the fixture domain. Reverse exact-out and
native fees are not covered by that inventory.

All checked signs/ranges match, including 45 quote debit and
38 adapter receipt versus 109 R/I receipt at SDK scale 42
(adapter minus engine = −71 base for each; R floor residual −3/8,
I −1/6). In the exact-out ten-base witness required quote debit is
3; R and I ceiling residuals +51/101 and +1/2. The current counts
include A29's added cases; A10c originally reported 445/440 trade
instructions. The ideal-vs-venue differences are not native parity
or a tolerance. Both synthetic verdicts are synthetic-pass. The
recorded corpus remains unqualified with discovery count null where
inputs are missing. DBC terminal price and fee-stage coverage remain
open; independent native reverse-trade, fee, deduction and segment
qualification is absent.

## 3. A22c both-policy composition

`ports.synthetic.mjs` imports actual `createTestEngine` and both
reserve-policy objects; `flow.synthetic.test.ts::columns` contains
the two objects and a separate adapter column. `simulation::predict`
selects the actual policy, calls `engine.quote` with exact-output
remaining inventory, asserts the policy name on the result and
preserves synthetic and test scope. The predicted debit feeds F3
gross/minimum and the transfer plan, receipt feeds the base movement,
and resulting actual reserve/sold feed the graduation check.
The matched F4 worksheet is independently fixed rather than derived
from the quote. Both paths and all three columns are looped in the
conservation, candidate, mismatch and seven-cut replay checks;
declaration pins include engine and policy. The separate migration
deposit calculation remains on the A10b adapter.

Hand derivation and a standalone invocation of the staged F1 oracle
on the existing fixed fixture: S=4960, B=2480, R=9920; x=y=9920
exactly under both policies, budget and final debit 9920, base receipt
4960, exact terminal price 4, price/principal deviation zero. Actual
backing 9920, sold 4960, x=4960, y=19840. External synthetic F3
worksheet 10000=9920+60+12+5+3, not an approved fee sheet. The
history checks continuity across boundaries and the terminal claim
is synthetic. Both columns therefore exercise engine integration
rather than routing both to the adapter. This single integral-opening
zero-trade-fee terminal fixture cannot distinguish policy drift,
and it supplies neither a full mixed-history matrix nor native
execution evidence. No new composition defect established.

## 4. R3-G2-002 resolution and findings

The original finding concerned non-vacuity and independent floor
optimality, not only the preferred finite vector. A28 now enforces
positive buy, sell and finish per seed/policy and checks the raw
floor against separately derived closed forms; it also pins the
previous cap, dust, fee, and width vectors. S136 independently
implements exact integer searches and the fixed reference, and S141
connects the fixed cohort. The current long engine suite still
runs 2,000 cases per seed per policy across six roots, not
10,000 accepted cases/group/seed/family, and does not supply the
required 100,000 full independent comparisons including 25,000
mixed histories. The v1 deduction harness still has an infeasible
domain request; exact-policy fractional seeds cannot fit two v1
contract cases; fifteen vector-needed rows per policy remain.
Neither the full exhaustive domain nor the new fault-specific
mutation matrix and native width/effect qualification is provided.
Thus R3-G2-002 is **pass-with-conditions (model review)** for the
partial numerical and coverage improvements, **open**. The existing
S141 row is updated in place with the review verdict/evidence, not
duplicated or marked resolved.

| Finding | Review result | Owner / status |
| --- | --- | --- |
| R3-G2-002 | Partial improvement verified; full reference/property/history/mutation qualification outstanding | Astra / open |
| R4-ORACLE-001 | 40 existing synthetic price-bound discrepancies confirmed; same S141 finding, not a second finding | Astra / open |
| R4-ORACLE-002 | 100 existing unavailable fee-bearing comparisons confirmed as a coverage gap; no new observed arithmetic error | Astra / open |

The existing R4 finding rows and report-only reproductions already
cover the two F2 cohorts; the new hand-calculation note adds evidence
without duplicating IDs or exercising any security-sensitive path.
No new independent finding identified, no ID closed. Gate-level
verdict remains fail on qualification, not a native failure.

## Remaining sign-offs

Charlie answered Q01 (R with venue-exact atomic-unit qualification)
and N8 (different-model test-only oracles allowed); no new decision
is requested. Need complete independent F1 acceptance matrix and
contract/refusal witnesses, owning Astra correction and separate
comparison of the DBC cap boundary, fee-stage coverage, qualified
pinned native execution evidence, and reviewed integer disclosure
and exact atomic-unit qualification before considering any venue.
Devnet transaction evidence requiring funds is unavailable. Native
LaunchLab rounding and deployed configuration remain unqualified.
G2-r4/G2, G7/G7a, G4: pending external reviewer. N7 requires two
independent reviewers including a different model family, with named
qualified humans for fund-moving, authority and recovery boundaries;
Sol+Astra together count at most as one. N5 independent reproduction
and named human sign-off remain. Q03 fee sheet approval (0.68% gross
provisional), named payments owner and independent approver, counsel
approval of eligibility matrix, Charlie's applicable configuration
and release approvals, procurement, custody, mainnet execution and
public release are held. The synthetic success does not authorize
any of them.
