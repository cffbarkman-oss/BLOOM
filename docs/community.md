# Community — local backend contract

**State: local scaffold (not independently reviewed or production-ready).**
`@bark/community` is a synchronous backend for project announcements, moderated
chat, typed post attribution, and [social profiles and posts](social.md).
The separate [messaging backend](social-messaging.md) reuses these contracts for
rooms, messages, DM requests and moderated conversations. It pulls local snapshots; it has no UI, client,
provider calls, real-time transport, trading authority, financial calculation or
payment integration. No community status is a safety verdict.

## Identity, permission and moderation matrix

The host supplies a trusted `CommunityIdentity` bound to an authenticated
`@bark/auth` credential (only the key ID and existing scopes, not the bearer or
hash). Every service operation requires the existing `read` scope, which by
itself allows project reads only. Stable principal IDs survive credential rotation.
The host must bind explicit project chat grants and roles; never deserialize a
client-supplied principal, role list, credential, or reviewer assignment as trust.
`trade` and `admin` do not imply any of these grants; neither does a subscription.
TODO(Q02): production session and grant binding.

The following conservative local matrix is encoded in `MODERATION_PERMISSIONS`
and `POST_PERMISSIONS` (not a final policy). A project grant is matched to the
**stored** target's project. Dashes deny; "chat grant" is a separate explicit
posting grant, even for moderators.

| Role | Publish announcement | Publish chat | Hide/remove announcement | Hide/remove chat | Restrict chat participant | Decide appeal |
| --- | --- | --- | --- | --- | --- | --- |
| Reader | — | chat grant | — | — | — | — |
| Creator | own project | chat grant | — | own project | own project | — |
| Project moderator | — | chat grant | — | assigned project | assigned project | — |
| Bark moderator | — | chat grant | any project | any project | any project | — |
| Independent reviewer | — | chat grant | — | — | — | assigned case only |

Roles are explicit, not mutually exclusive except that a reviewer may not hold
a creator/project moderator role for the case project or any Bark moderator role.
Hide and remove both suppress public visibility; distinct actions record the
moderator's intent, neither deletes. Restrict targets a participant's chat posting
in a single project, not trading, account access, announcement posting, or
historical visibility. Every action records principal, granted role, target,
ground, nonempty reason and local Unix timestamp. The closed grounds list is
`spam`, `harassment`, `threatening-content`, `prohibited-link`,
`impersonation-report`, `scam-report`. Grounds are human reports/decisions,
not automated proof of a scam or impersonation (TODO(Q04)).

Only the original actor with the same currently granted role or a Bark moderator
may withdraw an active action directly. No direct withdrawal during a pending
appeal. The affected post author or restricted participant may appeal an active
action once; only a separately assigned independent reviewer can decide. Stable
principal IDs of original actor, appellant and reviewer are compared; a different
credential or role does not make the same person independent. The reviewer must
hold the explicit reviewer role and assignment supplied by `ReviewerAssignment`.
Default assignment denies every case. TODO(Q06): reviewer roster, appointment,
conflict checks outside the local grants and escalation (the unimplemented
`AppealEscalation` port). Review case pulls are
restricted to the eligible assigned reviewer. Upholding leaves the action active;
overturning reverses it atomically in one appeal-decision record. Overlapping
actions remain independent; reversing one never undoes another.

## Content and attribution

Announcements and chat are distinct types and write paths checked by kind.
`PostingService.post` uses a project/principal-scoped idempotency key (one key
across both post kinds), exact original text and canonical source reference.
Same authorized replay returns the original acknowledgement; a changed request
conflicts, never overwrites. Replay does not restore suppressed visibility or count
as a new post. A clock moving backward within an author's project/kind denies a
new post. Limits use stored posts, including suppressed originals, across restart.

Content is plain text plus flat typed markup nodes: `**strong**`, `*emphasis*`,
backtick code and `[label](https://example.invalid/path)`. No HTML output, HTML tags, event
attributes, entity decoding, script/iframe execution, automatic linkification or
embeds. Raw angle brackets and unsafe controls are rejected. Unsupported syntax
is inert text. Link markup requires a literal ASCII HTTPS URL and exact configured
ASCII DNS hostname; no credentials, ports, encoded authority, subdomain wildcard,
IDN/punycode, backslashes, IP or protocol-relative URLs. Link labels and plain
text are not safe HTML; a downstream renderer must use text nodes, never raw HTML,
must not auto-link, and must never fetch or execute embeds. Host allowlisting is
not link reputation or redirect checking; no URL is fetched.

A new post must show the reader something, and so must the label of each link.
Characters that draw nothing are refused, such as joiners, Hangul fillers, variation
selectors, tags and the blank Braille cell. They are allowed only where writing needs
them:

- inside an emoji, a keycap or the flags of England, Scotland and Wales;
- one joiner next to a letter or digit of a script that spells with joiners, such as
  Persian or Hindi;
- a variation selector right after a Han or Mongolian letter;
- an inherent vowel right after a Khmer consonant;
- a filler that completes a single Korean letter;
- blank cells within Braille.

`PostingService` checks this at admission only. Stored posts keep their text, still open
after a restart and still answer an exact retry. `checkAnnouncement` applies the same rule.
So the scheduler for launch announcements shows such a text as held, not scheduled.
Social posts and room messages do not have this refusal yet. The sanitizer still refuses
the zero-width space and the Mongolian vowel separator, which some spellings use.

