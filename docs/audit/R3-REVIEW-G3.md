# G3 — Independent F3 review (round 3)

Date: 2026-12-06. Reviewer: GPT-6.2-Sol, distinct from GPT-6.2-Astra, the author of the reviewed implementation. **Verdict: fail** for G3 qualification. The bounded synthetic transfer and in-process reservation tests pass; the Table C expense projection is incomplete, and independent full-vector, lifecycle and durable-store qualification is missing. This is model-review evidence only. G3 remains open; no fee sheet, database, route, money path, or owner decision is selected.

## Scope and method

Reviewed HEAD `8972016` (round-2 head `d7704ce` plus round-3 changes). A03's original STOP was a missing atomic store. A03b (`dbc3281`) supplied that store but STOPped on the historical register check; A03c (`3fc9af8`) re-recorded the implementation and repaired conflict provenance. Other changes after A03b in the reviewed paths are `5f341da`, `1e8c7e4`, `9ae2178`, `4498789`, and `a21a2e8` (integration, compliance and associated tests). Review is of the current tree, not the original STOP tree.

Files: all seven `packages/frontier-fees/src/{waterfall,outcome,terms,quote,guard,consent,store}.ts`, `src/index.ts`, package manifest, `sql/0001_f3_consent.sql`, all seven files under `test/`, and `scripts/frontier-fees-kit.synthetic.mjs`. Read the A03b/A03c and S89 handoffs, handoff/status/open audit registers, F13 findings, Research's round-2 review, [F3 design](../frontier/fees-and-consent.md) (§4.3–4.6, §5a Tables A–D and acceptance thresholds), gate and assumption/decision registers and the referenced gate helpers. Scope excludes implementing any store, computation or integration changes.

Static symbol-by-symbol review; checked published design literals and their closed forms only. Existing offline tests and kit rerun unchanged; independent checks of non-test import denials only (no connections). The docs-only reproduction scripts are **non-executed defensive acceptance specifications**: finite assertions on detached synthetic evidence or source contracts, not attack simulations, executable mutation sequences or a general oracle. N8 is approved for independent test-only checks, but no general money oracle is added here. Evidence is synthetic/test or static, never qualification of funded, localnet or devnet effects.

## 1. Recheck A03b corrections and F13-ASTRA-008

| Item | Observation and disposition |
| --- | --- |
| Transfer schedule and immutable review | `priceTerms` calculates four named charged categories, explicitly excluded synthetic categories, separate gas/reserve asset, net minimum, gross and cost fields. `matchTerms` checks transfer/other and asset and compares all four derived disclosure fields using the canonical codec. `reconstructReview` checks sheet version, expiry and recovery account, includes the complete disclosure, detached terms and scope in a domain-separated hash; `verifyStoredReview` rederives the review on grant load rather than trusting cached projections. Existing scope, clock, recipient and compliance tests give affirmative/negative controls. The bounded A03b correction is present; not a full V2 wire, native receipt, role/source or effect authority proof. The existing fixture uses the same pricing helper as the reviewed implementation, so it cannot establish independent review parity for all fields. |
| Conflict evidence | `reconcile` retains the original terminal, detaches and appends distinct conflicting terminal evidence, refuses additional conflicting closure, and deduplicates repeated conflicts. `state` closes a conflicted operation; reservation checks inspect touched resources across operations. Existing tests verify one original terminal plus one conflict, closure and shared-funds refusal. This is distinct from authoritative F4 receipt completeness, which the port assumes. |
| F13-ASTRA-008 | Independently confirmed fixed in the bounded contract, not reopened. New Conflict includes its own synthetic/test envelope; legacy conflict keeps its anchored bytes. `restore` checks externally retained anchor before publication; `history` renders missing legacy profile as unknown and does not invent a synthetic flag. The new regression checks detached current/legacy checkpoint envelopes, rejection of mismatched anchors, duplicate conflict, freeze and shared resource fence; focused suite passes. The existing F13 catalog's fixed disposition stands. |
| Trusted time | At commit and `verifyExposure`, trusted safe integer observations cannot decrease; update of high water occurs before subsequent expiry/validity checks. Checkpoint binds `highTime` to the anchor. Table D test denies rollback after an expired observation, and exercises height, valid-hash, generation and independent expiry gates. This is an in-memory monotonicity check, not a qualified clock, persisted denied-observation transaction, or complete interleaving/exposure/restart proof. |

