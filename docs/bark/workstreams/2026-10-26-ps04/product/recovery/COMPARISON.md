# PS04-P03 — minimum fictional revoke-receipt recovery comparison

26 October 2026. **Read-only source comparison; no runtime change or test rerun.** N48 remains a provenance gap: actual reload restores the correct revoked state, with no revocation bypass, false post-reload acknowledgment or duplicate mutation observed. The missing item is the interrupted command identity/reconciliation context. This proposal is narrowed to `revoke-session` only; all other accepted N46 action behavior remains unchanged.

## What already exists

| Existing interface | What it provides | What it cannot safely mean |
| --- | --- | --- |
| Wallet `GET /api/view` | Current actor-safe projection, including correct revoked status after actual reload | No request identity, accepted-request lookup or proof that a particular earlier command caused that state. A correct safe-state read is not an action ACK. |
| Wallet `POST /api/action` | Exact outer request → existing journal dispatch; N46 request/actor/action/payload/current-body ACK. Exact accepted duplicate returns original accepted safe version plus current safe view | It is **not** a read-only lookup. If an ID is absent and expected version matches, dispatch may apply the action. Do not probe it to discover whether an uncertain command happened in a changed study. |
| Journal `exportRecords()` | Existing in-process copy of accepted request and result records; exact ID/body conflicts and duplicate behavior already implemented | Not exposed by a client endpoint. Raw records include private state and must never be returned or copied into a second journal. |
| N46 `walletView`, `createActionAck`, `verifyWalletActionResponse` | Already accepted safe projection and exact request/payload/body verification, including current-higher duplicates and actor privacy | No existing public receipt lookup. Hashes are consistency bindings, not authentication against a fully forged server or malicious same-origin environment. |
| Browser closure maps | Actor-scoped last request and unresolved status within one document | Lost on reload. Same origin, fixture mode, initial-state hash, version or equal state digest is not a unique durable study identity. |

The actual missing interface is a **small read-only adapter** over existing accepted records, not a new journal/model or a proven need for broad persistent-study architecture. A positive exact existing record can establish the corresponding action receipt in the current active journal. An absent record cannot establish nonexecution in the original context.

## Two bounded choices

| Choice | Small boundary | Value and limitation |
| --- | --- | --- |
| Client-only quarantine | Minimal versioned tab-local descriptor written before the revoke transport; restore it as a private unverified prior-command hint, retain current validated safe state, block replacement action and show manual recovery guidance | Safely retains provenance across same-origin reload without server changes. Cannot verify the action ACK or safely enable a POST exact retry into a replaced/unknown journal. A useful fallback, **not complete N48 reconciliation**. |
| **Recommended: descriptor plus positive-record read-only reconciliation** | Same minimal descriptor, plus one wallet-server read-only route using existing `exportRecords()` and N46 safe ACK/projection | Resolves the observed accepted-revoke/lost-ACK case without replaying an action. `NOT_FOUND`, wrong context, malformed input/storage or unavailable backend remain unknown. No stable-ID programme is needed for the positive-match slice. Negative or changed-journal recovery remains explicitly unresolved. |

No existing HTTP lookup is claimed. Adding that thin route requires the coordinator's separate runtime/server lease; none is active from this comparison. A stable journal identity would become relevant only to a later design that must conclusively classify absence or permit another effect after context replacement. It is not established as necessary for this positive-existing-record slice.

## Minimal descriptor and lifecycle

A proposed strict `WALLET_REVOKE_RECEIPT_V1` descriptor contains only schema, origin/mode routing hint, fixed permitted actor, original request ID and expected version, action constant `revoke-session`, request digest and empty-payload digest. The action's payload is already exactly `{}`. No arbitrary request payload, clock/session/history snapshot, real wallet ID, credential, token, token-derived identifier, key, cookie or directory path is stored. Digests do not grant authority and are not encryption. This remains fictional local-study data, with no production privacy/authentication claim.

Prefer tab-local `sessionStorage` over cross-tab long-lived storage for this bounded reload case. It survives an actual reload of that origin/tab, not a random-port origin change, closed tab, or general device/server restart. Origin/mode/actor are routing hints, never proof that a current journal is the old study. No hidden import across origins and no default reset/migration of a corrupt receipt.

