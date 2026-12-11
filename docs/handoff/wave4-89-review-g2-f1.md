# S89 · Independent G2 F1 model review

Date: 2026-12-06

Gate: G2

Disposition: pass-with-limitations — review complete for both policies; G2 model verdict fail on qualification-evidence gaps. The A02 derivation matches, existing tests pass, and no gate is passed by this review.

blocked: R3-G2-001 — cap/rounding stage diagnostics incomplete; independently reviewed full raw/capped witness and incremental/cumulative disposition regressions would remove the finding.

blocked: R3-G2-002 — required per-seed/config coverage and independent optimality/fault controls missing; a reviewed admissible harness, explicit coverage counts, and independent finite vector checks with the original structural controls preserved would remove the finding.

blocked: R3-G2-003 — design boundary/vector matrix incomplete; pin the hand-derived fee, one-unit, exact graduation, wide bigint and full differential rows with state/request/fee witnesses and provider width as a separate qualification obligation.

blocked: §5a frozen independent reference, exhaustive matrix and 100,000 comparisons not available; require independently authored and frozen test-only reference evidence, the specified case/seed counts and zero unexplained discrepancies.

blocked: v1 kit has 15 vector-needed rows per policy and two exact-policy encoding failures; require a reviewed rational-state kit and complete vectors. Legacy deduction domain must distinguish valid and invalid deductions (R3-G2-002).

blocked: Independent human or third-reviewer sign-off is outstanding; require review of this report, findings and complete qualification evidence. Native G7 and external G7/G8 sign-offs remain separate, not supplied by this review.

decision-needed: Q01 Reserve representation, production denomination, graduation/final-fill policy, endpoint/cumulative drift and surplus disposition require written owner approval; no selection made.

decision-needed: Q03 Quote-side fee policy, fee sheet and residual ownership require written owner approval; both fee schedules considered here are synthetic illustrations.

## Steps

1. Hand-derived both opening/terminal vectors including principal overshoot, parity drift and fixed-target shortfall; compared the regression and comparison document.
2. Audited directed rounding at all four quote modes, fee split/inverse, cap, budget, residuals, and bigint width; wrote finite non-executed boundary scripts in docs only.
3. Checked existing property groups, deterministic seed coverage and v1 limitations. Sampled the unchanged generators only and classified their inputs using the design's closed forms. No new reproduction was executed.
4. Reviewed root/package export map, test-only internal policy/engine admission and existing non-test refusal tests. No money path enabled or modified.
5. Compared the data-only comparison document with the existing per-trade test diagnostics. Neither candidate recommended. Report includes remaining sign-offs.

[Review report](../audit/R3-REVIEW-G2.md) · [Findings](../audit/R3-FINDINGS.json) · [Boundary scripts](../audit/r3-repros/G2-boundary-vectors.synthetic.repro.md).

Files: the report, catalog, three finding reproductions and one boundary script under docs/audit; this handoff and regenerated handoff/frontier registers. Reviewed source/tests, other handoffs, decisions and gates unchanged. IDs R3-G2-001 through R3-G2-003 open, none closed. All evidence synthetic or static, test profile only; devnet transaction evidence unavailable/not required for model review. No chain calls, keys, funds, signing, sends or production changes. No existing expectation changed. N8 is approved; no general money oracle added. All gates remain open.

## Verification

Before from A26 handoff at a21a2e8; after from S89 full check (unchanged test registration).

| Suite | Before registered / pass / TODO / fail | After registered / pass / TODO / fail |
| --- | --- | --- |
| Workspace runtime | 3958 / 3824 / 134 / 0 | 3958 / 3824 / 134 / 0 |
| Frontier curve | 21 / 21 / 0 / 0 | 21 / 21 / 0 / 0 |
| System | 76 / 76 / 0 / 0 | 76 / 76 / 0 / 0 |

Focused build and regular/long curve suites passed (21 each; long mode uses 2,000 cases per seed per policy). The complete required command exited 0 on its first run (`npm ci`, build, typecheck, workspace/system, 19/19 offline E2E steps, all 64 aggregate gates). Full verification results in report. Runner owns the single commit and post-commit check.
