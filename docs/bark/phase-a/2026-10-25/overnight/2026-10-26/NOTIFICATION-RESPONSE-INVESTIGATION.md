# N47 notification preference response proof

26 October 2026. Proof only; runtime, projection, model and journal unchanged. Same bounded offline window, deadline 11:43:19 UTC, $0 additional authorized spending.

A genuine prior same-reader response can replace a successful new preference response and leave the displayed preference inconsistent with the accepted setting. The reader feedback remains generic; there is no false action-specific “saved” notice. The existing exact retry remains enabled and repairs the displayed state.

## Frozen source and evidence

- Assigned base: `9d0b70be1f5755dc13205520dd2a82f787501717`.
- Frozen N15 source: `a093da201faffd99d139da00ccabb289fad153bc`.
- [Source hashes](../../../../../../phase-a/launchpad/overnight/notification-response-evaluation/SOURCE-PINS.json) verify actual app/server/projection/model/browser-check and existing CDP helper against the frozen source.
- [Reproduction](../../../../../../phase-a/launchpad/overnight/notification-response-evaluation/proof.mjs), [raw reader-safe proof](../../../../../../phase-a/launchpad/overnight/notification-response-evaluation/PROOF-RESULTS.json), [screenshot](../../../../../../phase-a/launchpad/overnight/notification-response-evaluation/previews/stale-reader-preference.png).
- [Preservation hashes](../../../../../../phase-a/launchpad/overnight/notification-response-evaluation/EVIDENCE.json).

## Observed sequence

| Step | Displayed reader state | Actual reader-safe server state | Result |
| --- | --- | --- | --- |
| Normal buy=false preference update | Version 3, false | Version 3, false | Matching successful control |
| New buy=true update processed; real response held | Pending controls disabled | Version 4, true | Actual write accepted normally |
| Genuine preceding same-reader response released instead | Version 3, false; no error; retry enabled | Version 4, true | Old response passes equal minimum version and actor checks |
| Explicit ordinary fixture queue and reader deliver | Still version 3, false | Version 6, true; one buy inbox record delivered, external opted out | Eligibility follows actual accepted setting, while displayed setting disagrees |
| Existing UI exact retry | Version 6, true; notice visible | Version 6, true; duplicate=true | Same request body, no repeated preference write or duplicate delivery |

Reader status after substitution is exactly: “Own queue and preferences are shown. No private source diagnostics are exposed.” This status is generic. The observed issue concerns preference fidelity and the resulting misleading off-state, not a specific financial or saved-acknowledgement claim.

The held response is a real response from the current processed request; the substitute is the unmodified captured response body/status from the preceding real action by the same reader. No response fields are relabelled, private diagnostics injected, actor impersonation inferred or server authority bypassed. The source opted into the fictional disclosure through its existing fixture API. Queue and deliver are explicit ordinary scenario/reader API actions, separate from the UI flow, with externalOptIn=false throughout.

## Validation and limits

Command: `node phase-a/launchpad/overnight/notification-response-evaluation/proof.mjs` — exit 0, four focused checks pass, Chromium errors/console errors/blocked requests zero; browser requests stay on the harness origin. Completed at 10:22:27 UTC, within the initial 15-minute proof bound starting 10:18:29 UTC. The temporary harness and browser close in finally; no persistent daemon or private data is retained.

A preliminary launch failed before starting the harness because the proof script calculated the repository root one directory too high. This harness-only path was corrected; no product failure is inferred. Its original terminal output is preserved separately. No financial model tests or broad regression campaign ran.

This is one synthetic response-substitution scenario. It does not demonstrate real transport interception, externally sent notifications, production authentication, independent security acceptance or a backend preference/recipient permission defect. The enabled exact retry and its recovery are part of the result. The reported control and raw outputs are not participant or physical-device acceptance.

Recommendation: if separately admitted, reuse the existing shared response-acceptance protocol to bind this action's acceptance/current-version projection to its request, preserving the existing safe notification projection, reducer, journal and exact retry. No runtime correction is dispatched by this proof. Stop after preserving this evidence and handing the candidate to the coordinator.

## Separately admitted correction — 10:31 UTC

After the proof was frozen, the coordinator admitted a narrow N47 implementation at canonical base `911e4e2`. The preceding proof section describes the original source and remains historical evidence. Original proof script, source pins, raw results, stdout, screenshot and EVIDENCE.json are unchanged; their original report hash resolves at canonical proof commit `1d139ad` (original implementer candidate `fc90ddcdead58f5b52e3b8736008f851c3965c60`).

The new `notification-study/notification-action-response.mjs` is a thin nested-envelope adapter to the unchanged N45 `interface/action-response.mjs` verifier. It validates the existing notification-safe projection, then verifies the exact request identity, action, actor/payload digest, response status, accepted/current versions, duplicate flag and current-view digest before adoption. This is local response integrity, not cryptographic server authentication against a fully forged first response.

The server adds action acknowledgements to the existing `{view,duplicate}` shape. Current and accepted versions come exclusively from `notificationView(current, selected)` and `notificationView(result.resultState, selected)`. No raw journal fields or new counter are projected. Typed `JOURNAL_WRITE_UNCERTAIN`/`JOURNAL_CLOSED` outcomes return HTTP503 without a verified rejection or state acknowledgement. Model, notificationProjection, recipient/source/delivery policy, fixtures and journal remain byte-identical.

Unknown outcomes retain the exact request per actor in tab memory. That actor's replacement mutations are disabled; refresh, actor selection and exact retry remain available. Refresh may update the last verified safe projection but cannot erase the unresolved identity. Other actors remain independently usable and receive no pending reader request/projection details. The generation and selected actor are checked again after asynchronous hashing. Verified acceptance or deterministic rejection resolves the pending request. Accepted feedback remains generic.

The pending request map is deliberately tab-local; this change introduces no browser storage, cross-tab identity or production authentication. A real server restart with a retained exact request is tested; the map itself does not claim to survive browser closure. Existing durable synthetic state remains journal-backed. No new service or actor authority is added.

Validation on the correction candidate:

- `node --test phase-a/launchpad/overnight/notification-study/*.test.mjs`: 32 passing before the separate source-integrity check; five adapter and three actual HTTP/restart/uncertainty tests are new.
- `node phase-a/launchpad/overnight/notification-response-evaluation/response-fix-browser.mjs`: eight focused browser groups pass, including genuine prior ACK rejection, unresolved replacement blocking, refresh/actor isolation, exact retry after another actor's action, verified409, network/503/malformed/tampered/wrong-actor responses and asynchronous hash holding. 390px reflow/named AX form pass; no browser/console/blocked/external requests.
- `node phase-a/launchpad/overnight/notification-study/browser-check.mjs`: unchanged N15 browser regression passes without recapturing/replacing its old artifacts.
- Original proof command intentionally requires its frozen original source; use the original candidate to replay that historical failure rather than exempting changed runtime hashes.

New evidence is separate: `RESPONSE-FIX-BROWSER-RESULTS.json`, `RESPONSE-FIX-NODE.txt`, `RESPONSE-FIX-BROWSER-STDOUT.txt`, `RESPONSE-FIX-N15-REGRESSION.json`, `response-fix-previews/`, `RESPONSE-INTEGRATION.json` and `CORRECTION-EVIDENCE.json`. Independent acceptance is pending. No financial qualification, provider call, package install, actual notification, new spending or public release occurred.