Source records distinguish `origin: bark` and `origin: x`. X references have
a numeric string post ID and a claimed ASCII handle, not a verified account,
renderable embed or X API response. Authenticated Bark principal is the submitter,
not a claimed external author. A creator's statement remains labelled
`creator-statement`; other posts use `user-statement`. Endorsement is always
`not-implied`. Verification remains `unknown` in the scaffold even if a caller
supplies a purported verification flag. Observed/unavailable evidence shapes exist;
no identity verification implementation or automatic status upgrade exists.

## Preferred planning policy

`config/community.json` is validated strictly and explicitly labelled
**PREFERRED planning values, not final**. No supplied product limits were found;
these local pilot values are conservative, configurable and not asserted settled.

| Setting | PREFERRED |
| --- | --- |
| Chat / announcement original length (UTF-16 units) | 1,000 / 4,000 |
| Markup links per post | 2 |
| Exact HTTPS host allowlist | empty |
| Rate | 5 accepted posts per 60 seconds, per principal/project/kind |
| Duplicate suppression | 120 seconds, same principal/project/kind and content/source |

Duplicate comparison uses only the characters that a reader sees, in their order
(`comparableText`). Presentation, spaces, invisible characters, compatibility forms and
case do not count. Link destinations and the source reference do. The check for a removed
announcement compares the same way, but ignores the source. So a joiner, a filler or other
capitals do not bring removed text back. The comparison never changes the stored text.
At the exact window boundary the previous post expires from it. These limits are
structural, not spam detection.

The abuse guard compares repeats by the same key. It looks for mentions, addresses and
host names in three readings of a text: as written, without its invisible characters, and
with a gap in their place. A match in any reading counts. A post that it holds stays held,
with its original text.

`ContentPolicy` returns allow/hold/deny and nonempty reasons; holds and denials
never append. A host may supply explicit policy, but cannot override limits or
sanitization. The default holds clickable or URL-like content if structurally
admissible, otherwise admits structurally with reason “content safety and identity
not evaluated.” TODO(Q04): impersonation, anti-scam and link safety policy and
review flow. The default makes no assertions of content safety.

## Data and pull queries

A single create-only `CommunityRepository<CommunityRecord>` journal retains
the original text, typed post, moderation actions, withdrawals and appeals.
Both memory/file implementations compose the MIT `@bark/project` stores; shared
contract tests check append order, duplicate conflicts, defensive snapshots and
file replay. No mutation or deletion of originals. `replayCommunity` derives
moderation state, visible posts and active restrictions in stored order. Replay
checks post structure, attribution and typed-markup consistency, not historic
role grants or final safety policy. Direct storage append is not an authorization
boundary; only trusted services may write the journal. The audit
store is a trusted host boundary, not a public data source. No database, multiple
writer coordination, access control at filesystem level beyond private new-file
mode, or production retention/recovery policy (TODO(Q08)).

`CommunityQueries.announcements`, `chat`, and `feed` require read scope and
filter by project and current visibility, plus viewer-private preferences, before
MIT `@bark/api` newest-first pagination. The local event envelope reuses
`@bark/stream`'s id/source/payload fields, with domain-specific kind, project-local
sequence and local recorded time. There is no chain slot, signature or block time
fabricated. Post events contain **only currently visible typed posts**;
hide/remove/reversal/overturn emits a project refresh invalidation with no target,
reason, actor or original. No restriction, appeal filing, upheld decision, or
private-preference events. Consumers re-pull project snapshots on invalidation
(including local preference changes); this is not a private audit log or immutable
public historical stream. Cursors identify the last returned record; a stale or
filtered cursor restarts at the first page following the existing API convention.
Ordering is append order, not timestamps, profile or paid status.

`ownModeration` and `ownAppeals` provide affected principals their own cases;
`audit` requires a Bark moderator grant, and `reviewCase` is restricted to
assigned eligible reviewers for a pending appeal. Audit is project-scoped and
never includes private preferences. No audit data in public post/event responses.

`PreferenceStore` uses a separate memory/file store: mute and block are explicit
per-viewer read filters, never public, never moderation, never mutual/global
account restrictions, and never inform ranking. An empty list means no enabled
preferences recorded, not a judgement about other users. No messaging service
implemented. Separate `Reputation`, `VerifiedPerformance`, and
`SubscriptionStatus` records carry unknown/unavailable/observed evidence
states. Reputation is participation-only, not risk/safety; performance is an
evidence reference, not calculated or guaranteed. Subscription has no trading
authority, moderation power, ranking boost or automatic posting entitlement.
No coupling from these types to authorization or feed order.

## Local verification

Tests cover repository contracts and reopen, strict hostile-markup inputs,
role/action matrix and project boundary, independent appeals with key rotation,
reversal/audit state retention (including overlapping actions), policy limits,
attribution labels, idempotency across restart, private preferences, no
subscription grants, and seeded property replay against an independent active
action model. All fixtures are synthetic; no network or real credentials.

## Moderation workspace

The optional [R2-07 workspace](moderation-workspace.md) adds report intake,
severity/area queues, independent appeals, configured synthetic SLA
deadlines and hash-chained replay in a distinct, private journal. It uses
the existing moderation roles and grounds; final Q04/Q06 policy remains
undecided. Token/launch actions are escalation records only.
