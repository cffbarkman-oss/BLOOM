# R3 independent review — G2 / F1 reserve policies

Date: 2026-12-06 · Reviewer: **GPT-6.2 Sol**, independent of the reviewed author GPT-6.2 Astra.

**Gate verdict: fail (model review).** The A02 preferred arithmetic agrees in both policies and the four payment/receipt rounding directions are consistent with the synthetic closed forms. The evidence does not satisfy the full G2 acceptance specification (§5–§5a): three open qualification findings, no frozen independent full-matrix reference, and unanswered owner decisions. This is not an observed native failure, a release decision, or a recommendation of either candidate. [G2 remains open](../frontier/GATES.md).

## Scope and method

Read-only review at `a21a2e8` on the runner's already checked-out round-3 branch. Scope is Astra `d8d99bf` (A02c) and the subsequent `c62521e` (A10c) changes to the F1 comparison/consumers. Examined `packages/frontier-curve/src/{rational,policy,engine,index}.ts`, manifest, `test/engine.synthetic.test.ts`, `test/fixtures/f1.synthetic.ts`, `test/parity.synthetic.test.ts`, `scripts/frontier-curve-contract.synthetic.mjs`, the v1 curve harness and the existing frontier decision/profile/flag fences as context. The historic A02 STOP and the A02b skip are not taken as implementation evidence. A02c is present. Read the handoff/status/audit registers, [A02c handoff](../handoff/astra-A02c-f1-curve-engine-rework.md), [A10c handoff](../handoff/astra-A10c-f2-engine-reintegration.md), [design](../frontier/curve-engine-and-final-fill.md) §§4–5a, and [comparison](../frontier/F1-POLICY-COMPARISON.md). F2 adapter/runtime qualification, other money packages, and production paths are out of scope.

Independent hand derivation, symbol-level static inspection, unchanged focused package tests (regular and existing long mode), generator-only coverage classification and full offline check. Review work is docs-only. None of the new Markdown reproductions was executed or compiled; no tests were added, removed or changed. All numerical examples and tests are synthetic (profile test); no provider, account/transaction observation, signing, deployment, chain RPC calls or real funds. N8 permits independently authored test-only checks, but the S89 scope is finite vectors and design closed forms, not writing a general oracle. The full independent B required by the design must be frozen without access to A's implementation/output; this review is not such a reference.

## 1. Independent A02 derivation

Let S=800,000,000,000,000 sale base units, B=200,000,000,000,000 net successor base units and R=25,000,000,000 quote base units, with no team or deductions, fixed supply S+B=1,000,000,000,000,000 and synthetic decimals 6×6. For exact opening x,y the terminal state is x−S,y+R. Constant product gives `xy=(x−S)(y+R)` → `yS=R(x−S)`. Terminal parity says `B(y+R)=R(x−S)`, so `(S−B)y=BR` and `x=S²/(S−B)`. S−B=600,000,000,000,000. Therefore:

| Derived quantity | Exact rational | Conservative integer |
| --- | ---: | ---: |
| Opening effective x | 3200000000000000/3 | 1066666666666666 (floor) |
| Opening effective y | 25000000000/3 | 8333333334 (ceil) |
| Initial actual quote | 0 | 0 |
| Final x | 800000000000000/3 | 266666666666666 |
| Final y | 100000000000/3 | 33333333337 |
| One-shot required principal | 25000000000 | 25000000003 |
| Final spot quote/base | 1/8000 | 33333333337/266666666666666 |
| Principal overshoot | 0 | 3 |
| Terminal parity cross-product (8000y−x) | 0 | 29334 |
| Signed sale shortfall at precisely R principal | 0 | −16001 |

