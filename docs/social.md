# Social profiles, relationships and posts — local backend

**State: local synthetic/offline scaffold, not independently reviewed or
production-ready.** Extends [the wave-1 community package](community.md)
rather than adding a second store, sanitizer, role model or appeal engine.
Use the same project-chat eligibility/grants when moving from a linked
post into an eligible room; a social follow, friendship, evidence reference
or moderation action does not grant room access. See the separate
[rooms and direct messaging backend](social-messaging.md) for scoped local
DMs and channels. No delivery, notifications, UI, real-time transport,
or money-moving capabilities. See [the social threat review](social-threats.md)
for privacy/abuse invariants and unresolved Q04/Q05 decisions.

## Identity and disclosure

The trusted local host binds a verified credential to a stable principal.
Credential rotation does not change ownership, author identity, friendships,
appeal independence or idempotency ownership. No client may provide a
credential, principal, role, reviewer assignment, verification status,
or wallet ownership proof. The HTTP service is optional and not automatically
configured by the bundled server. TODO(Q02/Q05/Q08): reviewed authentication,
collection/processing/retention policy, deployment and server binding. In
particular the production [F14 compliance gate](frontier/compliance.md) is
not implemented: a label of `public` means visible to eligible viewers in
this configured local scaffold, not permission to publish on the internet.

- Profiles have a case-insensitive unique canonical ASCII handle, display
  name, structured sanitized bio, explicit allowlisted HTTPS links and
  owner-controlled privacy. New display names use conservative printable
  ASCII pending Q04 Unicode and impersonation policy. Display names are
  neither unique nor evidence of identity; the stable principal and
  canonical handle are separate. Profile visibility and post visibility each
  default to private. Translation and transcription settings default to
  off and require explicit opt-in; these processing settings are owner-only
  and no processor is invoked.
- Wallet associations are declarations, not identity/address-control proof.
  Only an explicitly opted-in wallet association is present in an eligible
  profile read. Omitting an association or setting it false does not make
  a claim about address control, holdings or activity. Reads of all other
  profiles, posts, feed entries and moderation records cannot expose private
  wallet-association records. No wallet store, proof, key, signing or chain
  call is involved.
- Posts have kind `ruff` or `thesis`, an explicit asset **or** project
  reference, and optional opaque author-provided evidence references. All
  theses are labelled `author-opinion`, including price targets and
  predictions; Ruffs are user statements. Verification remains unknown
  even when the author lists evidence references: pointers alone are not
  evidence validation. Neither an endorsement nor a promise of performance
  is implied. `Reputation`, `VerifiedPerformance` and
  `SubscriptionStatus` remain the three independent wave-1 types and
  cannot affect profile/post access, sort order, verification or trade eligibility.
  The separate messaging service uses the subscription type only for tier-channel content access.
- Markup and links use the existing community sanitizer and exact ASCII
  HTTPS allowlist; default allowlist is empty. The optional local host
  allowlist means structurally admissible only, not checked destination,
  safety, identity or legal clearance (Q04/Q05). The conservative content
  decision holds URL-like text even with a configured allowlist; only
  explicit typed links checked against that allowlist can be admitted.
  No auto-link, external embed, external fetch or HTML output. Length and list bounds are local
  conservative structural limits, not final product policy.

## Visibility, relationships and pull queries

For each record, its own visibility is evaluated at read time. In this
matrix `yes` assumes no block, viewer mute or active moderation, and an
authenticated bound principal. A profile's configured visibility controls
its profile read; an explicitly shared post has its own audience and
does not expose the author's private profile fields.

| Viewer | public | followers | friends | private |
| --- | --- | --- | --- | --- |
| Owner | yes | yes | yes | yes |
| Other without relation | yes | no | no | no |
| Following the author | yes | yes | no | no |
| Only followed by the author | yes | no | no | no |
| Pending friendship | yes | no | no | no |
| Accepted friend only | yes | no | yes | no |
| Following and accepted friend | yes | yes | yes | no |