1. Only a fresh permitted user `revoke-session` request enters this persistence path. Freeze the original ID/version/actor and `{}` payload, calculate existing fingerprints, then persist/read-back the bounded descriptor **before** sending the existing action. Never allocate a replacement ID after uncertainty. Async hashing/storage must retain N46 actor/generation/busy checks.
2. If storage is unavailable, throws, quota-limited or fails read-back before send, do not promise durable provenance. Preserve the already accepted N46 protective-revoke path and same-document retry semantics rather than silently make browser storage a new prerequisite for revocation; display an explicit non-durable-recovery warning. This fallback retains the known reload-provenance limitation, not a completed fix. Do not make a second send after a failed persistence attempt or override an already unresolved request. Safe reads remain available.
3. On a same-origin reload or user-context selection, validate that actor's safe projection, then validate/load only its descriptor. Recovered status means “prior revoke receipt unresolved”; it does not mean current state is wrong, pending effect proved, or acknowledgment recovered. Existing GET may correctly show revoked. Do not let a restored descriptor populate an action-dispatch retry automatically.
4. Only a read-only lookup may follow. Rebuild the **original constant-shape request for checksum verification only**, using its stored ID/version/actor plus `revoke-session`/`{}`; no new request ID and no call to dispatch. This is reconstruction of an existing identity, never a new effect. Recompute/compare both digests first.
5. A positively matched record produces the existing safe ACK/current-view envelope. Verify it with existing N46 helpers and recheck actor/generation after awaits. Then label that original revoke as acknowledged, adopt only the matched safe view and remove the same descriptor. If storage cleanup fails, preserve explicit acknowledged-but-cleanup-unavailable status; do not relabel a verified ACK as unknown or overwrite/delete another generation’s descriptor. A future descriptor replacement requires a successful fresh write/read-back, otherwise use the existing honest N46 memory-only fallback for a fresh permitted protective revoke. Later read-only reconciliation is harmless.
6. An unavailable, rejected, missing, corrupt, foreign or unmatched lookup never clears uncertainty, invents a failed outcome or enables another effect. No auto-resubmit, recovery-generated authority or browser-storage change to model/journal state.

## Proposed read-only route — precise minimum

A separately admitted wallet-server route could accept the descriptor via bounded same-origin/token/actor-scoped JSON, with a distinct path such as `/api/revoke-receipt`. Method POST would carry a **read-only query**, not route through `/api/action`. GET with query-string sensitive metadata is unnecessary. Existing token is freshly read from the current page and never persisted.

- Validate exact fields, fixed action/empty payload, actor/header agreement, request ID/version/digests and input bound. Only search accepted records for that actor and original ID; reconstruct the exact outer wallet request from the existing wrapped journal request. Require action/version/actor/request digest/payload digest equality.
- On exact positive match only, derive accepted version from `walletView(record.state, selected)` and current view from `walletView(journal.getState(), selected)`. Use the existing N46 ACK builder with duplicate true. Return no raw record, global journal metadata, private counter, another actor's request or state.
- `NO_MATCH_IN_CURRENT_CONTEXT` / `UNRESOLVED` is not a conclusive rejection or absence proof. Use a distinct non-ACK response. Foreign-actor or mismatched records must not reveal their existence or contents. Typed journal closed/write-uncertain/unavailable remains an unknown read failure, never a conclusive action rejection.
- **Never call `dispatch` from this route**, including miss, stale version, malformed descriptor or changed journal. A positive lookup acknowledges already recorded effect; no subsequent POST retry is needed. This avoids a lookup→dispatch race and does not need a stable journal ID to execute a later action.

The fictional actor selector remains not authentication. Privacy here means strict actor-bound wire/UI projection and private descriptor routing under the existing local-study trust boundary. Do not claim that sessionStorage hides data from the browser owner/devtools or provides real multi-user security.

## Unresolved cases and focused acceptance

Negative/changed-journal cases deliberately remain unknown: an old receipt may come from another same-origin fixture, a replaced directory may lack its record, a request may never have reached dispatch, or a log may be unavailable. Do not erase it, infer nonexecution from a version/state match, or retry into the new context. Conclusive nonexecution and cross-origin/server-restart continuity are outside this proposed slice. They need their own evidence/identity contract only if later required.

Focused future checks, **NOT RUN** here:

- actual normal acknowledged reload control and N48 accepted-revoke/lost-ACK actual reload, proving a new JS global; correct revoked GET state remains correct;
- exact positive receipt acknowledgment after intervening actions/current higher version, with identical existing history and no new dispatch;
- foreign actor, request/action/version/digest substitution; operator never reads/projects/sends the user's descriptor, payload, history, session or clock;
- missing/stale/unsupported/corrupt/oversize descriptor, storage denied/quota/read-back/cleanup failure; safe reads and accepted protective-revoke semantics preserved with honest durability warnings, no silent reset, replacement of existing unknown, second send or fabricated ACK;
- changed journal with coincident version/state and no matching record; `NOT_FOUND` remains unknown; a server `dispatch` spy must prove zero calls on every lookup branch;
- async hashing/lookup actor generation races, same-tab duplicate/conflict and stale cleanup, tab-local reload semantics, no automatic network action/effect;
- original N46 same-document exact-retry/actor privacy and acknowledgment behavior for all non-revoke actions unchanged; existing model/journal/projection/shared helper bytes unchanged;
- responsive keyboard/status visibility and actual exported source/evidence pins; no native/device/production qualification inferred.

Candidate implementation boundary, **only if separately admitted**: wallet app/index plus one small receipt helper/static mapping and the thin server route, focused tests/evidence. Leave wallet model, `walletProjection`, journal, shared verifier, all other studies and private token lifecycle unchanged. No second persistence engine. Root refreshes assembly bindings only after a frozen candidate and independent review.

A proposed time box is at most **25 author minutes plus15–20 focused reviewer minutes**, excluding explicitly charged necessary coordinator overhead and bounded by actual remaining shared product capacity. It is a stop ceiling for this slice, not a promise of complete recovery or a fresh allowance. Stop/report on any unresolved storage/privacy/ACK compatibility issue, insufficient review headroom or need to widen the boundary. Root decides admission from the live ledger; no implementation starts from this report.