Exact terminal product is `(800000000000000/3)*(100000000000/3) = (3200000000000000/3)*(25000000000/3)` and spot opens at `1/128000`, ends at `1/8000` (16-fold). No virtual quote is spendable actual backing. In the integer case let z=x−S=266666666666666; S=3z+2. The minimum principal to deliver S is `ceil(yS/z)`. Hence `yS/z = 25000000002 + 16666666668/266666666666666`, giving 25,000,000,003. End parity residual = `8000*33333333337−266666666666666 = 266666666696000−266666666666666 = 29334`. The cross-product compares price parity, not constant-product k drift. Unfilled inventory at the unchanged principal R is `ceil(S−xR/(y+R)) = ceil((Sy−Rz)/(y+R)) = ceil(533350000000000/33333333334)` = 16,001 (16,000 times denominator is 533333333344000, strictly smaller than numerator). Thus overshoot, parity residual and shortfall agree with the design and comparison, not a tolerance or authorization.

`idealOpening` and built-in `opening` policies implement the above; `A02 preferred zero-fee differential, per trade in base units` pins both seeds, both finishing debits, spot/parity values and shortfall. The existing run passed. The design's separate synthetic 80-bps example keeps the same integer principal, but gives `g*=ceil(25000000003*125/124)=25201612907`, fee `g*−q*=201612904`. The prior gross multiplied by 124 is 3125000000344 < 3125000000375, proving minimality. For exact policy g*=25201612904, fee 201612904. These are not the zero-fee test and not a selected production fee. Complete preferred fee-bearing assertions are required (finding 003).

## 2. Directed rounding, state and boundaries

Write D=10,000, b=aggregate synthetic basis points, d=D−b>0. `splitFee` gives aggregate F(g)=ceil(gb/D), floors each component then awards the exact difference by descending fractional remainder; stable ordering preserves ties in service/creator/restricted support/pool order. Only bounded remainders (absolute difference <D) and at most four residual allocation positions convert to Number. Net n(g)=floor(gd/D) is monotone with step 0 or 1; least gross reaching integer principal h is `ceil(hD/d)`, reaching exactly h. `rational` reduces with a positive denominator; signed `floor` and `ceil` correct bigint truncation towards zero. For the two built-in policies, positive economic reserves and range of requested output keep the `required` denominator positive.

| Exit (symbol/path) | Expected and static result |
| --- | --- |
| `quote` buy exact-in | Quote fee ceil, delivered token floor of `x*n(g)/(y+n(g))`, capped only at remaining sale. Debit is full requested gross within budget, or disclosed capped gross in partial-fill mode. User receives floor. `exactAmountOut` is fee-unrounded witness capped by remaining allocation, not raw reserve-stage output. |
| buy exact-out | Required principal `ceil(y*t/(x−t))`; gross inverse ceiling; receipt is requested t, no more than sale remainder. User pays minimal gross, hence ceil on both stages. |
| sell exact-in | Gross proceeds floor `y*t/(x+t)`; actual backing reduced by gross, user receives gross less aggregate ceil fee. No silent cap to backing; reject oversell or insufficient backing. User receives floor net. |
| sell exact-out | Least gross h by inverse, bounded by backing; input token debit `ceil(x*h/(y−h))`, bounded by tokens sold; net exactly requested by step-0/1 fee map. User pays ceil; equality to requested receipt is not an extra round-up of proceeds. |
| `budget` / crossing | `grossForNet(required(y,x,remaining))`; minimal closing gross, 0 at sold=S; both buy modes refuse closed sale. Over-cap input refused in bounded/exact-out strategies; partial-fill reports unused input. Terminal sells are hypothetical only. |
| `snapshot` / `spotPrice` / `progress` | Snapshot x=seed.x−sold and y=seed.y+actual backing; validates sale, nonnegative actual quote, product not below opening; successive directed rounding preserves product. Remaining tokens at fixed target use floor; projection uses ceil finishing cost, exact cross-product residual. Spot/progress exact rationals, no display float. `idealPrice` / `recalibrate` return derived rational prices and refuse infeasible S'≤B. |