R3-G3-001 records the remaining independently checked binding matrix gap; the three historical A03b corrections are not treated as absent.

## 2. Concurrency and recovery

`commitReservation` clones the command, builds its fingerprint, validates a snapshot of the append-only journal, yields and retries if the immutable head changed. It rechecks the head after time and policy callbacks, then compares/publishes without an intervening await/callback. This supports serial publication at a single JS instance, not a cross-process transaction or durable lease. Refusal/replay is distinct from a new reservation; only a committed grant/ordinal appears in history. `replay` returns status subject to the current compliance/terms gate.

| Required trace | Existing result from focused suite | Unqualified extension |
| --- | --- | --- |
| One grant, multiple contenders | One batch of 100 contenders, exactly one committed; original status replay, changed fingerprint refused. | Same-key concurrency, explicit independent consume/ordinal counts and per-prefix histories; 2/10/100 workers × at least 100 repetitions each. |
| Two operations, shared funds | Two 60-unit requests with a synthetic 100-unit balance; one commits; refreshed-resource-version loser denied. | Distinct processes/clients; distinguish insufficient funds from unresolved-source fence (existing broad funds assertion); sponsor/physical aliases, independently counted loser and holds. |
| Same key after crash | Before/after append fault callbacks and detached checkpoint; old or corrupt anchor refusal, replay only when prior commit exists, one hold/history after recovery. | Actual durable failure/restart, latest-tail and predecessor fencing, other four design fault points plus grant/issuance and exposure markers. |
| Rollback of trusted time | Expired observation retained; lower trusted time denied. | Across checkpoint and selected-store restart, exposure/authority generation and failure interleavings; no hold cleared by expiry. |

See [non-executed four-trace specifications](r3-repros/R3-G3-002.synthetic.repro.md). These preserve outputs/invariants rather than creating a new effect path. There is no independently authored full state model, 5,000 histories or exhaustive two-asset bound domain, all 24 receipt permutations, or independent serial-order verification. Table D's deterministic tests do not establish possible-handoff absence or actual terminal evidence. This is a bounded test success with R3-G3-002 open.

## 3. SQL contract

Read `0001_f3_consent.sql` (DDL, PostgreSQL parity trigger convention and commented driver-neutral admission transaction); did not run it against a database or choose an engine.

| Obligation | Static agreement / outstanding semantics |
| --- | --- |
| Isolation and rollback | SERIALIZABLE transaction, explicit all-row-count-or-rollback rule, exact nonempty reviewed resource set, CAS versions, fresh transaction after uniqueness/serialization abort. Atomic grant consume, operation advance, hold/result insert and aggregate available/budget changes match the in-memory **reservation subset** if all these host obligations actually hold. |
| Uniqueness and immutability | command PK, grant uniqueness on result, operation/ordinal uniqueness, per-command/resource hold PK; reviewed gross PK, FKs and result/hold/gross append-only trigger/revoke convention. The store also rejects duplicate reviewed digests and reconstructs immutable grants; DDL does not itself enforce unique digest or a sealed complete reviewed schedule. |
| Lifecycle and resource identity | No complete terminal/incident/quarantine/conflict, operation state advancement after terminal, disputed/unresolved shared-resource fence, or atomic retained exposure/handoff marker contract in the text. Cap/available arithmetic is necessary, not sufficient to fence unsettled resources. Physical funding-source identity/alias resolution and semantic milestone/message uniqueness are outside the shown schema. |
| Current authority and time | Host comments require current trusted time/hash/context/generation/identity and recheck before commit. SQL cannot itself establish authenticated current clock, full review/terms/gate binding, or persist a monotonic high-water observation when a reservation transaction rolls back. |
| Crash continuity and type fidelity | No independently retained latest-tail anchor, predecessor fencing, atomic terminal accounting, driver-specific bigint exactness/width and recovery evidence. Trigger/role privileges, actual isolation/retry semantics and replay access policy need qualification on the eventual selected host. |