A follow is directional and does not establish mutual friendship. A
friendship requires a request and acceptance by the other principal;
either participant may revoke it. Both sides can inspect their own
relationships and pending requests. Relationship targets use already known
local principal references, not an anonymous profile-discovery service. Self-relationships, invalid
transitions and new blocked relationships are denied. A block suppresses
visibility in both directions and suppresses affected relationship
projections; a mute filters the viewer's own reads. Block/mute settings
remain private (only the owner can inspect their settings). Changes to these settings do not erase historical
relationships; explicit follow/friend revocation is separate.

`SocialService.feed` provides home (authors followed by viewer), profile
(one author's posts) and asset (explicit asset link only) pull views.
A project id is a separate reference namespace, not an implicit mint.
Every feed applies current author/post visibility, block/mute and
moderation before paging. Ordering is first-publication journal order,
newest first; edits do not move the position. Cursors reuse
[`@bark/api` pagination](replay-contract.md) and bind the stable post id
and a scope derived from viewer, feed type and target. Malformed or
wrong-scope cursors are denied. New posts ahead of a current cursor do
not shift its next page. These are current-view positions, not immutable
snapshots.

The next page starts right behind the cursor's post, even if that post has
left the feed. It may be hidden, held, made private or removed from
listings. Its author may be muted, blocked or no longer followed. A change
between two pages repeats no post and skips none. The page is the same as
if the cursor's post were still shown, and moderation is not asked about
it. Hidden, muted, blocked and private posts stay off every page.

A cursor restarts the list when it names an unknown post, or one that this
feed can never have listed for this viewer. That is a post of another feed,
or one that no relation and visibility on record could open to them. Each
may be from a different time. Cursors are not signed. Without this rule, a
made-up cursor could tell where a restricted post stands.

Retention and owner deletion/erasure are TODO(Q05); reversible moderation
removal is not physical deletion. Normal read projections exclude removed posts
before paging; private owner history remains an audit record.

Post edits retain immutable post id, author, kind and target. Each
revision is append-only and can change text, evidence references and
visibility. Normal reads expose the latest eligible revision only.
Historical profile and post data is structurally validated on replay;
current reads hold presentation text and links outside the current local
admission rules rather than treating old admission as current approval.
Owners can submit corrected profiles/posts (including removing old
links); owner-only post history and consent ownership remain available. Owner
history is a separate scoped read, including hidden originals' structured
revisions for accountability; no other user receives that history.

## Moderation and consent

The global social backend reuses the wave-1 closed moderation grounds,
explicit roles, reversible hide/remove actions and replay transitions.
Project creator or moderator grants do not imply global social moderation:
only a Bark moderator may hide/remove a social profile or post or reverse
an active action. Hidden profiles suppress their authors' posts; hiding
one post leaves other posts and the profile independently visible. Edit,
reopen or replay cannot lift an active action. Hide/remove retain history
and are not identity/safety verdicts. Affected principals may examine and
appeal their own actions even when content is hidden. A pending appeal
requires an assigned independent reviewer with no conflicting role, and
stable reviewer principal distinct from both actor and appellant. Uphold
retains the action; overturn reverses that action atomically. A second
active action continues suppressing the target. An unassigned reviewer
cannot consult or decide a case. Reviewer access is scoped metadata,
not an unrestricted export of raw originals or wallet associations.
TODO(Q06): independent roster and escalation, real reviewer workflow.

A hide also keeps the text of its post from coming back. While a hide or
removal of a post is in force, its author cannot show the same text in the
same thread. `publish` and `edit` then throw `SocialDeniedError`, and nothing
is written. Once every such action is reversed or overturned, the text is
accepted again. An open or upheld appeal lifts nothing. The HTTP service answers
403 and keeps that answer for its `Idempotency-Key`. So a new attempt after a
reversal needs a new key.

- **Same text:** the characters that a reader sees, compared with
  [`comparableText`](community.md). Case, spaces, markup and invisible
  characters do not count, nor does the address behind a link. A changed word,
  punctuation mark or look-alike letter makes another text.
- **Which texts:** every text that the hidden post has had, also before the hide.
- **Same thread:** the same asset or the same project, for Ruffs and theses alike.
- **Still accepted:** the text from another author or in another thread. An
  author may also edit the hidden post itself, which stays hidden.
- **Earlier copies:** a hide covers one post, so a copy posted before it stays
  visible. Its author can make that copy private, but not public again.
- **Unknown state:** if moderation cannot be read, a repeat of an earlier text is
  refused. Moderation is asked only about earlier posts with the same text.

A heuristic abuse hold is not a hide and does not block its text. Neither does
a label, a listing removal or a hide of the whole profile.

An owner may append an explicit promotional-reuse grant or revocation
for one exact post revision. No record is not consent; repeating the same
instruction for the same revision is a no-op. Revocation remains audited.
Editing a post means a previous grant is not a grant for its new revision.
Author id, revision, decision, sequence and local time are retained;
current state and history are owner-only. A hidden post can still have
consent revoked. Consent does not widen visibility, override moderation
or qualify a promotion. Actual managed reuse/publication remains denied
by the `promotionalReuseStatus` [F14 stub](../packages/community/src/social-consent.ts);
eligible audience, processing, withdrawal and retention require separate
approved policy. No promotion, automated translation or transcription
transport exists.

## Local persistence and HTTP

`SocialBackend.memory(clock, options)` and
`SocialBackend.file({domain, moderation, consent}, clock, options)`
compose the same domain and moderation service for visibility checks and
the same post store for revision-bound consent. Journals are independently
append-only and private. The local file adapter uses the shared create-only
`CommunityRepository` over the strict tagged project repository. Replay
checks each domain record, immutable ownership, exact shapes, historical
revisions and moderation/consent transitions. Invalid/unavailable journal
history is not silently dropped. Ambiguous privacy/moderation writes deny
normal visibility reads until validated reopen, and uncertain consent writes
deny the current consent state; no stale affirmative grant is a reuse permit.
Separate SQL reference migrations under
`packages/community/migrations/` describe ordered create-only journals and
deny mutations/truncation; they are not executed, and do not select a
production database or grant cross-store atomicity. The host's files must
be distinct, unaliased (including symlinks/hardlinks) and single-writer;
resolved path equality is checked, not all filesystem aliasing. TODO(Q08): production transactional store,
retention, recovery, privacy rights and safe operational roles.

See [route table](routes.md) and [surface inventory](surfaces.json) for the
`/social/*` endpoints. GET requires the existing exact `read` credential
with a bound stable principal. POST additionally requires an explicit
trusted host social-write grant and one `Idempotency-Key`. Neither
`admin` nor `trade` implies a social grant. The adapter denies absent
configuration, binds each request without trusting caller-supplied actors,
rechecks binding after body read, and sets `Cache-Control: no-store`.
Every write consumes the existing matched route window for the bound
stable principal before body input, including idempotent replays. An
unbound verified credential has a separate fallback quota namespace.
The [shared process ceiling](rate-limits.md) is unchanged.
Mutation idempotency namespaces are stable-principal-scoped and distinct
from other route families, with exact request fingerprints. Successful
replay returns only a minimal acknowledgement (and where applicable a
record id), not a cached historical profile, post body or consent.
Different requests reusing the key conflict. Uncertain outcomes require
reconciliation/reopen rather than automatic mutation retry. No cross-store
atomic idempotency, production auth, real transport, or public release.
The supplied memory idempotency store does not establish replay protection
across process restart; do not re-execute unresolved requests after reopening
without a qualified durable reservation/result store.

### Optional moderation workspace

[Moderation workspace (R2-07)](moderation-workspace.md) composes a fourth,
hash-chained journal with the same social backend. Independent active hides
from either journal apply. Workspace listing removal is checked before feed
paging and in current search listing reads, while direct visibility remains
separately checked. Workspace posting restrictions gate social publish/edit;
neutral labels carry only report ground and `reported-not-verified`.
The optional local service does not change existing moderator grants or
grant market effects, private DM inspection, or real-data release.