The numerical rounding directions do not establish execution eligibility. A dust quote can be provisional with zero delivery; no realized debit or state transition allowed. At final sale cap raw floor can exceed sale inventory. `EngineQuote` omits raw reserve-stage witness and incremental cap excess (001). The pure engine marks quotes synthetic/provisional but outward request identity, typed refusal, non-executable reason, per-asset transfers and finality must be separately bound; plain RangeError and `unusedInput` alone are not an execution contract. `check` uses engine-owned state identity; `snapshot` is algebraic reconstruction only, not proof of reachable ownership/history. Product monotonicity cannot supply an authorized surplus owner, a bound on cumulative rounding drift, or native completion/exit liveness.

[Finite boundary scripts](r3-repros/G2-boundary-vectors.synthetic.repro.md) are non-executed. Both policies share the toy S=12,B=3,R=9, 1,000-bps service-only fee and the wide D example (both seeds integral in these examples). Key hand-vector expectations:

- One gross unit: fee 1, principal/output 0, witness 48/13; dust is hypothetical. Buy 5 yields 9 tokens, state (sold,x,y,actual quote)=(9,7,7,4). Sell one yields 0 net with witness 63/80, sell all nine yields 2 net with one actual quote retained after full return. Exact-out buy one costs 2 gross; exact-out sell one quote from buy-5 state costs 3 tokens. No dust execution.
- At that interior state remaining3, gross6 buys2, gross7 buys3 (complete), gross8 is refused. Terminal budget=0; further buys refused; prior reserve product not snapped back to ideal. Earlier rounding leads to actual backing10 rather than target9.
- U=18,446,744,073,709,551,615; §5a D sets a=(U−3)/4, S=2a, B=R=a. x=4a, y=a, k=4a² (>u64); cap a, receipt at a−1 is 2a−2, at a is 2a. Bounded cap rejects even representable gross U; U+1 fails cap too, not a width-specific rejection. Explicit partial-fill at U consumes a, unused U−a. Provider field encoding must independently reject >U, negative, lossy representations; no provider width gate is inferred from the pure bigint calculation. The standalone U fee vector is not a permissible wide-D trade. The existing suite has no pinned wide-D F1 vector (003).

## 3. Property harness non-vacuity and qualification coverage

`engine.synthetic.test.ts` generates B in [2,10000], R in [1,10000], selector in [0,2^32−1], S=3B+1, G=B, T=0, fixed 6×6 synthetic metadata and illustrative rates 60/3/5/12. Buy amount `1+selector%budget(opening)` reaches both dust and positive-output partitions. Sell (full bought tokens) occurs only when buy output positive; exact-out sells only when sell net positive. Exact-out buys likewise conditional. The deterministic finishing test covers cap−1/cap/cap+1, both policies and all explicit crossing modes, including terminal sell and terminal buy refusal. The legacy v1 harness has explicit [1,budget] examples and a positive round-trip guard. It is exercised on the integer-seed toy for both policies; recalibration generates S−1 as a deduction, impossible for positive B. The wrapper's expected infeasible-allocation throw is a refusal regression, not complete v1 seven-invariant success. Contract kit expects 15 vector-needed rows for each policy and two additional exact-policy encoding failures; 17 integer passes and 15 rational passes as reported in A02c.

To check actual seeded input coverage without executing new reproductions, sampled only the unchanged fast-check property arbitraries with `fc.sample(fc.property(fc.bigInt({min:2n,max:10000n}), fc.bigInt({min:1n,max:10000n}), fc.bigInt({min:0n,max:0xffffffffn}), ()=>true), {seed,numRuns})`. Classified each sampled input using §4 opening cap and floor inequalities (not using engine outputs). For rational seeds the denominator is S−B, with x numerator S² and y numerator RB; for integer seeds floor/ceil produce integral x,y. A cap request means the design's minimal g* is reached. Positive sell means the design full reverse trade has strictly positive net after fee. These are expected partitions of the generated input stream, not execution coverage instrumentation or independent full-state comparisons; existing test runs separately passed all their assertions. Counts are cap / positive buy / positive full sell:

