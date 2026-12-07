# Routes

Generated from the route table in @bark/api. Regenerate with node scripts/routes-doc.mjs.

The CLI column is the counterpart a local operator has, or none with a reason in docs/surfaces.json.

| Method | Path | Auth | Rate limit | Type | CLI | What it does |
| --- | --- | --- | --- | --- | --- | --- |
| GET | /health | none | 600 / 60s | json | none | local liveness and observed or unknown component health |
| GET | /tokens/:mint | none | 120 / 60s | json | page | the token page view-model |
| GET | /tokens/:mint/page | none | 60 / 60s | html | page | the token page as one static html document |
| GET | /tokens/:mint/candles | none | 120 / 60s | json | none | candles built from trades for one interval |
| GET | /metrics | key | 60 / 60s | text | none | bounded process-local Prometheus metrics (admin scope, BARK_METRICS_ENABLED=1) |
| GET | /tokens/:mint/metrics | none | 120 / 60s | json | none | derived trade metrics: volume, sides, attribution and concentration |
| GET | /tokens/:mint/chart.svg | none | 120 / 60s | svg | page | the candle chart as SVG, for link previews, OG images and embeds |
| GET | /tokens/:mint/markers | none | 120 / 60s | json | none | launch, fee-change, reserve-release and graduation markers |
| GET | /tokens/search | none | 60 / 60s | json | none | search by mint, symbol or name |
| GET | /trades | none | 120 / 60s | json | none | paginated trades, newest first |
| GET | /launches | none | 60 / 60s | json | none | indexed mints by first-trade time, paginated (no status filter) |
| GET | /wallets/:address | key | 30 / 60s | json | none | wallet labels, clusters and realised PnL from deltas |
| POST | /orders | key | 20 / 60s | json | none | request a quote and an unsigned transaction |
| GET | /orders/:requestId | key | 120 / 60s | json | none | the order lifecycle state, never a guess |
| POST | /launchpad/projects | key | 20 / 60s | json | none | create a project draft without financial effects |
| GET | /launchpad/projects/:projectId | key | 120 / 60s | json | none | read the account's project draft |
| GET | /launchpad/projects/:projectId/quote | key | 120 / 60s | json | none | read a recorded quote without initiating an effect |
| GET | /launchpad/projects/:projectId/lifecycle | key | 120 / 60s | json | none | read recorded lifecycle observations |
| GET | /launchpad/discovery | key | 60 / 60s | json | none | list evidence-qualified discovery observations |
| GET | /launchpad/projects/:projectId/claim-status | key | 120 / 60s | json | none | read claim record presence, not eligibility |
| GET | /launchpad/projects/:projectId/receipts | key | 120 / 60s | json | none | list account-scoped claim receipts |
| POST | /launchpad/projects/:projectId/consent | key | 20 / 60s | json | none | submit consent (frontier pending) |
| POST | /launchpad/projects/:projectId/claims | key | 20 / 60s | json | none | request a claim (frontier pending) |
| GET | /v1/market/:asset/candles | none | 60 / 60s | json | none | read display-only observed trade candles and 24h statistics |
| GET | /market/discovery | none | 60 / 60s | json | none | discover listed projects with observation coverage |
| GET | /market/search | none | 60 / 60s | json | none | search listed tokens using disclosed data ranking inputs |
| GET | /market/projects/:projectId | none | 120 / 60s | json | none | read a project page and its listing status |
| GET | /market/projects/:projectId/holders | none | 120 / 60s | json | none | read holder observations with coverage |
| GET | /market/projects/:projectId/evidence | none | 120 / 60s | json | none | read evidence and source coverage |
| GET | /market/projects/:projectId/quote | none | 60 / 60s | json | none | preview a read-only venue route quote |
| POST | /market/projects/:projectId/admission | key | 20 / 60s | json | none | record the configured listing admission policy decision |
| POST | /market/projects/:projectId/delist | key | 20 / 60s | json | none | remove a listing while retaining the project and history |
| GET | /intel/tokens/:mint/evidence | key | 120 / 60s | json | none | read token research observations with model limitations |
| GET | /intel/creators/:address/history | key | 60 / 60s | json | none | read bounded prior project observations for one creator address |
| GET | /intel/tokens/:mint/holders | key | 120 / 60s | json | none | read exact holder snapshot fractions and coverage |
| GET | /social/profiles/:principalId | key | 120 / 60s | json | none | read a visible profile with per-wallet opt-ins |
| POST | /social/profile | key | 20 / 60s | json | none | create or edit own profile |
| POST | /social/profile/wallet | key | 20 / 60s | json | none | set visibility for one own declared wallet association |
| GET | /social/relations | key | 120 / 60s | json | none | read own follows and friendship requests |
| POST | /social/follows/:principalId | key | 20 / 60s | json | none | set own follow relationship |
| POST | /social/friendships/:principalId | key | 20 / 60s | json | none | request, accept or revoke a friendship |
| POST | /social/preferences/:principalId | key | 20 / 60s | json | none | set own block or mute preference |
| POST | /social/posts | key | 20 / 60s | json | none | publish an authored Ruff or thesis |
| GET | /social/posts/:postId | key | 120 / 60s | json | none | read the currently visible Ruff or thesis |
| POST | /social/posts/:postId/edit | key | 20 / 60s | json | none | append an authored edit to a post |
| GET | /social/posts/:postId/history | key | 120 / 60s | json | none | read own append-only post edit history |
| GET | /social/feed/home | key | 120 / 60s | json | none | pull the viewer followed feed |
| GET | /social/feed/profile/:principalId | key | 120 / 60s | json | none | pull a visible profile feed |
| GET | /social/feed/asset/:assetId | key | 120 / 60s | json | none | pull an asset linked post feed |
| POST | /social/posts/:postId/consent | key | 20 / 60s | json | none | grant or revoke own per-post promotional reuse consent |
| GET | /social/posts/:postId/consents | key | 120 / 60s | json | none | read own promotional consent state and audit records |
| POST | /social/moderation/actions | key | 20 / 60s | json | none | record reversible moderation of a social profile or post |
| GET | /social/moderation | key | 120 / 60s | json | none | read own affected moderation actions |
| POST | /social/moderation/:actionId/reversal | key | 20 / 60s | json | none | reverse a permitted social moderation action |
| POST | /social/moderation/:actionId/appeal | key | 20 / 60s | json | none | submit an affected-user appeal |
| GET | /social/appeals | key | 120 / 60s | json | none | read own appeals and decisions |
| GET | /social/appeals/:appealId | key | 120 / 60s | json | none | read the assigned independent review case |
| POST | /social/appeals/:appealId/decision | key | 20 / 60s | json | none | record an assigned independent appeal decision |
| POST | /social/rooms/create | key | 20 / 60s | json | none | create a room with explicit kind and ownership |
| GET | /social/rooms/list | key | 120 / 60s | json | none | list rooms with a current membership invitation |
| GET | /social/rooms/:roomId/eligibility | key | 120 / 60s | json | none | read current room access eligibility |
| GET | /social/rooms/:roomId/memberships | key | 120 / 60s | json | none | read room membership records within viewer scope |
| POST | /social/rooms/:roomId/memberships/:principalId | key | 20 / 60s | json | none | invite, join or leave a room within membership authority |
| GET | /social/rooms/:roomId/messages | key | 120 / 60s | json | none | pull currently eligible room messages |
| POST | /social/rooms/:roomId/messages/send | key | 20 / 60s | json | none | append a room message |
| POST | /social/rooms/:roomId/messages/:messageId/edit | key | 20 / 60s | json | none | append an authorized room message edit or revision restoration |
| POST | /social/rooms/:roomId/messages/:messageId/deletion | key | 20 / 60s | json | none | set reversible room message deletion before retention expiry |
| GET | /social/rooms/:roomId/events | key | 120 / 60s | json | none | pull scoped room message event metadata |
| GET | /social/dm/conversations | key | 120 / 60s | json | none | list viewer's own conversations |
| POST | /social/dm/conversations/open | key | 20 / 60s | json | none | open a direct conversation between friends |
| GET | /social/dm/conversations/:conversationId/messages | key | 120 / 60s | json | none | pull participant-visible DM messages |
| POST | /social/dm/conversations/:conversationId/messages/send | key | 20 / 60s | json | none | append a direct message |
| POST | /social/dm/conversations/:conversationId/messages/:messageId/edit | key | 20 / 60s | json | none | append an authorized direct message edit or revision restoration |
| POST | /social/dm/conversations/:conversationId/messages/:messageId/deletion | key | 20 / 60s | json | none | set reversible DM deletion as its author before retention expiry |
| GET | /social/dm/conversations/:conversationId/events | key | 120 / 60s | json | none | pull participant-scoped DM event metadata |
| GET | /social/dm/requests | key | 120 / 60s | json | none | read viewer's own message requests |
| POST | /social/dm/requests/send | key | 5 / 60s | json | none | send a nonfriend message request |
| POST | /social/dm/requests/:requestId/decision | key | 5 / 60s | json | none | accept, decline or block a message request |
| POST | /social/rooms/reports/send | key | 20 / 60s | json | none | report one visible room message |
| GET | /social/rooms/reports/:reportId | key | 120 / 60s | json | none | read one authorized reported room message |
| POST | /social/rooms/moderation/actions | key | 20 / 60s | json | none | record reversible scoped room message moderation |
| GET | /social/rooms/moderation | key | 120 / 60s | json | none | read own affected room message moderation actions |
| POST | /social/rooms/moderation/:actionId/reversal | key | 20 / 60s | json | none | reverse an authorized room message moderation action |
| POST | /social/rooms/moderation/:actionId/appeal | key | 20 / 60s | json | none | submit an affected-author room message appeal |
| GET | /social/rooms/appeals | key | 120 / 60s | json | none | read own room message appeals and decisions |
| GET | /social/rooms/appeals/:appealId | key | 120 / 60s | json | none | read one assigned independent room message review case |
| POST | /social/rooms/appeals/:appealId/decision | key | 20 / 60s | json | none | record assigned independent room message appeal decision |
| POST | /social/dm/reports/send | key | 20 / 60s | json | none | report one visible DM message |
| GET | /social/dm/reports/:reportId | key | 120 / 60s | json | none | read one authorized reported DM message |
| POST | /social/dm/moderation/actions | key | 20 / 60s | json | none | record reversible scoped DM message moderation |
| GET | /social/dm/moderation | key | 120 / 60s | json | none | read own affected DM message moderation actions |
| POST | /social/dm/moderation/:actionId/reversal | key | 20 / 60s | json | none | reverse an authorized DM message moderation action |
| POST | /social/dm/moderation/:actionId/appeal | key | 20 / 60s | json | none | submit an affected-author DM message appeal |
| GET | /social/dm/appeals | key | 120 / 60s | json | none | read own DM message appeals and decisions |
| GET | /social/dm/appeals/:appealId | key | 120 / 60s | json | none | read one assigned independent DM message review case |
| POST | /social/dm/appeals/:appealId/decision | key | 20 / 60s | json | none | record assigned independent DM message appeal decision |
| GET | /social/rooms/:roomId | key | 120 / 60s | json | none | read own invited or joined room metadata |
| GET | /v1/views/r1/discovery | key | 60 / 60s | json | none | read release-one discovery observations |
| GET | /v1/views/r1/studio/:projectId | key | 120 / 60s | json | none | read stored draft and disabled studio preview |
| GET | /v1/views/r1/project/:projectId | key | 120 / 60s | json | none | read project and lifecycle observations |
| GET | /v1/views/r1/quote-review/:projectId | key | 120 / 60s | json | none | read disabled quote review terms |
| GET | /v1/views/r1/activity/:projectId | key | 120 / 60s | json | none | read scoped activity and receipt records |
| GET | /v1/views/r1/lifecycle/:projectId | key | 120 / 60s | json | none | read observed lifecycle and migration status |
| GET | /v1/views/r1/claims/:projectId | key | 120 / 60s | json | none | read claim record presence and disabled entitlement |
| GET | /v1/views/r1/account | key | 120 / 60s | json | none | read bound account context without wallet operations |
| GET | /v1/views/r1/community/:projectId | key | 120 / 60s | json | none | read scoped synthetic project community |
| GET | /v1/views/r1/support | key | 120 / 60s | json | none | read synthetic scoped support case history |
| GET | /v1/views/r2/marketplace | key | 60 / 60s | json | none | read listed marketplace snapshot |
| GET | /v1/views/r2/terminal/:projectId | key | 60 / 60s | json | none | read token detail and non-binding route preview |
| GET | /v1/views/r2/intelligence/:projectId | key | 120 / 60s | json | none | read scoped research observations |
| GET | /v1/views/r2/watchlist | key | 120 / 60s | json | none | read conditional private watchlists |
| GET | /v1/views/r2/community/:projectId | key | 120 / 60s | json | none | read scoped project community |
| GET | /v1/views/r2/profile/:principalId | key | 120 / 60s | json | none | read visible synthetic profile and own preferences |
| GET | /v1/views/r2/moderation | key | 120 / 60s | json | none | read own moderation and appeal records |
| GET | /v1/views/r2/paper/account | key | 120 / 60s | json | none | read explicit paper account reporting observations |
| GET | /v1/views/r2/paper/trade | key | 120 / 60s | json | none | read disabled paper review and recorded receipts |
| GET | /v1/views/r2/listing-ops/:projectId | key | 120 / 60s | json | none | read administrative listing observations |
| GET | /v1/views/r2/embed/:projectId | key | 60 / 60s | json | none | read conditional synthetic chart preview |
| GET | /notifications/inbox | key | 120 / 60s | json | none | read own currently visible notification inbox |
| POST | /notifications/inbox/:notificationId/ack | key | 20 / 60s | json | none | acknowledge one own notification idempotently |
| GET | /v1/search | key | 60 / 60s | json | none | search current visible tokens, projects and social content |
| GET | /v1/wallet-tracking | key | 120 / 60s | json | none | list own private tracked addresses |
| POST | /v1/wallet-tracking/track | key | 20 / 60s | json | none | add or edit own private tracking record |
| POST | /v1/wallet-tracking/:trackingId/delete | key | 20 / 60s | json | none | delete one own tracking record by generation |
| GET | /v1/wallet-tracking/:trackingId/activity | key | 120 / 60s | json | none | read observed activity for one own tracked address |
| GET | /v1/wallet-tracking/:trackingId/portfolio | key | 120 / 60s | json | none | read indicative synthetic holdings for one own tracked address |
| GET | /v1/wallet-tracking/:trackingId/portfolio/history | key | 120 / 60s | json | none | read indicative synthetic candle-close portfolio snapshots |
| POST | /v1/moderation/reports | key | 20 / 60s | json | none | submit a private report on an existing target |
| GET | /v1/moderation/queue | key | 120 / 60s | json | none | read the authorized queue by policy area and severity |
| GET | /v1/moderation/cases | key | 120 / 60s | json | none | read own affected decisions and appeal status |
| POST | /v1/moderation/reports/:reportId/decision | key | 20 / 60s | json | none | record a conservative content decision or pending escalation |
| POST | /v1/moderation/reports/:reportId/appeal | key | 20 / 60s | json | none | submit an affected principal's appeal |
| POST | /v1/moderation/reports/:reportId/appeal-decision | key | 20 / 60s | json | none | record an assigned independent appeal outcome |
| POST | /v1/moderation/escalate-overdue | key | 20 / 60s | json | none | record overdue status without dispatching a page |
| GET | /v1/creator/projects/:projectId/content | key | 120 / 60s | json | none | read own metadata history, media descriptors and pending launch requests |
| POST | /v1/creator/projects/:projectId/drafts | key | 20 / 60s | json | none | record a versioned project metadata draft and its local validation report |
| POST | /v1/creator/projects/:projectId/media | key | 20 / 60s | json | none | record an owned media hash, MIME type and size only |
| POST | /v1/creator/projects/:projectId/submit | key | 20 / 60s | json | none | record a validated metadata submission as a pending launch request only |
| GET | /v1/creator/projects/:projectId/announcements/:announcementId | key | 120 / 60s | json | none | read own announcement history and scheduling state |
| POST | /v1/creator/projects/:projectId/announcements/:announcementId/revisions | key | 20 / 60s | json | none | record an announcement draft or scheduled edit |
| POST | /v1/creator/projects/:projectId/announcements/:announcementId/publish | key | 20 / 60s | json | none | record a due local announcement publication after moderation checks |
| GET | /v1/support/cases/:caseId/export | key | 60 / 60s | json | none | read a redacted export of an owned synthetic case |
| GET | /v1/support/admin/cases/:caseId/export | key | 60 / 60s | json | none | read a redacted synthetic case export with a support admin grant |
| POST | /v1/support/cases/:caseId/attachments | key | 20 / 60s | json | none | screen owned synthetic case attachment content and record metadata only |
| POST | /v1/support/admin/cases/:caseId/assignment | key | 20 / 60s | json | none | record a case route or reassignment with expected version |
| GET | /v1/support/admin/queues | key | 60 / 60s | json | none | read synthetic support assignment queues |
| GET | /v1/support/admin/sla | key | 60 / 60s | json | none | report elapsed synthetic case SLA observations by category |
| GET | /v1/listing/queue | key | 60 / 60s | json | none | read the restricted synthetic listing request queue |
| GET | /v1/listing/requests/:requestId | key | 120 / 60s | json | none | read an authorized synthetic listing request and its review status |
| POST | /v1/listing/requests | key | 20 / 60s | json | none | submit an asset-specific synthetic listing request |
| POST | /v1/listing/requests/:requestId/review | key | 20 / 60s | json | none | record the start of a listing review |
| POST | /v1/listing/requests/:requestId/decide | key | 20 / 60s | json | none | record only the configured admission policy decision |
| POST | /v1/listing/requests/:requestId/remove | key | 20 / 60s | json | none | remove an admitted asset from discovery and record a notice |
| POST | /v1/listing/requests/:requestId/appeal | key | 20 / 60s | json | none | record the opening requester's listing appeal |
| POST | /v1/listing/requests/:requestId/appeal-decision | key | 20 / 60s | json | none | record an assigned independent review without relisting |
| GET | /v1/listing/projects/:projectId/removal-notice | none | 120 / 60s | json | none | read an explicitly public redacted synthetic removal notice |
| POST | /v1/paper/accounts | key | 20 / 60s | json | none | create a fictional account for the bound creator |
| GET | /v1/paper/accounts/:accountId | key | 120 / 60s | json | none | read own fictional account and balance snapshot |
| GET | /v1/paper/accounts/:accountId/orders | key | 120 / 60s | json | none | page through own paper order records including terminal states |
| POST | /v1/paper/accounts/:accountId/orders/create | key | 20 / 60s | json | none | register a paper market or limit intent as a record only |
| POST | /v1/paper/accounts/:accountId/orders/:orderId/cancel | key | 20 / 60s | json | none | cancel an open fictional order record |
| POST | /v1/paper/accounts/:accountId/reset | key | 20 / 60s | json | none | retire own fictional account and start a new account without carryover |
| GET | /v1/paper/accounts/:accountId/archive | key | 120 / 60s | json | none | read the archived fictional account snapshot summary |
| GET | /v1/paper/accounts/:accountId/export | key | 20 / 60s | json | none | export own paper records as exact JSON or CSV content |
| GET | /v1/paper/accounts/:accountId/performance | key | 60 / 60s | json | none | read supplied reporting-only reference paper performance |
| GET | /v1/paper/accounts/:accountId/rules | key | 120 / 60s | json | none | read unavailable competitions and leaderboards disclosure |
| GET | /v1/paper/leaderboard | key | 60 / 60s | json | none | read opt-in simulated paper activity ranks (synthetic test only) |
| GET | /v1/creators/rankings | key | 60 / 60s | json | none | read observed creator project ranks (synthetic test only) |
| POST | /v1/privacy/requests | key | 20 / 60s | json | none | register own export or deletion request without executing it |
| GET | /v1/privacy/requests/:requestId | key | 120 / 60s | json | none | read own privacy request status |
| GET | /v1/privacy/requests/:requestId/bundle | key | 20 / 60s | json | none | read own completed unexpired redacted export bundle |
| GET | /v1/privacy/admin/requests/:requestId | key | 120 / 60s | json | none | review privacy request progress without reading export contents |
| POST | /v1/privacy/admin/requests/:requestId/run | key | 20 / 60s | json | none | run a registered synthetic privacy job subject to retention policy |
| GET | /v1/webhooks/subscriptions | key | 120 / 60s | json | none | list own synthetic webhook subscriptions |
| POST | /v1/webhooks/subscriptions/create | key | 20 / 60s | json | none | create an own synthetic webhook subscription and reveal its secret once |
| GET | /v1/webhooks/subscriptions/:subscriptionId | key | 120 / 60s | json | none | read own synthetic webhook subscription metadata |
| POST | /v1/webhooks/subscriptions/:subscriptionId/update | key | 20 / 60s | json | none | replace own synthetic webhook destination and event scopes |
| POST | /v1/webhooks/subscriptions/:subscriptionId/delete | key | 20 / 60s | json | none | delete own synthetic webhook subscription |
| GET | /v1/webhooks/subscriptions/:subscriptionId/deliveries | key | 120 / 60s | json | none | read own synthetic webhook delivery attempt log |
| GET | /v1/alerts/watchlists | key | 120 / 60s | json | none | list own synthetic market watchlists and observation rules |
| POST | /v1/alerts/watchlists/create | key | 20 / 60s | json | none | create own synthetic market watchlist and observation rules |
| GET | /v1/alerts/watchlists/:watchlistId | key | 120 / 60s | json | none | read own synthetic market watchlist and observation rules |
| POST | /v1/alerts/watchlists/:watchlistId/update | key | 20 / 60s | json | none | replace own synthetic market watchlist and observation rules |
| POST | /v1/alerts/watchlists/:watchlistId/delete | key | 20 / 60s | json | none | delete own synthetic market watchlist and observation rules |
| GET | /v1/help-content | key | 60 / 60s | json | none | list current published help content in an exact locale |
| GET | /v1/help-content/search | key | 60 / 60s | json | none | search published help content in an exact locale |
| GET | /v1/help-content/:slug | key | 120 / 60s | json | none | read current published help content by slug and locale |
| GET | /v1/help-content/editor | key | 60 / 60s | json | none | list editorial help content within the bound role |
| GET | /v1/help-content/editor/:slug | key | 120 / 60s | json | none | read authorized help content revision history |
| POST | /v1/help-content/create | key | 20 / 60s | json | none | create an unpublished help content draft |
| POST | /v1/help-content/:slug/update | key | 20 / 60s | json | none | edit an own versioned help content draft |
| POST | /v1/help-content/:slug/review | key | 20 / 60s | json | none | submit an own versioned help content draft for review |
| POST | /v1/help-content/:slug/publish | key | 20 / 60s | json | none | publish an independently reviewed help content revision subject to compliance |
| POST | /v1/help-content/:slug/delete | key | 20 / 60s | json | none | withdraw own versioned help content while preserving editorial history |

