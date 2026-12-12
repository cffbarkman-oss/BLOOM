# N45 — manual-order response binding proof

The original proof below was frozen at `10db1432da6283d3206f120bc31fb0952bf86d66`. The subsequently admitted correction and shared N44 compatibility checks are recorded in the final section.

**Confirmed at `05b1170b33db31912e929329c7a41397e9f31212`:** the manual-order UI can accept a coherent pre-action HTTP 200 and hide a real pending intent/reservation. The existing server stale-version and exact-request retry guards prevent a second intent or fill in the demonstrated case. This is proof only; no order runtime, engine, model, journal, permission or economic change was made.

The test injects an old response after the real local server accepts one manual tick. It does not show the server spontaneously returning stale data, an actual financial transaction, a double-debit exploit or production qualification. There is one fresh positive control and one fresh injected case, using the existing accepted harness/model.

## Source and observed sequence

`order-study/app.js:17` adopts `data.version >= s.version`, clears `pendingRequest` and derives a successful notice from HTTP status/result text without a request-bound acceptance. `order-study/server.mjs:38` returns the current view plus duplicate flag. N44's separate interface correction is not present in this sibling path and is not claimed as order-domain proof.

The control reviewed and explicitly armed a 10-unit limit buy at 10 MOCK-Q using the disclosed single-observation simulation, then applied one manual qualified tick. UI and journal agreed on one unresolved nonbroadcastable intent (`mock-intent-1`) and 100 reserved quote units.

The injected case performed the same setup, held the real accepted tick response, and returned the complete pre-tick version-3 snapshot as HTTP 200:

| Field | Wrong UI response result | Actual accepted journal/view |
| --- | --- | --- |
| Outer study version | 3 | 4 |
| Unresolved intent count | 0 | 1 |
| Reserved quote units | 0 | 100 |
| Last observation | Unknown / not supplied | Qualified manual fixture, sequence 1 |
| Status/recovery feedback | No error or exact-request retry; old notice “order added” | One pending nonbroadcastable intent |

The literal notice is **“order added”**, not “Saved locally”; the defect is successful acceptance of an unrelated old result and loss of pending/reservation visibility. The stale screenshot visibly says “No unresolved intent.” Durable state still has the one pending intent, zero filled units and no receipt.

After normal fetch was restored, the next actual manual tick used the stale study version and was rejected by the server. The UI then showed `journal stale version` and restored the original pending intent/reserved 100. The durable state was structurally identical to the state after the first accepted tick. An exact retry of the original request returned `duplicate: true`, the same intent and reservation, and no new journal record/state change. No second intent, fill or actual execution was observed.

## Original retained evidence and limits (frozen proof only)

`phase-a/launchpad/overnight/order-response-evaluation/RESULTS.json` contains the control, held request/real response, injected body, UI and durable states before/after, next user tick, exact retry and journal records. Six frozen source pins cover the order UI/server/model, accepted order engine, journal and browser helper. Three inspected PNGs document normal intent visibility, concealed intent, and recovery after the next stale request. `AUDIT.json` is a read-only consistency/source audit.

Both browser cases used only the local synthetic harness, with no blocked remote requests, browser exception or console error. Temporary browsers, servers and journals were closed/removed. No unchanged financial qualification suite was rerun. This is desktop Chromium proof, not a device/performance/security campaign.

```sh
node phase-a/launchpad/overnight/order-response-evaluation/repro.mjs
node phase-a/launchpad/overnight/order-response-evaluation/audit.mjs
```

The repro is source-pinned and has already run for the one control and injected case. No additional campaign is requested. If a later correction changes runtime, keep this proof and use its frozen Git source rather than overwriting its hashes.

## Recommended next boundary

The sibling response-binding gap is demonstrated. After N44 independent acceptance and explicit coordinator admission, reuse its matched request/action/payload/current-view acknowledgement and unresolved-request handling where compatible. The order workbench should retain last-verified/unreconciled labels and prevent replacement mutations on an unmatched response, while preserving exact retry and true rejection/unknown distinctions. No second order engine, journal schema, rate or authority change is indicated.

That correction is not implemented or started by this proof. N43/N44 review corrections remain higher priority. The existing 11:43:19 UTC deadline, $0 additional authorized spending and all provider/SDK/signing/funds/protected-project boundaries remain. Actual model/runtime cash cost is unmeasured; there was no deployment, publication or merge.


## Admitted correction after independent proof and N44 acceptance

