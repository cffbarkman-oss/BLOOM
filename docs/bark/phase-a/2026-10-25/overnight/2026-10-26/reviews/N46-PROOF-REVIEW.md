# N46 same-actor wallet proof/source review

Frozen proof `195a8db55131cc067977cf63f421c7e0f42b12c4` supports a P2 same-actor action-acknowledgement display error at runtime base `ac494adcc1943e5d48a7e575a3bc3df6b1632d0a`. This accepts the bounded proof as correction evidence; the wallet runtime/future correction is not accepted here.

Read the report, source-pinned reproduction, wrapper/dispatch paths and raw results. The read-only supplied audit and independent artifact/source/body checks pass: ten evidence hashes and six current/Git source pins/blob IDs match. Inspected all three retained captures. No new browser campaign or unchanged broad financial suite was run.

The genuine prior successful grant response and substituted response contain the same `mock-user` projection at existing version3: unlocked/unrevoked. After actual revoke acceptance, the backend user projection is revoked at version4, but the UI displays the old session with “Fictional revoke-session recorded” and no error. Its existing exact retry remains enabled; this proof does not show a missing/cleared retry path. The intervening actor-scoped policy inspection remains BLOCKED with `authorityGranted:false`. Exact retry sends the original actor/action/payload/request/version unchanged, returns duplicate with later current revoked/blocked state, and does not change user-scoped state/history.

The preserved initial driver bootstrap failure occurred before any completed action case and is correctly separated from the completed control/fault. Recorded cleanup/empty browser-error and blocked-request lists are consistent; they were not independently re-executed in this read-only proof review. No raw global journal/private canary was needed to establish the discrepancy.

No backend authority bypass, real credential/signing/execution, actor-privacy defect or production-security result is demonstrated. A future safe-projection response adapter must preserve actor/generation/privacy masking and existing version semantics, rather than assume every actor-scoped view increments as a raw journal counter. Settings inherited/unobservable. Independent script and outputs are bound in `N46-PROOF-HASHES.json`.
