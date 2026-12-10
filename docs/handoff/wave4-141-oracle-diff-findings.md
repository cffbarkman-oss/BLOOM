# Wave 4 — 141: Oracle differential findings

Date: 2026-12-07 (Stockholm). Review entry: `4229cb3`, lane A
`frontier/round4-sol-2026-12`. Introducing change: `self`
(pending runner commit). GPT-6.2 Sol is a different-model reviewer of
the checked-out implementation, not an external reviewer or approver
(N7/N8). Test-only synthetic data; no venue or payment qualification.

Disposition: pass-with-limitations — full retained per-area synthetic comparison and disagreement accounting; existing aggregate entry scope, coverage and evidence limitations and design questions remain open.

## Steps, files and tests

1. Ran `node scripts/oracle-diff.mjs`: nine agreements; its generated
   `docs/audit/R4-ORACLE-DIFFS.json` is byte-identical. Ran the F2–F5
   per-area checks; added `scripts/oracle-diff-f1.mjs` and
   `docs/oracles/f1-diffs.synthetic.json` for all 44 fixed F1 vectors.
   The original aggregate entry is not edited. New
   `scripts/oracle-diff-round4.mjs` checks all six report files and
   generates `docs/oracles/round4-diff-index.synthetic.json`.
   `f1-diff.test.ts`: *F1 report is current and retains the entire
   synthetic fixed-vector cohort* and *F1 report refuses non-test
   profiles before importing implementation*; both failed first with
   the missing script. F1 compares the exposed test-only curve
   projection (state, fees, debit/receipt, principal and stage); exact-out
   continuous debit is explicitly not comparable to the exposed
   receipt witness, and sell inventory/backing refusal is grouped.
   No oracle adjusted to match implementation.
2. Categorized every disagreement in the generated review index.
   `round4-diff.test.ts`: *round-four differential index is current
   and covers triage of every disagreement* and *round-four differential
   index refuses explicit non-test profiles* (2 failing first with
   missing runner, 2 passing after). The index requires exact cohort
   counts and a unique disposition for every disagreement, rather than
   accepting new results silently. No demonstrated oracle arithmetic
   error; no changes to oracle equations.
3. Created `docs/audit/R4-FINDINGS.json`, ten open Astra-owned,
   money-moving-area observations; two ordinary arithmetic/output
   observations and eight comparison coverage gaps. The latter do not
   establish unsafe implementation behavior. New
   `docs/audit/r4-repros/check-reported-evidence.synthetic.mjs`
   verifies the recorded synthetic evidence for each ID, including
   direct arithmetic/report witness comparisons for 001 and 003.
   It accepts an ID or `--check` (all IDs). It does not execute
   security-sensitive state transitions or reproduce vulnerabilities.
   *round-four open finding register matches recorded synthetic report
   evidence* in `round4-diff.test.ts` checks the registers and report
   evidence. No preexisting R4 register to assert against; the
   failing-first missing-runner tests cover the new index dependency.
4. Created `docs/audit/R4-RESOLUTIONS-SOL.json`: all five requested
   R3 verdict rows, full-vector counts and explicit limitations.
   Register test: five expected IDs; all remain open. A verdict row
   cannot establish semantic qualification.
5. This handoff and `docs/oracles/README.md` summarize counts,
   projection restrictions and commands. Static prose cannot have
   a failing-first executable assertion. Privacy evidence rows are
   from the candidate generator for the two new nonstore scripts.

## Summary (synthetic only)

| Area | Agree | Disagree | Total | R3 verdict |
| --- | ---: | ---: | ---: | --- |
| Rational smoke | 9 | 0 | 9 | Separate original report |
| F1 | 44 | 0 | 44 | R3-G2-002: oracle-available, implementation agrees on 44/44 vectors |
| F2 | 416 | 140 | 556 | R3-G7a-003: disagreements 001–002 |
| F3 | 67 | 68 | 135 | R3-G3-004: disagreements 003–006 and one design question |
| F4 | 568 | 55 | 623 | R3-G4-002: disagreements 007–009 and two design questions |
| F5 | 23 | 4 | 27 | R3-G5-002: disagreement 010 and two design questions |
| F1–F5 subtotal | 1118 | 267 | 1385 | All remain open |
| Including rational smoke | 1127 | 267 | 1394 | Report rows, not independent qualification cases |

