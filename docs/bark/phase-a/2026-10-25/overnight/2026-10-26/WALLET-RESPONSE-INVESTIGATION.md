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
