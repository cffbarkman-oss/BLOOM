# N44 frozen proof review — runtime correction pending

Candidate `698c2f9830a67691630171213814b35f196da25b` independently confirms the P2 generic action-acknowledgement display/recovery defect at runtime base `41d778244918d2ff6fe4bb1cba010b58eb01aa9e`. This accepts the bounded investigation as evidence; it does not accept a runtime correction.

Ran the read-only retained audit and the supplied unchanged reproduction in an isolated exact worktree: one normal control and one injected stale-200 case. Both completed as described. The actual server accepts `trader.submit` at version 3, with pending `mock-trade-1` and 490 MOCK-Q available after reserving 10. Replacing only the in-memory response with the coherent prior version-2 snapshot makes the UI announce “Saved locally”, hide the pending/retry path and show 500 available. This is a real UI/journal discrepancy, not a spontaneous server-response observation.

The subsequent UI request is rejected by the unchanged stale-version guard and restores the true pending context. Exact original-request retry returns `duplicate: true`. Both original and independent raw outputs contain two journal records total (review and exactly one submit), identical durable state before/after the second attempt and unchanged underlying balances. No double debit, second accepted submission or real transaction is demonstrated.

Read the generic UI send path, server dispatch and journal exact-request/stale-version checks. Inspected all three rerun captures. Eight original evidence file hashes and six current/base source pins/Git blobs verify. Independent checks validate both retained and rerun raw bodies, the version/available/reservation mismatch, absent UI uncertainty, matching recovered identity and single accepted submit. Browser errors/console errors/blocked requests remained empty and test cleanup completed.

No application/server/journal change was made in this checkpoint. A future fix still needs independent review of exact request/action/payload binding, accepted-result versus newer-current-body semantics, uncertainty retention and successful exact duplicate recovery. Local digests are not authentication against a wholly forged first message; this proof does not establish malicious network access, broader creator-action impact or production safety. Settings remain inherited and unobservable.

`N44-PROOF-HASHES.json` binds reviewer script and raw outputs. Original candidate evidence remains unchanged in Git; rerun output is separately preserved here.
