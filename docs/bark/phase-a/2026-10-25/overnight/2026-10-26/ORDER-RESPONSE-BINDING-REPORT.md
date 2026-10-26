# N45 — manual-order response binding proof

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

## Retained evidence and limits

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
