# S92 · Independent G5 F5 claims-ledger review

Date: 2026-12-06

Gate: G5

Disposition: pass-with-limitations — independent bounded synthetic review complete; F13-ASTRA-001 and 007 confirmed fixed; G5 model verdict fail on incomplete contract, authorization, recovery and F10 evidence. No gate passed.

blocked: R3-G5-001 — twelve contract kit cases remain vector-needed and seven original scaffold rule registrations remain TODO; require richer reviewed interfaces and independently verified case witnesses.

blocked: R3-G5-002 — full independent conservation/period/history matrix incomplete; require independently checked funded zero-holder and notice/replay cases, bounded P/P2 case/strata inventory and complete §5a.5 prefix-state coverage. N8 permits test-only independent checks; no new generalized oracle or executed reproduction.

blocked: R3-G5-003 — all-state-changing-call independent role/refusal matrix not established; require approved authenticated role/evidence interfaces and independent deny/positive coverage for observation admission, reservation and new-effect authority, retaining historical reconciliation. Existing bounded defensive tests pass; no new unauthorized-effect probes.

blocked: R3-G5-004 — snapshot plus separately persisted tail and durable history/authorization recovery unavailable; require reviewed Q08 selected-store contract, independent latest-head, historical authority evidence, fresh-process and durable-boundary results. Entire-journal restore, matching snapshot import and lane mismatch refusal pass.

blocked: R3-G5-005 — full scoped-read/F10 qualification unavailable; require independently reviewed labelled read/projection and P13 integration matrix, authorized real F10 finality and matched source/destination/all-residual deltas. No paid promotion observed in reviewed synthetic paths. Devnet transaction evidence unavailable (no funded key, no send); synthetic/localnet artifacts do not qualify.

blocked: human accounting, external native delivery/custody/authority reviews and counsel sign-off pending; require independent full qualification and approved scope. BR-2026-12-01-016 unavailable; require supplied research record for any dependent qualification.

decision-needed: Q01 Which route, asset and authority are approved?
decision-needed: Q02 Which beneficiary/wallet identity and instruction authority policy is approved?
decision-needed: Q03 Which fee sheet, allowed allocations, funding, timing, holder, charge, correction and settlement policy is approved?
decision-needed: Q05 Which eligibility, counsel, privacy and evidence retention policy is approved?
decision-needed: Q06 Which payment and incident roles are named and separately authorized?
decision-needed: Q08 Which datastore, isolation, recovery and durable authority contract is approved?
decision-needed: Q09 Which complete qualified holder history, valuation and evidence sources are approved?

## Steps and files

1. Reran both existing benign F13 Markdown checks (1/1 each), all five A24 history regressions including 1,000 seeded schedules, and reviewed shared clock and detached provenance. F13-ASTRA-001 and F13-ASTRA-007 independently confirmed fixed within original scope; catalog fixed disposition retained and reviewStatus updated, no previous handoff changed.
2. Independently rechecked printed design amounts (22 controlled, creator 7, thirds 9/10/10, holder allocations 91/16 and 117/16, notice boundaries and zero-holder pending 13); existing P/P2 oracle and package tests passed. Non-executed finite worksheet includes mid-period split and zero-holder acceptance witnesses. Full coverage remains incomplete.
3. Inspected every state-changing session method, existing absent matrix, one-use grant and payment-role refusal tests. Independent authenticated role/evidence operation matrix incomplete; no new unauthorized-effect reproduction. Non-test routes remain denied.
4. Reviewed and ran existing full-history restore, matching snapshot/checkpoint import, lane mismatch and torn-prefix tests. Snapshot-plus-tail and qualified durable process recovery are not implemented at this seam.
5. Confirmed synthetic-only delivery, raw observed/unknown evidence status and terminal synthetic claim; no observed paid promotion. Four kit cases pass, twelve vector-needed; both P13 planning configurations retain F5 claim-settlement and cross-fund-enforcement not-covered. F10 and broader scoped status qualification remain limitations.

[Review](../audit/R3-REVIEW-G5.md) · [R3 findings](../audit/R3-FINDINGS.json) · [F13 findings](../audit/F13-FINDINGS.json). R3-G5-001 through R3-G5-005 open; original F13-ASTRA-001 and F13-ASTRA-007 confirmed fixed. Files: report, two findings catalogs, five docs-only non-executed acceptance specifications under docs/audit/r3-repros, this handoff and generated handoff/frontier registers. No implementation, test expectations, other handoff, owner decision or gate changed. N8/N9 approved; no other assumed answers. No keys, signing, sending or chain effects. All runtime evidence synthetic/test.

## Verification

Before from S91 at 718be5d (frontier ledger from A24, no registration change since); after from focused/full verification. Counts registered / pass / TODO / fail.

| Suite | Before | After |
| --- | --- | --- |
| Workspace runtime | 3958 / 3824 / 134 / 0 | 3958 / 3824 / 134 / 0 |
| Frontier ledger | 45 / 45 / 0 / 0 | 45 / 45 / 0 / 0 |
| System | 76 / 76 / 0 / 0 | 76 / 76 / 0 / 0 |

Focused build, unchanged package suite 45/45, both original F13 benign repros and unchanged kit command (4 pass, 12 vector-needed) exited 0 on Node 22.23.5 / npm 10.9.9. Both P13 harness commands exited 0, 14 scenarios / 4 passes / 22 checked assertions / 10 not-covered each. The full required command (without runner-owned fetch) exited 0 on its first run: clean install, build, typecheck, workspace and system counts above (no skips or cancellations), offline E2E 19/19 and all 64 aggregate gates passed. No scope-outside changes remain from the unchanged gate selftests. Runner owns the single commit and post-commit rerun.