Conclusion: isolation and primary uniqueness obligations are aligned in intent, **not full store parity**. R3-G3-003 remains open. Require Q08 decision, actual durable implementation and multi-writer qualification; a SQL comment is not proof of an enforced invariant.

## 4. Assumptions and fail-closed policy boundary

`ASSUME-Q03-SYNTHETIC-FEE-SHEET` and `ASSUME-Q08-ACID-STORE` catalog profiles include test/localnet/devnet as applicability, not admission. F3's `guard.ts` calls `requireDecision("Q03")` for every non-test import, requires the fee-sheet and deny-effectful assumptions; store constructor additionally requires the ACID-store assumption. `index.ts` exports a type only and requires decision for non-test or an enabled F03 flag; entry export map exposes only the root. Current `requireDecision` throws regardless of status. Offline import probes verified both non-test modes refuse the root and all six checked internal runtime modules with `OwnerDecisionPending`; test root exports no runtime values. Q03/Q08 remain unanswered in decisions.json. The fixture is synthetic/provisional/test; no approved fee sheet, operational data source or database driver present or selected. Existing compliance test also verifies current matrix at quote, commit and replay and terms predating consent. Legacy `isConsentValid` is an advisory projection, not authorization or atomic consumption.

## 5. Design Tables A–D only

Reviewed the literal `vectors.synthetic.ts` values against §5a and the implementation's exact grouped ceil (net floor), stage order and stable largest remainder. No external prices, provider rates, or generalized oracle. Each row below is **synthetic**.

| Table | Design expected vs existing assertion/inspection |
| --- | --- |
| A — common grouped | At gross 0/1/2/125/126/208/209/9999/10000/10001 the (charged,net) pairs are (0,0)/(1,0)/(1,1)/(1,124)/(2,124)/(2,206)/(2,207)/(80,9919)/(80,9920)/(81,9920). All literal allocations and totals match, including the decreasing pool allocation at 208→209. At M=2^64−1, charged 147573952589676413, net 18299170121119875202 and design's four component allocation values match the literal fixture. Exact 126 component fractions tested; no float money. Reverse inverse 124→125,125→127,9920→10000,net(M)→M and predecessor/refusal checks match. Tie, zero, 9999-bps, cap and minimum probes align. |
| B — distinct planning schedules | Six-decimal sequential charge 7991840, net 992008160; common charge 8000000, net 992000000. Two-decimal sequential charge 800, net 99200; LP exact 14898/125, payable 120; gross 100000 minimal, predecessor net 99199. Ideal sequential rate 49949/6250000 vs two-decimal payable rate 1/125 per design. Existing tests assert the integers and LP fraction, selected benchmark and priority 1/1/2, one full gas 12 and unknown null. Staging is hashed but both helper variants use the same synthetic version. No independent distinct-sheet/reverse-stage binding test. |
| C — branches | Expected gross vectors (X,G) = (0,0),(0,10),(1000,10),(1000,40),(500,40); receipt absent, absent, 1995,1995,997. Existing branch tests match and leave incurred empty; separate minima refuse redistribution across recipients. Table's conservative caps X:1000/G:40 and reserve G:30 are separate from expense. `outcome` models only a branch, not an entire mutually exclusive schedule. Its expense projection includes outgoing charges only; output withholding Y:5 or Y:3 remains in receipts but not in expense. Missing complete all-in expense/bearer projection (R3-G3-005); no evidence that an executable multi-payer transfer is enabled. |
| D — budget traces | One-use first reservation, committed-only rebuild, gas-only failure (G:10), subsequent gross G:40 at cap 50 vs 41 refused, two no-effects exhaust count, partial closure (500,40), incident actual (1001,41) retained and closed, missing actuals hold retained. Existing tests check selected prefixes, single terminal dedup, exact spend/hold values, recovery checkpoints, expiry and rollback. The design's all-prefix identity, recovery gross accounting, full possible-handoff/receipt order and independently established F4 terminal facts remain unqualified. |

