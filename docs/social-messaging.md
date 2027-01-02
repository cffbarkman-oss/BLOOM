# Project rooms, groups and direct messaging

`@bark/messaging` is a private, synchronous, pull-only backend for
[existing social principals and relationships](social.md). It separates
content access from identity, moderation, subscription and trading authority.
No WebSocket, server-sent events, push, voice, video, livestreams, UI, payment
handling, wallet proof, transaction construction or signing. This local
synthetic/simulation scaffold is not approval for real-data processing or a
public launch. See [the social threat review](social-threats.md) for the
privacy, abuse and consent review.

## Rooms and eligibility

A room has immutable identity, kind, title, creator/owner and creation time.
Group creation requires a bound read principal; project, holder-gated and
tier-gated room creation additionally requires the creator role for that
project. Ownership is not a trading grant. Memberships distinguish an
invitation, active membership and leaving/removal. An owner invites or
removes only in their own room; the invited principal must accept for
themselves, subject to current eligibility. A principal can leave. A room's
metadata is visible to its owner and invited/active members; only the owner
can list its membership records, and ordinary members see their own. An
active membership alone is insufficient to see messages or send, edit or
restore them.

| Kind | Content-access gate in addition to active membership |
| --- | --- |
| `group` | No additional gate |
| `project` | Explicit trusted project chat grant |
| `holder-gated` | Fresh, observed positive holder account for a bound owner in the named project and asset snapshot |
| `tier-gated` | Fresh, observed `SubscriptionStatus` for the bound principal, status `subscribed` |

The holder port consumes a scoped `@bark/evidence` holder distribution
(`projection.holderDistribution`) with provenance, snapshot reference,
observation time and account rows. The host must establish the project/asset
and principal/owner binding; a profile's self-declared wallet association is
**not** that binding. No live wallet, entitlement calculation, chain or
provider call. A positive account observation can support the gate even if
other accounts were truncated; absence in incomplete or unattributed
coverage is unknown, not a zero balance. Complete attributed coverage with
no positive account for the supplied owners yields `not-holder` for that
scope, not a claim about other wallets. No amounts, owners or account
addresses are returned by the eligibility endpoint. Source failure,
unknown observations, wrong scope, missing provenance and future observation
times deny access. Stale, missing, unknown or unqualified evidence yields
`eligibility-unknown`; explicit source unavailability remains
`unavailable`, and known negatives remain distinct. The service checks
freshness against the injected clock on **each** relevant read or mutation.
A pending invitation can show its gate reason without revealing messages.

Tier gating uses the existing type only; no purchase, tier pricing, ranking,
role grants or separate hierarchy of plans. Missing subscription is unknown,
not necessarily unsubscribed. Subscription never grants chat in an ordinary
project room, room ownership, moderation, trading capabilities or financial
eligibility. The same holds for holder status.

### Invites and consent

An invite needs consent from both sides. It is refused if either person blocked
the other or if one of them is unknown. All three cases give the same denial, so
the inviter does not learn which one applies. An open invite is listed only
while it is allowed:

| Who looks | While a block lasts, or while the inviter is unknown |
| --- | --- |
| Invited person | The invite is hidden. The room list omits it, and the room, its memberships, its eligibility and joining answer as for a missing room. Declining still works. After the unblock the invite is back. |
| Owner | The owner's membership list keeps the state `invited`. Inviting the same person again returns that state, writes nothing and costs nothing. |

Active members stay members after a block. Their rooms stay listed, and
messages by the other person are hidden as before.

## DM and request privacy

Only known local principals with an accepted mutual friendship may open a
direct friend conversation. A follow, pending friendship or self-declared
wallet association is not a friendship. Other principals must send a
message **request**: it has no arbitrary unsolicited text and is initially
pending. Only the recipient can accept or decline; acceptance and the
two-party conversation creation occur in the same append-only record.
A recipient may block the request; an accepted request may subsequently
be blocked by either participant. A blocked request is terminal for that
pair, and prevents even a later friendship from reopening that channel.
A declined request does not admit a DM. Duplicate requests/conversations
are not silently created. A previously accepted request preserves DM
permission independently of friendship; a pure friend conversation requires
current friendship. Live bilateral social blocks deny both reads and sends,
even after an earlier invitation or accepted request. A pending request
is hidden from its recipient while a block lasts or the sender is unknown.
The recipient cannot accept it then, but can still decline or block it. The
sender keeps seeing their own request as `pending`, and a repeat gives the same
conflict as before the block. Only the person who blocked a request sees it
with the state `blocked`. For the other person it is no longer listed.
Relationship checks use the very same `SocialBackend` as profiles and posts.

Only conversation participants with current access can pull the messages,
event metadata or conversation list. There is no staff lookup by
conversation, arbitrary message-id reader, bulk transcript or journal
export. Room and DM lists and all cursors are scoped to the bound principal
and current access, never bearer capabilities.

## Content, limits, expiry and audit

Messages are append-only records. Authors can edit an active revision or
revert to an earlier content revision as a new audited revision, withdraw
it to a content-free `deleted` tombstone and (with current access) restore
it prior to its immutable expiry. Reverting an edit requires an active
visible message, current access and current content policy, and consumes
the edit budget; it is not an arbitrary historical-content read. Edits do not extend expiry.
Each message keeps stable identity, author, scope, creation/expiry time and
a monotonically increasing revision. The author can withdraw their own
content even after access revocation, without regaining visibility.
Historical revisions are not exposed through the message API. Content is
parsed by the wave-1 typed sanitizer with an exact configurable HTTPS
allowlist (empty by default), never HTML or automatic links. Under the
conservative content policy, URL-like text is held even when an explicit
local host is configured; only typed structured links checked against
the host allowlist are admitted. No media fetch, embed or processing.
Historical structurally valid messages remain replayable; new authoring
and restoration recheck current admission. Q04/Q05 historical disclosure
policy remains unresolved. Human-authored message text and revisions, room names and moderation/report reasons
undergo the conservative existing `@bark/support` credential detector;
rejection does not echo the text. Detection is not proof of no secrets,
and admission is not link safety or destination endorsement.

