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

## S121 — synthetic abuse review and raid controls

These controls are an **explicitly configured test-profile-only** defensive
reference, not a new Q04 conduct policy, approved thresholds, a production
classifier or a claim that unflagged material is safe. The host supplies
synthetic windows, room and new-account budgets, per-principal slow-mode
interval, mention threshold, address edge length and exact domain reference
sets. No new default thresholds or externally fetched link reputation. The
existing sanitizer, publication fences, membership, gate, block, moderation
and configured rate limits remain independently authoritative.

| Threat | Local invariant and regression evidence |
| --- | --- |
| Repeated content | Normalize displayed text and preserve link destinations for comparison against recent, visible same-thread material. Existing stricter project duplicate refusal remains. [Guard corpus](../packages/community/test/abuse.synthetic.test.ts), [social posts](../packages/community/test/social-abuse.synthetic.test.ts), [project chat](../packages/community/test/project-abuse.synthetic.test.ts). |
| Shortened or similar-looking domains | Offline lexical hints from typed links and domain-like text; no URL resolution, redirects, safety or identity verdict. Structurally inadmissible links still fail admission rather than gaining a review-based exception. [Guard corpus](../packages/community/test/abuse.synthetic.test.ts), [social link admission](../packages/community/test/social-abuse.synthetic.test.ts), [room admission](../packages/messaging/test/abuse.synthetic.test.ts). |
| Similar-looking wallet text | Only distinct lexical address-like strings with matching configured visible edges in recent same-thread text signal review. Not an account lookup, key derivation, wallet association, proof of ownership or authorization to transact. Exact repeats are not address similarity evidence. [Guard corpus](../packages/community/test/abuse.synthetic.test.ts), [room context](../packages/messaging/test/abuse.synthetic.test.ts). |
| Mass mentions | Lexical mention-count and group-mention hints, not resolution of identities or notifications. [Guard corpus](../packages/community/test/abuse.synthetic.test.ts), [social edit](../packages/community/test/social-abuse.synthetic.test.ts), [room holds](../packages/messaging/test/abuse.synthetic.test.ts). |
| Room raids and fresh/unknown accounts | Replay accepted activity for room-wide and new/unknown-account windows and per-principal room slow mode. Count held activity but do not inspect invisible bodies; absent/invalid host age remains unknown and receives the stricter new-account window. Coalesce refusal evidence, do not extend the quota on a denied retry. Preserve existing account and project limits. [Room throttle tests](../packages/messaging/test/abuse.synthetic.test.ts), [project throttle tests](../packages/community/test/project-abuse.synthetic.test.ts). |
| False positives, hidden content and policy drift | A structurally admissible flagged submission is held, not deleted or publicly labelled. Holds are atomic with the original domain record, survive replay and absent config, and cannot be released by edits, restoration or unrelated manual moderation decisions. After adoption, omitting the guard does not permit new unassessed content in its scope. Normal projections suppress the held item before paging, including event feeds, search and notification sources. Owners can file the existing pending appeal shape; no reviewer is invented and no automatic release. [Project chat](../packages/community/test/project-abuse.synthetic.test.ts), [social replay](../packages/community/test/social-abuse.synthetic.test.ts), [room replay](../packages/messaging/test/abuse.synthetic.test.ts), [notification source](../packages/notify/test/sources.synthetic.test.ts). |
| Moderation queue and metrics | Private host-callable queue and false-positive review worklist expose only synthetic case reference, time, closed reason codes, retry/appeal and pending-review state to a bound global Bark moderator with read scope. Reason counters count recorded evidence, not all raw attempts or verified misconduct. No author IDs, destinations, private text, room identifiers or other-party context in the new review output. [Guard exports](../packages/community/test/abuse.synthetic.test.ts), [owner and staff tests](../packages/community/test/social-abuse.synthetic.test.ts), [room queue](../packages/messaging/test/abuse.synthetic.test.ts). |

The detector caps context size. Malformed or excess input is rejected.
Local replay is not qualified for production workload.
Previously denied structural inputs or existing rate/duplicate limits do not
need to be admitted to measure abuse. Held originals and appeals remain in
the existing private append-only domain journals, not a new raw content export.
No new private-DM heuristic intake, reviewer read grant, network delivery,
HTTP route or UI. Existing manual DM report/appeal and consent remain intact.
The pending appeal record is not a human moderation action. Actual review
outcomes/release wait for Q04/Q06/Q07; Q05 governs disclosure, minimization
and retention, Q08 qualified persistence/recovery, and Q02 qualified identity
and age evidence. No synthetic example qualifies a real account, address,
domain, moderation policy, or operational performance. Prior section's
prohibition on inventing a production spam score, quota or safety label
remains in force.
