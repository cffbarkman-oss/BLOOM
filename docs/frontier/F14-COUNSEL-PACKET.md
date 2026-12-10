# F14 decisions requested for G10

Charlie and jurisdiction-qualified counsel must identify the accountable entity, the exact scope approved and the person responsible for each answer. Record the source document hash, version, effective interval, reviewer and revocation authority with each approved row. Q05 is unanswered. This packet requests decisions for future hooks. [Decision register and full OPEN items](compliance.md#8-open-items-and-sources)

| Decision | Question for counsel | Where the answer must be enforced |
| --- | --- | --- |
| Q05-A, perimeter | Which entity performs each service, for which territories, parties, asset classes and channels? What permissions and partner responsibilities cover it? | Select a versioned matrix row at quote, sign, payout, listing and each publication. A missing row blocks the new action. |
| Q05-B, eligibility | Which location, age, residence, beneficial-owner and professional-status facts matter for each party? What proves them, for how long, and who resolves conflicting evidence? | Bind evidence to subject, role and action at evaluation and recheck before handoff. |
| Q05-C, identity and monitoring | Which onboarding, ongoing monitoring, source-of-funds, transfer-information and reporting duties apply? Who can collect, review and report each field? | Gate collection before requesting data. Require current, purpose-scoped attestations at quote, signing and payout. |
| Q05-D, sanctions | Which lists, jurisdictional connections, control relationships and refresh intervals apply? Who adjudicates candidate matches and authorizes handling or disclosure? | Invalidate dependent decisions on list or subject changes. Route uncertain observations to authorized review. |
| Q05-E, terms and promotion | Which exact terms, language, warnings and presentation must the user see for this action? Which listing, creator, social, referral, embed and scheduled messages require approval? What journey or cooling period applies? | Record subject, scope, version, document hash and acceptance time before consent. Require fresh acceptance on change. Recheck approved copy and audience before publication and withdraw stale managed copies. |
| Q05-F, beneficiaries | Which creator, holder and charity arrangements are permitted? Who verifies recipient authority, approves replacements, handles tax evidence and services accrued obligations? | Check recipient, asset, purpose, notice and instruction version before reserving or issuing an F10 payout. Preserve prior rights when a new payment is blocked. |
| Q05-G, refusal and rights | Which reasons can be shown, to whom? Who handles appeals, required notices, independent exit, disputed outcomes and restricted-funds duties? | Map internal refusal codes to authorized public wording. Authorize receipt access, reconciliation and each recovery action independently. |
| Q05-H, privacy | For each field and purpose, what basis permits collection, disclosure and storage? Who owns access, correction and deletion? What starts the retention period, which holds take precedence and how is disposal verified after restore or vendor failure? | Bind each Sol 74 job to its approved matrix, class, purpose and schedule. Recheck holds and outstanding obligations before disposal. Include replicas, exports, backups and processors. |
| Q05-I, governance | Who approves, activates, expires, revokes and restores each matrix, terms manifest and channel-specific copy? How quickly must pending work and cached content observe a revocation? | Verify approval and release separately. Recheck generation at every effect boundary and assign an accountable reviewer for emergency changes. |

Counsel and Charlie sign the approved scope before any public commitment. An independent frontier reviewer must verify the integrated hooks and their negative tests at G10. Synthetic fixtures supply no approval for a customer, territory, retention period or public message.

## A16b hook inventory for G10

| Entry and enforcement point | Q05 questions above | Evidence still needed |
| --- | --- | --- |
| F3 `reviewQuote` checks the quote row before issuing a review. Consent consumption, atomic commit, repeat reservation, status replay and exposure check current authority. The store checks the trusted current terms against the subject's acceptance at or before grant time. | A–E, G, I | Approved fee journey, versioned terms, subject and role evidence, authoritative time and revocation. |
| F9 `rehearse` checks handoff, verified return, signed simulation and dispatch. Each external call repeats its stage check after reservation advancement. | A–E, I | Approval for each stage and revocation fencing at the actual wallet and delivery boundary. |
| Synthetic ledger claim eligibility, reservation (including batch and replay), expense reservation and one-use handoff. Receipt reconciliation preserves observations. Native F10 delivery is absent. | A–D, F, G, I | Qualified segregated backing, instruction authority, beneficiary arrangements and receipt. |
| Frontier listing adapters guard legacy review/delist and Sol 69 decide/remove. Native admission checks still apply. | A, B, E, G, I | Approved listing and removal scopes, copy, notices and appeals. |
| Frontier posting and scheduled publication guard the full invocation before the service can return an idempotent replay. The frontier visibility filter re-evaluates each stored item for the audience and channel. Promotional reuse also requires the social-consent service's own verdict. | A, B, E, G–I | Approved copy revisions, audience, channel and withdrawal of cached material. Bind direct market/search, community feeds, notifications, embeds and scheduler callers to equivalent enforcement. |
| Frontier Sol 74 worker checks create, run/retry, completed-job replay and bundle reads against every runtime inventory key. Adapter export, retention facts, tombstone, purge and pseudonymization recheck their own store scope. | C, F–I | Approved schedules per purpose, trigger, hold authority, outstanding obligations, and proof covering restore and processors. Bind the production composition only after G10. |

All exercised permits come from a loaded synthetic matrix in the test profile. The publication and privacy adapters cover frontier composition. Existing recon services remain separately callable. No public activation is approved.

## S102 direct recon enforcement

The [recon hook inventory](../compliance-hook-sites.md) records listing,
community and scheduled publication, promotion and gated-room reads,
search visibility, launch/social notification replay, conditional embed
preview, and privacy HTTP and worker enforcement. Restricted
non-test operations refuse with the typed pending result; a synthetic test
profile is not an approved scope. Historical private metadata, withdrawal
and factual research retain their separate authorization. Neither a
listing admission nor an explicit consent instruction is permission to
publish. The direct recon wiring limitation of A16b is addressed in
code and tested, not independently qualified. Q05-A through I remain
unanswered; native delivery, current approved scope, trusted revocation
and G10 review are not supplied by S102.
