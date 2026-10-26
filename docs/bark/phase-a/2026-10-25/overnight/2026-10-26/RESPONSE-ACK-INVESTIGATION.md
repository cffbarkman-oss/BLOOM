# N44 — generic action response acknowledgement investigation

The original investigation below was frozen at `698c2f9830a67691630171213814b35f196da25b` before runtime edits. The subsequently authorized narrow correction is recorded in the final section.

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

## Original proof scope and commands (frozen candidate only)

```sh
node phase-a/launchpad/overnight/response-binding-evaluation/repro.mjs
node phase-a/launchpad/overnight/response-binding-evaluation/audit.mjs
```

The first command is the supplied repro, already executed once for the positive control and once for the injected case; no further run is needed to read the result. The second only audits retained proof and source identities.

Only this investigation directory and report were added. No application, server, journal, economic rate, permission, financial qualification, SDK/package, provider, signing, real funds, deployment, publication or merge changed. Existing resource limits and the fixed overnight deadline remain. Additional authorized spending remains $0; actual model/runtime cash usage is unknown.


## Authorized correction — matched response and retained uncertainty

After accepting the proof, the coordinator admitted a narrow correction under the same offline window. The existing `/api/action` route now adds `actionAck`: exact request ID/action, full request and payload SHA-256, expected/accepted/current versions, duplicate state, status/error, and checksum of the complete returned current view. The accepted version comes from the journal's original `resultState`; a duplicate therefore keeps its original acceptance while returning the current higher state. This is a consistency/binding envelope, not cryptographic authentication against a fully forged server response.

Generic `send` verifies this envelope before adopting the body, claiming success or clearing the exact request. Missing, stale, foreign, malformed or mismatched success responses retain the last verified snapshot and the original request. A visible **Request outcome unverified** notice labels balances/availability/action state as last verified, not current; available-balance captions and revision labels use the same distinction. No fabricated pending reservation is inserted. Fresh generic mutations are blocked without sending a replacement request ID; navigation/read-only inspection remains available, with new metadata writes also blocked until reconciliation. Only exact retry or actual reload/reconciliation proceeds.

A matched server 409 rejection stays distinct from an unknown outcome. Named `JOURNAL_WRITE_UNCERTAIN` and `JOURNAL_CLOSED` dispatch errors now return 503, without a conclusive-rejection acknowledgement. The client also rejects those names if wrapped as 409. Other unexpected HTTP errors, including 500/503 with a seemingly successful body, retain uncertainty. Journal implementation and action/reducer/schema remain unchanged.

The frozen proof files and three original PNGs are not overwritten. `fix/browser-check.mjs` and its separate images/results show closure: the exact coherent stale-200 injection now retains uncertainty and blocks another user action; the same request recovers the one real pending action. It also covers wrong request/action/payload/body/current-version/accepted-version/duplicate, absent acknowledgement, unknown HTTP, malformed JSON, a duplicate after intervening state, a genuine stale 409, unchecked consent on fresh review, and real page reload restoring a durable pending action. Twelve actual browser groups pass, including 320px last-verified visibility. Existing watchlist (9 groups) and appearance handoff (11 groups) browser checks pass separately.

The full interface suite passes 101 Node tests, including six new groups for exact envelope/checksum matching, negative mutations, duplicate/restart behavior, typed unknown/rejected statuses, strict JSON and unchanged model/journal/initial digest. The Node loader explicitly maps the browser module's two existing served appearance aliases; it adds no package or runtime route. The old N40 server-unchanged assertion now verifies the frozen N40 server at its original Git candidate; the new server is bound by the explicit N44 successor rather than rewriting the old hash.

Current verification:

```sh
node --test phase-a/launchpad/overnight/interface/*.test.mjs
node phase-a/launchpad/overnight/response-binding-evaluation/fix/browser-check.mjs
node phase-a/launchpad/overnight/interface/watchlist-source-check.mjs --runtime-receipt phase-a/launchpad/overnight/interface/ACTION-RESPONSE-EVIDENCE.json
node phase-a/launchpad/overnight/response-binding-evaluation/fix/audit.mjs
```

Use the original investigation audit only with frozen proof sources. The new fix audit checks the original proof at `698c2f9` and the explicit current overlay. N27's layered source command accepts `ACTION-RESPONSE-EVIDENCE.json` with the exact correction commit. Earlier N38/N32/N27/N40 receipts retain their original bytes; this is their named current-runtime successor.

New server SHA-256: `0371dd31bfd2c8d539ca67eb5e9448bcf27978405136ef5cdc1f67b9f7d6a533`. The coordinator must update the combined launcher pin before using that assembly. No new endpoint or static module route was added. No model, journal, initial-state bytes, economic rate, provider, signing, financial stage, spend, deployment or merge changed. This remains local synthetic recovery correctness, with independent acceptance pending.
