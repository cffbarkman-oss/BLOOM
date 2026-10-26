# Fictional case and independent-appeal rehearsal

Three prewritten cases exercise the existing provisional dispute/compensation policy. They are not real intake, a generic helpdesk, funded compensation or a staffed service. No free-form case/evidence/decision text, real addresses, provider queries, financial calculations or payment actions are accepted.

```sh
node phase-a/launchpad/overnight/case-study/server.mjs --directory /tmp/bark-fictional-case-rehearsal
node --test phase-a/launchpad/overnight/case-study/*.test.mjs
node phase-a/launchpad/overnight/case-study/browser-check.mjs
```

The supplied directory must contain only this fictional schema. The existing journal preserves acknowledged events and exact retry identity; an incompatible, altered or torn journal fails closed without resetting it. The local harness prints one loopback URL and closes after30 minutes or a signal. No study starts automatically or continues as a production daemon.

## Fixed scenarios and controls

- Curve discrepancy: a supplied report45 calendar days after discovery is accepted. Original occurrence and receipt anchors stay visible; missing Bark/provider evidence never automatically becomes the claimant's fault.
- Migration wait: a provider wait keeps its accountable owner and visible recovery uncertainty. It cannot be classified as missing user evidence or closed as user inactivity.
- Reward clarification: a specifically necessary canned destination clarification can enter a user wait. Inactivity requires30 supplied calendar days, a recorded reminder and no unresolved access-extension fixture. Reopening retains the original evidence, histories and owed rights.

The five actors are fictional selectors. Claimants see only their assigned case projections; operators/reviewer/facilitator see their scoped canned roles. Anyone controlling this local rehearsal can choose a fixture role, so this is **not real authentication or an authorization system for actual users**. Private operator notes are omitted by the server from claimant responses and never served in a model-source endpoint; actor changes clear private DOM immediately, before an asynchronous response completes.

All input choices are canned. A qualified reviewer role cannot review its own original decision: the model checks actual fixture identity and binds the appeal to the exact decision. Late appeals require the approved new-evidence/access exception; unknown timing is not automatically rejected. Decisions explain requested/observed action, uncertainty, recovery/correction and appeal. Original decisions, appeal filings and independent findings remain inspectable in history after subsequent review. Closing or making a case inactive never deletes an owed claim or sets payment/recovery to complete.

Clock values are supplied monotonic minute/calendar-day/business-day counters. They are not wall time, dates or a holiday calendar. Case response/decision targets use the preserved case-receipt marker; the funding scenario separately uses its occurrence/quote marker. Reclassification and reminders do not reset those anchors. Missing clock evidence stays unknown. The9 named clock fixtures and any body/JSON bounds are local study controls, not production limits or promises. The complex-case next-update marker is an explicit supplied fixture, not an automatically scheduled real date.

## Implementation boundary

- `initialCaseStudy`, `reduceCaseStudy` and `caseView` are the pure local model/projection APIs.
- `GET /api/view` returns one selected role/case projection. `POST /api/action` accepts `{requestId, expectedVersion, actorId, caseId, action, payload}` with exact canned fields, local token and matching actor/case headers. No complete-journal/model-source, intake, payment, email or submission endpoint exists.
- `view-contract.mjs` validates the selected response. The UI retains global revision, original anchors, per-case history prefixes and supplied clock observations across reads. Acknowledged writes advance the known revision before a follow-up read; stale views cannot erase them. Unknown writes retain their original request for explicit reconciliation.
- `financial` is fixed explanatory state: outstanding correction/restitution, additional compensation not assessed, payment not authorized/scheduled/paid, recovery not confirmed and owed rights retained. It is not an accounting ledger or a monetary assessment.

[Source receipt](REUSE-RECORD.json) pins the exact consolidated policy, incident context and reused journal/browser/style patterns at the assigned base. [Candidate evidence](EVIDENCE.json) records test/source hashes. Sixteen Node checks and nine actual-browser groups cover policy invariants, rejected commands, privacy, identity conflicts, receipt replay, concurrency, corruption, late/stale responses, full appeal flow and real local restart. Desktop/390px/320px captures are new artifacts; no old screenshots/results are rewritten.

Production policy handling, qualified humans, actual business calendars, real evidence ingestion, monetary calculation/funding/payment, provider recovery and native-device/participant acceptance remain unimplemented. No new reserve, cap, deductible, payout deadline, provider, staffing appointment, permission or release is selected. Independent review of this exact candidate remains required. Same bounded overnight window and $0 additional authorized spend.
