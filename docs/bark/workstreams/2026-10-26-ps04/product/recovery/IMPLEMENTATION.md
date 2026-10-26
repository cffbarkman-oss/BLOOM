# PS04-P03 fixed-revoke positive receipt recovery

26 October 2026. **Local fictional implementation candidate; independent product review required.** This implements the separately admitted positive-record slice from [the frozen comparison](COMPARISON.md), not general wallet recovery, conclusive nonexecution, production authentication or financial qualification.

The original N48 proof `2ab260664395718599920249ba24351b988001e2`, independently reviewed at `e01c0f4df333e5973b13bc718375196a74e1418b`, remains unchanged: reload restored correct revoked state but lost the original command provenance. This candidate retains a minimum descriptor for `revoke-session` with its fixed `{}` payload, then allows an explicit **read-only** lookup of an exact already accepted record. No other action gains persistence.

## Behavior and boundaries

The tab-local versioned descriptor stores origin/mode routing hints, fictional actor, original ID/version, the fixed action name and two digests. It contains no token, credential, token-derived identity, arbitrary payload, private clock/session/history snapshot or directory path. `sessionStorage` is scoped to that tab/origin and survives reload; no cross-origin, closed-tab or general server-restart recovery is claimed. Origin/mode/version are not a unique study identity. Metadata remains an untrusted hint until matched to a current accepted record. This is a fictional selector/projection boundary, not real multi-user authentication or encrypted storage.

The new `/api/revoke-receipt` JSON query uses the existing fresh page token, literal loopback/origin and selected-actor boundary. It accepts only the fixed revoke descriptor, reads existing `journal.exportRecords()`, requires exact actor/ID/action/version/request/payload digest match, and builds the existing N46 ACK from `walletView(record.state, selected)` and current safe view. The route **never calls dispatch**, including miss, foreign actor, malformed input or source failure. No raw record, private result state or new journal counter is returned.

After an actual reload, the safe GET may correctly show revoked while the prior-command receipt remains unresolved. The explicit “Inspect prior revoke receipt · read only” control can acknowledge a matched existing record and clear only that descriptor. Current-higher views and already acknowledged duplicates use the unchanged N46 verifier. No automatic retry/action is submitted, and no new request ID is manufactured from recovered metadata. Missing/changed/corrupt/unavailable context remains unknown, never conclusive failure or permission for another effect.

Storage denied/quota/read-back failure does not become a new prerequisite for protective revocation: the existing N46 path executes at most once with an explicit non-durability warning and its same-document exact retry. Already unresolved identity cannot be replaced. Cleanup failure after a verified ACK is labelled separately; stale/conflicting cleanup never deletes a different descriptor. Valid but unresolved/corrupt restored records remain quarantined rather than silently reset. Ordinary non-revoke actions retain their existing N46 behavior and store no revoke descriptor.

The wallet model, `walletProjection`, journal, shared action verifier and policy remain byte-identical to comparison base `abfd3d26287fc61dc2f674f79e34de9453b0bffc`. New code is limited to wallet app/index/server and `revoke-recovery.mjs`/tests. Root owns separate assembly source binding. No SDK, provider, signing, funds, dependency install, new agent/resource, protected project, public deployment, merge or additional spend was used. Actual compute cash cost is unknown. Qualified mechanism/security verdict remains blocked separately; product checks do not appoint an external reviewer.

## Verification

Final candidate: **45 wallet Node checks** (39 existing boundary checks plus six focused receipt tests) and **11 focused actual Chromium checks** pass. The Node checks include strict descriptor shape/accessor/conflict handling, no payload/credential persistence, positive and missing/foreign/changed-context lookup, typed source unavailability, real server reopen and instrumented zero-dispatch assertions. Immutable contracts are checked against the frozen base.

Chromium covers ordinary acknowledged actual reload; lost accepted revoke ACK plus actual new-document reload; correct revoked state with restored uncertainty; blocked replacement; private operator context; HTTP503/network/misbound lookup responses; native keyboard positive current-higher reconciliation without `/api/action` or state/history change; unresolved never-sent receipt; corrupt storage preservation; quota failure preserving one protective revoke; acknowledged cleanup failure; held hash/actor switch; and same-document revoke/clock exact retry. Named button/region and320/390px wrapping are checked. Three final screenshots were visually inspected. Browser/server/temp journal cleanup completed with no blocked external request, browser exception or console error in the completed run.

An unchanged N19 thirteen-check browser compatibility run also passed during implementation; its saved result is an **intermediate compatibility observation**, not a claim that its unrecorded source snapshot equals the final helper bytes. Final source acceptance relies on the focused eleven checks and final45Node receipt. No broad480-check or financial arithmetic/model campaign ran.

Initial failures are retained: the first existing Node source-string check rejected the new combined guard shape, corrected by preserving the original active guard plus a separate recovery guard; the first focused browser driver used top-level `await` outside an async function while preparing a never-sent fixture. Its exact source, failure result and initial captures are preserved in `initial-browser-driver-failure/`. The corrected driver uses an async wrapper; neither failure established a wallet model or protection defect. Original N48 and N46 captures/receipts were not overwritten.

```sh
node --test phase-a/launchpad/overnight/wallet-boundary-study/*.test.mjs
node phase-a/launchpad/overnight/wallet-response-evaluation/ps04-recovery/check.mjs
node phase-a/launchpad/overnight/wallet-response-evaluation/ps04-recovery/audit.mjs
# A later assembly can inspect the exact frozen candidate instead of pretending successor bytes are identical:
node phase-a/launchpad/overnight/wallet-response-evaluation/ps04-recovery/audit.mjs --runtime-commit <candidate>
```

[Current source/results receipt](../../../../../../phase-a/launchpad/overnight/wallet-response-evaluation/ps04-recovery/EVIDENCE.json) is the successor binding. Historical comparison EVIDENCE/VALIDATION and N46 source guards retain their exact frozen scopes; they are not relabelled as current runtime validation. Missing-record/nonexecution and changed-journal recovery remain unresolved by design. No automatic broader recovery batch follows this candidate.
