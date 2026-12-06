# Notification backend (synthetic only)

`@bark/notify` is a private, local fixture backend for activity and status
notifications. It is independent of the existing `@bark/alerts` market-rule
engine: an alert rule match is not evidence of notification delivery, and
legacy market alerts can contain trade-size observations that must not enter
this content pipeline. The notification service reuses the existing safe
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
There are seven categories (`launch`, `lifecycle`, `claims`, `social`, `support`,
`moderation`, `wallet-activity`) and four channels (`in-app`, `email`, `push`, `webhook`). Missing
preferences are not opt-in. A preference's optional quiet window uses an IANA
zone and local `HH:mm` endpoints; a daily digest uses one local delivery slot
rather than aggregating or dropping individual message rows. Quiet hours can
postpone the digest slot. Spring-forward gaps resolve to the first valid
minute after the gap; a repeated fall-back interval remains quiet from its
first start through its last end. A digest uses its first occurrence on a
repeated day. The model schedules **visibility/intents only**.

| Normalized source | Notice eligibility | Content/link |
| --- | --- | --- |
| Synthetic projection fixture | Explicit finalized launch or stage record, matched chain/project and stable occurrence | Project or lifecycle view |
| Synthetic lifecycle log | Accepted project-bound lifecycle record, not inferred chain effect | Lifecycle status |
| Synthetic ledger fact | Observed journal/receipt fact with matching beneficiary and project | Claims status changed, claims view |
| Synthetic support case entry | Authorized case/subject binding and staff response or status record | Support view |
| Synthetic social journal | Host-filtered audience; visible activity or relevant relationship record | Actor/author profile view |
| Synthetic moderation journal | Exact action/appeal association, affected principal only | Own moderation view |
| Synthetic wallet activity | Default-off feature, current owned tracking generation and explicit user opt-in | Generic in-app notice, private tracking list |

Source adapters accept a trusted synthetic `SourceAudience` bound to the
source record. They do not enumerate followers, accounts, holders or wallet
owners. Sensitive source content and amount fields are not rendered. All
`href` values are logical internal view paths: the host must resolve the
current authenticated view context (including mode and additional required
scope/parameters); a notification is not a destination-view grant.

Within retained history, ingestion is idempotent per source occurrence and
recipient, even if the first observation was opted out or suppressed. Distinct occurrences
of the same category/subject are suppressed within the configured window per
recipient and channel. Retention uses the original source timestamp, so expired
observations cannot be replayed using their original timestamp. An explicit
capacity bounds each map; no silent eviction of replay keys. This is only a
single-process in-memory model, not a crash/restart or multi-worker durability
guarantee (Q08). Disabling a cell cancels its pending intents, not past visible
history. This is not approved erasure or legal retention behavior (Q05).

## HTTP

With `ServerOptions.notifications` explicitly configured (`synthetic: true`,
backend, trusted credential-to-user binding), the following endpoints are
available. The existing exact `read` key scope is required; the binding is a
separate host grant, never a user-provided query parameter or body field.

| Method/path | Inputs | Result |
| --- | --- | --- |
| `GET /notifications/inbox` | Optional `limit` (1–200, default 50) and opaque user-scoped `cursor` | Synthetic page of currently visible items, latest created first, optional `nextCursor` |
| `POST /notifications/inbox/:notificationId/ack` | Owned item ID, no body/query/retry key; explicit host social-write grant required | Acknowledgement and original acknowledgement time; replay does not change it |

Unconfigured service returns 501, invalid credentials 401, missing grants
403, and unavailable/foreign ack items 404 with no ownership distinction.
Responses are no-store and use existing route windows. A cursor is only a
page position, not authorization; an expired position restarts the own inbox
page. The standalone read/draft client supports inbox reads only. The wallet category cannot create external intents and rechecks current
tracking membership for inbox reads and acknowledgements. The outbox
has no HTTP route, destination configuration or delivery/dequeue operation.
