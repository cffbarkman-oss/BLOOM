# Moderation workspace — R2-07 local backend

**Synthetic reference only; software written and locally tested, not a
production moderation policy or independently reviewed deployment.** The
workspace reuses the existing community roles, moderation grounds and
conservative content admission. It does not classify people, certify safety,
infer misconduct from a report, or establish any launch conduct rule.

## Cases and roles

An authenticated, host-bound stable principal can submit an opaque target
reference, existing reason code, queue classification and opaque evidence
references. Reports are claims, not verified evidence; references are never
fetched. Social profile/post report intake is limited to the reporter's current
normal visibility (including blocks, privacy and active moderation).
Token/launch intake needs a separate trusted target and intake grant;
absence is unavailable, not ownership or safety evidence. Rooms and DMs keep
their existing message-specific report and appeal paths; this workspace does
not grant staff a private message reader.

Staff queues group reports by policy area and reported severity. Administrative
read authority does not supply a reviewer assignment; original decisions
require the existing global Bark moderator role. The reporter and target owner
cannot decide their own case, including through credential rotation. Appeals
are submitted by the affected principal, including when an action suppresses
the content. An assigned independent reviewer must be distinct from the
original reviewer, reporter and affected principal and must hold no conflicting
moderation role. The default assignment denies review.

The journal retains reporter and evidence references privately. Case views
omit the reporter identity and raw evidence references. Do not expose the
journal to reporters, appellants, public readers, client telemetry or
unscoped staff. A case reason is a reviewer-recorded rationale, not a
classifier result or adjudication of market misconduct. No caller may supply
the acting principal or roles. See the [OpenAPI description](openapi.json)
and [route inventory](routes.md) for typed request and response contracts.

## Content-only effects

For the optional workspace composed with the same `SocialBackend`:

| Recorded action | Synthetic effect |
| --- | --- |
| hide | Suppresses normal profile/post views and associated feeds; hidden profile also suppresses author's posts. The author of a hidden post cannot show its text in the same thread again. |
| label | Adds a neutral `reported-not-verified` label with the existing ground to the normally visible profile/post; does not certify safety, risk or verified misconduct. |
| restrict-posting | Prevents the affected profile's principal publishing/editing social posts; not a session, payment, room, DM or trading restriction. |
| remove-from-listing | Suppresses social feed and search listing reads, not the independent direct read or historical records. |
| escalated: policy-pending (Q04) | No automatic effect; required for any token/launch action. |

An overturned appeal reverses that one workspace action. Other active
workspace actions and the legacy social moderation journal still apply.
The text of a hidden post is accepted again only when no hide of it is left in
either journal. The [social backend](social.md#moderation-and-consent) lists
what counts as the same text.
Underlying posts, wallet association privacy, consent and owner-only
history are not rewritten. Search rechecks current listing visibility
before ranking, so a stale indexed row cannot bypass a removal. No automatic
market delisting/takedown, launch-state change, fund effect or provider call.
No user-facing verdict is inferred from the conservative ContentPolicy
structural admission. Rules beyond that local policy remain pending Q04.

## Clock, SLA and audit

The host supplies positive, explicit SLA seconds by severity, plus a trusted
local Unix-seconds clock. These are synthetic response targets, not guaranteed
response times, staffing commitments or policy. TODO(Q06): owners, real SLA,
rosters and escalation responsibilities. Persist deadlines, preserve audit
history and escalate overdue queue entries as a status; no on-call page,
external notice or automatic content decision.

The workspace uses the shared create-only CommunityRepository and a single
hash-chained journal. Each append is validated against prior state; replay
validates historical transitions, sequence, prior hash and entry hash
before projecting current decisions or visibility. An ambiguous write fails
closed until the journal is reopened and validated. Journal file paths must
be host-owned, distinct and unaliased, with one writer. For the composed file
backend, pass `paths.workspace` alongside `options.workspace`; neither can
be provided alone. Memory composition is explicit too. No normal HTTP
request selects repository paths, audit checkpoints, clocks or review grants.

Offline, on a stopped writer's private journal:

```sh
npm run recon -- moderation verify /path/to/moderation-journal.jsonl --json
npm run recon -- moderation verify /path/to/moderation-journal.jsonl --expected-count <count> --expected-head <sha256> --json
```

The CLI reports integrity metadata only. The chain detects internal
modification, missing interior records and reordering, but an unanchored
hash-chain does not authenticate its author and cannot prove suffix
completeness or prevent a whole-log rewrite; an independently retained
expected count and head can anchor the verified prefix. No automatic
external anchoring or signature is claimed. Local replay is not a
production transactional store, retention/erasure policy, backup recovery
or bounded-work qualification. See Q05/Q06/Q08 and F14 in the
[frontier design](frontier/compliance.md). No real-data release is authorized.
