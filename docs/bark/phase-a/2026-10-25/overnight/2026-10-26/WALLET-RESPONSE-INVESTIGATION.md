# N46 — same-actor wallet action acknowledgement proof

**Confirmed at `ac494adcc1943e5d48a7e575a3bc3df6b1632d0a`:** after a legitimate fictional session revocation, a genuine prior same-user action response can make the UI report that the revoke was recorded while still showing the old unlocked, unrevoked session. The backend's mock revocation and dry-run refusal remain effective, and exact retry recovers the correct current projection. No wallet runtime/model edit or real credential, signing or execution occurred.

This is one normal revoke control and one held-response fault case using the existing fictional embedded-wallet/session setup. It does not demonstrate a backend authority bypass or that the server spontaneously returns the wrong response.

## Source and bounded method

The wallet request wrapper checks actor/projection shape, minimum existing projection version, request generation and a duplicate boolean, but does not match a successful action response to the action/request that caused it. A genuine prior response for the same actor at the current UI version satisfies those checks. This is distinct from the already closed cross-actor and operator-clock projection findings.

The existing UI signed in a fictional profile, enrolled a supplied mobile-factor fixture and granted the standard 480-minute embedded-fixture session with the existing editable 100/500 fictional cost inputs. The test captured the genuine successful `grant-session` response. No wallet link/signature, key, address or credential was supplied.

The normal control then revoked the session and showed `revoked`, matching the actual user-scoped `/api/view` projection.

In the fault case, the test held the real successful `revoke-session` response after the backend accepted it, then returned the prior genuine same-actor grant response as HTTP 200:

| Observation | UI after prior response | Actual user-scoped projection |
| --- | --- | --- |
| Actor | `mock-user` | `mock-user` |
| Observed existing projection version | 3 | 4 |
| Session `revoked` | false | true |
| Session status | unlocked | revoked |
| Feedback | “Fictional revoke-session recorded. No signing, execution or real credential action.” | Revocation remains effective |

The UI showed no error. Its existing exact-retry button remained enabled: this proof does **not** claim wallet retry was cleared or absent.

A direct local `inspect-policy-v2` call using the actual current user projection returned `BLOCKED`, `authorityGranted: false`, and the existing “UNAVAILABLE” execution limitation. It used the revoked backend state, not the stale displayed session. This inspection introduced a later current projection; no execution or cost consumption followed.

The actual UI retry then sent the identical original revoke request, including actor/action/payload/request ID and its original expected version. The server returned `duplicate: true` and the current revoked projection containing the intervening blocked inspection. The UI restored revoked status. User-scoped state/history before and after that exact retry were identical; no additional revocation or authority was created.

Versions 3/4/5 are observations of the existing API, not a newly imposed increment rule or a newly exposed journal counter. The test did not change actor-version, private-clock, generation, history or recovery semantics, and did not inspect raw global journal state or private canaries.

## Retained evidence and time bound

`phase-a/launchpad/overnight/wallet-response-evaluation/RESULTS.json` retains the genuine prior action response, real accepted revoke response, substituted-response UI, actual user projections, blocked backend inspection and exact UI retry. Three inspected PNGs document normal revocation, the old unlocked display, and correct state after exact retry. Six source pins cover app/server/model/projection, journal and the existing browser helper.

Investigation started at **09:56:31 UTC**; the meaningful proof was confirmed by **10:00:50 UTC**, within the 15-minute initial-proof bound. An initial driver poll referenced the page global before it existed and stopped before any action. Its source/error result is preserved in `initial-loader-failure/`; the driver was corrected to use the existing optional bootstrap guard. That is a driver issue, not an additional product failure or action case. The completed control and fault case had no browser exceptions, console errors or blocked remote requests. Temporary browsers, servers and journals were cleaned.

```sh
node phase-a/launchpad/overnight/wallet-response-evaluation/repro.mjs
node phase-a/launchpad/overnight/wallet-response-evaluation/audit.mjs
```

The repro already executed the one completed control and one fault. The second command only audits retained proof and frozen source identities. No further campaign is requested.

## Assessment and next boundary

Same-actor projection validity is insufficient action acknowledgement in this wrapper. A future admitted correction should match the request/action to the authorized actor-scoped safe projection and retain honest uncertainty on a mismatch. It must preserve generation/actor switching, exact retries with later current state, private-clock masking and the established recovery/session policy.

Do not blindly apply a protocol that assumes an inappropriate actor-version increment or exposes raw journal/global counters. No particular wallet receipt implementation is selected or written by this proof. The coordinator must admit any privacy-preserving correction after assessing these observations.