## Launchpad, market, intelligence, social, notifications, webhooks, watchlists, search, wallet tracking, moderation, creator content, support, listing workflow, paper records, privacy, help content and R1/R2 view route policies

These are scaffold contracts, not production approval. A launchpad scaffold needs the injected account-scoped ports and explicit grant; the frontier-pending routes always deny valid effect requests with 501. All market, intelligence and social routes need a configured service; otherwise a valid request returns 501 not_implemented, distinct from a financial frontier denial. Social routes also require a verified read credential with an explicit trusted host principal binding; read+social-write additionally requires an explicit host write grant. Trade and admin do not imply social authority. Social mutations return acknowledgement only, not a historical private response or permission to publish. R1 views additionally require an explicit launchpad:read account binding and an opt-in synthetic-only read service; all financial effects remain unavailable. R2 views require explicit synthetic configuration and exact read scope (admin for listing operations); private data also requires host binding, and watchlist alerts and embed are off by default. Notification inbox reads and acknowledgements require explicit synthetic configuration, exact read scope and a separate host-bound user; acknowledgement additionally requires the explicit social-write grant. Acknowledgement by owned item is inherently idempotent and accepts no body or retry key; all notification responses are private and no-store. Webhook subscriptions and delivery logs require an explicitly configured synthetic-only host, an exact read credential and current owner binding; mutations additionally require the distinct webhook write grant. Creation discloses a generated secret once and never dispatches an event. Non-test publication is refused, and all webhook responses are no-store. Watchlists and observed market threshold rules require an explicitly configured synthetic backend and current owner binding with exact read scope; mutations additionally need a distinct watchlist write grant. All responses are no-store. HTTP manages metadata only, with no observation ingest, evaluation or dispatch. Search requires explicit synthetic configuration and a bound read principal. All search responses are no-store; current visibility is applied before ranks, counts and suggestions. Wallet tracking is private, synthetic-only and off by default (Q14); read and host principal binding are required, and list mutations additionally need the explicit social-write grant. Moderation requires a current host-bound read principal and synthetic workspace; queue and overdue sweep require admin or global moderation grants; decisions require the global Bark moderator role; assigned independent reviewers can read only their assigned cases, and all mutations require an explicit host write grant. Report and affected-user appeal paths confer no staff authority. Raw evidence references, reporter identities and audit journals are never HTTP responses. Overdue escalation records status only. Creator content is synthetic-only, private and no-store, requires exact read scope and a trusted current host-bound owner; mutations require the separate creator write grant and a retry key. Metadata validation is not launch approval. Submission records a pending request only; publication is local, not a delivery service. Support is synthetic-only, private and no-store; exact read scope and host binding are required. User paths require opening requester ownership, admin paths require a trusted support admin grant and both mutations require a write grant and expected version. Attachment content is screened and never persisted, only metadata. SLA is reporting only; exports are redacted; no approval, compensation, deletion or payment route exists. Listing workflow requires exact admin credentials and a distinct current host-bound requester, listing reviewer or assigned independent reviewer role. Mutations need explicit write grant and retry key; receipts alone acknowledge recorded transitions. Default admission is unchanged; appeals never relist. Removal notices are redacted, separately granted synthetic public reads, off by default. Paper records require explicit synthetic configuration, exact read credentials and a current owner binding; record mutations require a separate write grant and retry key. No HTTP quote or fill submission, limit matching or real execution is available. History and exports are private, simulated and no-store. Privacy requests require explicit synthetic configuration and a current owner binding plus exact read scope; creation also needs the privacy write grant. The separate exact admin scope and review grant permit status metadata only; running a registered request needs the run grant. Only the current bound owner may fetch a completed unexpired export bundle. The request status indicates review-required for unresolved retention, never implies actual legal erasure, and privacy responses are no-store. Help content requires an explicitly configured synthetic host with a read credential and current principal role. Editorial reads are restricted to authors and reviewers; publication requires a different reviewer and Q05 compliance. Draft or review copy cannot appear on published reads or search; revisions are bound to locale and expected version. Responses are no-store.