| Root seed | Default rational (200) | Default integer (200) | Long rational (2,000) | Long integer (2,000) |
| --- | ---: | ---: | ---: | ---: |
| 0 | 18 / 157 / 125 | 16 / 164 / 143 | 161 / 1606 / 1288 | 122 / 1684 / 1444 |
| 1 | 14 / 167 / 136 | 12 / 171 / 147 | 183 / 1646 / 1311 | 118 / 1719 / 1462 |
| 42 | 20 / 164 / 127 | 11 / 164 / 138 | 177 / 1595 / 1244 | 119 / 1655 / 1395 |
| 20261203 | 22 / 162 / 127 | 7 / 160 / 135 | 185 / 1612 / 1263 | 109 / 1643 / 1385 |
| 2147483647 | 19 / 164 / 129 | 9 / 168 / 140 | 178 / 1627 / 1280 | 124 / 1706 / 1471 |

Concrete seed-0 witnesses: (B,R,selector)=(1735,2,2385654311) → rational S=5206, closing gross3, request3 and positive full sell net1; (3,4,4294967285) → integer S=10, x=14, y=2, cap6, request6 and positive full sell net4. Thus the current generator inputs demonstrably include graduation and both directions, with positive cases in both modes. They are not all dust. But the code doesn't require positive sell counts or graduation counts, and uses self-produced witness inequality rather than independent maximality or full expected state. Conditional branches can lose coverage unnoticed; the existing comparison test only prints its history. See findings 002 and 003. Longer runs don't fix the domain: no seed314159, no explicit specified PRNG option, only 2,000 per seed in long mode (10,000 total per policy, not 10,000 per group per seed/config family), no complete varied decimal/fee/history/width matrix, no independent full-state reference, no full new mutation suite. The design's exhaustive and 100,000 independent comparisons remain unavailable; none of the generated counts qualify a provider.

## 4. Decision fence and runtime export inventory

`package.json` exposes only `.` (`src/index.ts` after build), with type-only F1/F2 exports. No runtime engine/policy export from the root, and the root calls `requireDecision("Q01")` when profile is non-test or F01/F02 enabled. `policy.ts` and `engine.ts` check profile at module entry before usable runtime exports, plus registered test assumptions. `ExactRationalPolicy`, `ConservativeIntegerPolicy`, `idealOpening`, `idealPrice`, `recalibrate` and `createTestEngine` therefore have no non-test admission; every returned engine method is reachable only after test-profile construction. `requireDecision` currently always throws `OwnerDecisionPending`, irrespective of changes to a status entry. Profile parser denies unsupported profiles, including mainnet. `rational.ts` has generic internal rational helpers without its own Q01 check; the literal claim *every exported helper* is gated would be inaccurate, but no helper by itself accesses the F1 engine or a money path and no package subpath exports it. Type-only exports have no runtime effect. No non-test engine activation was identified.

Existing focused tests passed child-process negative import checks for root index, policy and engine in localnet, devnet and invalid mainnet profiles, and package-root enabled F02 refusal in test. F01-enabled root refusal is directly evident in source but lacks a focused existing regression; pin it in the qualification suite. No new bypass probes or reproduction tests were run. All assumed inputs remain test-only, Q01/Q03 remain unanswered, never a non-test profile admission. The default undefined profile resolving to test is the existing explicit design of the profile parser; synthetic outputs retain test/provisional metadata.

## 5. Comparison document

