# P01 independent save-boundary corrections

26 October 2026. Narrow correction of frozen `aaf1ce1b1b7afa4303c3e3777a9e4eb84d13bf15`; independent closure pending. Original source, result JSON, screenshots and source/evidence receipts remain historical at canonical integration `e324031` and are not rewritten.

## Findings and changes

1. **Successful write, unavailable confirmation:** native localStorage.setItem completed, then getItem threw. Actual stored revision1/interval5 differed from still-unconfirmed in-memory revision0, but the prior message incorrectly said “saved bytes retained.” No loss or false success was demonstrated. Now a failed/mismatched post-write confirmation produces an explicit “may have written / unconfirmed” state, retaining the current chart view. Save is blocked, including a forced handler invocation. Unavailable/canceled/stale reread cannot clear uncertainty. The existing saved-workspace Review and explicit Apply establish the actual baseline before another overwrite. No rollback, automatic extra Save, stored schema change or financial state is added. The uncertainty flag is local UI state; normal browser reload retains its existing verified-startup restore behavior and makes no automatic write.
2. **Older pending import after outer Save:** an earlier held pane File.text could finish after outer Save and replace its captured visible presentation. The original single-chart Save already invalidates earlier imports. The narrow pane bridge now exposes the same existing `invalidatePresentation` claim; outer Save claims each pane's newer intent before capturing its snapshot. Releasing the older file cannot replace that snapshot. Parser, history, drawing/study controls and legacy formats are unchanged.

Neither correction changes the server, renderer, workspace/presentation schema, data model, journal, origin/iframe permissions, account boundaries or resource allowance. `server.mjs` stays SHA-256 `0240b6707ab74db32ba2c2ab39a4a54c3288a8f5e1efe8e37ee018782472d7f2`.

## Exact evidence

- Unchanged independent save-uncertainty repro: review commit `ee298589a420ee22d672198cdcf39477496b65da`, SHA-256 `bd4de68a026cf012d619ee634ea73394b1594e8615654103d3232279dae3e211`, now exits0. `REVIEWER-REPRO-CORRECTED.json` retains actual saved/current state and honest unknown feedback.
- Unchanged independent held-import repro: SHA-256 `2bb7915acb8192f864ae27e670eac6933ee549d9b95a2d4a405c6e8e0729eee7`, now exits0. `IMPORT-RACE-REPRO-CORRECTED.json` retains before/after state. Initial raw failures/errors for both findings are preserved separately as `INITIAL-*`.
- `device-save-confirmation-check.mjs`: four focused browser groups pass. Actual successful write followed by failed confirmation; current-view retention and forced overwrite refusal; unavailable/canceled/changed reread remains blocked; fresh valid Review+Apply resolves the baseline, after which one deliberate Save advances the correct revision. No browser/console/blocked requests.
- `device-source.test.mjs`: one source-integrity check passes, including altered active bytes rejection. New `SOURCE-SAVE-CONFIRMATION.json` verifies unchanged original `SOURCE-INTEGRATION.json` against canonical `e324031`, all original runtime hashes at that commit, explicit current app/workspace hashes and unchanged reused contracts. It does not exempt changed active code or overwrite old hashes.

Focused commands use the same explicit admitted bundle path as the initial candidate. No480-test rerun, new package, provider/financial call, external delivery, signing, deployment, spending or new resource is involved. Existing desktop/mobile/compatibility results remain their original scope; these checks close only the changed save boundary.

## Phase and stop

Correction phase began12:35:54 UTC; its admitted12-minute ceiling is12:47:54 UTC, earlier than absolute author stop12:55:25. Both repros and four browser groups plus source verification completed within that phase. Exact frozen candidate/final author stop are reported separately to the coordinator, which owns the aggregate product ledger. No shared usage/register file is edited. No successor is activated by this correction.
