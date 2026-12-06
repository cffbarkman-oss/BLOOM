# S90 · Independent G3 F3 model review

Date: 2026-12-06

Gate: G3

Disposition: pass-with-limitations — review completed; G3 model verdict fail on an incomplete synthetic expense projection and independent qualification evidence gaps. Bounded synthetic tests pass, F13-ASTRA-008 independently confirmed fixed, no gate passed.

blocked: R3-G3-001 — full independent binding/refusal matrix absent; require reviewed independent canonical bytes/digests, supported transfer field and scope/terms mutation coverage and complete V2 evidence.

blocked: R3-G3-002 — full state history, concurrency, fault and trusted-clock recovery evidence absent; require independently inspected repeated multi-client schedules, all six fault points, every prefix, receipt permutations and durable selected-store replay.

blocked: R3-G3-003 — SQL template only covers admission subset; require selected-store parity of immutable review, terminal, exposure, resource fence, trusted-clock and latest-tail semantics, with independently qualified constraints and isolation.

blocked: R3-G3-004 — full design Table A–D exact witness matrix, exhaustive/property coverage and independent comparisons absent; require reviewed finite-vector witnesses, per-family/seed coverage and controls, and complete v2 contract evidence. Legacy kit has 17 vector-needed outcomes.

blocked: R3-G3-005 — incomplete Table C all-in expense projection for output withholding; require separately labeled proceeds costs and full expense/reserve/branch-cap evidence while preserving gross debit semantics.

blocked: human or third independent reviewer and integration qualification outstanding; require full oracle/finite-vector, state and replay evidence, F4 terminal and F6/F9 native effect proof and separate G7/G8 external sign-offs. No funded devnet transactions available; synthetic/localnet evidence cannot substitute.

decision-needed: Q03 Owner-approved fee sheet, rounding/dust, funding, recipient and cumulative retry policy; neither synthetic policy selected.

decision-needed: Q08 Owner-approved durable database, isolation, multi-writer and recovery contract; no driver selected.

decision-needed: Q01 Native asset/provider and route qualification remains dependent on owner decision.

decision-needed: Q02 Identity and signing/authority policy remain dependent on owner decision.

decision-needed: Q04 Conduct-dependent fee rule, if applicable, requires owner approval and F11 evidence.

decision-needed: Q05 Eligibility/terms and data schedule require owner and counsel approval.

decision-needed: Q09 Freshness/clock and evidence-source policy require owner decision and independently qualified inputs.

## Steps and files

1. Rechecked transfer schedule, conflict retention, trusted time and F13-ASTRA-008; bounded implementation corrections present. No F13 reopening.
2. Reviewed single-instance reservation CAS and existing race/restart tests; wrote four non-executed synthetic trace assertion scripts in docs.
3. Compared SQL isolation/uniqueness and rollback obligations with journal contract; documented unexpressed semantics and selected-store qualifications.
4. Verified assumptions are admission-restricted to test, root exports no runtime values and both non-test profiles deny; no actual fee sheet/database selected.
5. Compared existing finite waterfall/branch/retry vectors against design Tables A–D only; recorded matched values, expense projection discrepancy and coverage gaps. N8 approved, no general oracle added.

[Review report](../audit/R3-REVIEW-G3.md) · [Findings](../audit/R3-FINDINGS.json) · [Four trace scripts](../audit/r3-repros/R3-G3-002.synthetic.repro.md).

Files: report, finding catalog, five reproduction documents in docs/audit/r3-repros, this handoff, generated handoff/frontier registers. All reviewed code/tests, other handoffs, decisions and gates unchanged. IDs R3-G3-001 through R3-G3-005 open; none newly closed. F13-ASTRA-008 independently confirmed fixed, retains existing fixed catalog status. All evidence synthetic/test or static. No chain calls, keys, funds, transaction construction, signing/sending, database execution or production changes. No expectation changed or tests added/skipped. No new reproduction executed.

## Verification

Before from S89 at 8972016 (F3 from A03c; no F3 test-registration changes since); after from S90 focused/full runs, registration unchanged.

| Suite | Before registered / passed / TODO / failed | After registered / passed / TODO / failed |
| --- | --- | --- |
| Workspace runtime | 3958 / 3824 / 134 / 0 | 3958 / 3824 / 134 / 0 |
| Frontier fees | 11 / 11 / 0 / 0 | 11 / 11 / 0 / 0 |
| System | 76 / 76 / 0 / 0 | 76 / 76 / 0 / 0 |

Focused build and F3 suite 11/11 passed; separate kit exited 0 with 53 cases (36 pass, 17 vector-needed). Offline probes in localnet/devnet verify OwnerDecisionPending for root and six internal modules each; test root has no runtime exports. Runner owns single commit and post-commit check.

On Node 22.23.5 the complete required command (without git fetch) exited 0 on its first run: clean install, build, typecheck, workspace and system counts above, 19/19 offline E2E steps and all 64 aggregate checks. No unexpected failure or skip. The full review verdict remains fail; gate status unchanged.
