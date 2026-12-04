# Social backend privacy and abuse review (wave 3, prompt 54)

Scope: the private synthetic backends in [profiles and posts](social.md) and
[rooms and messages](social-messaging.md), including HTTP dispatch and local
journal projection. A passing local suite is not an independent security review
or authorization to deploy real-data services. Wallet associations are always
self-declared and cannot establish identity or channel eligibility.

| Threat | Required defensive invariant | Policy boundary |
| --- | --- | --- |
| Enumeration of private profiles | Apply audience, block and moderation before returning profile or relationship data; private and absent records are unavailable to unauthorized viewers. | Q05: discovery, identity disclosure and data minimization. |
| Unwanted DM after block | Current bilateral block and request/relationship authorization apply to all participant reads and writes, including prior conversations. | Q04: unwanted-contact and appeal policy. |
| Message-request spam | Requests require consent before content delivery; enforce configured stable-principal request and account budgets. | Q04: repeat abuse, escalation and any additional recipient controls. |
| Stale holder or tier-channel eligibility | Deny when required evidence or binding is absent, unavailable or stale; report `eligibility-unknown` instead of assuming eligibility. | Q05/Q02: qualified evidence and principal binding. |
| Deleted or expired content in feeds, counts or cursors | Filter by current state before counting or paging; replay must not resurrect removed content. Expiry is anchored in trusted configuration. | Q05: retention, holds, restoration, legal erasure and backups. |
| Display-name impersonation, including Unicode confusables | Do not use display names as identity or proof; stable principal and canonical handle remain separate. Use conservative admission pending approved identity policy. | Q04: Unicode, impersonation and identity review policy. |
| Link and media abuse | Typed text only; no external fetch, embed or media processing; conservative content admission pending policy. | Q04: link, media, identity and anti-scam rules. |
| Write-route abuse | Every social write route uses its existing route budget keyed by bound stable principal, in addition to process and domain safeguards. | Q04: no invented rate thresholds or new abuse policy. |

## Open policy decisions

The existing [Q04 and Q05 questions](frontier/README.md#blocking-questions-in-priority-order)
remain unanswered. The local model must not present structural admission,
a display name, an author assertion, a cursor, or a historical consent
record as a safety or identity assurance.

- **Q04 — conduct and identity:** approve Unicode/locale/confusable
  presentation and impersonation review, links and media (including any
  allowlist, destination review and processing), and repeat-contact/abuse
  escalation. Keep local conservative content admission and existing
  configured request and route budgets. Do not invent a spam score, new
  quota, automatic impersonation verdict, or public safety label.
- **Q05 — privacy and retention:** decide permissible discovery and
  relationship metadata, per-field purposes and retention periods,
  user deletion/restoration, legal hold, backup erasure and audit
  minimization. The present reference stores have private append-only
  histories; a content-free tombstone is not physical erasure. Do not
  infer a legal retention term or authorize real-data publication.
  The [F14 compliance boundary](frontier/compliance.md) remains closed.

Wallet, translation/transcription and promotional-reuse choices are distinct
consent instructions. Opt-out and revision changes cannot authorize a
reuse or processing effect. Actual publication and legal retention remain
unavailable through the existing F14 stubs and named TODO tests.

## Regression evidence

All witnesses use local synthetic identities, host ports and journals. These
are normal authorization and projection contracts, not attack tooling,
public security claims or production load qualification.

| Threat | Regression evidence |
| --- | --- |
| Private profile enumeration | [Community privacy suite](../packages/community/test/social-privacy.synthetic.test.ts) compares absent/private direct and profile-feed responses. [HTTP privacy](../packages/server/test/social-http.synthetic.test.ts) pins equivalent redacted unavailable responses. Known-target interactions and canonical handle reservation still require a discovery policy (Q05); this is not full existence concealment. |
| Blocked DM | [Domain tests](../packages/messaging/test/domain.synthetic.test.ts) cover both participants, existing accepted requests, lists, sends, events and replay. [HTTP tests](../packages/server/test/messaging-http.synthetic.test.ts) exercise current block enforcement. [System replay](../packages/integration/test/social-store.synthetic.test.ts) reopens both social and messaging journals with consent withdrawn. |
| Request spam | [Domain tests](../packages/messaging/test/domain.synthetic.test.ts) cover content-free request, stable-principal account/request windows across replay and credential rotation, isolation and window rollover; the existing HTTP tests check denial at the configured domain quota. |
| Gated channels | [Gate tests](../packages/messaging/test/gates.synthetic.test.ts) and [composed channel tests](../packages/messaging/test/backend.synthetic.test.ts) cover missing or stale evidence, loss after membership, scope and self-declared wallets. [HTTP tests](../packages/server/test/messaging-http.synthetic.test.ts) and [client test](../packages/api-client/test/client.synthetic.test.ts) pin the new denial reason end to end at their respective contracts. |
| Deleted content | [Community privacy suite](../packages/community/test/social-privacy.synthetic.test.ts) replays removal across direct, home, profile and asset views and stale positions. [Messaging domain tests](../packages/messaging/test/domain.synthetic.test.ts) verify deletion/expiry removes content and prior event positions before paging and after replay; the existing content-free tombstone and private audit history remain pending Q05. |
| Impersonation | [Community privacy suite](../packages/community/test/social-privacy.synthetic.test.ts) proves display names are not unique identity and checks the local printable-ASCII default. Historical structurally valid names outside that default are held from normal profile reads, not destroyed. Q04-approved multilingual policy and adjudication remain unavailable. |
| Link/media abuse | [Community privacy suite](../packages/community/test/social-privacy.synthetic.test.ts) and [messaging domain tests](../packages/messaging/test/domain.synthetic.test.ts) hold URL-like text and unapproved structured links; configured hosts only admit exact typed links, not media objects. Community replay separates historical structural validation from current admission and holds unsupported normal views; messaging retains prior structurally admitted text and rechecks current policy before new content or restoration. Historical message disclosure policy remains Q04/Q05. |
| Write-route abuse | [HTTP route-window test](../packages/server/test/messaging-http.synthetic.test.ts) covers all 33 declared social POST routes, existing route-table limits and rotation; [social HTTP suite](../packages/server/test/social-http.synthetic.test.ts) pins separate principal and fallback credential namespaces. |
| Consent (cross-cutting) | [System replay](../packages/integration/test/social-store.synthetic.test.ts) reopens all five composed journals after explicit wallet, translation/transcription, promotional reuse and DM-access withdrawal; [consent suite](../packages/community/test/social-consent.synthetic.test.ts) keeps the F14 publication stub unavailable. |
