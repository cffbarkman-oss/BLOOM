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