Explicit trusted `MessagingBackendOptions` supplies positive integer
`retentionSeconds` (TODO(Q05): approved schedule), sliding rate-window
`windowSeconds`, per-principal `accountMax`, aggregate `roomMax`, harder per-principal
`requestMax` (strictly smaller than `accountMax`) and per-inviter `inviteMax`; no implicit production
defaults. Send, edit, edit reversion, restore and request costs share the account budget,
room content mutations share the room budget, and unsolicited requests have
their own additional budget. Room invites have only the `inviteMax` budget. It
counts every new invite by one owner over all their rooms, also a new invite
after the person left. Refused and repeated invites, joining and leaving cost
nothing. Budgets depend on stable principal and durable
event time rather than credential rotation. All HTTP writes also consume
the existing matched route window for the bound stable principal, before input or idempotency
reservation. Verified unbound credentials use a separate fallback quota
namespace and the process-wide safety ceiling is unchanged. Config also
supplies nonnegative `holderFreshnessSeconds` and `subscriptionFreshnessSeconds`, optional
`allowedHosts`, trusted `ports` and `reviewers`. None is a client field.

Expiration at the anchored deadline writes an `expired` tombstone with
audit event. Expired content cannot be restored or inspected through the
report flow. Read paths sweep overdue messages; a trusted local host can
also call `expire()`. The journal retains historical originals as private
storage, not participant/staff DTOs: expiry and reversible deletion are
visibility/retention projection, **not legal erasure**. TODO(Q05): legal
retention schedule, holds, minimization, backup and actual erasure design.
[F14 release status](../packages/messaging/src/backend.ts) is explicitly
unavailable. Do not use this reference store for real personal messages.

## Reported-message flow, moderation and appeal

Wave-1 closed moderation grounds and shared append-only transition rules
apply. An owner can hide/remove messages only in their own room, not all
rooms in a project and never DMs. Moderator status is not DM membership.
A participant with current content access may record a report of a
specific visible message revision with a closed ground and reason. A
global Bark moderator can inspect an individually named report, with
durable report-access audit and no history export. Only its exact current
active revision can be returned: an edit, deletion or expiry makes the
reported content unavailable, not a grant to newer content or old
originals. The same report/ground/revision is required for reported-message
moderation. Report metadata does not authorize collecting unrelated
conversation or room records.

A hide/remove is reversible moderation, not author deletion or a safety
verdict. Active actions independently suppress content; reversing one
does not lift another. An affected principal can inspect their own actions
and appeal. Decision requires an independently assigned reviewer with
no conflicting role or participation, distinct from action actor and
appellant; case review is scoped metadata only, not message content
authority. The host assignment scope is `messaging:<room|dm>:<scopeId>`;
the default assigns nobody. TODO(Q06): qualified reviewer roster and
escalation policy.

## Local composition, pull routes and event feed

`MessagingBackend.memory(social, clock, options)` and
`MessagingBackend.file({domain, moderation}, social, clock, options)`
compose the two append-only journals with the shared social relationship
source. The trusted host owns all files and must use distinct, unaliased
single-writer paths, including the existing social journals; equality of
the resolved messaging paths is checked, not all filesystem aliasing.
Persistence uses the strict generic create-only `CommunityRepository`
adapter. Both histories validate on replay, including superseded
revisions; uncertain writes deny access until validated reopen. This is
a local synchronous reference, not a production-scale query plan, atomic
cross-store idempotency, fsync guarantee or safe staff storage workflow
(TODO Q08). Repository and narrow internal moderation ports belong only
to the trusted host, never a request handler or a staff DTO.

The optional server injects `SocialOptions.messaging` bound to exactly the
same `SocialOptions.backend`. See canonical [routes](routes.md) and
[surface inventory](surfaces.json) for all `/social/rooms/*` and
`/social/dm/*` methods. Reads use a verified read credential and stable host
principal; writes require explicit host social-write grant and a single
idempotency key. Host-bound `chatProjects` cannot be substituted by caller
body values. Mutations acknowledge recording, not a historical message,
or a guarantee that a message is still available; current access is
checked by subsequent reads. Responses are no-store, with redacted
errors and no raw user content in errors. Missing configuration is
unavailable. Idempotency conflicts/uncertain outcomes are not retried
automatically.

Room list, memberships, eligibility, conversation list and message
request list are pull queries. Message and event pages use bounded
`limit` and an opaque `cursor` position (domain option `after`) scoped to principal, room or
conversation, and list kind. The event feed is metadata-only (event id,
message id, revision, state, kind, local time); it excludes messages
hidden by current access or moderation. For a currently withdrawn or
expired message, only its current metadata tombstone remains; historical
active event positions are excluded before pagination, including after
replay. Message pages retain content-free tombstones under the existing
contract. Q05 must decide whether even that metadata and its cursor
position may be retained and disclosed. A future delivery consumer must
re-authorize every fetch/delivery, never treat a cursor or old event as
permission. This is pull invalidation metadata, not a change-complete
notification log: moderation or revoked access can remove entries, so a
consumer must refresh/re-authorize instead of retaining cached content.
There is no real-time server or push mechanism.
