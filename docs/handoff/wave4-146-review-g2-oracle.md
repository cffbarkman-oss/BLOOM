# Wave 4 — 146: Independent G2-r4 F1 curve re-review

Date: 2026-12-07 (Stockholm). Clean entry `238e80c6`, lane A
`frontier/round4-sol-2026-12`. Reviewer GPT-6.2 Sol, author
GPT-6.2 Astra; introducing change `self` (pending runner commit).

Disposition: pass-with-limitations — independent F1/F2 report rerun, finite-family discrepancy derivation, signed parity and both-policy composition reviews complete; existing F2 discrepancies and coverage gaps, complete F1 independent qualification and external review remain open.

Gate: G2-r4 — pending external reviewer. G2, G7/G7a and G4 likewise
pending external reviewer. Full acceptance verdict fail; bounded
pass-with-conditions (model review) for synthetic F1 agreement and
re-integration. No gate passed.

## Steps and files

1. Ran existing F1 and F2 oracle-diff checks; F1 44 agree / 0
   disagree, F2 416 agree / 140 disagree (356 planning agreements,
   60 DBC agreements, 40 price-coordinate disagreements and 100
   unavailable fee-bearing rows). Original rational smoke 9/9.
   Derived the preferred opening/terminal arithmetic and all 40
   retained differences and 100 unavailable comparisons by finite
   family from §3/§5a; checked the existing report values. Same
   R4-ORACLE-001/002 as S141, not duplicate findings.
2. Reviewed A10c rounding directions and independent report delta
   signs. Current DBC and LaunchLab 446/441 rows; signed cross-column
   pairs 578/563, within-policy rounding witnesses 492/482; direct
   independent buy-policy projections 732/722 and reverse exact-in
   comparisons 80/80; all
   checked signs, bounds and asset labels consistent. Synthetic F2
   parity report passes; no native or recorded qualification.
3. Confirmed A22c uses actual F1 engine with both policies, separate
   adapter column, projected debit/receipt flowing into F3/F4 and
   graduation. Independent staged oracle verifies fixed worksheet,
   9920 principal, 4960 base, terminal price 4; both opening reserves
   integral, no deviation. Original composition suite passes. No
   inference of policy equivalence on fractional seeds.
4. Updated the existing R3-G2-002 resolution row, preserving ID,
   agree/total, synthetic and open status. A28 and S136 partial
   evidence corroborated; complete acceptance remains unsatisfied.

Files: [review report](../audit/R4-REVIEW-G2-r4.md),
[finite-family arithmetic note](../audit/r4-repros/G2-r4-dbc-boundaries.synthetic.repro.md),
`docs/audit/R4-RESOLUTIONS-SOL.json`, this handoff and generated
registers. Existing R4-ORACLE-001/002 finding rows, report-only
reproductions and all other register rows unchanged. No new finding
ID, no code/expectation edits, no new tests, runtime exports,
dependencies, gate wiring or secret allowlist changes.

## Blocked items and removal evidence

blocked: complete F1 independent qualification — R3-G2-002 remains open. Need the design §5a complete exhaustive domain, per-group/seed/config high-run matrix, 100,000 full independent comparisons with 25,000 mixed histories, continuous exact-out debit witness, independently checked complete state and fault-specific mutation evidence.

blocked: legacy F1 contract coverage — rational state/seed representation, reviewed admissible deduction domain (not infeasible S′≤B), fifteen deferred vector rows per policy, two exact-policy v1 seed contract cases and native field qualification require owning contract changes and reviewed coherent independent vectors; outside lane A. No existing checks weakened.

blocked: R4-ORACLE-001 and R4-ORACLE-002 — 40 synthetic terminal-coordinate discrepancies and 100 unavailable fee-stage comparisons confirmed; need owning Astra correction and complete comparable fee-stage model. Reviewed code is read-only; no duplicate finding IDs or new execution-level reproduction.

blocked: native and recorded execution qualification — need pinned provider family, venue-exact atomic-unit and signed delta/fee/migration evidence, reverse/fee/deduction and native mode/segment boundaries, qualified actual execution corpus and exact post-state; synthetic comparisons do not count. Devnet transaction evidence needing SOL unavailable, never sign or send.

blocked: outside lane A — actual oracle workspace admission requires an explicit grant to regenerate the forbidden architecture graph; staged project remains built/tested. Aggregate original differential entry still restricted; exact script scope grant plus full report contract needed to replace it. Per-area reports rerun successfully.

blocked: pending external reviewer — N7 non-GPT reviewer and named qualified humans, N5 independent reproduction and named human sign-off, complete qualified native evidence and Charlie applicable configuration/release approvals remain. Q01 R decision and N8 authorize only model direction/test oracle, not execution. Q03 fee sheet (0.68% gross provisional), named payments owner and independent approver, counsel matrix, procurement, custody, public release and mainnet execution remain held.

IDs closed: none. R3-G2-002 and R4-ORACLE-001/002 remain open; all
prior R3 and R4 findings retain their statuses. Existing tests and
expectations unchanged. No new gate to register after rebase.

## Verification

Baseline S145 counts unchanged.

| Suite | Before registered / pass / TODO / fail | After registered / pass / TODO / fail |
| --- | --- | --- |
| Workspace runtime | 4581 / 4440 / 141 / 0 | 4581 / 4440 / 141 / 0 |
| System (included in workspace) | 82 / 82 / 0 / 0 | 82 / 82 / 0 / 0 |
| Focused curve + E2E + staged F1/F2 | 108 / 108 / 0 / 0 | 108 / 108 / 0 / 0 |
| Long curve | 31 / 31 / 0 / 0 | 31 / 31 / 0 / 0 |
| Offline E2E steps | 19/19 | 19/19 |
| Aggregate gates | 73/73 | 73/73 |

Focused clean install/build, F1/F2/rational differential freshness,
F2 synthetic report, combined 108-test suite and long curve 31-test
suite exit 0. Independent original composition suite 9/9. All evidence
is synthetic, test profile. No actual chain reads, funds, keys, signing
or sending. Full check command (fetch omitted per runner):

```sh
npm ci && npm run build && npm run typecheck && npm test && npm run test:system && node scripts/e2e.mjs && npm run check
```

**Full exact command: exit 0.** Clean install, build, typecheck,
workspace and system suites pass at the counts above; offline E2E
19/19; all 73 aggregate gates pass including commit scope, protected
regions, secret scan, privacy map, review surface and generated
registers. Handoff index, frontier status/assumptions, audit status
and R3 audit status regenerated with their scripts; only handoff
index changed. All other generated inventories remained current
under aggregate checks. Runner owns commit and independent
post-commit verification.