A true idempotency requirement means an Idempotency-Key is required. Evidence has explicit state (observed, unknown or unavailable), source, observation time and coverage. Missing observation values remain null. Market and intelligence evidence entries also carry method, kind, confidence and modelCard; market coverage counts may be unknown. Base-unit amounts are decimal strings on the wire.

| Method | Path | Scope | Idempotency-Key required | Status | Evidence shape |
| --- | --- | --- | --- | --- | --- |
| POST | /launchpad/projects | launchpad:draft | yes | scaffold | {mode, synthetic?, evidence: {state, value, source, observedAt, coverage}}; evidence.value is recorded draft configuration (not issued supply) or null |
| GET | /launchpad/projects/:projectId | launchpad:read | no | scaffold | {mode, synthetic?, evidence: {state, value, source, observedAt, coverage}}; evidence.value is recorded draft configuration (not issued supply) or null |
| GET | /launchpad/projects/:projectId/quote | launchpad:read | no | scaffold | {mode, synthetic?, evidence: {state, value, source, observedAt, coverage}}; evidence.value is recorded quote, expiry, amounts and evidence-qualified fee/cost fields (not consent) or null |
| GET | /launchpad/projects/:projectId/lifecycle | launchpad:read | no | scaffold | {mode, synthetic?, evidence: {state, value, source, observedAt, coverage}}; evidence.value is recorded state and evidence-qualified stage, confirmation, finality, amounts, reserves and review actions or null |
| GET | /launchpad/discovery | launchpad:read | no | scaffold | {mode, synthetic?, evidence: {state, value, source, observedAt, coverage}}; evidence.value is {items, nextCursor?}; each item contains project ID, commitment, observed facts and interpretation or null |
| GET | /launchpad/projects/:projectId/claim-status | launchpad:read | no | scaffold | {mode, synthetic?, evidence: {state, value, source, observedAt, coverage}}; evidence.value is {facts}; scoped journal/receipt record presence with per-record amount evidence, not eligibility or claimability or null |
| GET | /launchpad/projects/:projectId/receipts | launchpad:read | no | scaffold | {mode, synthetic?, evidence: {state, value, source, observedAt, coverage}}; evidence.value is {items, nextCursor?}; scoped receipts with per-record amount evidence or null |
| POST | /launchpad/projects/:projectId/consent | launchpad:consent | yes | frontier-pending (501) | {mode, error: {code: "frontier-pending", message, requestId}}; no financial result or evidence |
| POST | /launchpad/projects/:projectId/claims | launchpad:claim | yes | frontier-pending (501) | {mode, error: {code: "frontier-pending", message, requestId}}; no financial result or evidence |
| GET | /v1/market/:asset/candles | public | no | requires-configuration; 501 not_implemented when unconfigured | Synthetic display-only observations with decimal-string OHLC, exact price ratios, nullable unknowns, explicit gaps and finality; 24h base-unit volume and count, USD unavailable, snapshot-bound pagination |
| GET | /market/discovery | public | no | requires-configuration; 501 not_implemented when unconfigured | {query, sort, ordering, rankingInputs, total, results, state, coverage}; listed results carry identity, ranking, listing, stage and streamCoverage observations plus commitment/group, projectionAge and per-field fieldAges; total is local match count |
| GET | /market/search | public | no | requires-configuration; 501 not_implemented when unconfigured | {query, sort, ordering, rankingInputs, total, results, state, coverage}; matched listed results carry identity, ranking, listing, stage and streamCoverage observations plus commitment/group, projectionAge and per-field fieldAges; total is local match count |
| GET | /market/projects/:projectId | public | no | requires-configuration; 501 not_implemented when unconfigured | MarketProjectPage; identity, ranking inputs, listing, stage, streamCoverage, priceUsd, liquidityUsd, chart and history are evidence-qualified observations; projectionAge and fieldAges disclose observation age; retained listing history omits actor IDs |
| GET | /market/projects/:projectId/holders | public | no | requires-configuration; 501 not_implemented when unconfigured | {projectId, snapshot, totalSupply, supplyCoverage, holderCount, listing, projectionAge, fieldAges}; observations distinguish capped token accounts from independent owner count |
| GET | /market/projects/:projectId/evidence | public | no | requires-configuration; 501 not_implemented when unconfigured | {projectId, state, coverage, bundle, listing, projectionAge}; bundle entries carry per-field provenance, freshness, coverage and model limitations; bundle may be null |
| GET | /market/projects/:projectId/quote | public | no | requires-configuration; 501 not_implemented when unconfigured | {projectId, listing, state, coverage, preview}; preview may be null, otherwise request and individually evidence-qualified quote, fees and expiry; read-only |
| POST | /market/projects/:projectId/admission | admin | yes | requires-configuration; 501 not_implemented when unconfigured | recorded listing detail/history, origin state, decision reason/evidence references, state and coverage; administrative metadata only |
| POST | /market/projects/:projectId/delist | admin | yes | requires-configuration; 501 not_implemented when unconfigured | recorded listing detail/history, delist reason and retained admission evidence references, state and coverage; administrative metadata only |
| GET | /intel/tokens/:mint/evidence | read | no | requires-configuration; 501 not_implemented when unconfigured | {synthetic, chain, commitment, asOf, bundle: EvidenceBundle, page}; selected entries and matching grade, independent field metadata and model cards |
| GET | /intel/creators/:address/history | read | no | requires-configuration; 501 not_implemented when unconfigured | {synthetic, chain, commitment, asOf, subject, history: Evidence<DeveloperLaunch[]>, page}; address-scoped launch and outcome facts, pagination within configured maximum |
| GET | /intel/tokens/:mint/holders | read | no | requires-configuration; 501 not_implemented when unconfigured | {synthetic, chain, commitment, asOf, subject, holders: Evidence<HolderDistribution>, page}; full snapshot coverage, exact supply fractions, labelled exclusions and paged token account rows |
| GET | /social/profiles/:principalId | read | no | requires-configuration; 501 not_implemented when unconfigured | Viewer-filtered Profile or 404; owner-declared opted-in wallet associations only, not wallet ownership proof |
| POST | /social/profile | read+social-write | yes | requires-configuration; 501 not_implemented when unconfigured | Mutation acknowledgement only |
| POST | /social/profile/wallet | read+social-write | yes | requires-configuration; 501 not_implemented when unconfigured | Mutation acknowledgement only; no wallet proof or financial authority |
| GET | /social/relations | read | no | requires-configuration; 501 not_implemented when unconfigured | Own following and friendship records (including pending requests) |
| POST | /social/follows/:principalId | read+social-write | yes | requires-configuration; 501 not_implemented when unconfigured | Mutation acknowledgement only |
| POST | /social/friendships/:principalId | read+social-write | yes | requires-configuration; 501 not_implemented when unconfigured | Mutation acknowledgement only |
| POST | /social/preferences/:principalId | read+social-write | yes | requires-configuration; 501 not_implemented when unconfigured | Mutation acknowledgement only |
| POST | /social/posts | read+social-write | yes | requires-configuration; 501 not_implemented when unconfigured | Mutation acknowledgement with new post id only |
| GET | /social/posts/:postId | read | no | requires-configuration; 501 not_implemented when unconfigured | Viewer-filtered Post or 404; evidence references are not verification |
| POST | /social/posts/:postId/edit | read+social-write | yes | requires-configuration; 501 not_implemented when unconfigured | Mutation acknowledgement only |
| GET | /social/posts/:postId/history | read | no | requires-configuration; 501 not_implemented when unconfigured | Owner-only Post revisions, not publicly visible |
| GET | /social/feed/home | read | no | requires-configuration; 501 not_implemented when unconfigured | Viewer-filtered {items, nextCursor?}; own list-scoped cursor |
| GET | /social/feed/profile/:principalId | read | no | requires-configuration; 501 not_implemented when unconfigured | Viewer-filtered {items, nextCursor?}; profile-scoped cursor |
| GET | /social/feed/asset/:assetId | read | no | requires-configuration; 501 not_implemented when unconfigured | Viewer-filtered {items, nextCursor?}; asset-scoped cursor |
| POST | /social/posts/:postId/consent | read+social-write | yes | requires-configuration; 501 not_implemented when unconfigured | Mutation acknowledgement only; not publication approval |
| GET | /social/posts/:postId/consents | read | no | requires-configuration; 501 not_implemented when unconfigured | Owner-only {current, history}; consent is not publication authority |
| POST | /social/moderation/actions | read+social-write | yes | requires-configuration; 501 not_implemented when unconfigured | Mutation acknowledgement with action id only; requires Bark moderator role |
| GET | /social/moderation | read | no | requires-configuration; 501 not_implemented when unconfigured | Affected-user-only moderation records |
| POST | /social/moderation/:actionId/reversal | read+social-write | yes | requires-configuration; 501 not_implemented when unconfigured | Mutation acknowledgement only; requires Bark moderator role |
| POST | /social/moderation/:actionId/appeal | read+social-write | yes | requires-configuration; 501 not_implemented when unconfigured | Mutation acknowledgement with appeal id only |
| GET | /social/appeals | read | no | requires-configuration; 501 not_implemented when unconfigured | Own appeal records only |
| GET | /social/appeals/:appealId | read | no | requires-configuration; 501 not_implemented when unconfigured | Assigned independent reviewer-only case metadata |
| POST | /social/appeals/:appealId/decision | read+social-write | yes | requires-configuration; 501 not_implemented when unconfigured | Mutation acknowledgement only; requires assigned independent reviewer |
| POST | /social/rooms/create | read+social-write | yes | requires-configuration; 501 not_implemented when unconfigured | Mutation acknowledgement with created room id |
| GET | /social/rooms/list | read | no | requires-configuration; 501 not_implemented when unconfigured | Viewer's own room metadata |
| GET | /social/rooms/:roomId/eligibility | read | no | requires-configuration; 501 not_implemented when unconfigured | Eligibility state and reason, never wallet or subscription grant records |
| GET | /social/rooms/:roomId/memberships | read | no | requires-configuration; 501 not_implemented when unconfigured | Room owner sees room memberships; others see own membership only |
| POST | /social/rooms/:roomId/memberships/:principalId | read+social-write | yes | requires-configuration; 501 not_implemented when unconfigured | Mutation acknowledgement only |
| GET | /social/rooms/:roomId/messages | read | no | requires-configuration; 501 not_implemented when unconfigured | Paged message projections or tombstones; current eligibility required |
| POST | /social/rooms/:roomId/messages/send | read+social-write | yes | requires-configuration; 501 not_implemented when unconfigured | Mutation acknowledgement with created message id |
| POST | /social/rooms/:roomId/messages/:messageId/edit | read+social-write | yes | requires-configuration; 501 not_implemented when unconfigured | Mutation acknowledgement only; append authored edit or restore prior content revision |
| POST | /social/rooms/:roomId/messages/:messageId/deletion | read+social-write | yes | requires-configuration; 501 not_implemented when unconfigured | Mutation acknowledgement only |
| GET | /social/rooms/:roomId/events | read | no | requires-configuration; 501 not_implemented when unconfigured | Paged event metadata without message content; current eligibility required |
| GET | /social/dm/conversations | read | no | requires-configuration; 501 not_implemented when unconfigured | Participant-scoped conversation metadata |
| POST | /social/dm/conversations/open | read+social-write | yes | requires-configuration; 501 not_implemented when unconfigured | Mutation acknowledgement with created conversation id |
| GET | /social/dm/conversations/:conversationId/messages | read | no | requires-configuration; 501 not_implemented when unconfigured | Paged message projections or tombstones; participants only |
| POST | /social/dm/conversations/:conversationId/messages/send | read+social-write | yes | requires-configuration; 501 not_implemented when unconfigured | Mutation acknowledgement with created message id |
| POST | /social/dm/conversations/:conversationId/messages/:messageId/edit | read+social-write | yes | requires-configuration; 501 not_implemented when unconfigured | Mutation acknowledgement only; append authored edit or restore prior content revision |
| POST | /social/dm/conversations/:conversationId/messages/:messageId/deletion | read+social-write | yes | requires-configuration; 501 not_implemented when unconfigured | Mutation acknowledgement only |
| GET | /social/dm/conversations/:conversationId/events | read | no | requires-configuration; 501 not_implemented when unconfigured | Paged event metadata without message content; participants only |
| GET | /social/dm/requests | read | no | requires-configuration; 501 not_implemented when unconfigured | Participant-scoped request states without message content |
| POST | /social/dm/requests/send | read+social-write | yes | requires-configuration; 501 not_implemented when unconfigured | Mutation acknowledgement with created request id |
| POST | /social/dm/requests/:requestId/decision | read+social-write | yes | requires-configuration; 501 not_implemented when unconfigured | Mutation acknowledgement only |
| POST | /social/rooms/reports/send | read+social-write | yes | requires-configuration; 501 not_implemented when unconfigured | Mutation acknowledgement with report id and closed moderation ground |
| GET | /social/rooms/reports/:reportId | read | no | requires-configuration; 501 not_implemented when unconfigured | Report-specific metadata and eligible reported revision only; access recorded |
| POST | /social/rooms/moderation/actions | read+social-write | yes | requires-configuration; 501 not_implemented when unconfigured | Mutation acknowledgement with action id |
| GET | /social/rooms/moderation | read | no | requires-configuration; 501 not_implemented when unconfigured | Own affected moderation metadata only |
| POST | /social/rooms/moderation/:actionId/reversal | read+social-write | yes | requires-configuration; 501 not_implemented when unconfigured | Mutation acknowledgement only |
| POST | /social/rooms/moderation/:actionId/appeal | read+social-write | yes | requires-configuration; 501 not_implemented when unconfigured | Mutation acknowledgement with appeal id |
| GET | /social/rooms/appeals | read | no | requires-configuration; 501 not_implemented when unconfigured | Own appeal metadata only |
| GET | /social/rooms/appeals/:appealId | read | no | requires-configuration; 501 not_implemented when unconfigured | Assigned reviewer case metadata only |
| POST | /social/rooms/appeals/:appealId/decision | read+social-write | yes | requires-configuration; 501 not_implemented when unconfigured | Mutation acknowledgement only |
| POST | /social/dm/reports/send | read+social-write | yes | requires-configuration; 501 not_implemented when unconfigured | Mutation acknowledgement with report id and closed moderation ground |
| GET | /social/dm/reports/:reportId | read | no | requires-configuration; 501 not_implemented when unconfigured | Report-specific metadata and eligible reported revision only; access recorded |
| POST | /social/dm/moderation/actions | read+social-write | yes | requires-configuration; 501 not_implemented when unconfigured | Mutation acknowledgement with action id |
| GET | /social/dm/moderation | read | no | requires-configuration; 501 not_implemented when unconfigured | Own affected moderation metadata only |
| POST | /social/dm/moderation/:actionId/reversal | read+social-write | yes | requires-configuration; 501 not_implemented when unconfigured | Mutation acknowledgement only |
| POST | /social/dm/moderation/:actionId/appeal | read+social-write | yes | requires-configuration; 501 not_implemented when unconfigured | Mutation acknowledgement with appeal id |
| GET | /social/dm/appeals | read | no | requires-configuration; 501 not_implemented when unconfigured | Own appeal metadata only |
| GET | /social/dm/appeals/:appealId | read | no | requires-configuration; 501 not_implemented when unconfigured | Assigned reviewer case metadata only |
| POST | /social/dm/appeals/:appealId/decision | read+social-write | yes | requires-configuration; 501 not_implemented when unconfigured | Mutation acknowledgement only |
| GET | /social/rooms/:roomId | read | no | requires-configuration; 501 not_implemented when unconfigured | Viewer-scoped room metadata or access denial |
| GET | /v1/views/r1/discovery | read | no | requires-configuration; 501 not_implemented when unconfigured | Synthetic R1 screen state and scoped evidence; financial fields frontier-pending; requires explicit launchpad:read account grant |
| GET | /v1/views/r1/studio/:projectId | read | no | requires-configuration; 501 not_implemented when unconfigured | Synthetic R1 screen state and scoped evidence; financial fields frontier-pending; requires explicit launchpad:read account grant |
| GET | /v1/views/r1/project/:projectId | read | no | requires-configuration; 501 not_implemented when unconfigured | Synthetic R1 screen state and scoped evidence; financial fields frontier-pending; requires explicit launchpad:read account grant |
| GET | /v1/views/r1/quote-review/:projectId | read | no | requires-configuration; 501 not_implemented when unconfigured | Synthetic R1 screen state and scoped evidence; financial fields frontier-pending; requires explicit launchpad:read account grant |
| GET | /v1/views/r1/activity/:projectId | read | no | requires-configuration; 501 not_implemented when unconfigured | Synthetic R1 screen state and scoped evidence; financial fields frontier-pending; requires explicit launchpad:read account grant |
| GET | /v1/views/r1/lifecycle/:projectId | read | no | requires-configuration; 501 not_implemented when unconfigured | Synthetic R1 screen state and scoped evidence; financial fields frontier-pending; requires explicit launchpad:read account grant |
| GET | /v1/views/r1/claims/:projectId | read | no | requires-configuration; 501 not_implemented when unconfigured | Synthetic R1 screen state and scoped evidence; financial fields frontier-pending; requires explicit launchpad:read account grant |
| GET | /v1/views/r1/account | read | no | requires-configuration; 501 not_implemented when unconfigured | Synthetic R1 screen state and scoped evidence; financial fields frontier-pending; requires explicit launchpad:read account grant |
| GET | /v1/views/r1/community/:projectId | read | no | requires-configuration; 501 not_implemented when unconfigured | Synthetic R1 screen state and scoped evidence; financial fields frontier-pending; requires explicit launchpad:read account grant |
| GET | /v1/views/r1/support | read | no | requires-configuration; 501 not_implemented when unconfigured | Synthetic R1 screen state and scoped evidence; financial fields frontier-pending; requires explicit launchpad:read account grant |
| GET | /v1/views/r2/marketplace | read | no | requires-configuration; 501 not_implemented when unconfigured | Synthetic R2 read-only screen observations; actions blocked; optional conditional features default off |
| GET | /v1/views/r2/terminal/:projectId | read | no | requires-configuration; 501 not_implemented when unconfigured | Synthetic R2 read-only screen observations; actions blocked; optional conditional features default off |
| GET | /v1/views/r2/intelligence/:projectId | read | no | requires-configuration; 501 not_implemented when unconfigured | Synthetic R2 read-only screen observations; actions blocked; optional conditional features default off |
| GET | /v1/views/r2/watchlist | read | no | requires-configuration; 501 not_implemented when unconfigured | Synthetic R2 read-only screen observations; actions blocked; optional conditional features default off |
| GET | /v1/views/r2/community/:projectId | read | no | requires-configuration; 501 not_implemented when unconfigured | Synthetic R2 read-only screen observations; actions blocked; optional conditional features default off |
| GET | /v1/views/r2/profile/:principalId | read | no | requires-configuration; 501 not_implemented when unconfigured | Synthetic R2 read-only screen observations; actions blocked; optional conditional features default off |
| GET | /v1/views/r2/moderation | read | no | requires-configuration; 501 not_implemented when unconfigured | Synthetic R2 read-only screen observations; actions blocked; optional conditional features default off |
| GET | /v1/views/r2/paper/account | read | no | requires-configuration; 501 not_implemented when unconfigured | Synthetic R2 read-only screen observations; actions blocked; optional conditional features default off |
| GET | /v1/views/r2/paper/trade | read | no | requires-configuration; 501 not_implemented when unconfigured | Synthetic R2 read-only screen observations; actions blocked; optional conditional features default off |
| GET | /v1/views/r2/listing-ops/:projectId | admin | no | requires-configuration; 501 not_implemented when unconfigured | Synthetic R2 read-only screen observations; actions blocked; optional conditional features default off |
| GET | /v1/views/r2/embed/:projectId | read | no | requires-configuration; 501 not_implemented when unconfigured | Synthetic R2 read-only screen observations; actions blocked; optional conditional features default off |
| GET | /notifications/inbox | read | no | requires-configuration; 501 not_implemented when unconfigured | {synthetic: true, items: [recipient-scoped notification summary, no amounts], nextCursor?} |
| POST | /notifications/inbox/:notificationId/ack | read+social-write | no | requires-configuration; 501 not_implemented when unconfigured | {synthetic: true, acknowledged: true, id, acknowledgedAt}; idempotent by own notification ID |
| GET | /v1/search | read | no | requires-configuration; 501 not_implemented when unconfigured | Visible-only matches and suggestions; versioned ranking components; null means unknown. |
| GET | /v1/wallet-tracking | read | no | requires-configuration; 501 not_implemented when unconfigured | Private tracked address records with scoped pagination |
| POST | /v1/wallet-tracking/track | read+social-write | yes | requires-configuration; 501 not_implemented when unconfigured | Private tracking record, no wallet action |
| POST | /v1/wallet-tracking/:trackingId/delete | read+social-write | no | requires-configuration; 501 not_implemented when unconfigured | Private tracking record deletion acknowledgement |
| GET | /v1/wallet-tracking/:trackingId/activity | read | no | requires-configuration; 501 not_implemented when unconfigured | Finalized synthetic observations with partial or unknown coverage and unknown gaps |
| GET | /v1/wallet-tracking/:trackingId/portfolio | read | no | requires-configuration; 501 not_implemented when unconfigured | Indicative synthetic observed holdings; priced subtotal, timestamps, staleness and excluded count; unknown is explicit |
| GET | /v1/wallet-tracking/:trackingId/portfolio/history | read | no | requires-configuration; 501 not_implemented when unconfigured | Bounded indicative synthetic candle-close holdings snapshots for the current tracking generation |
| POST | /v1/moderation/reports | read+reporter-write | yes | requires-configuration; 501 not_implemented when unconfigured | {synthetic, id} acknowledgement only; no reporter or evidence identity |
| GET | /v1/moderation/queue | read+moderation-queue | no | requires-configuration; 501 not_implemented when unconfigured | {synthetic, items: [redacted case], nextCursor?}; staff or assigned independent review, area/severity filters |
| GET | /v1/moderation/cases | read+moderation-own | no | requires-configuration; 501 not_implemented when unconfigured | {synthetic, items: [redacted case], nextCursor?}; affected principal decisions and appeals only |
| POST | /v1/moderation/reports/:reportId/decision | read+moderation-decision | yes | requires-configuration; 501 not_implemented when unconfigured | redacted case; policy version, reviewer and action; escalation has no market effect |
| POST | /v1/moderation/reports/:reportId/appeal | read+reporter-write | yes | requires-configuration; 501 not_implemented when unconfigured | {synthetic, id}; affected principal only |
| POST | /v1/moderation/reports/:reportId/appeal-decision | read+appeal-review | yes | requires-configuration; 501 not_implemented when unconfigured | redacted case; assigned independent reviewer, original actor excluded |
| POST | /v1/moderation/escalate-overdue | read+moderation-staff | no | requires-configuration; 501 not_implemented when unconfigured | {synthetic, recorded: true}; local status only, no page |
| GET | /v1/creator/projects/:projectId/content | read+creator | no | requires-configuration; 501 not_implemented when unconfigured | Owned synthetic metadata versions, validation reports, media descriptors and pending request references |
| POST | /v1/creator/projects/:projectId/drafts | read+creator-write | yes | requires-configuration; 501 not_implemented when unconfigured | Local metadata version and explicit validation report; not identity verification or launch authorization |
| POST | /v1/creator/projects/:projectId/media | read+creator-write | yes | requires-configuration; 501 not_implemented when unconfigured | Local hash, MIME and byte-size declaration; no upload or media inspection |
| POST | /v1/creator/projects/:projectId/submit | read+creator-write | yes | requires-configuration; 501 not_implemented when unconfigured | Immutable metadata-version request; frontier-pending (F6/F8/F9) only |
| GET | /v1/creator/projects/:projectId/announcements/:announcementId | read+creator | no | requires-configuration; 501 not_implemented when unconfigured | Owned announcement revisions, current schedule and moderation admission, local publication marker or null |
| POST | /v1/creator/projects/:projectId/announcements/:announcementId/revisions | read+creator-write | yes | requires-configuration; 501 not_implemented when unconfigured | Owned announcement revision history; no automatic publication |
| POST | /v1/creator/projects/:projectId/announcements/:announcementId/publish | read+creator-write | yes | requires-configuration; 501 not_implemented when unconfigured | Owned announcement history and local publication marker; no outward delivery |
| GET | /v1/support/cases/:caseId/export | read+support-owner | no | requires-configuration; 501 not_implemented when unconfigured | Redacted owner export; no private text, payment data or identifiers of other actors |
| GET | /v1/support/admin/cases/:caseId/export | read+support-admin | no | requires-configuration; 501 not_implemented when unconfigured | Redacted admin export; no payment authority or private attachment content |
| POST | /v1/support/cases/:caseId/attachments | read+support-owner-write | no | requires-configuration; 501 not_implemented when unconfigured | Bounded screened synthetic attachment intake; hash, size, MIME type and version only |
| POST | /v1/support/admin/cases/:caseId/assignment | read+support-admin-write | no | requires-configuration; 501 not_implemented when unconfigured | Versioned route and reassignment metadata history |
| GET | /v1/support/admin/queues | read+support-admin | no | requires-configuration; 501 not_implemented when unconfigured | Synthetic assigned and unassigned cases by queue |
| GET | /v1/support/admin/sla | read+support-admin | no | requires-configuration; 501 not_implemented when unconfigured | Configured observation window and elapsed-time category statistics; reporting only |
| GET | /v1/listing/queue | admin+listing-reviewer | no | requires-configuration; 501 not_implemented when unconfigured | {synthetic,items,nextCursor?}; private request queue |
| GET | /v1/listing/requests/:requestId | admin+listing-principal | no | requires-configuration; 501 not_implemented when unconfigured | private synthetic request snapshot with policy, removal and appeal records |
| POST | /v1/listing/requests | admin+listing-requester | yes | requires-configuration; 501 not_implemented when unconfigured | {synthetic,id}; recorded request receipt |
| POST | /v1/listing/requests/:requestId/review | admin+listing-reviewer | yes | requires-configuration; 501 not_implemented when unconfigured | {synthetic,id}; recorded start of review |
| POST | /v1/listing/requests/:requestId/decide | admin+listing-reviewer | yes | requires-configuration; 501 not_implemented when unconfigured | {synthetic,id}; recorded configured admission policy decision |
| POST | /v1/listing/requests/:requestId/remove | admin+listing-reviewer | yes | requires-configuration; 501 not_implemented when unconfigured | {synthetic,id}; recorded removal |
| POST | /v1/listing/requests/:requestId/appeal | admin+listing-requester | yes | requires-configuration; 501 not_implemented when unconfigured | {synthetic,id}; recorded appeal |
| POST | /v1/listing/requests/:requestId/appeal-decision | admin+listing-independent-reviewer | yes | requires-configuration; 501 not_implemented when unconfigured | {synthetic,id}; recorded independent appeal outcome without relist |
| GET | /v1/listing/projects/:projectId/removal-notice | public-notice | no | requires-configuration; 501 not_implemented when unconfigured | {synthetic,projectId,asset,reason,at}; redacted public notice record |
| POST | /v1/paper/accounts | read+paper-write | yes | requires-configuration; 501 not_implemented when unconfigured | recorded new local account acknowledgement |
| GET | /v1/paper/accounts/:accountId | read | no | requires-configuration; 501 not_implemented when unconfigured | owner-scoped simulated account and balance summary through latest ledger receipt |
| GET | /v1/paper/accounts/:accountId/orders | read | no | requires-configuration; 501 not_implemented when unconfigured | cursor-paged paper order records and status history |
| POST | /v1/paper/accounts/:accountId/orders/create | read+paper-write | yes | requires-configuration; 501 not_implemented when unconfigured | recorded paper intent acknowledgement; no simulation or funds reservation |
| POST | /v1/paper/accounts/:accountId/orders/:orderId/cancel | read+paper-write | yes | requires-configuration; 501 not_implemented when unconfigured | recorded paper cancellation acknowledgement |
| POST | /v1/paper/accounts/:accountId/reset | read+paper-write | yes | requires-configuration; 501 not_implemented when unconfigured | recorded new paper account and retired archive acknowledgement |
| GET | /v1/paper/accounts/:accountId/archive | read | no | requires-configuration; 501 not_implemented when unconfigured | retired local paper account snapshot |
| GET | /v1/paper/accounts/:accountId/export | read | no | requires-configuration; 501 not_implemented when unconfigured | disclosed JSON or CSV export with exact decimal amounts |
| GET | /v1/paper/accounts/:accountId/performance | read | no | requires-configuration; 501 not_implemented when unconfigured | reporting-only observed paper performance or unavailable observation |
| GET | /v1/paper/accounts/:accountId/rules | read | no | requires-configuration; 501 not_implemented when unconfigured | unavailable competition and leaderboard policy |
| GET | /v1/paper/leaderboard | read | no | requires-configuration; 501 not_implemented when unconfigured | opted-in simulated paper activity rankings and period |
| GET | /v1/creators/rankings | read | no | requires-configuration; 501 not_implemented when unconfigured | creator rankings from observed public projects with coverage or unavailable |
| POST | /v1/privacy/requests | read+privacy-owner-write | no | requires-configuration; 501 not_implemented when unconfigured | Synthetic request metadata only; coalesces active requests |
| GET | /v1/privacy/requests/:requestId | read+privacy-owner | no | requires-configuration; 501 not_implemented when unconfigured | Synthetic own request status and per-store retention disposition |
| GET | /v1/privacy/requests/:requestId/bundle | read+privacy-owner | no | requires-configuration; 501 not_implemented when unconfigured | Synthetic own completed unexpired export; SHA-256 manifest and store payloads |
| GET | /v1/privacy/admin/requests/:requestId | admin+privacy-review | no | requires-configuration; 501 not_implemented when unconfigured | Synthetic request status and per-store disposition; no subject reference or export data |
| POST | /v1/privacy/admin/requests/:requestId/run | admin+privacy-run | no | requires-configuration; 501 not_implemented when unconfigured | Synthetic request execution status, unavailable or retained where policy unresolved |
| GET | /v1/webhooks/subscriptions | read | no | requires-configuration; 501 not_implemented when unconfigured | Read host-bound owner metadata only; no delivery secrets. |
| POST | /v1/webhooks/subscriptions/create | read+webhook-write | no | requires-configuration; 501 not_implemented when unconfigured | Synthetic subscription and one-time generated signing secret. No dispatch. |
| GET | /v1/webhooks/subscriptions/:subscriptionId | read | no | requires-configuration; 501 not_implemented when unconfigured | Current owner-scoped subscription metadata, no secret or verifier. |
| POST | /v1/webhooks/subscriptions/:subscriptionId/update | read+webhook-write | no | requires-configuration; 501 not_implemented when unconfigured | Replace current owner-scoped destination and permitted scopes. |
| POST | /v1/webhooks/subscriptions/:subscriptionId/delete | read+webhook-write | no | requires-configuration; 501 not_implemented when unconfigured | Synthetic owned-subscription removal receipt only. |
| GET | /v1/webhooks/subscriptions/:subscriptionId/deliveries | read | no | requires-configuration; 501 not_implemented when unconfigured | Current owner-scoped delivery attempt statuses, no payload or receiver content. |
| GET | /v1/alerts/watchlists | read | no | requires-configuration; 501 not_implemented when unconfigured | Own synthetic watchlists and rule metadata only. |
| POST | /v1/alerts/watchlists/create | read+watchlist-write | no | requires-configuration; 501 not_implemented when unconfigured | New private synthetic watchlist and server-assigned rule identifiers. |
| GET | /v1/alerts/watchlists/:watchlistId | read | no | requires-configuration; 501 not_implemented when unconfigured | Own synthetic watchlist and rule metadata only. |
| POST | /v1/alerts/watchlists/:watchlistId/update | read+watchlist-write | no | requires-configuration; 501 not_implemented when unconfigured | Replaced private synthetic rules with new identifiers. |
| POST | /v1/alerts/watchlists/:watchlistId/delete | read+watchlist-write | no | requires-configuration; 501 not_implemented when unconfigured | Synthetic deletion receipt with own watchlist identifier. |
| GET | /v1/help-content | read+help-reader | no | requires-configuration; 501 not_implemented when unconfigured | Published localized articles and checklists |
| GET | /v1/help-content/search | read+help-reader | no | requires-configuration; 501 not_implemented when unconfigured | Published locale-scoped search hits and suggestions |
| GET | /v1/help-content/:slug | read+help-reader | no | requires-configuration; 501 not_implemented when unconfigured | Published current revision without editorial identities |
| GET | /v1/help-content/editor | read+help-editor | no | requires-configuration; 501 not_implemented when unconfigured | Role-scoped current revisions |
| GET | /v1/help-content/editor/:slug | read+help-editor | no | requires-configuration; 501 not_implemented when unconfigured | Role-scoped immutable revision history |
| POST | /v1/help-content/create | read+help-author | no | requires-configuration; 501 not_implemented when unconfigured | New synthetic draft revision |
| POST | /v1/help-content/:slug/update | read+help-author | no | requires-configuration; 501 not_implemented when unconfigured | Updated synthetic draft revision |
| POST | /v1/help-content/:slug/review | read+help-author | no | requires-configuration; 501 not_implemented when unconfigured | Submitted synthetic review revision |
| POST | /v1/help-content/:slug/publish | read+help-reviewer | no | requires-configuration; 501 not_implemented when unconfigured | Independently reviewed synthetic publication revision |
| POST | /v1/help-content/:slug/delete | read+help-author | no | requires-configuration; 501 not_implemented when unconfigured | Synthetic deletion acknowledgement |
