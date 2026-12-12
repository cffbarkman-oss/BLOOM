# N14 unsent local transaction support draft

26 October 2026. New bounded overnight authorization only; $0 additional authorized spending. Implementation candidate frozen for independent review. No Phase A, Q1–Q6 or production stage activation.

The existing local Activity surface now prepares one selected synthetic creator/trader evidence draft, with a human-readable summary and complete redacted export preview. The source record's identity survives unknown outcomes and reconciliation. Selected evidence changes block an old export; the user refreshes and previews again. Draft generation/download do not dispatch a reducer action, append a journal record, clear a reservation, retry a transaction or submit a case.

The canonical implementation is [support-draft.mjs](../../../../../../phase-a/launchpad/overnight/interface/support-draft.mjs), with the existing interface's server and a separate modal component. [Reuse receipt](../../../../../../phase-a/launchpad/overnight/interface/SUPPORT-REUSE.json) pins exact source bytes from base `4fc1fe0029994c3082314fdfe1e29e3779753058`: N14 frontier, the preserved support policy, T6, help H10–H12, accepted creator/trader adapters, lifecycle and browser helper. No new dependency, framework or support backend was adopted.

## Evidence and privacy boundaries

- Creator curve data retains its historical zero migration deduction, illustrative fees and historical 10% cashback fixture label. Direct-funded creation remains a separate fixture. Neither is presented as Configuration A qualification or a current production charge.
- Trader evidence is the separate scripted fixed-price mock. Recorded quote/asset/cost fields are copied; no new economic, compensation or loss calculation occurs.
- Drafts distinguish review-only, submitted, unknown, simulated confirmed and simulated failed states. Actual unknown values remain null; reserved is not paid. Current fixtures do not contain partial fills and the draft explicitly says so rather than manufacture partial evidence.
- Evidence projection includes only the selected operation's allowlisted scalar data and receipt/event references. It excludes raw journal requests, tokens, filesystem paths, unrelated creator/trader records and archived studies. Common sensitive text patterns are redacted; arbitrary secret recognition is not guaranteed. No real private records are permitted in this study.
- Input is text only, safely escaped in summaries and rendered via textContent in the exact export preview. Source labels, missing authenticated funding/finality and not-submitted limits accompany the draft.
- The export returns the exact reviewed snapshot after selected-evidence freshness validation. An unrelated state update does not invalidate a still-current selected record. Actor/selection is a local study control, not real identity verification. There is no case ID, live support route, guarantee, assessment, decision, appeal submission or payment.

## Validation

`node --test phase-a/launchpad/overnight/interface/*.test.mjs`: **30 passed**, including nine new support tests. They cover missing records, both creator paths, creator unknown/reconciliation, trader review/submitted/unknown/confirmed/failed records, source labels, buy/sell asset direction, extra-secret/unrelated-history omission, sensitive pattern filtering, selected versus unrelated changes, archival supersession, accessor/unexpected request rejection and endpoint boundaries. A real temporary journal test hashes every directory file and compares state before/after preview/export: all bytes, version, reservations and balances remain unchanged. A changed selected outcome returns a conflict instead of exporting stale evidence.

`node phase-a/launchpad/overnight/interface/support-check.mjs`: **nine actual-browser groups passed**. They include keyboard/AX modal naming and initial/return focus; unknown reservation evidence; script/image-shaped text rendered literally; redacted preview/download equality; stale export blocked after external reconciliation; selection/description invalidation; delayed preview and close/reopen/refresh races; 390px layout with no horizontal overflow; Escape clears ephemeral content; loopback-only requests and no runtime exceptions. The sole expected network error is the deliberately stale export's 409 response. [Results and capture hashes](../../../../../../phase-a/launchpad/overnight/interface/SUPPORT-CHECKS.json).

`node phase-a/launchpad/overnight/interface/check.mjs`: existing actual-browser creator/trader/restart/keyboard regression passed without rewriting its historical evidence. The unchanged financial model/source qualification suites were not rerun. New desktop and mobile captures were visually inspected; existing captures/core/model bytes remain unchanged. Browser/profile, harness and temporary journal directories are closed/removed by the checks.

## Limits and next action

This is an unsent local read-only prototype, not production support/privacy/security or financial qualification. Actual staffed coverage, public support promises, receipt authentication, case handling, payment authority, native devices, locales and participant gates remain unestablished/unrun. Corrections of owed balances, recovery and additional compensation stay separate; draft preparation does not change approved rights, economic settings or independent-review requirements.

Next action is the existing independent review of this frozen candidate. Any correction remains narrow and separately committed. No further task, permission, vendor contact, funding, deployment, merge or publication follows automatically.
