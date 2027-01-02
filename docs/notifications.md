# Notification backend (synthetic only)

`@bark/notify` is a private, local fixture backend for activity and status
notifications. The existing legacy transaction alert engine remains separate:
a rule match is not evidence of notification delivery, and legacy trade-size
observations must not enter this content pipeline. S118 adds an explicitly
bound synthetic observed-market rule source, described below. The notification service reuses the existing safe
webhook preview boundary, not legacy network senders.

## Configuration and boundaries

- [Synthetic configuration](../config/notifications.synthetic.json) is an
  explicitly supplied demonstration configuration, **not a production policy**:
  seven days of retention, five minutes of semantic dedupe and a finite
  in-memory capacity. TODO(Q05): retention, deletion, permissible purposes,
  audience and channel policies require owner/counsel approval. No live data
  collection, transport scheduling or production persistence is enabled.
- A host supplies trusted synthetic event observations and authorized recipients;
  the backend does not discover wallet owners, infer audience membership, or
  follow tokens or wallets on-chain. The separate [private wallet tracking](wallet-tracking.md) synthetic adapter is off by default pending Q14.
- Prefer neutral, fixed status templates and internal view references. Claims
  say only that status changed, not that a claim is payable, that a balance
  exists or that any calculation, eligibility or settlement is authoritative.
  Deep links do not confer any permission in the destination view.
- All three external channel adapters (email, push, webhook) are contracts only.
  A queued message is not a send, receipt or proof of user delivery. There is
  no worker making HTTP calls in this backend and no third-party SDK or credentials.
  The separate [synthetic outbound webhook model](webhooks.md) handles only
  explicitly bound read-only event notices; it never consumes disabled intents.
- The in-app inbox is account-scoped through an explicit trusted host binding.
  Reading and acknowledging items does not grant trading or social publishing
  authority. No inbox or outbox data should enter shared caches or logs.

This is a code-and-test scaffold, not a release approval. See the open F14
boundaries in the [frontier registry](frontier-todos.md) and general
[compliance design](frontier/compliance.md). Production audience authorization,
revocation, retention/deletion, durability, and delivery qualification are
separate future work.

## Local model and use

Construct `NotificationEngine(parseNotificationConfig(config))` explicitly.
The host may set a `Preference` for each `(userId, category, channel)` cell,
then feed the normalized event adapters into `ingest(event, nowSeconds)`.
There are eight categories (`launch`, `lifecycle`, `claims`, `social`, `support`,
`moderation`, `wallet-activity`, `market-alert`) and four channels (`in-app`, `email`, `push`, `webhook`). Missing
preferences are not opt-in. A preference's optional quiet window uses an IANA
zone and local `HH:mm` endpoints; a daily digest uses one local delivery slot
rather than aggregating or dropping individual message rows. Quiet hours can
postpone the digest slot. Spring-forward gaps resolve to the first valid
minute after the gap; a repeated fall-back interval remains quiet from its
first start through its last end. A digest uses its first occurrence on a
repeated day. The model schedules **visibility/intents only**.

The optional fourth constructor argument, `localeForRecipient(userId)`, is a
trusted host lookup of the recipient's saved language preference. Server-owned
title/body copy is rendered from stable message IDs in English or Swedish at
synthetic notification intake. Regional tags such as `sv-SE` select Swedish;
a missing, unsupported or unavailable preference defaults to English. The
initiating request's language is not inherited by fanout recipients. Copy on
already retained rows is immutable when language preferences change, just like
other intake-time preferences. No new recipient identification or delivery
authorization is inferred from a locale, and email/push/webhook intent rows
remain disabled. Swedish catalogue copy is machine-drafted pending human
review.

| Normalized source | Notice eligibility | Content/link |
| --- | --- | --- |
| Synthetic projection fixture | Explicit finalized launch or stage record, matched chain/project and stable occurrence | Project or lifecycle view |
| Synthetic lifecycle log | Accepted project-bound lifecycle record, not inferred chain effect | Lifecycle status |
| Synthetic ledger fact | Observed journal/receipt fact with matching beneficiary and project | Claims status changed, claims view |
| Synthetic support case entry | Authorized case/subject binding and staff response or status record | Support view |
| Synthetic social journal | Host-filtered audience; visible activity or relevant relationship record | Actor/author profile view |
| Synthetic moderation journal | Exact action/appeal association, affected principal only | Own moderation view |
| Synthetic wallet activity | Default-off feature, current owned tracking generation and explicit user opt-in | Generic in-app notice, private tracking list |
| Synthetic observed market alert (S118) | Explicit binding to the actual current owned market-rule firing and per-channel opt-in | Neutral observed-data status and relative candle/project source link |

Source adapters accept a trusted synthetic `SourceAudience` bound to the
source record. They do not enumerate followers, accounts, holders or wallet
owners. Sensitive source content and amount fields are not rendered. All
`href` values are logical internal view paths: the host must resolve the
current authenticated view context (including mode and additional required
scope/parameters); a notification is not a destination-view grant.

