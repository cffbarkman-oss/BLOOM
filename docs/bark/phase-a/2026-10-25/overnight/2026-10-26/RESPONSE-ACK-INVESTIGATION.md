# N44 — generic action response acknowledgement investigation

**Confirmed:** at frozen base `41d778244918d2ff6fe4bb1cba010b58eb01aa9e`, a coherent stale HTTP 200 response can make the creator/trader workspace claim that a submitted action was saved while hiding the action actually pending in the journal. The demonstrated case is `trader.submit`. The unchanged server prevents a subsequent duplicate economic attempt; no duplicate debit or actual transaction occurred.

This is one bounded local response-fault reproduction with one positive control. It injects a wrong response in the browser after the real local server accepts the request. It does **not** show that the server spontaneously emits stale snapshots, that a real network compromise exists, or that production mechanisms are qualified. No runtime fix was made.

## Exact evidence

`phase-a/launchpad/overnight/response-binding-evaluation/RESULTS.json` retains both UI and durable states, the original request, actual accepted response, injected response, later user attempt, exact duplicate retry and exported journal records. Three PNGs show normal pending, stale success and the later stale-version recovery. Source hashes/Git blobs and the evidence inventory are in `EVIDENCE.json`.

The frozen source supports the observation:

- `interface/app.js:48`: generic `send` accepts a returned snapshot when `data.version >= s.version` after watchlist validation. It clears `pendingRequest`, then treats successful HTTP status as saved. This does not bind a generic action to its request, action, payload or accepted result.
- `interface/server.mjs:44`: journal dispatch returns a full current view and duplicate flag. The additional matched action acknowledgement exists for watchlist requests; it does not cover this generic trader action.
- Existing journal stale-version and exact-request replay controls remain effective. N38 watchlist response tests do not establish generic action response binding.

## Reproduction and observed effect

The positive control used a fresh journal/profile. An ordinary UI review and confirmed consent submitted a 10 MOCK-Q synthetic buy. The normal response advanced UI and durable state to the same version and displayed the actual pending identity.

The single mismatch case used another fresh journal/profile:

1. Review the same synthetic buy. The coherent current UI snapshot is version 2, with a quote and 500 MOCK-Q available.
2. Let the actual `/api/action` `trader.submit` reach the unchanged server. The journal durably accepts version 3 with pending `mock-trade-1`; the true response reserves 10 MOCK-Q and reports 490 available. Hold that response in the browser's test fetch wrapper.
3. Return the complete coherent pre-submit version-2 snapshot as HTTP 200. The unchanged UI accepts it because version 2 equals its current version and the unchanged watchlist is valid.
4. The UI displays **“Saved locally. This remains a synthetic outcome.”** with no error, no pending trade, no exact-request retry button and 500 MOCK-Q available. The true journal remains version 3 with the pending reservation. This is a meaningful status/recovery/available-balance display error, rather than a harmless ignored stale response.
5. Restore normal fetch and use the actual UI consent/submission controls again. The server's stale-version check rejects the new request. The UI then refreshes to the original real pending identity and says the workspace changed. The durable journal remains exactly unchanged; there is no second attempt or debit.
6. Retry the exact original request through the local endpoint. It returns `duplicate: true` and the same current pending identity, with no new journal record or balance change.

The positive control and injected case both had no browser exceptions, console errors or blocked remote requests. Browsers, local servers and temporary journals were closed/removed. The fault wrapper changed only this test's in-memory response; repository runtime files remained byte-identical to the frozen base.

## Assessment and proposed boundary

The hypothesis is confirmed for generic `trader.submit` acknowledgement/display behavior. It is not a demonstrated duplicate-spend bug: backend versioning and exact retry reconcile the action correctly. The user can nevertheless be shown no pending action and an unreserved balance until another request/reload exposes the real journal state.

A narrow future correction should require request/action/payload and accepted-result binding before displaying generic success or clearing the exact pending request. An unmatched response should retain an explicit uncertainty/reconciliation path and should not restore an older coherent view over the action's pending state. Version comparison and a valid unrelated watchlist alone are insufficient acknowledgement. Compatibility must preserve duplicate/lost-ack recovery and the distinction between current state and the original accepted result.

That recommendation is not implemented or dispatched here. Creator-plan and other generic actions were not separately reproduced; no broader campaign or new task is inferred. The coordinator should assess this proof and admit any narrow runtime correction with independent acceptance.

## Scope and commands

```sh
node phase-a/launchpad/overnight/response-binding-evaluation/repro.mjs
node phase-a/launchpad/overnight/response-binding-evaluation/audit.mjs
```

The first command is the supplied repro, already executed once for the positive control and once for the injected case; no further run is needed to read the result. The second only audits retained proof and source identities.

Only this investigation directory and report were added. No application, server, journal, economic rate, permission, financial qualification, SDK/package, provider, signing, real funds, deployment, publication or merge changed. Existing resource limits and the fixed overnight deadline remain. Additional authorized spending remains $0; actual model/runtime cash usage is unknown.
