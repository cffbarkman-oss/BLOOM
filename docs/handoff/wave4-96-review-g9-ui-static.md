# S96 · Independent G9 R1/R2 static UI review

Date: 2026-12-06

Gate: G9 (open)

Disposition: pass-with-limitations — independent static review complete; G9 model verdict fail for full accessibility/disclosure acceptance, seven open findings; all existing UI tests pass and disconnected fixture-only money boundary is supported. A26 original R2 provenance and scenario fixes independently confirmed. No gate passed.

blocked: R3-G9-001 — R1 scenario prose and project metadata not consistently observation-derived; require validated scoped timestamps, freshness, coverage and provenance with explicit unknown and denial.

blocked: R3-G9-002 — incomplete focus/announcement continuity during route, correction/back and replaced review/case controls; require keyboard and actual AT process evidence.

blocked: R3-G9-003 — compact tables omit visible column context; require preserved visual labels and semantic associations at zoom/reflow with actual AT.

blocked: R3-G9-004 — R2 validated profile and qualification not consistently presented; require separate data-derived provenance and unknown-observation state at point of consumption.

blocked: R3-G9-005 — incomplete R2 aggregate coverage and scope-specific orthogonal stale/partial/read-recovery presentation; require source-bound scoped fixtures and explicit unknown, distinct failure and read-only recovery states.

blocked: R3-G9-006 — R2 form alert not programmatically tied to invalid field; require error association and keyboard correction evidence.

blocked: R3-G9-007 — R1 explicit loss/liquidity risk appears only at review, not before each earlier read-only intent control; require adjacent approved risk/fee/authority language and comprehension evidence.

blocked: human and external independent G9 acceptance — actual AT, target devices and locales, approved art/visual reference matrix, keyboard/zoom/forced colors/time and risk comprehension audits unavailable. Require recorded complete process results against approved matrix.

blocked: release-one devnet buy and matched receipt unavailable; no funded key, no faucet SOL; require separately authorized qualified F3/F4/F6/F9/F14 program, buy review/guard, wallet, eligibility and actual finalized/reconciled evidence. Never sign or send on devnet here. No synthetic substitute.

decision-needed: Q01 Which qualified route and cluster evidence may the UI expose?
decision-needed: Q02 Which identity, wallet/host/device, recovery and independent exit contract is approved?
decision-needed: Q03 Which actual fees, caps, recipient and settlement terms are approved?
decision-needed: Q04 Which conduct and moderation policy and appeal scope may be disclosed?
decision-needed: Q05 Which counsel-approved scope, eligibility, privacy, warning/consent and disclosure copy applies?
decision-needed: Q06 Which support, moderation and independent reviewer assignments apply?
decision-needed: Q07 Which listing/appeal/relisting disposition and admission policy is approved?
decision-needed: Q08 Which host, persistence, isolation, scoped DTO and integration contract applies?
decision-needed: Q09 Which evidence sources, coverage/freshness and model policy apply?
decision-needed: Q12 Which user segments and device priorities may be qualified?
decision-needed: Q13 Which approved Night Orchard token/art/licence, IA, device matrix, locales and visual golden references apply?
decision-needed: Q14 Which optional alert/embed features may be approved (remain off)?
decision-needed: N7 Which human/independent/external sign-offs are required before release?

## Steps and files

Reviewer GPT-6.2-Sol; implementation author GPT-6.2-Astra. Clean review input 7b4a0a3. Report [R3-REVIEW-G9.md](../audit/R3-REVIEW-G9.md).

1. Static per-screen/state matrix all ten R1 and eleven R2 screens, shared semantics, labels, contrast, keyboard, focus, reduced motion and error/empty/read conditions. A19/A20 STOPs followed by fixture implementations A19b/A20b, all screens present; no actual approved Q07 appeal disposition or devnet flow.
2. A26 original F13-ASTRA-009/010 bounded synthetic fixes confirmed by source and existing regression runs; F13 catalog independent-review annotations, fixed status retained. F13-ASTRA-011 separate compliance receipt review remains pending for G10. Data-derived R2 stale/partial scenario and badge supported, with new R1/R2 qualification/display gaps in findings. No prior handoff altered.
3. Ordinary app does not supply a consent port; public release entry refuses Q13; disconnected GET-only loopback fixtures, no wallet, signer, submission, retry, or money action. Isolated test host synthetic reservation only, no transfer. All real money paths remain closed.
4. Existing focused web Node and Chromium UI/accessibility suites passed; no executable repro, new test, code or expectation change.
5. Report lists required human assistive-technology, device, locale, visual reference, counsel and owner approval. Gate remains open. BR-2026-12-01-016 unavailable; no inference from missing research.

Files: report, R3 catalog with seven open owner-Astra findings, seven non-executed Markdown acceptance specifications under docs/audit/r3-repros, F13 catalog two review annotations only, this handoff, generated handoff and frontier status registers. R3-G9-001–007 open, F13-ASTRA-009/010 fixed and independently confirmed only within original synthetic scope; F13-ASTRA-011 pending independent review. No other audit/F16 or gate status changed. No app, package, program or workflow source edited.

## Verification

Registered / pass / TODO / fail. Before workspace/system from S95; focused before counts from A26 and unchanged reviewed source.

| Suite | Before | After |
| --- | --- | --- |
| Workspace runtime | 3958 / 3824 / 134 / 0 | 3958 / 3824 / 134 / 0 |
| Web Node | 16 / 16 / 0 / 0 | 16 / 16 / 0 / 0 |
| Web Chromium | 8 / 8 / 0 / 0 | 8 / 8 / 0 / 0 |
| System | 76 / 76 / 0 / 0 | 76 / 76 / 0 / 0 |

Focused build plus 16 Node and 8 Chromium tests exit 0; item command used cached Chromium and A18 environment: `FONTCONFIG_FILE=/tmp/a18-fonts.conf LD_LIBRARY_PATH=/tmp/a18-libs/usr/lib/x86_64-linux-gnu npm run test:browser -w @bark/web`. No rebaselining. Full check command (runner owns fetch): `npm ci && npm run build && npm run typecheck && npm test && npm run test:system && node scripts/e2e.mjs && npm run check`. Exited 0 on first full run (Node 22.23.5 / npm 10.9.9): clean install, build, typecheck, runtime and system totals above (zero skipped/cancelled), offline E2E 19/19, all 64 aggregate gates passed. Runner owns single commit and post-commit rerun.