After proof `10db1432` was independently confirmed at `74d81b5` and N44 `c0925280` was accepted at `157393e`, the coordinator admitted this narrow correction. Accepted client verification/checksum/view logic is extracted once into `interface/action-response.mjs`. Creator UI exports remain compatible reexports. Both servers use the shared envelope constructor with thin adapters; the order page serves/imports this pure module without importing unrelated creator UI. The existing interface app's call sites/behavior remain unchanged.

The order workbench now matches request ID/action/payload/request digest, accepted/current versions, duplicate/status/error fields and the complete current-view checksum before adopting a response or clearing the exact request. Unknown/misbound responses retain a visible last-verified/unreconciled book and exact retry, and block replacement mutations. Local order/intent/exposure/permission headings retain that distinction when section navigation scrolls the main notice out of view; an empty old intent list explicitly says current intent state is unverified. No fake pending reservation is invented. A matched 409 is distinct from an unknown 500/503; named journal-write-uncertain/closed errors receive 503 rather than a conclusive rejection. These checks provide local consistency, not cryptographic authenticity against a fully forged server response.

**Transport uncertainty is separate from an ordinary acknowledged pending intent.** Once an intent is acknowledged, the original model's revoke, outcome reconciliation, cancellation and late-fill controls remain available. The actual browser check exercised restart with an acknowledged pending intent, revoke, partial fill, cancellation request, late fill and final canceled reconciliation. Node HTTP checks preserve the exact 100/40 → cancellation pending → late 10 = 50 filled / 50 remaining case. No model, engine, journal, permission rule, rate, initial schema or economic arithmetic changed.

Duplicate replies retain their original accepted version while returning the current higher book. The UI says the earlier request was acknowledged and the current view restored; it does not present a later current `lastResult` as the original request's result. Frozen old journals reopen without reset, and original request replay remains duplicate across restart.

Validation:

- 124 combined Node tests pass, including seven interface contract/compatibility groups, five order transport groups and four successor-integrity groups. Extraction is compared against the frozen accepted N44 verifier for accepted/rejected/later-state duplicate responses and invalid payload binding; existing creator exports resolve to the same pure functions.
- 13 actual order response-browser groups pass, including the old coherent-200 proof closure, request/action/payload/body/version/duplicate faults, no replacement request, exact retry, current-higher duplicate, true stale 409, malformed JSON/reload and normally acknowledged pending controls.
- The accepted N44 browser suite passes all 12 compatibility groups in a separate output directory. The existing order workbench passes its 13 regression groups. Six new fix/compatibility PNGs were inspected; original proof and earlier captures remain untouched.
- The source overlay binds both runtime domains and the one shared module. Corruption of the order server, pure module or accepted N44 receipt is rejected. Models, order engine, journal, initial states and original accepted receipts are preserved.

Current commands:

```sh
node --test phase-a/launchpad/overnight/interface/*.test.mjs phase-a/launchpad/overnight/order-study/*.test.mjs phase-a/launchpad/overnight/order-response-evaluation/fix/source.test.mjs
node phase-a/launchpad/overnight/order-response-evaluation/fix/browser-check.mjs
node phase-a/launchpad/overnight/order-response-evaluation/fix/n44-compat-check.mjs
node phase-a/launchpad/overnight/interface/watchlist-source-check.mjs --runtime-receipt phase-a/launchpad/overnight/interface/ORDER-ACTION-RESPONSE-EVIDENCE.json
node phase-a/launchpad/overnight/order-response-evaluation/fix/audit.mjs
```

`ORDER-ACTION-RESPONSE-EVIDENCE.json` is the explicit current successor. Original N44 source/audit receipts describe frozen `c0925280`, not this extraction; the new audit verifies that original Git source and the original order proof before checking current bytes. N27's layered source checker accepts this successor with the exact new correction commit. No old source hash is overwritten to pretend it described the new runtime.

The coordinator must update both launcher server pins:

| Server | SHA-256 |
| --- | --- |
| Creator/trader interface | `2596c1b7cf86d2af06545e98fa0da78e0e1e395e44fa0500301a96e3b4c040a3` |
| Manual order workbench | `c95e731583da151d5b28db7940f4109bc999014c6d4ad125bbce553b6e6d282a` |

The only added static module route serves owned pure transport code. No new API, dependency, provider, SDK, financial stage, live data, signing, custody, expenditure, deployment, publication or merge is introduced. Existing host/origin/token/body/CSP restrictions remain. All browser transport was loopback, temporary processes/journals were cleaned, and independent correction acceptance remains pending. The original fixed deadline and resource limits remain unchanged.
