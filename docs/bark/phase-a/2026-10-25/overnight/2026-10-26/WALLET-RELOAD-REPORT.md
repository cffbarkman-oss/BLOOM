# Wallet reload investigation — N48 / PS03-A

26 October 2026. **Proof only. No runtime correction or new persistence design is implemented.**

An actual reload after a lost fictional revoke acknowledgment restores the correct revoked backend state, while losing the browser's unresolved request identity and exact retry. This is a request-provenance/reconciliation continuity gap. It is not evidence of a revocation bypass, incorrect reloaded wallet state, duplicate mutation or real signing authority.

## Bound and frozen source

The initial proof started with source inspection at **11:26:15 UTC**. The single control and fault script ran **11:26:55–11:26:57 UTC**, inside the four-minute initial-proof bound. Actual clean worktree HEAD was `6b73a25eba4725bad6de9d7cbecbb7e495f0c753`; the task admission also named the earlier `6b869c9` base. The source receipt records the actual bytes, not an assumed branch name. Seven pins cover app, server, wallet model, projection, wallet adapter, shared verifier and journal. All remain unchanged.

The existing fictional N46 session setup was reused: profile sign-in fixture, supplied trusted-factor mobile device and reviewed embedded-fixture session. No credentials, addresses, provider calls, wallet signing or financial operation occurred.

## Observed control and fault

| State | Ordinary acknowledged revoke | Lost revoke acknowledgment |
| --- | --- | --- |
| Before reload | UI and backend both revoked; no uncertainty; exact last-request retry enabled | Backend revoked; UI honestly shows last-verified unlocked state, unresolved acknowledgment, enabled exact retry and blocked fresh mutations |
| After actual reload | Correct revoked actor-safe view restored; last-request retry disabled | Correct revoked actor-safe view restored; unresolved acknowledgment and exact retry absent; new-request controls enabled |
| Backend | Remains revoked | Remains revoked; externally retained original request still returns duplicate/current unchanged state |

The fault lets the real local revoke complete and reads its successful acknowledgment inside the test interceptor, then rejects the fetch promise as a lost response. The application therefore receives no successful acknowledgment. It retains the exact original request correctly within that document. No malformed or substituted success body was used.

Both reloads used Chromium `Page.reload`, not a refresh button or server-only restart. A pre-reload global witness is absent in the new document, proving that the old JavaScript closure was replaced before inspection. The reloaded safe projection exactly equals the actual user-scoped `/api/view` projection. The revoked session is visible in the retained after-reload capture.

The original request was retained only by the **external test driver** for the final duplicate check. It was not recovered by the application. Retrying those exact bytes returned `duplicate: true` and left the current projection/history unchanged. This demonstrates effective backend replay protection, not a working UI recovery path. No extra application revoke or other new mutation was submitted after reload.

## Assessment and remaining boundary

N46 already explicitly disclosed that its per-actor browser closures do not survive page reload. This proof makes that limitation concrete: a verified state read recovers the correct wallet state but does not retain the interrupted command's request identity, actor-bound uncertainty history or exact retry route. It does not show an incorrect state interpretation for this accepted revoke, because the backend outcome is already conclusive and the new safe view is correct.

The smallest useful future local boundary is an actor- and study-bound command-recovery contract plus one narrowly tested implementation, keeping a truthful distinction between an interrupted command and the existing verified safe-state read. Compare a qualified local receipt record with a compatible backend receipt/identity lookup before selecting the storage boundary; this proof does not establish which architecture is necessary. A backend lookup may require server changes, currently excluded from this lease, as a possible dependency rather than a demonstrated requirement. Token or credential persistence is excluded. The contract must cover privacy, retention, successful/rejected acknowledgment removal, stale/foreign records, reload/server restart and exact reconciliation; it must not expose user request/session/history/clock in operator views or replay requests automatically. Any implementation needs bounded admission and independent review, including stale-storage, unavailable-storage and cross-actor controls. None is activated here.

With the original **11:43:19 UTC** stop and independent acceptance still required, the recommendation is to preserve this observed gap and defer a durable persistence change unless separately admitted with enough validation time. Do not promote reload-state correctness into exact-command recovery acceptance. No other wrapper/study was investigated.

## Retained evidence and checks

`phase-a/launchpad/overnight/wallet-response-evaluation/reload/RESULTS.json` records both control snapshots, the original lost-ack request, accepted safe response, before/after actual user projections, and effective external exact duplicate. Two separately named inspected PNGs show uncertainty before reload and correct revoked state afterward. Original N46 proof/correction receipts and captures remain unchanged.

```sh
# Already executed once: one control and one fault only.
node phase-a/launchpad/overnight/wallet-response-evaluation/reload/repro.mjs
# Retained evidence/source audit; does not execute a browser or financial model.
node phase-a/launchpad/overnight/wallet-response-evaluation/reload/audit.mjs
```

Browser exceptions, console errors and blocked external transports were zero. Browser, server and temporary journal were closed/removed. Only the new reload evaluation folder and this report changed. No model, journal, server, projection, shared verifier, policy, resource setting, permission, spending, deployment, publication or merge changed. Actual runtime/model cash cost remains unknown. Independent review and any implementation admission are outstanding.