`F1-POLICY-COMPARISON.md` distinguishes two synthetic candidates and opening reserves, actual backing, terminal spot/overshoot/cross-product, sale shortfall and path-dependent rounding; it explicitly says no provider, production representation, fee policy or crossing strategy has been selected. It presents differences in signed units, tells the reader how to rerun the offline report, and leaves G2 and Q01/O3 open. No recommendation or claim of acceptable tolerance. Diagnostic output from the unchanged test agrees with all five history rows in the document (I−R debit, receipt, backing): `(0,−13,0)`, `(0,0,0)`, `(0,0,0)`, `(0,0,0)`, `(2,13,2)`; those rows are not asserted in that test. The later A10c F2 45→109 vs venue 45→38 row concerns different synthetic scale/reserves, not the preferred zero-fee opening or evidence of native agreement. F2/G7 remain out of scope; document is descriptive data only.

## Findings and required follow-up

All entries in [R3-FINDINGS.json](R3-FINDINGS.json) have owner Astra and status open. Monetary relevance denotes future curve qualification, not a currently enabled money path. These are static findings/evidence gaps, not executed failing reproductions. No earlier F13 dispositions changed.

| ID | Severity | Finding / impact | Acceptance evidence |
| --- | --- | --- | --- |
| [R3-G2-001](r3-repros/R3-G2-001.synthetic.repro.md) | medium | `EngineQuote` discards raw reserve-stage floor after a cap and returns only capped unrounded net witness plus cumulative deviation. §5a B raw floor12 vs actual10 and incremental principal excess2/3 cannot be read as separate diagnostics. Numerical cap itself is correct; the evidence/disclosure contract is insufficient. | An independently reviewed diagnostic contract pins both raw and capped witnesses, incremental vs cumulative excess, dust/request/consumption and disposition boundaries. |
| [R3-G2-002](r3-repros/R3-G2-002.synthetic.repro.md) | medium | Current seeds non-vacuous, but the frontier property implementation can pass without required coverage; conditional direction checks and self-witness inequalities don't establish independent floor maximality. Legacy admissible-domain and mutation coverage incomplete for F1. | Each required partition has explicit examples and asserted case counts per seed/config, independent exact inequalities and full witness comparisons, successful valid-domain deduction tests and invalid refusals, original 13 fault checks preserved; new required mutations killed. |
| [R3-G2-003](r3-repros/R3-G2-003.synthetic.repro.md) | medium | Limited pinned A02 zero-fee/finish rows; compared history is diagnostics-only; named one-unit, fee-step and wide boundary coverage incomplete. Changes to the documented per-trade rows can go unflagged. | Independently pin complete §4/§5a finite vectors, explicit fee splits/fee-free and fee-bearing endpoints, request/post-state/receipt witnesses, one-unit/width and cap±1, root F01 flag refusal and the differential rows. Retain separate width qualification obligations. |

Remaining sign-offs: independent F1 reviewer required by G2; a human or third reviewer validates material findings and arithmetic, and reviews frozen test-only reference authorship, specified exhaustive/high-run/independent agreements and full negative-control evidence. Charlie must decide Q01/O3 reserve representation and denomination, Q01 final-fill/cumulative drift bounds and surplus/principal disposition (O4/O16/O23), Q03 quote-side fee rates/basis and residual owner; neither candidate selected. Q08/Q09 governance and evidence policies remain independent blockers for activation. N7 reviewer policy remains unanswered; N8 is already approved, not a decision-needed item. Native runtime G7 needs pinned execution/corpus and external F7 reviewer, not synthetic arithmetic; G8 external security/funded-use audit and Charlie remain separately required. No devnet funds configured; no transaction evidence collected or claimed. Research report BR-2026-12-01-016 unavailable and not used. G2 status is unchanged; review verdict cannot replace any owner, human, external or native sign-off.

## Commands and results