F3 full input vectors: 46/114 agree; additional 21/21 exposed-stage
projections agree. F4 full input vectors: 559/598 agree; additional
9/25 narrow classification projections agree. The supplemental rows do
not replace full rows. F2 planning 356/356, DBC zero-fee test adapter
60/100, fee-bearing DBC 100 unavailable (retained as disagreements).
F5 21/24 period rows and 2/3 limited history rows agree.

## Triage and follow-up

All 267 disagreements are assigned to the following mutually exclusive
cohorts in the generated index. Of these, 259 are grouped into open
implementation findings (including coverage gaps) and eight await
design clarification. A gap is not a demonstrated unsafe execution.
No oracle-error was substantiated. No native/operational input or
authority was inferred.

| Area/cohort | Rows | Classification | Follow-up |
| --- | ---: | --- | --- |
| F2 terminal price boundary | 40 | R4-ORACLE-001 arithmetic discrepancy | Review ordinary synthetic cap arithmetic against curve-engine §3 and §5a.2 F. |
| F2 fee-bearing | 100 | R4-ORACLE-002 coverage gap | Comparable synthetic fee-stage projection, not native qualification. |
| F3 A/B full waterfall | 21 | R4-ORACLE-003 output contract | Exact ideal composition witness (§4.3(3)); exposed amounts agree. |
| F3 Q03 policy | 3 | R4-ORACLE-004 coverage gap | Represent constrained residual policy, feasible domain; fee sheet still unapproved. |
| F3 inverse zero | 1 | doc-ambiguity | Pure-helper domain question below. |
| F3 C | 14 | R4-ORACLE-005 coverage gap | Complete branch-qualified outcome and evidence contracts (§4.4). |
| F3 D | 29 | R4-ORACLE-006 coverage gap | Complete synthetic journal and reason-coded projections (§4.5–4.6). |
| F4 scalar unresolved vocabulary | 3 | doc-ambiguity | Preserve unknown/unavailable distinction? |
| F4 scalar invalid boundary | 2 | doc-ambiguity | Structured refusal or boundary exception? |
| F4 scalar scope/manifest | 7 | R4-ORACLE-007 coverage gap | Full evidence/obligation inventory (§4.3). |
| F4 journal | 41 | R4-ORACLE-008 coverage gap | 25 full, 16 supplemental overlapping disagreements; complete state/evidence projection (§4.2–4.4). |
| F4 V1 admission vocabulary | 2 | R4-ORACLE-009 coverage gap | Comparable migration vocabulary (§4.5). |
| F5 missing opening/effective policy | 2 | R4-ORACLE-010 coverage gap | Pending-rights or explicit refusal projection (§4.4–4.6). |
| F5 mid-period policy | 1 | doc-ambiguity | Prospective policy choice below. |
| F5 history quarantine | 1 | doc-ambiguity | Conservative refusal remains; scope and clearance below. |

### Design questions

decision-needed: F3 pure inverse zero — fees-and-consent.md §4.3(3–4):
should the pure inverse reject target zero or return mathematical zero
while the quote and consent boundary rejects? Need reviewed pure helper
contract; no effect/consent at zero.

decision-needed: F4 scalar availability — reconciliation.md §5a.2
V08/V12: must the computed scalar result distinguish unavailable
from unknown when both remain unresolved? Need typed result semantics;
missing is never zero or safe.

decision-needed: F4 invalid base units — reconciliation.md §5a.2 V10:
should invalid units yield structured unresolved or an exception at
the typed boundary? Need reviewed explicit rejection contract; no
relaxation.