The literal numeric rows checked agree. Coverage is materially less than §5a: A exact fractions are checked at 126 and B LP fractions, not every component/stage witness; B reversed distinct sheet not tested; C expense, reserve and complete branch cap matrix not asserted; D missing exhaustive witness families. Existing property loop uses five pinned seeds (0,1,42,20261203,2147483647), 10,000 iterations per seed split evenly between two fixed schedules (50,000 total, 25,000 per policy); its closed-form net checks, conservation, nonnegativity and DUT inverse predecessor are useful, not an independent full-allocation comparison or the specified stratified matrix. No exhaustive gross 0..20,000 or 51,456 small-rate grid, independent canonical/monetary/state comparisons or fault-control validation. R3-G3-004 tracks these gaps. The v1 kit asserts 53 cases: 36 pass, 17 vector-needed, no fail/frontier-pending. Its atomic-consumption port explicitly refuses because v1 lacks a reservation request; no vector-needed row counts as a pass.

## Findings and required follow-up

All new findings are open, owner astra; none requires enabling an effect path. Reproductions are non-executed, docs-only, synthetic evidence specifications. Findings distinguish a static projection discrepancy from incomplete qualification coverage.

| ID | Severity | Finding / evidence required for closure | Reproduction |
| --- | --- | --- | --- |
| R3-G3-001 | medium | Full independent review binding/refusal matrix absent. Pin independently derived review bytes and digests and one-field/evidence controls (including supported transfer projection, terms, scope and expiry), detached storage and valid control; require V2 binding schema and F9/F6 authority evidence separately. | [spec](r3-repros/R3-G3-001.synthetic.repro.md) |
| R3-G3-002 | medium | Single-process races/faults are not full Table D independent history or selected-store evidence. Supply repeated multi-client schedules, independent prefix assertions, all six faults, receipt permutations and monotonic clock continuity. | [four trace scripts](r3-repros/R3-G3-002.synthetic.repro.md) |
| R3-G3-003 | medium | SQL template matches only reservation subset; document/qualify full immutable grant, terminal, resource fence, temporal, exposure and durable replay semantics in selected Q08 store, including database constraints, roles and exact numeric types. | [spec](r3-repros/R3-G3-003.synthetic.repro.md) |
| R3-G3-004 | medium | Incomplete independent deterministic/exhaustive and property vector coverage. Supply all finite Table A–D witnesses, stage order and sheet identity tests, required independent per-property/seed/strata counts and controls, full v2 kit evidence. | [spec](r3-repros/R3-G3-004.synthetic.repro.md) |
| R3-G3-005 | medium | Table C expense projection omits cost borne from withheld output (still present in receipts); supply typed explicit proceeds expense and full branch expense/reserve/cap assertions without adding Y withholding to payer X/G debit. This is a synthetic disclosure discrepancy, not observed monetary loss. | [finite vector](r3-repros/R3-G3-005.synthetic.repro.md) |

F13-ASTRA-008 verified fixed; status unchanged. Prior F13 and G2 findings unchanged. All F3-O1–O28 retain their design status.

## Remaining sign-offs and gate verdict

**fail** for G3 model review qualification. An independent human or third reviewer must sign the complete oracle/finite-vector, replay and state-model evidence, verify findings resolved and agree final §5a thresholds (F3-O15/O24). Written Charlie answers Q03 (fee policy and recipient/funding/rounding/retry rules) and Q08 (durable store and isolation/recovery) are required; neither candidate selected. Q01/Q02/Q04/Q05/Q09 remain open where native provider, signing/authority, conduct, eligibility and evidence/freshness are required; written owner/counsel approvals and independent F2/F4/F5/F6/F9/F10/F11/F12/F14 integration and external G7/G8 reviews remain distinct. Qualified F4 terminal facts, F6 native parity and F9 exposure fencing are not supplied by the synthetic port. No devnet funds or transaction evidence, and no native qualification by this report. Do not mark G3 or any other gate passed.

