# S97 · Independent G10 F14 compliance review

Date: 2026-12-06

Gate: G10 (open)

Disposition: pass-with-limitations — independent source review complete, model verdict fail for universal F14 coverage and approval-boundary qualification; six open findings. Existing wrapped synthetic tests pass and F13-ASTRA-011 original receipt fix independently confirmed. No gate passed.

blocked: R3-G10-001 — ambient execution-profile denial not established for standalone Sol 60 predicate; require explicitly test-only evaluation boundary, independent non-test refusal assertions and no authority promotion. No new arbitrary-input bypass probing; static source and existing tests only.

blocked: R3-G10-002 — direct recon listing, community, scheduler, feed/search and promotional read not wired; require S102 integration including direct replay, scoped old content, withdrawal and current policy worker tests.

blocked: R3-G10-003 — privacy HTTP/worker rights, status, retention and restore binding incomplete; require approved per-purpose scope/schedule, independently qualified adapters and zero unapproved disclosure/disposal plus restored tombstone/hold/rights evidence.

blocked: R3-G10-004 — synthetic host matrix not independently bound to every subject/action/role, trusted time, approved copy, recipient, policy generation and shared effect fence; require authenticated approved scope and current-generation denial/revocation/obligation-preservation evidence.

blocked: R3-G10-005 — frontier identity association and synthetic migration output lack qualified purpose/stage/publication approval. Require separate attached collection, effect and current publication authority at actual host and outbox; no native activation.

blocked: R3-G10-006 — adjacent notification, legacy alert, embed/reporting, support and legacy host paths lack blanket F14; require complete authorized host/channel inventory and scope/retry/withdrawal evidence without weakening separate fences.

blocked: native F10 program/client not reviewable: A14c missing. Require separately authorized, independently reviewed native settlement backed by qualified delivery/rights evidence. No funded key, no devnet sign/send and no devnet transaction receipt; no synthetic substitute.

blocked: human/external G10 counsel, privacy/security and integrated workflow acceptance unavailable; require authenticated counsel + Charlie scope approval, all linked F14 OPEN decisions, independent route/worker/current-generation tests and qualified actual host/processor/restore evidence. No BR-2026-12-01-016 supplied.

decision-needed: Q05 Which per-entity/per-service/party/channel matrix, terms, evidence, beneficiary, refusal/rights, privacy/retention and governance scope does counsel and Charlie approve?
decision-needed: Q01 Which qualified route and native protection/settlement scope applies?
decision-needed: Q02 Which identity, wallet/host, eligibility evidence and recovery/exit contract applies?
decision-needed: Q03 Which exact fee, beneficiary and settlement rules apply?
decision-needed: Q04 Which conduct/moderation and promotion policy applies?
decision-needed: Q06 Which responsible reviewers and payment/security/incident authorities are assigned?
decision-needed: Q07 Which listing/appeal/admission and removal scope applies?
decision-needed: Q08 Which qualified durable store, worker and host contracts apply?
decision-needed: Q09 Which evidence and freshness/data-source scope applies?
decision-needed: Q13 Which actual disclosure, accessible presentation and locale scope is approved?
decision-needed: Q14 Which optional controls and channels may be authorized (remain off)?
decision-needed: N7 Which independent human and external sign-offs are required for release?

## Steps and files

Review input `855d5ae` clean. GPT-6.2-Sol independent reviewer of Astra-authored integration and receipt implementation; Sol 60 interface compatibility inspected, not independent authorship qualification. [Report](../audit/R3-REVIEW-G10.md).

1. Inventory frontier/recon effect, publication, identity, retention, direct worker and read entry families; distinguish checked wrappers, indirect composition, separate denial-only paths, historical observations and absent implementation. S102 still needed. No operational external host invoked.
2. Source review of profile, Q05, loader, evaluator, term and retention gates; existing profile/refusal and synthetic control tests. Outer Astra hooks deny before effect admission outside test. Standalone pure Sol 60 synthetic predicate lacks ambient profile check; no actual non-test authorization claimed. No novel bypass attempts; defensive source-contract acceptance specifications only.
3. Reran original F13-ASTRA-011 benign metadata-only repro, 1/1; immutable lane, synthetic flag and profile and original terms fields validated. Existing A26 receipt and non-test refusal regressions pass. F13 catalog independent review annotation only, fixed status retained.
4. Counsel packet covers Q05 A–I and code dependency map; linked OPEN register needed for explicit conflicts/reporting, external partners/wind-down, withdrawal/reimbursement rights. Counsel and owner approval not present; F14-01–31 open.

Files: report, R3 catalog (six open owner-Astra entries R3-G10-001–006), six non-executed Markdown acceptance specifications under docs/audit/r3-repros, F13 catalog annotation, this handoff and generated handoff/frontier status registers. No production code, package, app, program, workflow, previous handoff, test or expectation change; no existing gate/AUD/F16 status changed. No authored new executable reproductions. G10 open.

## Verification

Registered / pass / TODO / fail. Before workspace/system from S96; focused before same unchanged suite at review head.

| Suite | Before | After |
| --- | --- | --- |
| Workspace runtime | 3958 / 3824 / 134 / 0 | 3958 / 3824 / 134 / 0 |
| Focused compliance, fees, ledger, wallet and gates | 128 / 125 / 3 / 0 | 128 / 125 / 3 / 0 |
| Original F13 harmless metadata assertion | 1 / 1 / 0 / 0 (A26) | 1 / 1 / 0 / 0 |
| System | 76 / 76 / 0 / 0 | 76 / 76 / 0 / 0 |

`npm run build` and `node --test --test-reporter=tap packages/{compliance,frontier-compliance,frontier-fees,frontier-ledger,frontier-wallet,frontier-gates}/dist/test/*.test.js` exited 0 (128/125/3/0, no skipped/cancelled). Original F13-ASTRA-011 documented command passed. Full runner command: `npm ci && npm run build && npm run typecheck && npm test && npm run test:system && node scripts/e2e.mjs && npm run check`. Exited 0 on the first full run (Node 22.23.5 / npm 10.9.9): clean install, build, typecheck, workspace and system totals above (zero skipped/cancelled), offline E2E 19/19, all 64 aggregate gates passed. Runner owns fetch, commit, push and post-commit check.