Only this evaluation directory and report were added. No runtime, model, provider, SDK, financial qualification, budget, authority, payment, signing, deployment, publication or merge changed. Existing $0 additional authorized spend, resource boundaries and the original 11:43:19 UTC deadline remain. Actual model/runtime cash usage is unknown.

## N46 admitted correction — 26 October 2026

The preceding proof is frozen at `195a8db55131cc067977cf63f421c7e0f42b12c4` and remains unchanged. The coordinator separately admitted this narrow correction after its review. `wallet-boundary-study/wallet-action-response.mjs` adapts the existing nested safe projection to the accepted shared `interface/action-response.mjs` contract. The shared module, `walletProjection`, wallet model/reducer, journal and policy remain byte-identical to the proof candidate.

The server retains `{view, duplicate}` and adds `actionAck`. Both current and original accepted versions come **only** from `walletView(current, selected)` and `walletView(result.resultState, selected)`. No raw journal version, private clock, private state or new projection field is sent. The existing v1 safe-view version agrees with the shared contract; no actor-version semantics were changed. Exact duplicates after later actions return the original accepted safe version together with the current safe projection. Request/action/payload/actor, response status, accepted/current versions and the exact projected body must match before adoption or success feedback. This checksum discipline detects substitution and inconsistency; it is not cryptographic authentication against a fully forged response.

Unmatched, missing or malformed success responses and transport failures retain the original exact request. All displayed information is labelled last verified/unreconciled and fresh mutations are blocked. Actor selection, safe refresh and exact retry remain available. A verified 409 is a conclusive refusal; `JOURNAL_WRITE_UNCERTAIN` and `JOURNAL_CLOSED` are 503 unknown outcomes. An unchanged production harness does not expose a raw journal handle; focused tests instrument a temporary copy of its dispatch call solely to verify these two typed error branches.

Last requests and unresolved status are private browser-closure maps keyed by fictional actor. Switching or refreshing cannot erase unresolved identity. Operator context shows only operator retry/uncertainty, never user pending payloads, session, attributed history or private clock. Returning to the user restores its exact retry even after an operator's independent lost acknowledgment. Projection/generation/actor checks run again after asynchronous hashing. A real browser/server restart obtains a fresh validated safe view; this correction does **not** claim pending browser closures survive a page reload. Previously acknowledged duplicate requests remain replay-safe in the unchanged durable journal.

Validation completed: **39 Node tests** (32 existing N19 plus seven focused checks), **11 new actual Chromium checks**, and the unchanged **13-check N19 browser suite** without recapturing its old artifacts. New tests cover the original genuine prior-response substitution, forbidden replacement requests, distinct per-actor uncertainty, exact duplicates after intervening actions/restart, ID/actor/body/status/network faults, real matched stale rejection and actor-switch attempts while asynchronous hashing is held. Existing legacy `9b7e` journals still replay byte-for-byte with private operator clocks masked. Four new inspected captures live only in `wallet-response-evaluation/fix/`; 320/390px wrapping, native Enter retry and the named safe-projection region passed. All browser/server/temp-journal processes were cleaned; no blocked external transport, browser exception or console error occurred.

Use the successor audit below for the corrected runtime. The original `audit.mjs` intentionally expects proof-era current runtime bytes; run it in its frozen proof checkout. Its prior success receipt is historical evidence, not an assertion that the current app/server are unchanged.

```sh
node --test phase-a/launchpad/overnight/wallet-boundary-study/*.test.mjs
node phase-a/launchpad/overnight/wallet-boundary-study/browser-check.mjs
node phase-a/launchpad/overnight/wallet-response-evaluation/fix/check.mjs
node phase-a/launchpad/overnight/wallet-response-evaluation/fix/audit.mjs
# Later integration can audit this exact corrected candidate instead of pretending successor bytes are identical:
node phase-a/launchpad/overnight/wallet-response-evaluation/fix/audit.mjs --runtime-commit <corrected-candidate>
```

`fix/EVIDENCE.json` pins corrected sources, new results/captures and unchanged dependencies; three negative guard controls reject changed/truncated runtime and falsified closure evidence. The original proof source/results/PNGs/bootstrap failure remain retained. The corrected wallet server hash is recorded there for the coordinator's separate assembly manifest refresh. Independent acceptance is still required. This is local fictional transport/recovery correctness only: no signing, wallet security, financial mechanism or production qualification, new authority, spending, installation, deployment, publication or merge occurred. Actual model/runtime cost remains unknown; the original 11:43:19 UTC stop remains.