Within retained history, ingestion is idempotent per source occurrence and
recipient, even if the first observation was opted out or suppressed. Distinct occurrences
of the same category, subject and alert kind are suppressed within the configured
window per recipient and channel. Only the `lifecycle` category has alert kinds
(`LIFECYCLE_ALERT_KINDS`). For example, a `launch-stage-recorded` alert does not
hold back a `launch-graduated` alert about the same token launch, but a second
`launch-stage-recorded` alert inside the window is held back. Notices that have no
alert kind share one window of their own per category and subject.
Retention uses the original source timestamp, so expired
observations cannot be replayed using their original timestamp. An explicit
capacity bounds each map; no silent eviction of replay keys. This is only a
single-process in-memory model, not a crash/restart or multi-worker durability
guarantee (Q08). Disabling a cell cancels its pending intents, not past visible
history. This is not approved erasure or legal retention behavior (Q05).

## Observed market alerts

The host may explicitly construct
`NotificationEngine(config, walletAccess, marketAlerts)` with an actual
`MarketAlertService` instance. Missing binding means no market notices,
even with a saved preference. Supply actual retained firings through
`ingestMarketAlert(fire, nowSeconds)`. A host-supplied generic event
claiming the category must also resolve to the same current owned firing.
The copy says “observed” and uses the canonical relative source link:
the closed candle's read API (including its chain, time window and
commitment), project/holders read, or the linked last known observation for
a stale rule. Neither arbitrary message text, caller URLs nor asset
recommendations enter the notice. The recipient's language affects only the
localized inbox/email/push copy of the qualified firing; its retained identity,
canonical English message and separate S117 occurrence receipt are unchanged.

The in-app category and disabled email/push intents reuse normal
per-recipient/per-rule/per-channel deduplication, retention, quiet hours and
digest slots. Deleting or replacing a rule, a privacy tombstone, or loss of
the retained firing's identity withdraws its visible and pending copies
before reads and acknowledgements. Other users' items are unaffected.

The opt-in market webhook channel instead admits a separate synthetic
occurrence receipt for S117. It does **not** consume the disabled outbox.
On intake, the user must have a current enabled immediate webhook preference
and the current delivery time must be outside quiet hours. Intake suppressed
by missing opt-in, quiet hours or daily digest is not revived by replay.
The separate [webhook worker](webhooks.md) checks the original receipt,
source access, current preference and current time at each attempt, including
retries. A quiet/digest-disallowed attempt is cancelled, not deferred.
This is only an opt-in synthetic process composition using an explicitly
bound worker, not a notification scheduler or live delivery channel.

Core watchlist exports/deletion use the S74 privacy adapter; revocation of
the source withdraws derived market notices/receipts when
local notification state is accessed. Notification preferences and bounded
replay bookkeeping remain subject to the separate notifications privacy
inventory and retention policy. No real-data processing, approved erasure,
receiver deletion or durable recovery is claimed. All new market intake,
opt-in and webhook publication stay Q05-gated outside the test profile.

## HTTP

With `ServerOptions.notifications` explicitly configured (`synthetic: true`,
backend, trusted credential-to-user binding), the following endpoints are
available. The existing exact `read` key scope is required; the binding is a
separate host grant, never a user-provided query parameter or body field.

| Method/path | Inputs | Result |
| --- | --- | --- |
| `GET /notifications/inbox` | Optional `limit` (1–200, default 50) and opaque user-scoped `cursor` | Synthetic page of currently visible items, latest created first, each with a `read` label; `coverage` and `unread` for the whole inbox; optional `nextCursor` |
| `POST /notifications/inbox/:notificationId/ack` | Owned item ID, no body/query/retry key; explicit host social-write grant required | Acknowledgement and original acknowledgement time; replay does not change it |

Unconfigured service returns 501, invalid credentials 401, missing grants
403, and unavailable/foreign ack items 404 with no ownership distinction.
Responses are no-store and use existing route windows. A cursor is only a
page position, not authorization; an expired position restarts the own inbox
page. The standalone read/draft client supports inbox reads only. The wallet category cannot create external intents and rechecks current
tracking membership for inbox reads and acknowledgements. Market items
recheck current firing access and publication scope. The outbox
has no HTTP route, destination configuration or delivery/dequeue operation.

### Read, unread or unknown

A restart can lose the record of what a user has read. So the inbox says what
it knows, and does not guess that a notice is new.

| Field | Values | Meaning |
| --- | --- | --- |
| `items[].read` | `read` | The user acknowledged this notice. `acknowledgedAt` has the time |
| | `unread` | The user has not acknowledged it, before or after a restart |
| | `unknown` | It may have been read before a restart. Never show it as unread |
| `coverage` | `complete` | The whole read history is known |
| | `partial` | Some of it could not be read, or a visibility check gave no answer |
| | `stale` | Only an older saved copy was loaded, so later acknowledgements may be missing |
| | `unknown` | No saved copy was loaded |
| `unread` | number | Exact count of unread notices in the whole inbox, the same on every page |
| | `null` | Not known. It is always `null` unless `coverage` is `complete` |

- An empty page means "nothing new" only with `coverage: "complete"`. With any
  other value, notices may be missing.
- The count is taken after the current publication check, before the page is cut.
  Withheld categories and other users' notices are never in it.
- Acknowledging an `unknown` notice makes it `read`. The coverage stays as it
  was until the host loads the last saved copy, or until everything that could
  be missing has expired.
- The host saves and loads the history through `saveNotifications` and
  `loadNotifications`. No host in this repository stores a copy yet
  (Q05, Q08), so a restarted service answers `unknown` first.