Node 22.23.5, npm 10.9.9. Git read-only status/log/show/diff; branch was clean at start; no Git writes. Existing `npm run build && node --test --test-reporter=tap packages/frontier-curve/dist/test/*.test.js` exited 0 (21 registered / 21 passed / 0 TODO / 0 fail; 1.87 s test time). Existing `BARK_LONG_PROPERTIES=1 node --test --test-reporter=tap packages/frontier-curve/dist/test/*.test.js` exited 0 (21 / 21 / 0 / 0; 5.52 s test time). Generator-only classification described in step 3 exited 0. New Markdown repros remain non-executed. Full workspace baseline from A26 (3958 / 3824 / 134 / 0), with no test changes in this review.

Registers regenerated via `node scripts/handoff-index.mjs` and `node scripts/frontier-status.mjs --write`. Full required offline check: `npm ci && npm run build && npm run typecheck && npm test && npm run test:system && node scripts/e2e.mjs && npm run check` (runner already fetched main; Git writes prohibited). Results recorded below after completion.

| Full-check stage | Result |
| --- | --- |
| `npm ci` | Exit 0; 80 packages installed, 148 audited, 0 reported vulnerabilities. |
| `npm run build` | Exit 0. |
| `npm run typecheck` | Exit 0. |
| `npm test` | 3,958 registered; 3,824 passed; 134 TODO; 0 failed, 0 skipped, 0 cancelled (74.49 s). |
| `npm run test:system` | 76 registered, 76 passed, 0 TODO, 0 failed (42.91 s). |
| `node scripts/e2e.mjs` | 19/19 offline steps passed. |
| `npm run check` | All 64 aggregate gates green. |

The complete command exited 0 on the first full run. Baseline and final workspace counts match; all existing runtime and system expectations unchanged. Green verification means repository checks, not G2 acceptance. Runner owns commit and independent post-commit verification.

## 2026-12-06 — S100 closure verdict (A28)

Reviewed A28 `97ed2ee` against its parent and current HEAD `59a7f8d`. **G2 remains open; two bounded synthetic review findings close.** No provider width, candidate, fee policy or operational authorization is accepted.

| Finding | Verdict and independent evidence |
| --- | --- |
| R3-G2-001 | Closed (model review). Independently reran the original finite fenced script: integer reserve-stage 25/2, raw floor 12, receipt 10, incremental excess 2/3 and cumulative overshoot 1; rational reserve-stage 10 and excess 0. A28 adds the detached raw stage, request/dust and excess witness without confusing the cap entitlement with the reserve-stage output. On the exact archival pre-A28 engine module transpiled in memory, the assertion on `reserveStage` failed (undefined) despite the original numerical controls passing; current code passes. |
| R3-G2-002 | Open — per-seed nonempty buy/sell/graduation partitions and closed-form checks are improvements, not an independent frozen full reference, full per-family history matrix or fault-specific mutation evidence. |
| R3-G2-003 | Closed (model review) for the named finite-vector discrepancy. Original boundary and history scripts ran unchanged and passed; archived pre-A28 dust `request` assertion failed (undefined). Review vector tests pin signed histories, cap neighbors, directed dust, both 80-bps endpoints, fee ties, wide bigint and F01 activation refusal. Pure bigint does not establish provider-width encoding; the wider reference and matrix remain G2-002. |

Reruns: `R3-G2-001.synthetic.repro.md`, `R3-G2-003.synthetic.repro.md`, `G2-boundary-vectors.synthetic.repro.md` fenced scripts, each `BARK_FRONTIER_PROFILE=test node --input-type=module -` exit 0; `packages/frontier-curve/dist/test/review.synthetic.test.js` included in the A28 50/50 focused suite. Exact tests include `R3-G2-001 capped buy preserves raw reserve stage and incremental principal`, `R3-G2-003 one-unit requests, cap neighbors and wide bigint curve`, `R3-G2-003 signed history differences and preferred fee-bearing endpoints`, `R3-G2-003 aggregate fee steps, tie order, high fee and incomplete rates`, `preferred fee at u64 maximum on an independently scaled mathematical curve`, and `F01 activation requires Q01`. See [S100 handoff](../handoff/wave4-100-review-closure-r3-fixes.md).
