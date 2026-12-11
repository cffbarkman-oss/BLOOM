# S95 · Independent G8 F9/F10/F11 pre-review

Date: 2026-12-06

Gate: G8 (remains open)

Disposition: pass-with-limitations — model review completed; G8 funded-use verdict fail on incomplete human-display/shared authorization, absent settlement implementation and independent qualification. F9/F11 bounded synthetic suites and three original F13 checks pass. No gate passed.

blocked: R3-G8-001 — exact message binding supported, but human-visible review/independent device, host, custody and exit proof absent. Require a canonical approved F3/F6 review manifest and independent wallet display and scope conformance, custody/retention and device qualification.

blocked: R3-G8-002 — one fixture reservation slot, not a globally shared durable F3/F4 authority and recovery contract. Require selected-store atomic consumed grant, physical-budget/obligation and isolation proof; all-stage process-loss and reconciliation evidence.

blocked: R3-G8-003 — not reviewable: A14c missing. A14 stopped before program/client/fallback/tests, so no executable settlement withdrawal/overdraw verification. Require implemented and independently reviewed exact program binary, authority/deployment graph, segregated fee-only lots, permanent replay protection, complete F4/F5 evidence and denial/atomicity qualification. The shipped destination and non-test profiles remain fail-closed.

blocked: R3-G8-004 — F11 synthetic observation consistency cannot independently qualify complete historical outcomes or efficacy. Require independently matched population/receipt evidence and coverage/uncertainty plus preregistered independent harm/availability evaluation.

blocked: R3-G8-005 — detached F11 window does not receive the full row provenance validation. Require typed provenance and point-of-consumption validation for all independent exported evidence layers.

blocked: External G8 security and human review of exact builds, binaries, deployment procedures, transitive authority/key-custody graph and remaining F16 dispositions; require independent audit and written release sign-offs. Devnet transaction evidence requiring SOL unavailable (no funded signer, no devnet send). BR-2026-12-01-016 unavailable; supply authorized full text and licence review if relevant.

decision-needed: Q01 Which approved route, mint/configuration and custody restrictions may be independently qualified?
decision-needed: Q02 Which wallet/host/device, identity, custody and independent exit policy may be qualified?
decision-needed: Q03 Which fee ownership, rates and segregated backing rules are approved?
decision-needed: Q04 Which written conduct policy, controls, exceptions, windows, thresholds and appeals are approved?
decision-needed: Q05 Which counsel-approved eligibility, privacy and effect scope rules apply?
decision-needed: Q06 Which independent payment, security and incident owners are assigned?
decision-needed: Q08 Which shared durable store, isolation and governance contract applies?
decision-needed: Q09 Which observation sources, freshness and independent evidence/finality policy apply?
decision-needed: Q13 Which accessible human-review/display/device scope is approved?
decision-needed: Q14 Which optional control scope may be approved (remains off)?
decision-needed: N7 Which independent model/human and external sign-offs are required?

## Steps and files

Reviewer GPT-6.2-Sol; implementation author GPT-6.2-Astra. Clean review input f4a79b9. Component static reviews and independent integration, see [G8 report](../audit/R3-REVIEW-G8.md).

1. F9: closed synthetic legacy/v0 message format, exact digest and signed message/signature verification, scoped session/account/capability/clock/height and cluster before each exposure, compliance hooks and one-use fixture reservation, transient wire and no persisted application keys supported. Actual displayed-vs-signed parity and shared authority/recovery/custody qualification outstanding.
2. F10: contract reviewed, deny-by-default destination sole shipped native port and synthetic-only coordinator; M17/M19 verify deny boundary. A14c not yet landed and A14 STOP-recorded, so executable withdrawal/overdraw checks not reviewable. No inferred safety, no native money effect.
3. F11: original F13-ASTRA-004/005/006 static or benign synthetic metadata assertions rerun independently, all pass; existing runtime synthetic regressions pass. Independent confirmation of original fixes recorded in F13 register, fixed statuses retained. Q04 activation remains denied for each option/entry/profile. Fresh report matches documented V8 (10 units, top share 4/5, HHI 19/50, one pattern; full availability 1/5 assigned and 1/3 eligible). Synthetic report incomplete (eight unmatched rows) and native evidence unavailable. No control activation.
4. External packet and human/Charlie decisions enumerated in report. All G8 release prerequisites remain open; no owner or candidate selection.

Files: report, R3 findings catalog, five non-executed defensive acceptance worksheets under `docs/audit/r3-repros/`, F13 catalog independent-review annotations only, this handoff, generated handoff and frontier status registers. R3-G8-001–005 open, owner Astra. F13-ASTRA-004/005/006 remain fixed and independently confirmed for original synthetic defect; no prior handoff altered. F9 O1–O21, F10-01–33 and F11-01–34 remain open; prior audit/F16 statuses unchanged. Existing tests and source unchanged, no new oracle or operational reproductions. No mainnet, devnet signing/sending or real funds. No test expectation changed.

## Verification

Registered / pass / TODO / fail. Before workspace and system counts from S94; focused per-package counts from existing registered suites at the unchanged review head.

| Suite | Before | After |
| --- | --- | --- |
| Workspace runtime | 3958 / 3824 / 134 / 0 | 3958 / 3824 / 134 / 0 |
| F9 wallet | 17 / 17 / 0 / 0 | 17 / 17 / 0 / 0 |
| F6/F11 Solana | 16 / 16 / 0 / 0 | 16 / 16 / 0 / 0 |
| F8 destination/coordinator | 22 / 22 / 0 / 0 | 22 / 22 / 0 / 0 |
| System | 76 / 76 / 0 / 0 | 76 / 76 / 0 / 0 |

Focused build and 55 tests exit 0, original F13 benign assertions 3/3, report command exit 0. Full runner command (omitting runner-owned fetch): `npm ci && npm run build && npm run typecheck && npm test && npm run test:system && node scripts/e2e.mjs && npm run check`. Exited 0 on the first full run, on Node 22.23.5 / npm 10.9.9: clean install, build, typecheck, workspace and system counts above (zero skipped/cancelled), offline E2E 19/19, all 64 aggregate gates passed. Runner owns single commit and post-commit rerun.