decision-needed: F5 effective time — claims-ledger.md §2 F5-O6,
§4.4 and §4.6: which prospective split-effective-time policy governs
mid-period earnings, occurrence timing or whole-period boundaries?
Need qualified prospective notice/boundary policy. Keep refusal.

decision-needed: F5 quarantine — claims-ledger.md §4.5/invariant 21:
what is the affected quarantine scope and what qualified correction
or clearance permits a disjoint later period to proceed? Need reviewed
scope and clearance criteria. Keep implementation quarantine. None of
these questions overrides the already recorded owner answers.

### Blocked items and removal evidence

blocked: outside lane A — replacement of the existing
`scripts/oracle-diff.mjs` and corresponding existing test with a
single all-area JSON output needs an exact existing-script scope grant.
Original report regenerated unchanged; new scoped combined review index
checks every existing per-area report plus F1. Remove with explicit
grant, updated full-vector contract and green tests.

blocked: outside lane A — actual workspace admission under
`packages/oracles` still requires a forbidden workspace-graph update
in `docs/architecture.md`. Staged project continues to run under the
existing npm test glob; remove with graph/admission scope and checks.

blocked: execution-level vulnerability reproductions — security-sensitive
comparisons retain grouped review evidence and remediation requirements.
No new exploit or vulnerability reproduction scripts. The safe evidence
checker verifies the recorded reports rather than exercising such
behavior; independently scoped safe diagnostic evidence and review are
necessary to qualify the coverage gaps.

blocked: full independent qualification — R3-G2-002, R3-G3-004,
R3-G4-002, R3-G5-002 and R3-G7a-003 remain open. F1 fixed shared
projection is not complete independent property/mutation coverage;
F2 needs qualified native parity, fee/deduction and reverse trade strata;
F3 needs complete outcomes, retry/clock/durability and approved economics;
F4 needs complete evidence, journal and qualification matrix; F5 needs
complete ledger source/lot, rights and durability evidence. The eight
coverage-gap findings are tracked for Astra follow-up. No funds or
devnet signing; recorded execution evidence needing SOL unavailable.
Critical gates stay pending external reviewer: other-model-family
review plus named human sign-off per N7, not supplied here.

IDs closed: none. IDs left open: R4-ORACLE-001 through R4-ORACLE-010
and the five R3 IDs above. No production gate passes inferred.

## Registers and gates to register after rebase

New tests under staged glob; no changes to existing tests or expectations,
no new dependencies or runtime exports. Register full combined index and
its report-only evidence check after rebase if approved; do not modify
`scripts/check-all.mjs`. Original per-area reports stay separate.
No network, real funds, credentials, transaction construction or send.

## Verification

Baseline S140 runtime leaf counts. Five new tests passed in focused run.

| Suite | Before registered / pass / TODO / fail | After registered / pass / TODO / fail |
| --- | --- | --- |
| Workspace runtime | 4576 / 4435 / 141 / 0 | 4581 / 4440 / 141 / 0 |
| System (included in workspace) | 82 / 82 / 0 / 0 | 82 / 82 / 0 / 0 |
| Offline E2E steps | 19/19 | 19/19 |
| Aggregate gates | 73/73 | 73/73 |

Runner command (fetch intentionally omitted):

```sh
npm ci && npm run build && npm run typecheck && npm test && npm run test:system && node scripts/e2e.mjs && npm run check
```

First full command: unit and system suites passed at the counts above;
E2E passed 19/19. Aggregate check stopped at an ordinary-prose
secret-scan false positive. Clarified that sentence; standalone scan
then passed. No scanner or allowlist change. Original/per-area reports,
combined index and evidence checks passed.
Second full command: primary suites passed again. Aggregate stopped
at the stale attack-surface inventory for the two new scripts. Ran
its generator; all 16 gates from review attack surface onward passed.
**Final exact command: exit 0.** Workspace: 4,581 registered,
4,440 pass, 141 TODO, zero failed. System: 82/82; E2E: 19/19.
All 73 aggregate gates passed. Runner owns post-commit verification.