## Verification

Node 22; focused `npm run build && node --test packages/frontier-fees/dist/test/*.test.js` exited 0, registered/pass/todo/fail 11/11/0/0. `node scripts/frontier-fees-kit.synthetic.mjs` exited 0 (its explicit 53/36/17 assertions). Static import denial probes described in step 4 exited 0. No new reproductions executed. Full runner verification is recorded in the handoff after completion.

Required verification command (runner's git fetch omitted because .git is read-only):

```sh
npm ci && npm run build && npm run typecheck && npm test && npm run test:system && node scripts/e2e.mjs && npm run check
```

Clean install, build and typecheck exited 0; workspace TAP 3958 registered, 3824 pass, 134 TODO, 0 fail/skip/cancel; system TAP 76/76, 0 TODO/fail; offline E2E 19/19.

Full command exited 0 on the first run under Node 22.23.5, including all 64 aggregate checks. Reproduction documents were neither compiled nor executed. These successful repository checks do not establish G3 qualification.

## 2026-12-06 — S100 closure verdict (A28)

Reviewed A28 `97ed2ee` against its parent and current HEAD `59a7f8d`. **G3 remains open; the Table C synthetic projection defect closes.**

- **R3-G3-005 closed (model review).** The original worksheet uses illustrative projected-field names; independently adapted its assertions to the current typed `outcome` for all five documented Table C branches. Gross X/G, net receipts, separate debit and withheld-proceeds expenses with basis, reserve recovery, empty incurred, synthetic/profile all match (5/5). Pre-A28 `outcome.ts` transpiled in memory failed the withheld R/Y expense/basis assertion although gross and net passed. Current waterfall regression `Table C source, recipient, charges and recoverable reserve per branch` passes. Gross maxima X 1000/G 40 are unaltered; no new debit or incurred claim inferred.
- **R3-G3-001 open:** additional V1 leaf and stage-order assertions are useful but approved V2 schemas and independently derived canonical bytes/refusal evidence are unavailable.
- **R3-G3-004 open:** exhaustive small gross/rate additions are bounded tests, not independent qualification of all per-policy Table A–D stages and seventeen deferred kit witnesses.
- **R3-G3-002 and R3-G3-003 open, decision-needed Q08:** the store remains an in-process checkpoint/append model and SQL a template, not a selected durable service. No owner choice or SQL lifecycle parity accepted.

The `waterfall.synthetic.test.js` and `store.synthetic.test.js` focused suites under `packages/frontier-fees/dist/test/` passed as part of the 50/50 A28 run. F13-ASTRA-008's original static worksheet passed again and `conflict recovery preserves explicit and unknown provenance` remains green, preserving the original bounded S90 closure. See [S100 handoff](../handoff/wave4-100-review-closure-r3-fixes.md) for the decision fence and remaining evidence.

Decision fence evidence: the root and internal fee store child imports each refused with `OwnerDecisionPending` in localnet and devnet. `guard.ts` checks the test lane at import, `index.ts` calls Q03 on non-test/F03 activation, and the store requires the Q08 ACID-store assumption. Tests `one-use and shared source races against the store contract`, `before and after publication crashes replay from detached committed checkpoints` and `Table D review scope, hash, independent expiries, last height, rollback and generation` passed; the trusted expiry observation remains monotonic and the original hold is preserved. Full Q08 evidence needs 2/10/100 independent workers ×100 race repetitions and six durable-cut traces, plus selected driver/isolation/role/integer and lifecycle parity. These are not executable failing-first tests with the current unselected store. The original F13-ASTRA-008 static assertions also failed against `3fc9af8^` (missing explicit conflict fields), confirming the historical defect.
