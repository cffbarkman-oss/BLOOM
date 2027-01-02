# Privacy data map — draft inventory (Q05 open)

This is the storage/per-field review for wave 3, prompt 74, extended for product analytics in prompt 75 and operator replay in prompt 76. **No legal
basis, approved production retention period, or legal-erasure conclusion
is implied.** The repository contains local reference stores, in-memory
projections, file journals, SQL DDL prototypes and host-owned ports; an
SQL table declaration is not proof of a deployed adapter. A principal,
account, wallet, transaction, opaque token, pseudonym or content digest
can identify or link a subject in context. Public visibility does not
decide whether such data is personal.

The stable group IDs below are the privacy-job inventory, not a claim
that a job has access to a particular database or file. Each group can
have multiple instances and journals; a qualified adapter must include
every configured instance, and report unavailable/held when coverage is
unknown, never silently summarize it as empty. Store owners resolve
subject linkage in trusted data, not by guessing from a public address,
name, token ID, credential ID or a client's supplied subject. Each
retention config key is in seconds and has **no default duration**:
configure a fictional duration only for the synthetic model; validate
and enforce it with a trusted clock. S113 supplies explicit synthetic
[policy fixture rows](../packages/support/test/fixtures/retention-policy.synthetic.json)
with placeholder periods or Q05 decision-needed deferrals, not runtime
or legal defaults. The proposed `config/retention.json` remains absent
pending a separately scoped Sol prompt. Existing runtime TTLs, moderation
hides, append-only replay semantics and quota windows are *not* legal
retention decisions. The proposed keys do not automatically change
existing domain retention policies.

The disposition column is a **synthetic model/storage target**:
`purge` means subject-specific removable payload; `retain-history`
means preserve required non-personal history with private pseudonymous
subject references and a recorded reason, never rewrite immutable
financial records; `review-required` means even the treatment is
unqualified. For **all** real stores the legal basis and term/trigger,
holds and scope, export redactions and purge authority remain
TODO(Q05). No real-data collection, disclosure, purge, immutable-header
rewrite or production activation is authorized here. Existing data is
kept securely pending that decision rather than destroyed or treated as a
lawfully indefinite archive.

## Store groups

| ID | Retention configuration key | Model disposition | Stores / implementations | Personal or linkable fields (subject-owned, shared, or audit-only) | Legal basis |
| --- | --- | --- | --- | --- | --- |
| `alerts` | `retention.alerts.seconds` | purge | Rules and state (alert engine, first-touch/seen set, liquidity watcher and locked file baseline), CLI rule/delivery files; SQL alert_liquidity_baselines, alert_rule_state, alert_seen_windows, alert_seen_keys, alert_delivery_rows | Rule ID, wallet source/address, private watchlist ID, token/mint filters, channel/destination settings, seen keys, fire times, observed amounts, delivery payload/status; external recipients' records are not requester-owned | TODO(Q05) |
| `api-quota` | `retention.api-quota.seconds` | purge | TokenBucketService, InMemoryBucketStore and FileBucketStore, server abuse limiter/rate-limit history | Stable bound principal or credential/transport quota subject, route, bucket timestamps, token units, denial/retry evidence; redact other caller buckets and identifying transport data | TODO(Q05) |
| `auth-keys` | `retention.auth-keys.seconds` | review-required | KeyStore (host-held in-memory record set), issuance output and identity binding ports, protected @bark/auth | ApiKey.id, label, scopes, prefix, hash, creation/expiry and binding to identity; never export plaintext, credential hash, or bearer material. No protected adapter changes | TODO(Q05) |
| `auth-bindings` | `retention.auth-bindings.seconds` | review-required | TelegramBindingStore and FileTelegramBindingStore, wallet proof challenges, host identity providers (protected) | Telegram chat ID, challenge nonce, expiry, bound wallet/address, proof and linkage; do not export nonce/signature/other party credentials. Pending authorization for deletion and binding revocation | TODO(Q05) |
| `alpha-access` | `retention.alpha-access.seconds` | review-required | AlphaAccessStore (in-memory, protected @bark/auth): hash-chained private-alpha access events, waves, invitations, pending redemption confirmations and the refusal log. The contact record and the delivery port stay with the host | Person ID and role, invitation ID, code hash and display prefix, issuer account ID, wave, issue and expiry times, out-of-order reason, confirmation ID, hash, expiry and failure count, redemption request ID, notice version, access state with actor, reason, evidence references and pause scope; refusal log time, answer and exact reason. No contact detail, wallet, plaintext code or confirmation; never export hashes. Synthetic only until W38 and Q05 (spec docs/bark/engineering/alpha/invite-waitlist.md) | TODO(Q05) |
| `cli-cache` | `retention.cli-cache.seconds` | purge | Host-provided CLI input/output paths, asset resolution cache, charts/pages/cards/demo output, price/holder/lag/basis/research snapshots, local captures not managed by server | Wallet/account/creator IDs, optional addresses, labels/text, trade/holding and historical observation IDs/times, provider responses, generated exports; public chain records themselves out of deletion control, operator-owned files need separate ownership/restore review | TODO(Q05) |
| `community-content` | `retention.community-content.seconds` | purge | CommunityRepository (memory or append-only FileCommunityRepository) for announcements, chat, legacy moderation and appeal records; scheduled announcement projection; SQL community_journal | Post IDs, author/project IDs, content/markup, X post/claimed handle, attribution/time and original versions; moderator/actor/reviewer/appellant, case/reasons. Synthetic heuristic evidence, accepted account-age snapshot, pending appeal and coalesced denial actor/project/time are private journal metadata. Shared content and audit portions require separate hold/retention decision, not wholesale raw journal export | TODO(Q05) |
| `community-preferences` | `retention.community-preferences.seconds` | purge | PreferenceStore and its versioned preference repository, SQL community_preference_revisions | Owner ID, target ID, mute/block kind/state, revision/timestamp; export own setting without exposing target's private data or reciprocal settings | TODO(Q05) |
| `help-content` | `retention.help-content.seconds` | review-required | Synthetic help editorial revisions, deletion markers and derived search projection | Author and reviewer IDs, localized copy, revision and status history, deletion marker; published DTOs omit editorial IDs; no approved retention or erasure adapter | TODO(Q05) |
| `creator-content` | `retention.creator-content.seconds` | purge | CreatorContent per-project draft, media, submission and retry maps; InMemoryMediaStore (optional host MediaStore) | Owner ID, draft name/ticker/description/links/media IDs, metadata hash/MIME/size, project/version/time, launch request/retry fingerprint; no raw binary in the local model, no launch effect changes | TODO(Q05) |
| `social-domain` | `retention.social-domain.seconds` | purge | SocialBackend domain journal and SocialService projections (memory/file), social_journal in SQL/migrations | Profile ID/handle/display name/bio/links/privacy, wallet association/visibility, follows, friendships/requests/blocks (both subject IDs and timestamps), post author/content/evidence/revision/visibility, thread/asset links and owner history; synthetic heuristic hold/reason and affected-owner pending appeal. Redacted staff review rows omit raw content and owner identity | TODO(Q05) |
| `social-moderation` | `retention.social-moderation.seconds` | retain-history | SocialBackend moderation journal, SocialModerationService, SQL/migration social_moderation_journal | Actor, affected profile/post/author, action reason, labels, appeal/appellant/reviewer, timestamps; private audit trail separate from minimized public state | TODO(Q05) |
| `social-consent` | `retention.social-consent.seconds` | retain-history | SocialBackend promotional consent journal, SocialConsentService; SQL/migration social_consent_journal | Author ID, post/revision, purpose, grant/revoke, sequence, created time; preserve opt-out/withdrawal fences only by approved minimal continuity record | TODO(Q05) |
| `moderation-workspace` | `retention.moderation-workspace.seconds` | retain-history | Optional SocialBackend workspace journal, ModerationWorkspace hash-chain audit and case projection | Reporter, affected/owner, reviewer, appellant, actor/role, target, evidence refs, reason, policy/SLA time, sequence and audit hashes; hash-chain history cannot be safely rewritten without qualified continuity/sidecar design | TODO(Q05) |
| `evidence` | `retention.evidence.seconds` | review-required | Evidence bundle/receipt snapshot ports and SQL evidence_bundle_receipts, developer/holder/modelcard inputs, AstraSol contract/read adapters, host provider responses | Wallet/address/creator associations, developer history, token/transaction and evidence IDs, holder positions/coverage, labels/confidence, provider linkage and timestamps; attribution is not proof of identity, export requires trusted linkage | TODO(Q05) |
| `eval-cache` | `retention.eval-cache.seconds` | purge | Signal-cache, evaluation/capture/dataset/label outputs, pacing observations; score/queue/calibration scripts and host files | Wallet-derived features/labels, observation times, trade/token identifiers, scores/source/provenance; synthetic evaluation fixtures are not evidence of real subject ownership | TODO(Q05) |
| `execution` | `retention.execution.seconds` | retain-history | Protected FileOrderStore, OrderReconciler, OrderConfirmationStore, TelegramOrderFlow and ChatRateLimiter; keeper trailing/order state and order-entry/pending effect ports | Order/client/account/chat/wallet IDs, intent/trade details, amounts, quote/reconciliation/settlement/confirmation, signatures, retries, time; unresolved effects preserved, no signing material or transaction bytes disclosed, no protected adapter changes | TODO(Q05) |
| `indexer` | `retention.indexer.seconds` | review-required | Indexer input/output batches (no independent deployed DB), decoder projections, RPC cursor/pending fetch state and the resumable checkpoint text (last slot, its processed signatures) in a host-injected store or one owner-only FileCheckpointStore file (write then rename) | Trader/creator/wallet/account addresses, transaction signature/slot, prices/amounts, swap and source provenance, decode failure IDs; outputs persist in runner/stream/projection stores below | TODO(Q05) |
| `labels` | `retention.labels.seconds` | review-required | FileLabelStore JSONL plus in-memory address lookup, CLI imports/observations/capture, provider-derived wallet labels | Address, label/kind, source or manual reviewer, confidence, evidence signature/link, observation time; public/third-party assertions and subject linking require separate basis/accuracy review | TODO(Q05) |
| `launch-claims` | `retention.launch-claims.seconds` | retain-history | Protected ClaimLedger and claim/entitlement history/ports | Claimant/wallet/account/beneficiary references, mint, entitlement/amount, signature/receipt, claim time/status; preserve claims and accounting, no protected adapter changes | TODO(Q05) |
| `ledger` | `retention.ledger.seconds` | retain-history | InMemoryLedgerStore and FileLedgerStore, FileTradeJournal of own devnet trades, immutable ledger_records and migrations ledger_journal_entries, ledger_entitlements, ledger_accrual_periods, ledger_claim_receipts | Debit/credit accounts, beneficiary IDs, beneficiary instruction/destination references, evidence IDs, idempotency/claim/receipt IDs, assets/amounts/time; own-trade wallet address, request ID, side, mints, transaction signature, slot, exact amounts, zero Bark fee and row time. Retain financial records; no deletion of ledger history or in-place pseudonymization of immutable originals | TODO(Q05) |
| `lifecycle` | `retention.lifecycle.seconds` | retain-history | InMemoryEventLog and FileEventLog, lifecycle_events SQL, lifecycle provider/projection state | Actor, project/creator/authority/position references, evidence IDs/sources, receipt/signature and observed events/time; preserve state/order/reconciliation continuity | TODO(Q05) |
| `market-listings` | `retention.market-listings.seconds` | retain-history | ListingService and ListingWorkflow, versioned project repositories/events/state, SQL market_listing_revisions and market_records | Applicant/requester/actor/reviewer/appeal roles and IDs, reasons, evidence refs, project and asset IDs, submit/review/delist times; retained independent audit distinct from public notices | TODO(Q05) |
| `market-search` | `retention.market-search.seconds` | purge | MarketSearchIndex and MarketSearchStore snapshots, market_search_revisions SQL/market_records migration | Project/token name/symbol/address, project and ranking inputs, creator-linked history; purge/rebuild personal projection rather than edit authoritative listing/financial history | TODO(Q05) |
| `market-alert-watchlists` | `retention.market-alert-watchlists.seconds` | purge | Synthetic MarketAlertService and its privacy-store adapter, process-only watchlists, rule state, observations and firing records | Owner/watchlist/rule IDs, watched asset and metric/source binding, thresholds and windows, cooldown and occurrence metadata, deletion fence; export subject-only scalars. Qualified aggregate adapter and durable restore fence required before real processing | TODO(Q05) |
| `market-watchlists` | `retention.market-watchlists.seconds` | purge | PrivateWatchlistStore (versioned repository), legacy WatchlistStore, SQL market_private_watchlist_revisions, market_private_watchlist_records, market_legacy_watchlists | Account ID/mode/event, watchlist IDs and saved project IDs, legacy owner/watch IDs, revision history, retry references; scope to account owner only | TODO(Q05) |
| `market-data` | `retention.market-data.seconds` | review-required | MarketDataSeries, market/discovery/snapshot views, candle and historical trade projections, market-intel analyses and host source ports | Trader/creator/wallet references on inputs, liquidity/holdings/trade provenance, asset/time/candle aggregates; aggregates may be linkable and public-chain inputs cannot be assumed deletable | TODO(Q05) |
| `messaging-domain` | `retention.messaging-domain.seconds` | purge | MessagingBackend domain journal, MessagingService projection and budgets; SQL messaging_journal | Room owner/title/gate, memberships/principal IDs, DM participant IDs, requests sender/recipient, author/content/edit history, message state/expiry/timestamp and cursor metadata; other participants' text/identity cannot be raw-exported. Synthetic room guard metadata includes age snapshot, hold/denial codes, retry deadline, actor/room link and affected-owner appeal; no DM heuristic collection. Existing retentionSeconds is local message expiry, not legal journal erasure | TODO(Q05) |
| `messaging-moderation` | `retention.messaging-moderation.seconds` | retain-history | MessagingBackend moderation journal, MessageModerationService, SQL messaging_moderation_journal | Report/actor/reporter/owner/reviewer IDs, message/revision/room IDs, decision/appeal/reasons, timestamps and evidence; restrict audit and retain only approved minimum | TODO(Q05) |
| `notifications` | `retention.notifications.seconds` | purge | NotificationEngine preferences, event identities, seen/dedupe, inbox/outbox maps, current market occurrence references, market webhook admission receipts and source audience ports; synthetic WebhookService subscriptions, queued envelopes, dedupe and attempt logs (process memory only) | Recipient/user IDs, category/channel, preference/time zone/quiet and digest times, event/subject IDs, acknowledgement, href/title/body, wallet access scope, market rule/occurrence links and admission expiry, delivery schedule. Webhook owner/subscription IDs, scope, endpoint URL, secret hash and volatile signer key, source/delivery IDs, subject and attempt timestamps/status. Never export signing material or digests; local deletion removes subscription queue/history, not independently held receiver copies. Existing retentionSeconds/dedupeWindowSeconds and webhook capacity limits are local model controls, not approved retention periods | TODO(Q05) |
| `paper` | `retention.paper.seconds` | retain-history | PaperLedger, in-memory accounts/order/fill/receipt storage, SQL paper_receipts | Creator/account/reset lineage, order/fill/receipt IDs, requested/filled amount, asset, quote and timestamp, performance disclosure; paper only, preserve accounting history | TODO(Q05) |
| `paper-ranking-visibility` | `retention.paper-ranking-visibility.seconds` | review-required | Synthetic paper ranking opt-in and pseudonym mapping in process memory; trusted host only | Private creator-to-handle association, opt-in/withdrawal state; private duplicate-account review hints from simulated records. A pseudonym is not anonymous; opted-out rows disappear on the next read but prior disclosures cannot be recalled. No approved durable publication or erasure adapter | TODO(Q05) |
| `paper-records` | `retention.paper-records.seconds` | retain-history | PaperRecords order transitions, archives/reset snapshots/reporting | Account/creator lineage, quote request, order/fill references, reasons/status/transition timestamps, positions/history and performance, archive/competition scope; preserve simulated receipts/history without increasing financial authority | TODO(Q05) |
| `project` | `retention.project.seconds` | retain-history | Generic InMemoryRepository/FileRepository of versioned project entities and HTTP-configured repositories; SQL/migrations launchpad_records | Creator/displayName/wallet association; account/mode/event, project content and metadata/ownership, balances/order/fill/obligation/receipt refs, authority/controller addresses, evidence, revisions; keep ledger/financial/version continuity, remove only qualified private sidecars | TODO(Q05) |
| `projection` | `retention.projection.seconds` | purge | FilePipelineStore binary snapshot, PipelineStore ports/checkpoints/windows/quarantine, ProjectionPipelineFeed, accounts/holders/project/public projection; SQL projection_snapshots, projection_records, projection_checkpoints, projection_windows | Creator/wallet/holder/account IDs, balances/events/evidence, signatures, source refs and raw quarantined payloads. Rebuild re-applies durable tombstones; missing proof of scope/replay coverage remains unavailable | TODO(Q05) |
| `runner-events` | `retention.runner-events.seconds` | retain-history | FileEventStore JSONL plus history read index, gap/decode-failure/pending batch journals, runner/scheduler state, host worker data directory | Event/transaction signatures, wallet/trader/creator, mint/amount/time, status/source coverage/conflicts and sidecars. Preserve accounting and immutable source evidence; qualify separate redacted subject linkage; runner market adapter F17 untouched | TODO(Q05) |
| `search` | `retention.search.seconds` | purge | SearchIndex postings/sorted vocabulary, SearchSources owner-to-post/room/project hooks and source ports | Profile/post/room owner, title/ticker/text/address, visibility/state, timestamps, ownership maps, derived lookup terms; withdrawal must remove all postings and survive source replay, including old snapshots | TODO(Q05) |
| `server-idempotency` | `retention.server-idempotency.seconds` | retain-history | InMemoryIdempotencyStore and configured IdempotencyStore ports; SQL launchpad_idempotency_reservations and launchpad_idempotency_completions | Scoped namespace/fingerprint, response DTO, retry metadata and references; preserve uncertain-effect and duplicate-request fences; qualify expirable response sidecar without deleting effect history | TODO(Q05) |
| `support` | `retention.support.seconds` | retain-history | CaseRepository, CaseJournal (memory/file generic repository), SupportWorkspace routing/SLA/attachment metadata/report/export; SQL support_case_revisions | Case/subject/requester/staff/reviewer/actor IDs, private text/summary/reasons, evidence/correction/compensation/reconciliation/payment references and notifications/attachments, status/versions/time. Never export other cases or raw credentials; preserve audit/payment records and separately review private attachments and staff data | TODO(Q05) |
| `replay-scratch` | `retention.replay-scratch.seconds` | review-required | Offline synthetic replay scratch pipeline snapshot, model comparison exports, reports and interrupted generations; operator-held baseline exports and context | Project and recipient IDs, source occurrence/slot references, metadata and decoded/quarantined fixture observations; hashes and gap evidence can be linkable. No live adoption, real-data permission, approved retention, or qualified privacy job adapter | TODO(Q05) |
| `product-analytics` | `retention.product-analytics.seconds` | review-required | In-memory synthetic consent grants and event sink, local file JSONL sink; trusted host flags, transient event projection and count reports | Opaque synthetic subject refs in consent store only, optional rotating wallet HMAC pseudonyms and coarse UTC hour/event vocabulary; no raw address, amount or user ID in events. No qualified identity-to-pseudonym linkage, retention, export/erasure or rotation policy; unavailable to privacy jobs without a qualified adapter | TODO(Q05) |
| `telemetry` | `retention.telemetry.seconds` | retain-history | Redacted logger and sink/stdout/stderr, request context/spans, aggregate metrics, host log retention | Request IDs, wallet pseudonyms where configured, component/route/status/timing, error/count/operation; pseudonyms remain potentially personal; no raw authorization/body/transaction/path export | TODO(Q05) |
| `wallet-portfolio` | `retention.wallet-portfolio.seconds` | purge | Synthetic PortfolioStore snapshots and its scoped privacy adapter, in-process observed balances/transfers, candle-close history and deletion fence | Subject and tracking generation, public wallet address, chain/mint/precision, observed quantities, timestamps and provenance, quote denomination, indicative prices and totals, exclusions; public source observations are not proof of subject ownership. Export only history linked to currently owned tracking generations; common observations are not deleted by an individual request. Durable restore fencing and actual retention authority remain pending | TODO(Q05) |
| `wallet-tracking` | `retention.wallet-tracking.seconds` | purge | WalletTrackingStore private lists/retries and activity/occurrence/feed indexes plus notification audience | Owner ID, tracked address, label/visibility/id/time, request keys/fingerprints, wallet activity/project/event/pseudonymous address/observed times; tracked wallet may belong to someone else; do not treat a watch as ownership proof | TODO(Q05) |
| `stream` | `retention.stream.seconds` | purge | BackfillProgress checkpoint/host store, replay merge/order state and captures, stream event inputs/outputs, open RPC/websocket pending state | Transaction signature, wallet/creator/trader IDs, address/amount/slot/time/occurrence, unresolved gaps; downstream persistence in projection/runner; source public-chain history beyond controller deletion | TODO(Q05) |
| `privacy-requests` | `retention.privacy-requests.seconds` | review-required | Synthetic privacy request records, export bundles, tombstones and per-store job results/ports | Requester/subject IDs, request and time, bundle/hash/purge outcome and reason, pseudonym/tombstone link. Restrict export access, never make bundle or other private identity fields public; minimize audit and preserve restore fence only per approved rule | TODO(Q05) |

## Retained history, redaction and restore boundaries

Financial/immutable audit groups must never have ledger rows deleted or
their immutable originals silently rewritten. A retained reference in a
synthetic export/deletion model can be pseudonymized in a restricted
sidecar/projection with a nonidentifying reason (financial history,
audit integrity, unresolved effects). That is not equivalent to deleting
the original. Existing append-only history containing identifying
references, content or evidence must be kept pending approved Q05/Q08
migration/retention design. Ledger, protected execution/launch/auth
components and protected money regions are not modified. Other subjects'
identifiers/content, credentials/digests, internal private reviewer
evidence and provider secrets must not be copied into request output.
Shared records need a per-field redaction projection, not a raw journal
dump or a simple requester-ID substring match.

Public blockchains, independently delivered messages, user downloads,
local browser/host caches, externally managed identity/screening,
embedded-wallet providers, market/RPC sources, object storage,
provider copies, replicas and backup systems are not managed by the
local synthetic job. No production identity-document or screening
vault, custody store, browser-storage integration, CDN or backup service
is implemented/qualified in this prototype. Provider-owned, host-owned
and public copies require separately scoped controllers/processors and
attested disposal/restore or an explicit unavailable result; not an
implicit successful deletion. Restoring an old journal/image must
reapply current withdrawal/tombstone state before publication.
Retention of tombstone linkage itself needs review; a hash of an ID is
not anonymous. Originals and deletion logs are restricted until the
policy and replay fence can be lawfully qualified.

## Q05 decisions to obtain (STOP)

Keep existing records securely; pause affected real-data processing
pending owner/privacy lead and counsel decisions, not indefinite default
retention. Under [F14/Q05](frontier/compliance.md), particularly
F14-08/Q05-H, F14-27 and F14-30:

- For every row, determine applicable entity, jurisdiction, per-field
  purpose/basis and notice, authorized processors/recipients, retention
  trigger and duration, obligations to answer access/deletion requests,
  review authority and identity/subject verification (including linked
  accounts and wallets), and required rights/appeal workflow.
- Decide minimum permitted linkable data in financial receipts, existing
  append-only ledgers and moderation/support/consent/operational audit;
  conflicts between immutable originals and erasure, unresolved effects,
  private participant/reviewer confidentiality, proof of opt-out, and
  pseudonym/tombstone reidentification and continuity.
- Establish hold type/scope, independent release, expiry/re-evaluation,
  deletion evidence, safe rollback/compaction, all-store transactional
  fencing (Q08), restore ordering, backup retention, downstream/host
  exports, provider obligations and attestations (Q09).
- Determine what third-party/shareable content can be released to the
  requester versus redacted, applicable exemptions, reviewed secure
  delivery, public-chain limitations and incident handling.

## Store registration gate

`node scripts/privacy-data-map.mjs` enumerates TS/JS source and SQL
schema storage evidence in workspace packages, applications and
operational scripts, including new untracked source files. The gate
checks the exact declared inventory groups/dispositions/config keys
against the compiled-model source declaration, the schema-validated
S113 synthetic retention fixture (every group must have a fixture policy
or explicit Q05 deferral), and the reviewed evidence footprints below.
The gate does not validate an operational policy configuration. The
footprint is a SHA-256 over sorted
syntax-derived storage signals (not a hash of any personal record);
it deliberately uses separated hex groups. It covers named store
types/construction/calls, instance fields, collection allocations,
selected stored arrays/object maps, filesystem operations, browser-storage
calls and SQL table declarations. Format-only source changes need not
re-register. New or changed evidence requires a deliberate map review,
including state added to an existing source file. Run
`node scripts/privacy-data-map.mjs --candidates` to list candidates, review
the source and affected fields and retention key, update this inventory
and the runtime group when appropriate; do not blindly rebaseline.
When only the digest of a registered source changes and its store groups
stay the same, record the new digest in a fragment of your own,
`docs/privacy-data-map.d/<item-id>.md`, and leave its row below alone.
The [fragment format](privacy-data-map.d/README.md) gives the exact rules.
Edit this document for a new, renamed or removed source, for a changed
group cell and for every group row.
Pure calculations, local/transient helpers, generated documentation
tools and credential-free static config readers marked `nonstore`
were reviewed as not independent retained stores. Test-only repositories
and synthetic fixtures do not represent production stores.

This conservative tripwire cannot prove that arbitrary code, dynamically
constructed storage, external services, unrecognized storage primitives
or deployed configurations are covered. Every new adapter or store,
including any not recognized by the scanner, requires corresponding
registration and qualified subject mapping. Manual review of that
perimeter remains open F14-21/Q05/Q08. The following rows are source
evidence, not claims of qualified adapters or successful erasure.

The A04b in-memory reconciliation journal stores synthetic review and reservation identifiers, minimized transfer observations, guard decisions, exposure stages and incident holds under execution. Retention and field review remain open under Q05 and Q08.

The A03b synthetic consent journal and SQL reference fall under execution. They hold scoped review, grant, command, source, debit and attempt identifiers, gross bounds, terminal records and test clock state. Retention and field review remain open under Q05 and Q08.

A05b adds in-memory test-profile lot versions, handoff markers, batch reservations and operating expense records to the ledger session. The ledger storage review remains open.

S87 runner skip records are repository-only, redacted diagnostic evidence, not
runtime user records. The skip-record helper reads the supplied failed output
and STOP line, removes sensitive shapes before truncation, and emits only
redacted Markdown; it does not persist raw logs or create a runtime storage
surface. Review the retained record for residual sensitive information before
committing; the original runner logs are outside this repository.

S100 round-3 audit summary generator reads repository finding metadata only and
writes the deterministic documentation register. Iteration groups, IDs and counts
are transient; it neither opens a runtime record store nor retains user records.
It is classified as `nonstore`, not an approved privacy adapter.

W6-09 maps the market projection audit
(`packages/market/src/projection-audit.ts`) to `market-data`. It reads one
snapshot from the host, opens no store and keeps nothing. Its collections
live for one call. The report repeats project and asset IDs, trade totals
and the three fields of each evidence reference.

The capped-wallet devnet rehearsal script (`scripts/frontier/devnet-e2e-rehearsal.mjs`) does write files, and its `nonstore` row does not say otherwise. In its network modes it writes rehearsal evidence records to an operator-chosen directory that must lie outside every repository (mode `0600`, exclusive create, never overwritten). The records hold the pinned public address of Bark's own capped devnet test wallet, its balances, public program facts, the plan digest, and the output of the read-only scripts and localnet drivers it runs. They hold no user record, no key bytes and no keypair path. The row is `nonstore` because these operator-held files are not a product store with a retention key in the table above. Raw evidence stays outside the repository (8 Dec R6 to R11); its retention is the operator's and is not covered by this map.

W8-17 maps the indexer checkpoint health check
(`packages/indexer/src/checkpoint-gap-audit.ts`) to `indexer`. It reads
the stored checkpoint text and one batch from the host. It opens no store
and keeps nothing. Its sets live for one call. The report repeats the
checkpoint fields that the `indexer` group row covers.

The A36 process-crash test writes synthetic consent checkpoints, fixture identities, ledger frames and their hashes to an isolated temporary directory. The worker uses the same adapter. Test teardown removes the directory, including staging files left by killed workers.

Round-2 rebase note: the rows for the round-1 Astra frontier files (`packages/frontier-*`, `apps/web`, `scripts/frontier*`) were registered mechanically when that work was rebased onto wave 3 (stateful frontier-ledger and frontier-wallet files under the closest existing group, everything else as `nonstore`). That is a tripwire registration, not a store review: the frontier packages' storage and field review remains open under F14-21 / Q05 / Q08 and must be done by a reviewer.


S112 adds a standalone static SQL lint as `nonstore`: its collections
are temporary schema inventories and not retained person-linked data.
The root migration baseline and runner are deferred; no database or
durable migration journal is added.

10wh-index-memory maps the per-mint history indexes of the event view
(`packages/runner/src/mint-history.ts`) to `runner-events`. They hold
references to trades and launch markers the same view already retains, and
candles made from those trades, now for busy mints only. They live in
process memory, go with that view and are never written to disk or logged.
The `runner-events` group row covers them.

W6-06 maps the indexer recovery summary
(`packages/indexer/src/checkpoint-recovery-summary.ts`) to `indexer`. It
reads a log of batch attempts from the host. It opens no store and keeps
nothing. Its collections live for one call. The summary repeats
checkpoint fields, and the slot and signature of open transactions. The
`indexer` group row covers both.

S116 adds HTTP transport control state: per-socket active-response counts
and closing flags, plus per-request numeric body ceilings/exceeded/expiry
flags, are weakly keyed by
transport objects, with no durable storage, user identifiers, or retained
request content. The configured CORS origin/header sets contain host
policy and fixed header names; transient response-header sets contain
names, not values. Both new HTTP helper modules are classified as
`nonstore`; the existing server telemetry/quota classification and
retention policy obligations remain unchanged. The bounded body reader
still holds input only while parsing it, and has the same storage-surface
footprint.

S123: i18n catalogue and parser collections hold static message contracts
or transient formatting data. Locale negotiation retains only the supported
two-letter locale in an async request context, not a raw language header
or principal. The catalogue checker is an offline, read-only source tool.
These new modules are classified as `nonstore`. The notification engine's
host-supplied preference resolver does not add a preference store; localized
copy remains in the existing authorized synthetic inbox/outbox rows under
`notifications`, with the same retention and export boundary.

W5-08 maps the indexer recovery report (`packages/indexer/src/recovery-report.ts`)
to `indexer`. It inspects a checkpoint the host already loaded, opens no
store and keeps nothing. Its report repeats the checkpoint slot, the `until`
signature and the two counts. Those are checkpoint fields the `indexer` group
row covers.

10wh-listings maps the discovery facts of the event view
(`packages/runner/src/trade-observations.ts`) to `runner-events`. For each
mint they hold the creator address, the trade count, three trade times,
the event sources and positions in the view. All of it is derived from
events the same view already retains. It lives in process memory, goes
with that view and is never written to disk or logged. The
`runner-events` group row covers these fields.

W16-03 adds one weakly keyed map to the projection pipeline
(`packages/projection/src/pipeline.ts`). It marks frozen snapshots that
already passed the full state check. Each entry repeats the source, chain,
program and slot of the finalized records in that snapshot. An entry goes
away with its snapshot and reaches no store. The `projection` group row
covers it.

B74-L1-02 adds two weakly keyed maps to the live market rows
(`packages/projection/src/live-market-rows.ts`), one for each commitment.
An entry repeats one trade as a marketplace states it, with its trader
and pool address, signature, amounts and evidence. The key is the trade
object of the read model, and the entry goes away with it. So a trade that
the feed drops or rolls back leaves no copy here. Nothing reaches a store or
a log. The `projection` group row covers it.

10WH spare reads (`packages/rpc/src/spare-read.ts`) are `nonstore`. The module holds the callbacks of the RPC reads
now under way, counts of answers and spares, and one time. It keeps no response, signature or address after a read ends.

B72-L3-05 adds two sets to the Hyperliquid testnet fill reader (`packages/embedded/src/hyperliquid-testnet-status.ts`),
which is `nonstore`. One holds the trade and order IDs of the page under check, the other the order IDs of the caller.
Both go away when the check of that page ends. Nothing reaches a store or a log.

| Store group(s) | Reviewed source | Storage-surface fingerprint |
| --- | --- | --- |
| `nonstore` | `packages/evidence/src/reconcile.ts` | `a6a16251ba6d8b94-94109f7b23d18356-bab4ebba6a473033-2fe801766ca0b2ce` |
| `nonstore` | `packages/tokenpage/src/developer-section.ts` | `791eba165d66cdda-1eb6cc6e1225f3e2-0721eb22a5fce85e-b4ab67c03ee4e1d8` |
| `nonstore` | `scripts/sql-lint.mjs` | `5caa266780284d6a-9cb411d621768fc1-6cbb704d2b44fb07-2d93b0ce94d9b327` |
| `alerts` | `packages/alerts/sql/0001_liquidity_state.sql` | `572e5be4c851e8c4-194d2256f64c98b0-1259525b99e3e38e-213102bf8c778ed5` |
| `alerts` | `packages/alerts/sql/0002_engine_state.sql` | `445e9d673d7c9bcc-612806002119e8ca-04d80c34427827f9-3331b341a76a8e5d` |
| `alerts` | `packages/alerts/sql/0003_delivery_log.sql` | `a253015bfdd30774-6199271196b30269-4b6c74cac808a753-ca246cf3f45b8737` |
| `alerts` | `packages/alerts/src/alerts.ts` | `6c8c1808e83c000f-508913629ac9c66c-012f3dfc9ec875ab-f6594a870a6e2801` |
| `alerts` | `packages/alerts/src/delivery.ts` | `35a6f33b388656f1-ce323a4ec02e5cfd-e30f13575ccdc537-ddebf00076b8c496` |
| `alerts` | `packages/alerts/src/dry-run.ts` | `c35b553c796b3c71-f9454abe7fa48851-4f3b24319a41647e-dd12feba36f5a408` |
| `alerts` | `packages/alerts/src/engine.ts` | `e814f7407d72e9f9-98c120c506283ffd-dcd31b981bc3b419-e27cb5aed164ea57` |
| `alerts` | `packages/alerts/src/from-context.ts` | `a6b1ec584e7a2680-d4e27a6b54b6779c-7993af0be05043e9-899db99c2c43457b` |
| `alerts` | `packages/alerts/src/liquidity-state-file.ts` | `036a5d1a53c504f9-6676863f295d5a2d-ead9920121992625-b8f81fce33ad0677` |
| `alerts` | `packages/alerts/src/liquidity-watch.ts` | `d6d6b239f1465fd7-77881166c508275a-dd99b1db23f76778-66ac3c1d2f583e1b` |
| `alerts` | `packages/alerts/src/seen-set.ts` | `2d2ad70ea714ba18-8a8beabbeed14f0d-7b49b12bc79a55a8-76a23eedf5a7b1cd` |
| `nonstore` | `packages/alerts/test-kit/repository.ts` | `822ecd2351fcb9bb-aa7cf2500d752845-7bc076a379fad804-e07f58a49576b899` |
| `nonstore` | `packages/api-client/src/index.ts` | `d72caecf6b69e7b2-9a4537f4e9d6a3db-d0adca1ef1c54483-20fe7679cf449249` |
| `nonstore` | `packages/api-client/src/read-model.ts` | `cc1d447ba005409e-88e67c0e617d81c2-7fd968bdee065ddd-96e7da9be2d400c7` |
| `nonstore` | `packages/api-client/src/schema.ts` | `cf95afd1be094646-c142e492b3409696-370d16e5b15a0b51-fd86120669fe45fa` |
| `nonstore` | `packages/api/src/http.ts` | `17dd956a827e51ca-f1d6ce877ab18f4c-3473c24aa6d5da7e-5d1d3183b0749228` |
| `api-quota` | `packages/api/src/limits.ts` | `f5dc23f524a46118-d86a896b210537ae-991f030a0569f39d-1aaf985ce9045a15` |
| `nonstore` | `packages/api/src/pagination.ts` | `e832075edb0c08f3-93b856f0fde5ec1e-46844bfd3601081c-7b9148e79bd052bc` |
| `nonstore` | `packages/api/src/views/r1/activity.ts` | `f35c20db4683b6f3-69bf465b749f868b-0310517a7e0b5a3f-5b757be116124d0b` |
| `nonstore` | `packages/api/src/views/r1/common.ts` | `908ce73d6777f120-05b2b0aa6f3c1b09-cb8c95f346e7957f-187fd64f3a2b5667` |
| `nonstore` | `packages/api/src/views/r1/community.ts` | `e55fc73e29cddd63-9e29c1b13cb63c0e-35e283d5db265134-2fd059c6e8a3c550` |
| `nonstore` | `packages/api/src/views/r1/discovery.ts` | `e8e4048989de51ba-5a041b3d2e30bb7c-6a1e2a60d25d4b7f-2425616c4a718618` |
| `nonstore` | `packages/api/src/views/r1/support.ts` | `49140eb999fa74d9-ea7b9ad5b790f216-15dd9ec615cc55b8-e2723ab24f5f577c` |
| `nonstore` | `packages/api/src/views/r2/common.ts` | `b1462741fe8b2c8a-be5518ce6f1e3b97-bdf9f258a10feb5f-c173ee442cd6abb6` |
| `nonstore` | `packages/api/src/views/r2/market.ts` | `a82bdfd4b3c72b40-9a7c59e484b2b07f-a28701c19799b586-fc019213ebe5cb9f` |
| `paper-records` | `packages/api/src/views/r2/paper.ts` | `7c55a50dd039153b-74bb1be8b052d500-37970f2885f69f5e-460119834378ee8f` |
| `nonstore` | `packages/api/src/views/r2/social.ts` | `b7b82ed7223bf8d4-3c44279ea6ddc6ee-ada10491ea909431-c608cea493e40dcd` |
| `nonstore` | `packages/api/src/wire-listing.ts` | `573a31e1f5726286-05f0330b76b5ee63-52f4f8a0e41ffe46-45256209ec254b8c` |
| `nonstore` | `packages/api/src/wire-privacy.ts` | `b5a53332462036b2-dfa373ffdc1d6996-13356be406a91f14-ef020100e2203254` |
| `nonstore` | `packages/api/src/wire-social.ts` | `7a264c53b1f9bacf-38b6dcec1973a968-e1feea23c669561a-5516351369eb9be2` |
| `auth-bindings` | `packages/auth/src/binding-store-file.ts` | `de895cdd85ce2b21-832a4261980a58a9-709b0b7794801461-02e258598a2bd33a` |
| `auth-keys` | `packages/auth/src/keys.ts` | `8659f230426f58f8-699061cf9be5061c-d7c0f00d600d4f54-ce2af73c921b6a16` |
| `auth-bindings` | `packages/auth/src/telegram-binding.ts` | `6de598c66325924d-50ce61e1698abc95-5d95bc434acb01e8-ff15a8e5fd4138d9` |
| `alpha-access` | `packages/auth/src/alpha-access.ts` | `f12ae449b1fbe8f9-b3b4d275f89e3695-26bb838facf24628-c589b2a7e9548e02` |
| `nonstore` | `packages/bags/src/index.ts` | `10fddfafc63f1b3b-46925517941a6ec4-ebb159b90def439c-d17f404a462a17f7` |
| `nonstore` | `packages/chart/src/candles.ts` | `cdf2e2bfca0595a2-1a97d660e0428241-376cc927316d3db4-3d7688e4568226da` |
| `nonstore` | `packages/chart/src/svg.ts` | `93d18b07d3995c4e-a2aeebe6fecb805a-78abd145e6f48be8-920b0775c7857858` |
| `alerts, cli-cache` | `packages/cli/src/alert-replay.ts` | `e3c04322347ca06c-9b2be721751c5e17-4b0810867eacb1d1-76d59fb1733c017f` |
| `cli-cache` | `packages/cli/src/asset-cache.ts` | `24f0fd249e709a95-47ead27c872fee06-e4dbc5ea01757220-96b2d971f662a3ff` |
| `cli-cache` | `packages/cli/src/chart-page.ts` | `df579b2a8edac59f-8b3f5264d77668ac-5b977558db03c9d9-3634ec537bf4e7aa` |
| `nonstore` | `packages/cli/src/entry.ts` | `1ae782e1907eb09d-dcad32a24f3df0b2-1dc8947ee2704683-d93aab4934a53348` |
| `alerts, cli-cache` | `packages/cli/src/commands/alerts.ts` | `7069c8827eca1abd-16f05323b6bf752a-61a55c0fd24b5154-d28fa3e2360ffae8` |
| `cli-cache` | `packages/cli/src/commands/basis.ts` | `285c37f8219edfcf-3a1a096b9227149f-92b2333bf0635aab-d63e5d6b200cae02` |
| `cli-cache` | `packages/cli/src/commands/believe.ts` | `71e8e8db5c04ca30-5902e85858ff8362-6e01f1a1b9628947-e67d9742e4789650` |
| `cli-cache` | `packages/cli/src/commands/curve.ts` | `ea568b2cd66d3df6-0979bcc8b572d3ca-57678a8dd0ceabc7-ecd0f374b2d700c6` |
| `cli-cache` | `packages/cli/src/commands/demo.ts` | `48361a4593595d8c-a6cc7218861adbc4-0c74958315ae309c-edbb62af70799762` |
| `cli-cache` | `packages/cli/src/commands/fill-input.ts` | `e879d99f16cfc942-3e62bd4be43c091c-e085264125f71e0b-1f61b8f714112fb9` |
| `cli-cache` | `packages/cli/src/commands/holders.ts` | `d728ef4ee24733ca-bba690794c3df01f-d0f02072730e4e58-42cdcde2b7b54641` |
| `labels, cli-cache` | `packages/cli/src/commands/label.ts` | `8740af8e6d471dec-cd17268ceee8ef1e-c76148afa559f014-903dbb2a623f7ac3` |
| `nonstore` | `packages/cli/src/backup-cmd.ts` | `8b644c47bec6d93c-6274d6df99b5d4d2-971c011643f68f20-f93736cdfdd4e42f` |
| `cli-cache, project, runner-events, privacy-requests` | `packages/cli/src/backup.ts` | `e2070bb51b57c31e-ded0cd8ec29072a4-7e31d46ca2f5ddd2-5100e6b988a783eb` |
| `cli-cache` | `packages/cli/src/commands/lag.ts` | `8e4329a97a9dbf31-441da75d790a3548-ce345d61c4b67888-a8b5bb89c736aa5e` |
| `cli-cache` | `packages/cli/src/commands/launchlab.ts` | `fc3a85a1b7ae35b9-145a5b314800ce7a-970e97cae2dd17e0-9d92fd471517998e` |
| `alerts, cli-cache` | `packages/cli/src/commands/liqalert.ts` | `b1f98d0d89f468a8-aacfb85216044e9a-1e80cd2dc7eb8794-5a0caf13d0ec3340` |
| `cli-cache` | `packages/cli/src/commands/moonshot.ts` | `717c114814cb58f2-4f8350384cb5d523-a47ad4bf9ae4f761-2fed61ca0eb6040a` |
| `cli-cache` | `packages/cli/src/commands/page.ts` | `627698e3f26ca12d-e238563204914945-6f932099076be5f7-9d98772d32549ee2` |
| `cli-cache` | `packages/cli/src/commands/pnlcard.ts` | `c40e9952b0f21fd4-924974fb9eb4d874-206bc0546102d0f9-8428676be1c8f623` |
| `cli-cache` | `packages/cli/src/commands/prices.ts` | `ec979d2aba6e809d-37fdf1ee7a5d5905-bdb97822453eeaf5-07a805942ba9c241` |
| `cli-cache` | `packages/cli/src/commands/resolve.ts` | `77ede2fab4898758-79fd8b41dea62769-4070287dc42f9986-e82ea42cfcfe178d` |
| `cli-cache` | `packages/cli/src/commands/sentiment.ts` | `a81903a09a0b19bd-f0e24f0019fcef27-f052495bf846ff8e-b41233b1b5de00b3` |
| `cli-cache` | `packages/cli/src/holders-data.ts` | `f9645bccb258f061-46b88495b7cfd95c-9221b27538198ef3-25a4b288defd7fa7` |
| `cli-cache` | `packages/cli/src/legacy-args.ts` | `f7919fa73bd29baa-00c04d7c9de22861-b6b370558a0fd31a-e96a174aceb3d45c` |
| `nonstore` | `packages/cli/src/operator-cmd.ts` | `175045f799cb43a8-ce99fa0cd03a7a84-47d4b44877080bf7-347b0e3315288c34` |
| `nonstore` | `packages/cli/src/operator-doctor.ts` | `4302dc16e80dde69-9081ab1070032b45-94f6ba34851d4ec7-726ba04e826c0c92` |
| `nonstore` | `packages/cli/src/operator-status.ts` | `e2cb7540537931d4-9614bad347dc3936-1bf3ab72ea4128d4-f0c5654c6798c22c` |
| `cli-cache` | `packages/cli/src/page-html.ts` | `5e64521de8b29725-9980417c3651503a-192183abc71fe8db-75bc4adb7e22721a` |
| `cli-cache` | `packages/cli/src/project-cmd.ts` | `72ef80b09e0ff067-eb6181913faee5aa-d677695ea5991098-053aa9e22ef63a2c` |
| `cli-cache` | `packages/cli/src/read-cmd.ts` | `3a69abddca894760-a361ce673e5cf6ae-ae45936317c55e79-90662d53d34c6b98` |
| `nonstore` | `packages/cli/src/replay-cmd.ts` | `0e1aebdfa3d28be8-28aaf95c4ba09c45-7a97cf5154a48240-0efe7da52f71a842` |
| `replay-scratch` | `packages/cli/src/replay-journal.ts` | `f6fab476646148b5-4d2b9b2d6795f9d0-cde1b5d162416d5f-bc29612b1f90ca72` |
| `replay-scratch` | `packages/cli/src/replay-models.ts` | `edb2a051f7010a74-6fb108aac2542b74-14ab820e73dc0eda-cd1100934a933bc3` |
| `replay-scratch` | `packages/cli/src/replay.ts` | `77ba9f1fd12f4135-131b2e24f1ada0cb-38b905b3f8ebb95f-f0e33d5ec29456ac` |
| `social-domain, social-moderation, social-consent` | `packages/community/migrations/001_social_journals.sql` | `f28878b9f114b3f1-a5912b8d382a01c9-f66f1839e0b7efcf-7713745833b1936b` |
| `community-content` | `packages/community/sql/0001_community_journal.sql` | `6b7d5173d9f5b0e5-6780c4b004eea385-5936ffeaa6933458-f114c2c5a81e09aa` |
| `community-preferences` | `packages/community/sql/0002_preferences.sql` | `e8bd7934be3ceedc-d62c893c6fcfca6c-78b8f3168354b3b3-fbdf7dbbecfe0665` |
| `social-domain` | `packages/community/sql/0003_social_domain.sql` | `daf55f94246d06b2-c9db3d4d10ac0580-ac71c6bad24badbe-3b18f225675832a1` |
| `social-moderation` | `packages/community/sql/0004_social_moderation.sql` | `9577fe50ac73f59a-72a729dd81a70253-6247e1c8656a3c62-4a31ab5e8cc7821c` |
| `social-consent` | `packages/community/sql/0005_social_consent.sql` | `c1e8d5b0766f05f0-f9c7fc04aa9e7a10-bb2b359874b0c78d-9e181d1d53466586` |
| `community-content, social-domain, messaging-domain` | `packages/community/src/abuse.ts` | `f1ffdc596118d3e8-00101cc471aa1d2d-5f04d144d47b4538-5a2a7c546441d446` |
| `community-content` | `packages/community/src/announcement-scheduler.ts` | `174bcf28c188463d-ba38b0979e8e380f-69872002a8cea211-ade6c09e796a72a5` |
| `help-content` | `packages/community/src/help-content.ts` | `7e3afb28b4ce282e-8d6bc7ef5853defc-3f167fbda89d8e4e-39b7faa530ce47b8` |
| `nonstore` | `packages/community/src/help-seeds.ts` | `d4b76e6688951b9b-e5aecc4fdca35b9f-cd554e84eff9ac2f-d05a3e9215701a4a` |
| `creator-content` | `packages/community/src/creator-content.ts` | `b9c06bdec759ba94-5d1ac2018e725bc7-8907e5e615813afe-d74308edeb9f8106` |
| `market-data, moderation-workspace` | `packages/community/src/creator-rankings.ts` | `96887bd3340d0dfb-9c979682b5c7df6d-23d332dcb0a34e15-8c13806139e0fbfb` |
| `community-content` | `packages/community/src/moderation-rules.ts` | `485c2e42faa10bb4-2cc8bf9c82c15a37-fbccbeda1afbb598-4c4a325267224855` |
| `moderation-workspace` | `packages/community/src/moderation-workspace.ts` | `8f0b81df107408b4-4690a2cb1cceb6ff-4c0a8ef93986934e-7a703f1ef3bac5e7` |
| `community-content` | `packages/community/src/moderation.ts` | `7475607d07b45376-295ff66175ed2fee-2051432d62b6ec31-181d843e155a8bcd` |
| `community-content` | `packages/community/src/policy.ts` | `37f860744076ab6e-4903134cefff8757-e1e55d448aaaa0aa-b6161b0636a3639b` |
| `community-content` | `packages/community/src/posting.ts` | `078980b6a85db64f-905be9cedeebf9bf-175150753b8e3501-bfa4658c04135ad3` |
| `community-preferences` | `packages/community/src/preferences.ts` | `0bf1a1ca8c7cd65f-e184950f2c60e1e7-be89621b69c0f6e7-5b184929e8565aa5` |
| `community-content` | `packages/community/src/queries.ts` | `63c7a46d0de4b74c-6015402d945ff22f-03d28df803fc1623-5b8e7c12320523cb` |
| `community-content, community-preferences, social-domain, social-moderation, social-consent, moderation-workspace, messaging-domain, messaging-moderation` | `packages/community/src/repository.ts` | `24358af8f7963ed5-8d4cb6dce6a7edcf-85b34634f6203a13-e95fc4a39c5ca17d` |
| `nonstore` | `packages/community/src/sanitize.ts` | `b175726ad30fbb39-8f4d747032dee937-26461d5464d8369e-898da57411b7661a` |
| `social-domain, social-moderation, social-consent, moderation-workspace` | `packages/community/src/social-backend.ts` | `b99a3481344631ba-78b862cc66d71f07-5efbc8fdf306fa9e-1a484ab5dde386c8` |
| `social-consent` | `packages/community/src/social-consent.ts` | `00ac2d2ed088aa27-db271e0320670832-47822947ba462e56-2e0847bb761e28ba` |
| `social-moderation` | `packages/community/src/social-moderation.ts` | `e05dcb3a03d954ce-b4d96d88bcff664a-e81b2c740782c5ae-f62765ea1d05aa6c` |
| `social-domain` | `packages/community/src/social.ts` | `f1bbd1865c57ef93-222b985c949315b8-1501d37fbb6a76ad-c29c3551aad4eee3` |
| `nonstore` | `packages/community/src/types.ts` | `5bf6008759734ae5-148c475f80402f40-eefc98e768ab7a5e-338c6332ef8582b6` |
| `nonstore` | `packages/community/test-kit/repository.ts` | `f5d106b78b4b7001-5bb5ebcdb5cb341d-0400a39eef6178c7-7ce286ef405e8e2b` |
| `nonstore` | `packages/compliance/src/policy.ts` | `2820c8b71a51e127-cbd5b697db8c1cf7-6aaf40bcf49e5a45-77247f0ca7aed2a1` |
| `nonstore` | `packages/compliance/src/recon.ts` | `182e53fa0eea9504-c6fe7fb90b369476-dcb224a6d98150f5-4b543de75ca07b69` |
| `privacy-requests` | `packages/compliance/src/privacy-reference.ts` | `4080a4b200ad17ec-90556fb1184a2c1c-b8926a81afa1c9bb-0c0238b1efefa6b4` |
| `privacy-requests` | `packages/compliance/src/privacy.ts` | `03c429d5fb9a9d8e-403ba57c2f579483-58919c931d6c2bcb-2475973349440b90` |
| `nonstore` | `packages/curve/src/config.ts` | `4b98950f7bcfda99-fe62ce71aa65ba3b-e41ce36ac478097b-6319629e3982cbf0` |
| `nonstore` | `packages/curve/src/types.ts` | `0f1a3a430a5c8bac-94fef9ee94d1fd1a-81556a20544dd571-a65924a9a62a9f64` |
| `nonstore` | `packages/embed/src/embed.ts` | `c9176cd363ad8598-2efbf0555d0cad35-d8b6767cf00c5eab-611076e4f0d049a4` |
| `nonstore` | `packages/embedded/src/hyperliquid-testnet-status.ts` | `ac9a9e6e23858938-57b893dd1f20d0c2-e9ad5851f14498fc-1af995f79b530b90` |
| `eval-cache` | `packages/eval/src/audit.ts` | `d67462982a6285f0-edb9b989fbf1027c-4f0f65b7f21a95e3-dd956b624896531a` |
| `eval-cache` | `packages/eval/src/dataset.ts` | `bff6d6d752d8143d-9a11cebf551c9395-2dda092daf14385c-233cb2c2d5f86891` |
| `eval-cache` | `packages/eval/src/holdout-metrics.ts` | `663c0f8e0b20ca01-d98caeee8c049367-32e8567921ea601c-d127f302f6030ec4` |
| `eval-cache` | `packages/eval/src/holdout.ts` | `97b35da7b611a278-f70875577c671715-b2bbbed9585ad90d-58f83a00729a6277` |
| `eval-cache` | `packages/eval/src/labelling.ts` | `e45518aa3d8bb22b-35d04347199e570e-67924d33573018e7-d2e7725d53691141` |
| `eval-cache` | `packages/eval/src/metrics.ts` | `cc2022afbca79b81-87a73d0fc372b74a-761a05844790f98b-d3961c5db767f2b8` |
| `eval-cache` | `packages/eval/src/pacing.ts` | `e4118ae934c79a78-423941fac65bfc22-97c8412cc62ca340-57398cdd344a5aa3` |
| `eval-cache` | `packages/eval/src/placebo.ts` | `cd9c4a64b6ace809-016d141e02119447-eff013687bdba21b-6ae8bc886316f771` |
| `eval-cache` | `packages/eval/src/protocol.ts` | `e6731e429aed4592-8d77bfbacc80bb3d-4d0ffe10b09af9a8-66ad627845b5f9bc` |
| `eval-cache` | `packages/eval/src/scoring.ts` | `be36d4b72af308b6-dcfd66372f19f2c5-3153af630532a7ac-d614527f9f68f150` |
| `eval-cache` | `packages/eval/src/signal-cache.ts` | `07240b4dda21685b-b8deb78fd2b70f11-302c6540bcb2e6ae-2eaf361dcf5b4841` |
| `eval-cache` | `packages/eval/src/split.ts` | `c02d10ecb89e7acf-373ed0f4f9ee174d-71669e46b16c780e-3c5dfe7c33cac09b` |
| `eval-cache` | `packages/eval/src/targets.ts` | `4013fff4d6730612-b68afaca6ee7d671-d7c53250695f6587-e38e1a838f70a9bb` |
| `evidence` | `packages/evidence/sql/0001_evidence_snapshot.sql` | `7404fbf5c5eae89f-755247027c45a52e-c5d823d64202e46d-4514a952e2610804` |
| `evidence` | `packages/evidence/src/adapters/developer.ts` | `3625c5ac8a97efeb-72d4dfdd4090faee-29924e3f8a3e6eb6-3270c5ac0230605e` |
| `evidence` | `packages/evidence/src/adapters/labels.ts` | `9a9c1f0a941402fc-8c5983c856c73ab6-05b29cfc3975b538-a15321195b6ed71b` |
| `evidence` | `packages/evidence/src/astrasol-contract.ts` | `c36378e1d0bb3829-15eed8640fc6e572-ab1edb766a263dff-bf41d160bf527415` |
| `evidence` | `packages/evidence/src/astrasol-modelcard.ts` | `90e2337150e3fe94-b28cd642e81c49fb-361bb20d29fdb214-c134fc79d9961489` |
| `evidence` | `packages/evidence/src/developer-history.ts` | `e8056c2115ccf1ac-64e01de62efea7d7-5c3eb58dbdc32c8a-5aa5e9a6df98c234` |
| `evidence` | `packages/evidence/src/evidence.ts` | `822b42ae5fae5071-ae4e24aa124e5213-bbe726a126704cb4-5ed417ca59cee74a` |
| `evidence` | `packages/evidence/src/freshness.ts` | `55bcc2cd2fc33ae1-8ba8d60451d4025e-e2e46a7e4803b840-a02aa06c3b4c9f4e` |
| `evidence` | `packages/evidence/src/holders.ts` | `076046de2cb5c6db-9f96f00336689aa3-6e40a7941a4954e8-c9ce29accceff6e2` |
| `evidence` | `packages/evidence/src/intelligence.ts` | `9d21bdbf054a2bc6-0444eb1f2296ecb6-beb8acf7e18a8a5f-3488b2c4efcc4605` |
| `evidence` | `packages/evidence/src/modelcard.ts` | `acb1df862ff7192b-4dcbf3d392dec6c7-5ac14bdd3c1ce1f7-3ccd6f159b65c4a4` |
| `nonstore` | `packages/evidence/test-kit/repository.ts` | `80d1ff251b18a979-e63c6b15e213a523-5fa6da17f0aa662e-e75d5508086403c5` |
| `execution` | `packages/execution/src/confirmation.ts` | `8ab94af15a78be8d-2e5a838497166752-7f8dabc990e915f2-3d962284dc2aa19f` |
| `execution` | `packages/execution/src/copy-trade.ts` | `17cec5a645578e45-312c3e54b0b3353a-6b4898469fb89f0b-f4afbd37fc5f0f8c` |
| `execution` | `packages/execution/src/gates.ts` | `f31c655fa5aa7507-f76025b971802eb3-40804f2640069de1-612c1781cd05f035` |
| `execution` | `packages/execution/src/jito.ts` | `749397f6e7f2e23a-465633cc95ddf26c-e4c0d06c3d03679e-f95df5622ee174a3` |
| `execution` | `packages/execution/src/order-state.ts` | `2a73f38b005a9f52-c5e0ad7b1e2e830e-1063ca987f675476-7f0fd6f1b3819c0d` |
| `execution` | `packages/execution/src/order-store.ts` | `56b63cece6d4f8da-373ec07444e682e6-6ffd33870c6492f3-4571c707c310dd92` |
| `execution` | `packages/execution/src/rate-limit.ts` | `8edbe2d183186fda-172541a51e89b871-1634b9473eb43ea9-f5c50cf8ef6ba5f7` |
| `execution` | `packages/execution/src/settlement.ts` | `9d3ab54d99caadbb-b780b2cb44e6fc65-d42ce057334bbb46-40d02b2d29bad326` |
| `execution` | `packages/execution/src/sniper.ts` | `c1f2fa12c5d9af86-1afcd7473ee86b2a-3cbe4d763c0a2e24-ae0cde9747307905` |
| `execution` | `packages/execution/src/telegram-flow.ts` | `d40c7b9e3b7c9a1d-906ac6421648aad5-a36972267a2991ef-9d763b6de458af11` |
| `nonstore` | `packages/frontier/src/index.ts` | `0f8b2e20369e69f8-403c424810fda6b8-f3b282afd1bcdc5a-771b94162d85f979` |
| `nonstore` | `packages/frontier/src/decision.ts` | `c984877f91a144f7-3c955887d50e09fd-cf0e5121f022f22a-b1c3a94a4842340f` |
| `nonstore` | `packages/frontier/src/registry.ts` | `ac32646229697b2e-ebf7b597877de83f-5176af071818c045-614a80b2e36a07aa` |
| `nonstore` | `packages/harness/src/lifecycle-actions.ts` | `6254f9f5fa1e61b9-ff0208c114c08c06-ab8d8ec39c921eea-85c0d0669595515d` |
| `nonstore` | `packages/harness/src/mock-provider.ts` | `b4abdb3ec2013263-fe4897ace0d2d9e3-a0d90b841e16ebc4-90b717810b2d1d5b` |
| `nonstore` | `packages/harness/src/runner.ts` | `01e690f30ecc3a39-4d9d0a526e05aae9-3e36b2fa61c5f700-e301de00715ecdea` |
| `nonstore` | `packages/harness/src/seed-read.ts` | `703566872ee6b5cd-95c14f369e57281e-ddf63a0ec3dfea74-9fa6ee25c41874d5` |
| `nonstore` | `packages/harness/src/seed.ts` | `36bccb0c9178213f-7c2318eeb25f30e8-614b14d9644ca4cb-bc142e52abf3361f` |
| `nonstore` | `packages/harness/src/service-actions.ts` | `0128310557e6bc2d-69b12da075d7dc19-7d2f84f955f50cd5-7f10ed6f26b5817b` |
| `nonstore` | `packages/harness/src/service-fixtures.synthetic.ts` | `e009645e2aa1df02-3d415717b2f70bf7-7e36c52a60ae3245-a024c705164d49f1` |
| `nonstore` | `packages/harness/src/synthetic-json.ts` | `bf808dd1be169c21-e140008a0069e39d-56a005f17ba1b86c-b793c336d8534f82` |
| `nonstore` | `packages/i18n/src/catalogues.ts` | `cabe6f85c0865792-a85d5671ccea7332-0b66f02700932003-d5641814bdbf4f94` |
| `nonstore` | `packages/i18n/src/locale.ts` | `2d044f3003d7bbb1-07634517b57fdbff-c32bddee21c3ce6a-16447647cab03e05` |
| `nonstore` | `packages/i18n/src/message.ts` | `49b5c4adaf675da1-da8095ba8edd6813-8280072f14a8d881-3157f2a400c76d69` |
| `indexer` | `packages/indexer/src/checkpoint-file.ts` | `71bb997e510effb3-237a3bf5dbd0acb1-6e3895298e5c71a6-ffe1eaf0770dd7f3` |
| `indexer` | `packages/indexer/src/checkpoint-recovery-summary.ts` | `38426e430d0eb755-fd41b4ca6dddbbeb-4a00d246682f994a-254cb78ba8212e1b` |
| `indexer` | `packages/indexer/src/checkpoint.ts` | `ca175eb8ab2acf04-eef43ca08e79cce8-21d7374a6b9c61ab-ed2dcb6a272a49f8` |
| `indexer` | `packages/indexer/src/checkpoint-gap-audit.ts` | `209b74c45a4e5233-55843b3d361e4dd0-ac583e2bb3ba20c6-2d723ed52e2a1cd7` |
| `indexer` | `packages/indexer/src/indexer.ts` | `c10752169181eae1-319e63d27e98d080-57b777a7507aff73-2455a0d8cca933bb` |
| `indexer` | `packages/indexer/src/recovery-report.ts` | `b9d1a9f3a063bf11-52537d8489ce7b1a-2e1c399c874c99ca-f52d49cbfd7c7085` |
| `nonstore` | `packages/integration/src/scenario.ts` | `919c790f28f970d4-aae221c630a7a9f3-ff3f61fbc7ea54ed-347e73e1b74146e7` |
| `labels` | `packages/labels/src/arkham.ts` | `9477402ab20164e6-101dc6b37db5f67e-f4b6f95fbf7f7498-28bc50908f587b57` |
| `labels` | `packages/labels/src/from-launches.ts` | `f73901e5ffa06235-ba62c88df160a395-42a2a2d6eeedd62f-db8fb342022e6116` |
| `labels` | `packages/labels/src/from-trades.ts` | `82110462c8a4c14a-b361620541d689ca-7f8c3e4a1aa71544-5aa03eb00f09028c` |
| `labels` | `packages/labels/src/store.ts` | `79127b9205941c2a-ed9738a745f99977-fc1828a6cc436fc2-6f0460c5b8bce478` |
| `launch-claims` | `packages/launch/src/claims.ts` | `08c22b3291d13553-3894f8f944d053f0-240f3b1405da98ff-6317a3ee81a0b942` |
| `launch-claims` | `packages/launch/src/fee-schedule.ts` | `ecb1f39678136895-2ccb9613b3fda3d2-b1e2a50659a58934-e8f15d928491c4a9` |
| `launch-claims` | `packages/launch/src/reserved.ts` | `57a126ff6ab90120-83470d98d34e8575-951601da28427a0e-b1c9bbcb244c25e4` |
| `launch-claims` | `packages/launch/src/routes.ts` | `b46f8b4d1fa21834-30756ff355886cf5-363c0002392a1871-8cd35e74f3e96ad1` |
| `ledger` | `packages/ledger/migrations/001_records.sql` | `6dc67b3a3225cbeb-1dda035a0d0b58d7-7365c449524c2d14-b2ede088b3cf97c4` |
| `ledger` | `packages/ledger/sql/0001_ledger_records.sql` | `2f738427139b9ddf-10a47359f6799e65-fa963ecfba529f9c-2414b0a10dea70b9` |
| `ledger` | `packages/ledger/src/config.ts` | `cc7e07031c5a437e-ade23f39572ccfd9-9ac6725bc2807846-871caec2eea30396` |
| `ledger` | `packages/ledger/src/harness.ts` | `c72b8aab8e8b3aee-b9b6a14a758ed095-e6a3d6822043bee7-0478d60d931cf8f0` |
| `ledger` | `packages/ledger/src/store.ts` | `d5935b84221c3434-158ce395d86e9709-d286add97ecb0841-bbfc911ca0e770f3` |
| `ledger` | `packages/ledger/src/trade-journal.ts` | `b7aff628b370807f-2fb7b8a1e9814c95-30ac80ab839dd931-07677caf49eb68d7` |
| `nonstore` | `packages/ledger/test-kit/repository.ts` | `8171014031f793d3-dedf31a5aeda5b64-bd104e31a39f905e-a0ec503b17d84c72` |
| `lifecycle` | `packages/lifecycle/sql/0001_lifecycle_log.sql` | `8a27e03ee7a86b37-caf9b7590238eae0-011293340a7aad72-135fa4927a193f83` |
| `lifecycle` | `packages/lifecycle/src/codec.ts` | `391b3e18e9617057-9c3c695c3a117ce5-b060bf916a7058fc-153dac7657526f70` |
| `lifecycle` | `packages/lifecycle/src/harness.ts` | `d2bb1c1164d1da89-ef8f96b48df0752a-7f9db209f04c5b2b-e81b84bfeb7fb8cd` |
| `lifecycle` | `packages/lifecycle/src/log.ts` | `793dd0b03c02582b-ec1c6c195950e2c7-50c6933652815e06-d0242638106004b3` |
| `lifecycle` | `packages/lifecycle/src/policy.ts` | `caaff39e42cda554-8d9e42879898bfa4-6a9f4f9b5ee90f29-ba2f24f7905b8747` |
| `lifecycle` | `packages/lifecycle/src/provider.ts` | `42882c2c0be9c626-709a7602f9f44727-9f20ca8c3c9bc70c-0a06de0b9b153a76` |
| `lifecycle` | `packages/lifecycle/src/states.ts` | `e607464d9875e8d5-85a3dcd832e8a770-6abf1bd4f9687a55-4a0c2da1d3a1ae10` |
| `nonstore` | `packages/lifecycle/test-kit/repository.ts` | `80d1ff251b18a979-e63c6b15e213a523-5fa6da17f0aa662e-e75d5508086403c5` |
| `market-data, evidence` | `packages/market-intel/src/bundles.ts` | `4d3451f935155b7f-3605f5a0de3e7047-128f8c2035f74c3a-eec248e138fd5299` |
| `market-data, evidence` | `packages/market-intel/src/clusters.ts` | `20ddf57eec26e557-f861f3b03260e37b-443d5a123af1ba40-57bff80a418f2267` |
| `market-data, evidence` | `packages/market-intel/src/dev.ts` | `8f3f5e32bf6e5d70-ba79eff08cc90523-a6ffc91a83fd1de7-357e1c7bb098ad05` |
| `market-data, evidence` | `packages/market-intel/src/full-holders.ts` | `7567fb6b79006a53-076b9fbb694c0480-ca66bbed6219e260-675c02f0730fed5c` |
| `market-data, evidence` | `packages/market-intel/src/holders.ts` | `dd21e3112abc4881-abfff3d30caa5fb9-1b15a1e20a9a50d8-9131f9d297fe7b66` |
| `market-data, evidence` | `packages/market-intel/src/metrics.ts` | `ff7b2e217da924ae-2c4c47b8226e32f0-fc96d7c3bcd6a612-537463c55fa904f9` |
| `market-data, evidence` | `packages/market-intel/src/origin.ts` | `301e5a8b3ed8213d-0da7fcb6294ca494-901b9d816dedc1c3-80d4891af653a38d` |
| `market-data, evidence` | `packages/market-intel/src/programs.ts` | `60d7c07a6ae177d2-95320efb377b0845-4f20c83fb5efb33b-0d0b6f41c10acdc2` |
| `market-data, evidence` | `packages/market-intel/src/sentiment-ingest.ts` | `56798b2eaab8ba5b-e068507586e14b00-8696f843c4bca5be-4eb5ab5f9a785ff5` |
| `market-data, evidence` | `packages/market-intel/src/sentiment.ts` | `262f937a05562bf7-e1b17490bd443979-67a908949d040065-797ae0186fdc8cbc` |
| `market-data, evidence` | `packages/market-intel/src/snapshot.ts` | `cccccff7a210e61a-8024c84c90ecdfa4-92f116a3c3a60eed-8e908889eb1de995` |
| `market-listings, market-search, market-watchlists` | `packages/market/migrations/001_market_records.sql` | `55e7eb8df9f38e01-1c023e2cb47d61d5-3366acae35c863dd-d6ef72bf925f364d` |
| `market-listings` | `packages/market/sql/0001_listing.sql` | `a0405531dbdd41aa-13d4c517d28e569c-4578f9abe4fa19e7-46beff538f504d04` |
| `market-search` | `packages/market/sql/0002_search.sql` | `3fb12de4698a925c-7568da476d805e0b-27df52acbc9beed4-89b58a6409f56f37` |
| `market-watchlists` | `packages/market/sql/0003_private_watchlists.sql` | `470fb2dc15e89867-c9be65068bbd7630-519aaa4c89f1f11c-f22a18c9477ea876` |
| `market-watchlists` | `packages/market/sql/0004_legacy_watchlists.sql` | `c20808fda297b6e0-2198a7601e7e490e-3366d402d64a8bf5-bbf685c2c006993c` |
| `market-data` | `packages/market/src/admission.ts` | `4a69be13082c6f61-055173faa933b8b2-5d074a46aec1619e-8e36c3cb044c6d32` |
| `market-data` | `packages/market/src/candle-projection.ts` | `e56c72e47a1231ca-29a7623e33b1a979-241739fc5e302cb7-27171634a312f4d9` |
| `market-data` | `packages/market/src/candles.ts` | `1248b5542ab2e479-d7c88e5d868bf999-1f28f2dd929f99ae-42c1802bde7b2b0e` |
| `market-data` | `packages/market/src/data.ts` | `8488fa33d53e960c-69377b7d81a27b31-8180e035652cafef-6a00c6585c812fc4` |
| `market-data` | `packages/market/src/discovery.ts` | `f9b03f16a1762710-1d865ff4cd9fc0b3-6c7a34d25fb48f28-ed09d7516ddaf10c` |
| `market-listings` | `apps/web/src/listing-history.synthetic.ts` | `6bfef051e8c8a53b-59273dfdb1f409a5-be38302db70e3607-096bb61bce7d3e23` |
| `market-listings` | `packages/market/src/listing-workflow.ts` | `83b56f37b607b99f-62f91e95e3904f46-e25fc11fab9295a1-4d787bce21d5a14b` |
| `market-listings` | `packages/market/src/listing.ts` | `35007cd08faaca6a-089a7b81ce8b12a0-109bcd631b07b723-9090c8731dd15608` |
| `market-data` | `packages/market/src/projection-audit.ts` | `b01a5a673883baac-a9c17ff018b9ffef-3d064f23357803fe-b74c1153a03e214f` |
| `market-watchlists` | `packages/market/src/routes.ts` | `d9425dcb23d217cb-f1335d2e69680be3-6bc986d1931d2bae-83d9cdb005466144` |
| `market-search` | `packages/market/src/search.ts` | `0ee2b8daae29f533-ab7b2338df0bc73a-085c4d1545f77068-6aa816b76d2c9b67` |
| `market-data` | `packages/market/src/service.ts` | `3001f18f117e6dd7-1188985fc7f6d7d3-a10d35cfabe28805-2f371ecf42bff75e` |
| `market-data` | `packages/market/src/views.ts` | `6e4d520bd309c980-d53bf960450b832b-6ad5fcdcfea61f1c-362c24fdc3fffcb6` |
| `market-alert-watchlists` | `packages/alerts/src/market-alerts.ts` | `ff0ebc8fb79ce076-6786549e6bdce1f2-b965159da180df2a-b9afb89c8977a181` |
| `market-watchlists` | `packages/market/src/watchlist.ts` | `b1b7b24e81ffafdc-5367f961a767c514-e31c735230cf2be3-58e8fa4404dc8a38` |
| `nonstore` | `packages/market/test-kit/repository.ts` | `b92767b0234a5cf3-5346c25fb3cd0ae0-a4c9506cf3c80037-72fceec4e44de571` |
| `messaging-domain` | `packages/messaging/sql/0001_messaging_domain.sql` | `aa1c15ed307e5871-e15070cc218f3a84-250c59241f83b750-62533ff87e267804` |
| `messaging-moderation` | `packages/messaging/sql/0002_messaging_moderation.sql` | `34018224fb383ca4-53132842b8836d51-7b7ce2aed3d7a536-f742e0eeeae3b685` |
| `messaging-domain, messaging-moderation` | `packages/messaging/src/backend.ts` | `aa0f3bc4c3742f4a-b4c8bb54f7d4eae2-48447e2381656958-79a78e956d620192` |
| `messaging-domain` | `packages/messaging/src/gates.ts` | `12468ee754e2f41a-7cb15c2e8e4edb95-ee572a543bf48cbb-0479804d2a02f825` |
| `messaging-moderation` | `packages/messaging/src/moderation.ts` | `31a756dd0aa89c01-2719debc5e890f1f-10690017328a10d1-8e4edfc568c36d70` |
| `messaging-domain` | `packages/messaging/src/service.ts` | `a87b6848be3f57f5-48e5e49fe338737a-2c9337609ecc835c-65a7090e268242b6` |
| `messaging-domain` | `packages/messaging/src/types.ts` | `5886eb51bba95e3b-83e0068765c8d8e4-a0996ad75314779b-71580a36c954172d` |
| `nonstore` | `packages/messaging/test-kit/repository.ts` | `80d1ff251b18a979-e63c6b15e213a523-5fa6da17f0aa662e-e75d5508086403c5` |
| `notifications` | `packages/notify/src/engine.ts` | `2b9e5cc89864ac52-dee3fdb87b15a816-4810fabd3044b030-30260f50cf5f98e4` |
| `notifications` | `packages/notify/src/preferences.ts` | `9bdcf3e929403c79-b8e543dbde7e29b4-317d0870dafe3890-c96ead2e1a471d9b` |
| `notifications` | `packages/notify/src/sources.ts` | `44ad7e8bfb0cea6a-b57d0d970e778840-e685d52b333110e6-ed504c768e148667` |
| `execution` | `packages/orderentry/src/entry.ts` | `461e74452d3c3ea8-83b30acf437baea7-4c6e1abc5f253674-5e6bdce997f17dc0` |
| `execution` | `packages/orders/src/keeper.ts` | `e6a761f09a19286b-f762b9d7b7ac9196-4f966d74a52b27ba-ca9dae81e91aec17` |
| `execution` | `packages/orders/src/orders.ts` | `b01261b7a4fd0d3b-44cfa1837f6d4a43-2961c15651f14606-b00d3a7e9f187be9` |
| `paper` | `packages/paper/sql/0001_paper_receipts.sql` | `0e9b583c234f354e-448b893d5ebe565a-7a53b888e80f3a3a-6f5835e59845b20f` |
| `paper` | `packages/paper/src/config.ts` | `38770ded1ccf3179-76b71bae971416b9-21e5f3021194b2a3-fc990afdff50c326` |
| `paper` | `packages/paper/src/ledger.ts` | `cbad07585173303c-bcb6c973a6568a1d-a218b0dae36f2e53-2c16d7c84a58d62a` |
| `paper` | `packages/paper/src/performance.ts` | `6e7b87d8bfb372f6-9778db5995dcb88b-10144a8d50ceadf5-633e2ccefdae638c` |
| `paper-records` | `packages/paper/src/record-reporting.ts` | `89b80b5d7a497273-35d950a157804d12-49549653d0516259-be03a58421011905` |
| `paper-ranking-visibility, paper-records` | `packages/paper/src/leaderboard.ts` | `3dca020178032114-144907fbe5d01702-98fb37c42082daaf-407e292600429008` |
| `paper-records` | `packages/paper/src/records.ts` | `8d01c9696368c2f5-68db3807d6609bfe-cddbd33842bf3798-c4540c7c2c50dc87` |
| `paper` | `packages/paper/src/simulator.ts` | `e403a9d3283a0673-db9a0c6e459bc265-44c131b51cc8daab-0a0d82d23e2149d3` |
| `nonstore` | `packages/paper/test-kit/repository.ts` | `06178a952482221a-bfdb8d5f5ce82ab9-245872e0547d3b79-ac1e1fe6da8b41a5` |
| `paper, market-data` | `packages/pnl/src/card.ts` | `040c908b47425264-3f86137125da5357-e58c689eff5584f3-07764a35cd317447` |
| `paper, market-data` | `packages/pnl/src/leaderboard.ts` | `a544c74563649d00-080a1ea967826415-1de65ded3130596d-55f9201475035c79` |
| `paper, market-data` | `packages/pnl/src/pnl.ts` | `c98c43ed66a8718d-8457b8353df2f82c-41da7828b7410e6f-856d4409480369fe` |
| `paper, market-data` | `packages/pnl/src/reporting-cost.ts` | `3c3c27959d19c152-52bde57df8fc5fe6-30beac664fa562cd-946bb6408eeeaf25` |
| `paper, market-data` | `packages/pnl/src/xirr.ts` | `4fdb69bcbb793e2e-cfac78241913aa44-96ff461f015b12b8-e1e2a70ede9eabd8` |
| `project` | `packages/project/migrations/001_versioned_records.sql` | `163b64a963b96472-514706610ec2dd0b-8c67729bd8704b79-800960957a9f6275` |
| `project` | `packages/project/sql/0001_project.sql` | `163b64a963b96472-514706610ec2dd0b-8c67729bd8704b79-800960957a9f6275` |
| `project, market-watchlists, market-listings, market-search, support` | `packages/project/src/repository.ts` | `13e3f565b8e5d732-9463ea3b9c264986-474e51cc8d759b8b-4119d6b59e56b5dc` |
| `project` | `packages/project/src/validate.ts` | `3c5708c9d547c842-bc75a9d2eb36c306-4de74e27e9d4e168-01d001d92e6cd4a4` |
| `nonstore` | `packages/project/test-kit/repository.ts` | `80d1ff251b18a979-e63c6b15e213a523-5fa6da17f0aa662e-e75d5508086403c5` |
| `projection` | `packages/projection/sql/0001_projection_checkpoints.sql` | `04e032798ec9f5ea-a8a766a6741de45f-8795511c4979052b-c6443e1517384fcd` |
| `projection` | `packages/projection/src/accounts.ts` | `a06800faa8f13dcf-f5261eb4c384103f-b97678937e952777-4a67f2e6f173ae13` |
| `projection` | `packages/projection/src/coverage.ts` | `6a5da59fe8073f81-f193fa422b945345-384c88a43247c924-c9d2f32e9c7e72b2` |
| `projection` | `packages/projection/src/holders.ts` | `0ba7a8a9374c860a-97deb5bffe693975-2efff2c80030ef99-8700656846b8909f` |
| `projection` | `packages/projection/src/live-market-rows.ts` | `6c6670160b5bccf0-f52291164a4d367a-1e7caeec9bf3f3c3-68ea347e3555188b` |
| `projection` | `packages/projection/src/pipeline-observer.ts` | `1b49cf0a0ef49671-2e836d88d901ec1c-261a6a4296113c7a-fb7390ce35779a1d` |
| `projection` | `packages/projection/src/pipeline-store.ts` | `4d824df23f847e47-460998269d62431e-87b8c1f5b9d2bf82-1dad30051477009c` |
| `projection` | `packages/projection/src/pipeline.ts` | `de21d55d97a51409-cc748ac4c6acf980-8888706dc036cae7-6f7953ad0ec776de` |
| `projection` | `packages/projection/src/policy.ts` | `3989318e39da0e34-ab0dd851d4edacb0-dc514ee9ba48423c-b7848f904cd69c6e` |
| `projection` | `packages/projection/src/privacy-view.ts` | `89423b33a158a83f-caf06f42bddc6bc9-20aad16d1d73ace7-d9105e24de95bfb7` |
| `projection` | `packages/projection/src/projection.ts` | `fa2c5e4819b0f910-152e4e1ed514a403-65e9384fc4f8b41d-4404759d7b6bbba9` |
| `projection` | `packages/projection/src/source.ts` | `fb35aac683224d17-fb87c0a0642ed9a2-eb40be885f392c5f-611b2e5ca108855e` |
| `projection` | `packages/projection/src/sources/rpc.ts` | `56c47f4e5ade0767-a971047f5ec8e732-dc615eca17bb9b25-4fbe98f2aea02e28` |
| `nonstore` | `packages/projection/test-kit/repository.ts` | `906cf5b9ce7199e7-968afbd7f82ad4ef-92a66a5dfda5b6f0-6bb9133c342d894f` |
| `indexer` | `packages/pumpfun/src/accounts.ts` | `7a29a13752514cae-9d2e3ed85e73e63d-ddc13a01042222db-6b404efa6f4c82d3` |
| `indexer` | `packages/pumpfun/src/curve.ts` | `047b9281a0a92153-3efc8a840f22b135-df1baa9b2f82aae3-9c0fa4f097c354df` |
| `indexer` | `packages/pumpfun/src/decode-transaction.ts` | `543d22d8b087ac0a-70d0a9755328cc97-373bceae8c491aec-bde0afd8dcf589a1` |
| `indexer` | `packages/pumpfun/src/events.ts` | `4a8d0bbc81d70ce3-2dc55df9677a5c3e-fe9dcd5e9b48707d-747db19626614f80` |
| `indexer` | `packages/pumpfun/src/index-trades.ts` | `976751e60454b4aa-93718d18f48e2c12-fa5a889996df6a99-5b12fd035ec8cb21` |
| `indexer` | `packages/pumpfun/src/launch.ts` | `050ff5e211f8b288-fd8d861b35257bce-d1ac6ed35656e72d-9d95e16660ba2e9f` |
| `indexer` | `packages/pumpfun/src/parse.ts` | `99e6f40524e40bbf-ae6ca0701f941292-f05cf43b98a517d6-a966ba49636f4b82` |
| `indexer, stream` | `packages/pumpfun/src/watch.ts` | `f75343532e7f771e-fb4bd544acb5b526-2bb56c3cf8479830-0df97d3f8736cc26` |
| `indexer` | `packages/pumpswap/src/events.ts` | `4a8d0bbc81d70ce3-2dc55df9677a5c3e-fe9dcd5e9b48707d-747db19626614f80` |
| `indexer` | `packages/pumpswap/src/markers.ts` | `079a2bc96ef98afd-db1c51d38a11fef8-9457123017dbd1a5-7ff17c125f4a07bd` |
| `indexer` | `packages/pumpswap/src/parse.ts` | `b367117d8390932c-efea0a9e27ac3b89-4f29a70674917373-abbf8363b0bb40ef` |
| `indexer` | `packages/pumpswap/src/pool.ts` | `2353d76bf77787a7-a20f99e52bf938fb-0fbe272beb3278e8-378cb5a9f4e6c6d4` |
| `nonstore` | `packages/quote/src/disclosure.ts` | `f5e25e3c6fdf1da9-88d8980aefd36e10-ce7a7129ef006b11-aacd87c8bfb84b80` |
| `nonstore` | `packages/quote/src/hash.ts` | `20bfaed97da3c84d-52e895454b148b04-97f6680cab2b3a01-b4244fdff1a55b2b` |
| `nonstore` | `packages/quote/src/interfaces.ts` | `1d39f0b466cb3075-6428e9231ca09da8-7f2e42c6260477f3-40a1566345b5e591` |
| `stream, indexer` | `packages/rpc/src/fetcher.ts` | `68fb30c47e6ec360-98d8c75b57b297bc-5c851aba2fbd7a76-59bfab1f77afcc1e` |
| `nonstore` | `packages/rpc/src/spare-read.ts` | `3dd892656a89c316-18d10bd0d1b9bacf-0ec11a5045ada33b-f69edad929f982d3` |
| `runner-events` | `packages/runner/src/history-read.ts` | `827344bea494b4fe-b7d23dba6fd78d51-b1cdc0d6fda4cd57-db0166cb0162fa8c` |
| `runner-events` | `packages/runner/src/history.ts` | `d210ac4ee1aa6fdf-3c3ee44be9abb2e1-cf04f3a852d6f0db-a37007bdd1bfcbd5` |
| `runner-events` | `packages/runner/src/market.ts` | `cf7e81f72e74cd7b-b550e478e7ccf849-55e5fc01b8565a70-842a940f64c50954` |
| `runner-events` | `packages/runner/src/mint-history.ts` | `9955f97f24acaf1d-a172a2b953bb7332-ad8b69cd34827619-9599f0884d679c2a` |
| `runner-events` | `packages/runner/src/runner.ts` | `aec9bf116ba7faf7-d4a32414fd1a99fb-6fc49c2f01c694f6-e2117e54a21489c0` |
| `runner-events` | `packages/runner/src/scheduler.ts` | `2591de4226ef43f8-c66112570112ac5f-71e7ace37a607b5b-b76dc31d900ee68a` |
| `runner-events` | `packages/runner/src/store.ts` | `f8bd6bb51d6343f1-b46d40401f603003-ca453302df8669cf-d91070666e585c40` |
| `runner-events` | `packages/runner/src/trade-observations.ts` | `27efec0d14560f54-7ce9b8c420673518-9f70f55d3b9d1061-ca61b5dcb5d199b3` |
| `help-content` | `packages/search/src/help-content.ts` | `6650c85a1a60c864-9805c8c87e1e30a7-10fb678b8b680e03-730abaca67fbb658` |
| `search` | `packages/search/src/search.ts` | `a27c8f25e44780d3-c8dbc9f550cedc79-a171ced8a3e6eaca-c85afbbb1f095a68` |
| `search` | `packages/search/src/sources.ts` | `d525178ff00b6bce-decd4f6b584939b2-e4db03407d606c48-b1f8f7a65e8b2107` |
| `search` | `packages/search/src/tokenizer.ts` | `e1bdc9bd5f257615-814bc930da2fdd38-d6562ef86ba0b227-778acb81140cb654` |
| `search` | `packages/search/src/types.ts` | `123d4520848b1cd4-140faf4630b71abb-84b17f95a7858c71-e9d0f8e0fc0b2ed8` |
| `nonstore` | `packages/series/src/index.ts` | `e515e0dc8aa86d51-5682a4433d377a36-a86a34008238060c-2ff4d345d4a9c544` |
| `server-idempotency` | `packages/server/sql/0001_launchpad_idempotency.sql` | `8433d4642ecae699-b19cea3b8a887b43-454ea955c0632e86-3847600166b5185b` |
| `telemetry, api-quota` | `packages/server/src/health.ts` | `176f6d4953221538-27e2f7cc7367f91f-116da017093f7cf7-f49eef5afe0128cf` |
| `nonstore` | `packages/server/src/http-limits.ts` | `8c4c01fc94dbbc46-4f9305bf4ff6034b-cfb17e9902c0bfed-0d35c67a6fa3e60e` |
| `nonstore` | `packages/server/src/http-security.ts` | `40dd4780b487f7b5-e590cdcee92230d6-8e920c0281f75f5f-43dd0807451fdb6b` |
| `telemetry, api-quota` | `packages/server/src/metrics.ts` | `49bcdb8ffdcd4abc-2b0ea4b48b4f538d-6adb4f566118b5f6-f4b952f6b2679831` |
| `api-quota` | `packages/server/src/rate-limit.ts` | `2e35965a45ce307b-9c0b5102e1a058da-3a90e92838040183-cabefe018d3e4192` |
| `nonstore` | `packages/server/src/routes/creator/http.ts` | `084a665ddfbed4e8-da07b3a6502c2cab-cae0079b9a1955ab-3c8dfe7e76ceaba8` |
| `evidence` | `packages/server/src/routes/intel/read.ts` | `a6a229a07dd59e47-8822d23d7edf660f-bb3d1846d0b2b076-39538775fbf366b5` |
| `nonstore` | `packages/tokenpage/src/identity-section.ts` | `3adb674312328418-aa48a57c5ea5e6df-3d377de629f3aaad-9dd48d9c7d99eecd` |
| `project, server-idempotency` | `packages/server/src/routes/launchpad/body.ts` | `f5df4f4efc7f1977-49d59611a93743a4-b31c51b169914d17-5ccb2699726b7b41` |
| `project, server-idempotency` | `packages/server/src/routes/launchpad/http.ts` | `d4e2009d7ef4cf76-4c6eb42ccdec3814-e97241e1d82f80c0-d76a7ef5e418482c` |
| `server-idempotency` | `packages/server/src/routes/launchpad/idempotency.ts` | `4f3663cd06b85009-e9049e09442fe5bd-28a70c362aa865ba-46a690127d7257fd` |
| `project, server-idempotency` | `packages/server/src/routes/launchpad/ports.ts` | `fb733e1bb8cebcb2-3016bb627bd1adb7-c85e14d47c262810-30abc0e8e5dfdd69` |
| `project, server-idempotency` | `packages/server/src/routes/launchpad/read.ts` | `24bcb02521a1f9c4-e05938e225f0411d-23611714c1c38200-40eb9b14a6a3ab9e` |
| `project, server-idempotency` | `packages/server/src/routes/launchpad/view.ts` | `0ce37fd399fdab59-f12f74d3434a87ea-c90fb52d79f8a0b7-5e62236c159254ac` |
| `market-listings` | `packages/server/src/routes/listing/http.ts` | `4cddd73f2bb9b171-02cef49e6a50f74b-00ff48debebb0114-bad3fd123e2efeaa` |
| `market-data, market-watchlists` | `packages/server/src/routes/market/http.ts` | `d5fb2e15a0a4ef14-8a58a6483b82cd25-4ead80d728bd2ae0-a3511014b0a9ff61` |
| `nonstore` | `packages/server/src/routes/moderation/http.ts` | `084a665ddfbed4e8-da07b3a6502c2cab-cae0079b9a1955ab-3c8dfe7e76ceaba8` |
| `notifications` | `packages/server/src/routes/notify/http.ts` | `ed2b8b3021e31153-2eb76da714ceb6ce-7d1dd495d74046da-f01b5c4fad3fdca7` |
| `paper-records` | `packages/server/src/routes/paper/http.ts` | `88ca305e5ad32c53-744c9ffaaebbc00b-d84a0fe134ff85de-a07dbec1b51f9c87` |
| `help-content, auth-bindings, api-quota` | `packages/server/src/routes/help-content/http.ts` | `084a665ddfbed4e8-da07b3a6502c2cab-cae0079b9a1955ab-3c8dfe7e76ceaba8` |
| `paper-ranking-visibility, auth-bindings, api-quota, market-data` | `packages/server/src/routes/rankings/http.ts` | `084a665ddfbed4e8-da07b3a6502c2cab-cae0079b9a1955ab-3c8dfe7e76ceaba8` |
| `privacy-requests` | `packages/server/src/routes/privacy/http.ts` | `084a665ddfbed4e8-da07b3a6502c2cab-cae0079b9a1955ab-3c8dfe7e76ceaba8` |
| `support, market-watchlists` | `packages/server/src/routes/r1/peripheral.ts` | `339fabdd719fd375-6d6887aaf6154391-4b14abb546eadae5-872a333672d48c8f` |
| `nonstore` | `packages/server/src/routes/r2/errors.ts` | `ac74aa3a686c178a-b561eb7ee91769b3-f9f7e061e650be17-9978b4664258031d` |
| `social-domain, messaging-domain, server-idempotency` | `packages/server/src/routes/r2/social.ts` | `5737ea8b40965162-1fbfa9bc6ecda9c9-655af22ad886a8e3-94337d4bf022ecab` |
| `nonstore` | `packages/server/src/routes/search/http.ts` | `084a665ddfbed4e8-da07b3a6502c2cab-cae0079b9a1955ab-3c8dfe7e76ceaba8` |
| `social-domain, messaging-domain, server-idempotency` | `packages/server/src/routes/social/http.ts` | `d1a43f12f83c2ffd-fde395dc330cb5cd-fcd7a3a65b0a2ae9-aca27ccfac0aedd4` |
| `nonstore` | `packages/server/src/routes/support/http.ts` | `084a665ddfbed4e8-da07b3a6502c2cab-cae0079b9a1955ab-3c8dfe7e76ceaba8` |
| `nonstore` | `packages/server/src/routes/wallet-tracking/http.ts` | `084a665ddfbed4e8-da07b3a6502c2cab-cae0079b9a1955ab-3c8dfe7e76ceaba8` |
| `telemetry, api-quota` | `packages/server/src/server.ts` | `f0a168be0d50575d-e463ebcfa2ffef68-62903ff7f6b3cd54-072df3a18953b799` |
| `nonstore` | `packages/server/src/shutdown.ts` | `a7a5b0a0382838be-632990e61347c85a-088399484501f39f-1f9af4c86cd2b8cd` |
| `nonstore` | `packages/server/test-kit/repository.ts` | `80d1ff251b18a979-e63c6b15e213a523-5fa6da17f0aa662e-e75d5508086403c5` |
| `nonstore` | `packages/solana/src/base58.ts` | `1e0930a3dce76c7f-0230f8ef0b560676-e8e2970d0b680406-d5c7f8b2ffcc7930` |
| `nonstore` | `packages/solana/src/bytes.ts` | `ec5243b920b2fd09-e21ab579861fb7df-3b116965af0fd8b9-ceb4b79fca47d055` |
| `nonstore` | `packages/solana/src/pda.ts` | `d7fe10f64f06ce42-fe2697aad4e841b6-f7493caaa893a970-566bdb37b10c61ae` |
| `nonstore` | `packages/solana/src/public-key.ts` | `b0c82373dbc746a3-2748118364bdbde2-ba6d3c5d87dff626-e50b1f2395a1fd01` |
| `nonstore` | `packages/solana/src/read-transport-error.ts` | `4af5c3d9c1bdfda6-63b3e7881add8f33-661232a7149bc2fc-97a33944fdc702a1` |
| `nonstore` | `packages/solana/src/rpc.ts` | `c652563ade81e7b5-e8c928c2f40b01f5-8ffd0ece08e98c10-c63a5d1a53399db2` |
| `nonstore` | `packages/solana/src/token-account.ts` | `9f92738e3df421fe-08190c12fc53f58f-47633661243b33e7-1d30406d70648292` |
| `nonstore` | `packages/solana/src/units.ts` | `36e0e1a33bab445c-a815895d254b588a-15d52752e71e4bfd-951c64731cda707c` |
| `stream` | `packages/solana/src/ws.ts` | `006137572c892614-ca56377836815396-290ac47b63d837fb-a80dc5fdbd28d02e` |
| `stream` | `packages/stream/src/backfill-progress.ts` | `78b38bb43ec90e8a-aa9602c46eb1b8f5-a86875379d797310-a9429c5b33ef9498` |
| `stream` | `packages/stream/src/backfill-run.ts` | `4173213a8264359f-2c8c41375d9dbfcb-23e68af6b2a648bd-f94f8919713a6428` |
| `stream` | `packages/stream/src/backfill.ts` | `c12398658a1d4a93-b9ffd3eb53458b15-98b02dadd72c8547-f2a19513464f832b` |
| `stream` | `packages/stream/src/benchmark.ts` | `85b0ffb09db79d6f-932305bb7e0c6cf3-ef8b66013d9dae48-9372be82e54582ed` |
| `stream` | `packages/stream/src/events.ts` | `b56933327aaf1cc1-7896ab518abb649e-6dfbd07e7aa0cdd5-ac92b20e33566339` |
| `stream` | `packages/stream/src/replay-merge.ts` | `a90a947ba497e003-48c21fc66aa60b9e-53bac97ac579d60d-82b5f32b4f60550f` |
| `support` | `packages/support/sql/0001_case_journal.sql` | `e204695385da7553-c527c5072def7571-c62363e044c490bc-f3bdbf76247443ac` |
| `support` | `packages/support/src/attachments.ts` | `c79788079bd4c066-b34430f2d4a14124-99374cdd95c57231-4b494223386e718d` |
| `support` | `packages/support/src/case.ts` | `a65a79eeb3fe0e03-25f61ebf92d887e7-27338ee353b56114-fc7f8726f36cbd8c` |
| `support` | `packages/support/src/export.ts` | `c5d7cb59cb36c38b-b02414f693b9239b-953630327aff0323-f794ef97e20428f5` |
| `support` | `packages/support/src/repository.ts` | `1519ede81547c63d-cbdfdb2719435af6-80cf31c00e6460ed-8c4c2400c28d616e` |
| `support` | `packages/support/src/routing.ts` | `07078f6867ceeac3-e14aa98aab34521b-2be1598d894db5cc-72c823a930739e57` |
| `support` | `packages/support/src/secrets.ts` | `f88bce62c03f22a1-f4a7f745ff51c0ee-6539c7adca5dac8c-bd428482189ce891` |
| `support` | `packages/support/src/sla-report.ts` | `fedf06b08c043fbe-3d65e869ddb2113b-4eae5e38b95ce527-39652bee8b1e2678` |
| `support` | `packages/support/src/types.ts` | `f397fb80c167485e-5799e84e66c289a6-111b732b418e6e23-6accd8289f02b4bf` |
| `support` | `packages/support/src/workspace.ts` | `0179cf63fcaf31c7-01e7e9ae9c4f1e48-3d0cb158b40d9713-66d5ce277b4c1f9f` |
| `nonstore` | `packages/support/test-kit/repository.ts` | `5ac9d5640799656c-f6d3bcdafd0079ed-901a34f0e1fac96a-b9aedc6855448411` |
| `telemetry` | `packages/telemetry/src/logger.ts` | `ae6da44836782301-7673c360ac3a87fa-1b3e3923263314e8-568d8ecb85d1fc19` |
| `telemetry` | `packages/telemetry/src/observability.ts` | `73ee8d838b2c952a-8b3210bf7d5bff8a-26407e43cdd26db0-52bec21c0fc4dcd1` |
| `product-analytics` | `packages/telemetry/src/product-analytics.ts` | `05322cc77a1d60be-0612646511f37ff7-4c02481a7c3ab7fd-cf3c2dc2a6e1f800` |
| `product-analytics` | `packages/telemetry/src/product-metrics.ts` | `91612e573e27d586-e92a6f06b951a9c9-3bdb7191bf398d56-55ce91ac14dee913` |
| `product-analytics` | `packages/telemetry/src/product-sinks.ts` | `fd29e40995c1a1cc-db5731044fc5918f-789203445bd75be6-93465b45aac5cb1a` |
| `telemetry` | `packages/telemetry/src/spans.ts` | `90bd63b825d6aec6-ce02905718948e6d-a608194c1511d01a-39abd9f27f07ac4d` |
| `nonstore` | `packages/tokenpage/src/page.ts` | `cb4f11eb78cd5f19-4bf357f6732cf13a-e79e506cb1ead23d-130b1bcf3c9e17ee` |
| `nonstore` | `packages/txbuilder/src/message.ts` | `2bf109ea4c4f4b8a-ad5b30f2d6e4fac2-9e64e368ca4d4eca-6d1a4ff3804cf4b5` |
| `nonstore` | `packages/txbuilder/src/signer.ts` | `43d491e813ac7806-7f1e38fc1264c605-eb03a762808f3d40-f915a230f16cc9c1` |
| `nonstore` | `packages/venues/src/axiom.ts` | `7d33806b2bf3e344-fb075ca063c2649c-4a6a040652da3b2f-2a8e7d99b010ba32` |
| `nonstore` | `packages/venues/src/backpack.ts` | `58ad42b307566ae3-18d77c6ea82a4939-dfc3a3036847dc38-6ceaf6ab3eac69f5` |
| `nonstore` | `packages/venues/src/birdeye.ts` | `9e897b5c75a12de3-4f0b46fe5ba9a358-ddec6464fb9985b7-b16408c0c38a7a7f` |
| `nonstore` | `packages/venues/src/bonkswap.ts` | `0825b5662f815449-0b7afaf0ef7bd52b-36a3924b9efe73d7-c089220814b6a88f` |
| `nonstore` | `packages/venues/src/boop.ts` | `817ba7e219dffb31-e35e465a8a7d5892-464f381645a5d4c0-a807d00a60bbc40b` |
| `nonstore` | `packages/venues/src/dexscreener-pairs.ts` | `fd44505ac7f9cb2f-4a639d5df58da36b-6b2868543401c820-5db12d5eb28955fc` |
| `nonstore` | `packages/venues/src/dexscreener.ts` | `206b8127be61a5f8-7521f70cb1bd1326-b6fe9f6b29cb9967-7cc49fe64eb49be2` |
| `nonstore` | `packages/venues/src/fomo.ts` | `c175a6f11b60ac1d-926df0fb25abaf5b-530ebea764188e8a-0e3977fe2c1dbd30` |
| `nonstore` | `packages/venues/src/goplus.ts` | `9aff5ddffac31f7a-b52f34f30169a268-a83eaebdac97805d-f82bece3c00408a0` |
| `nonstore` | `packages/venues/src/helius.ts` | `ea619826875e84e1-d5dd7992ebd476cf-e6f63e4fe2dd6d2f-2351bf24fcf2b9f5` |
| `market-data` | `packages/venues/src/http.ts` | `f018f99b49307ce0-fc613cedd1c00a5c-aa91d7c1df39609f-5e6e884e9218acc3` |
| `execution` | `packages/venues/src/jupiter-swap-v2.ts` | `e625cfb6993910cf-cc8fb5b8e837ee47-1aadbc777b09fb27-ddfd1947bb1593d2` |
| `nonstore` | `packages/venues/src/jupiter-swap.ts` | `6522cea8fc30fda0-15fc27d94f7cbf90-9c4ac8c9f48bf906-fc3821620e075dad` |
| `nonstore` | `packages/venues/src/jupiter.ts` | `3943ba132ef0ab08-aeb766c07ec04456-24737475d0f2ef48-fdc18bf0dda3bc46` |
| `nonstore` | `packages/venues/src/launch-graduation.ts` | `a07d8951fb3018c1-cf978f3aad7452a1-ccb27e3937eacbdc-63627c8615f00fe0` |
| `nonstore` | `packages/venues/src/launchlab-graduation-observe.ts` | `f3aa90c4b862b22a-3da136e9d097730e-33bd5121a8a3bf82-78f1e337d9a51ad8` |
| `nonstore` | `packages/venues/src/meteora-dlmm.ts` | `4af87b7d1fb2ccb0-d8b2053c9d6b3aa3-b419fe88664b65c9-5c9fe56c1ae73909` |
| `nonstore` | `packages/venues/src/moonshot.ts` | `8b3716ef4c59debc-89c8b01dc1594763-eea5057c755ae9a2-accbd9b6b19b2b02` |
| `nonstore` | `packages/venues/src/orca-whirlpool.ts` | `3630cc23d021e36a-9604e2dd03669a7d-d9aad98e28bd3e36-cf430da31df9420b` |
| `nonstore` | `packages/venues/src/pumpfun.ts` | `8f4ea98648becf28-4951bc067b0701aa-8d6063f40054e83a-b411015ba5e30b32` |
| `nonstore` | `packages/venues/src/pyth.ts` | `6748c7f374dd8d9c-a891be1a82417d52-6705c4eac2fa871f-2d065f7652da8728` |
| `nonstore` | `packages/venues/src/raydium-amm.ts` | `03ac563b2fb24104-e6c2e8c7d7222941-3aa714ccdbe16861-decc4caacde7405b` |
| `nonstore` | `packages/venues/src/raydium-clmm.ts` | `8d105d27dc8ee52e-ac2ca4b3d828f7a6-0090aed4d86cdba5-18e117bc563a95bc` |
| `nonstore` | `packages/venues/src/raydium-cpmm.ts` | `ec1ac473f3cd90fb-24f5330abc6f00fa-c492f484987de564-1baa24686608b399` |
| `nonstore` | `packages/venues/src/raydium-launchlab.ts` | `3bf9efec54e8a1e6-2ba3ac7675d80785-c5c9b40c3a7ac0c4-6f6dfdfeb43a5171` |
| `nonstore` | `packages/venues/src/raydium-migration-events.ts` | `15ada1d27cac361d-64063fa521bf2d2d-517add49b5d27e2b-36cb16442df5af7b` |
| `nonstore` | `packages/venues/src/types.ts` | `f15ac57750f7d955-42f010b384eaa72f-7fee5162d7488674-a2eff2af2e3a0ad9` |
| `nonstore` | `packages/venues/src/volatile-tokens.ts` | `4ac2323a4c9e99d5-6416f778d5b20c3f-73a1a32024d9e90d-3d8921401f6ff79b` |
| `wallet-portfolio` | `packages/wallet-tracking/src/portfolio-privacy.ts` | `418e1108b87cb671-d00fe87ee8224741-90760bb30effe330-b816107a08b9b05d` |
| `wallet-portfolio` | `packages/wallet-tracking/src/portfolio.ts` | `4c513cf2a5799c67-3236d8e068934d2c-34ac5861989d970d-5e924418d5a51f9e` |
| `wallet-tracking` | `packages/wallet-tracking/src/store.ts` | `5529458f9f15f7b4-2dcfb4ee7fe36e5d-c871b57ef2c6e0a8-ab9658429c8dfdb8` |
| `nonstore` | `scripts/arch-graph.mjs` | `1003c770f09d46b4-57d46d96d5f65257-787bb2a5cbedf43f-ec4fce4727c41e6a` |
| `nonstore` | `scripts/audit-agree.mjs` | `b0e760147f4747cf-e2d701719cc70f02-ea1daeb1474652be-8d40df8297f4eb4b` |
| `nonstore` | `scripts/audit-regressions.mjs` | `daf41065a2e84a02-46f8f989537cfcbd-124b35d98e936bb1-97ec74025eb0d0b4` |
| `eval-cache` | `scripts/audit-sample.mjs` | `2133fac7ce3ca8c9-6e147ef7f8eef3f3-8ef747e151372ef8-53d4a70f08c1fe4f` |
| `nonstore` | `scripts/audit-status.mjs` | `f3c208b9cad605ae-614a9debb3430ea5-a0be8b09e8be2312-bb7531cc8ede022e` |
| `stream, cli-cache` | `scripts/backfill-demo.mjs` | `63dc578125141745-12c6b915211a8e31-230531e19370c42a-15a091c8726e2c78` |
| `nonstore` | `scripts/bench-api.mjs` | `a8f2943ace0197fe-f5e3aa8cc82b8f92-2b4596765708292e-5a510235071ca0fb` |
| `eval-cache` | `scripts/benchmark-dryrun.mjs` | `137fe9cd4cf1f7a4-fd63b316662e6bd7-09de09b199e8fd63-a7072c049fff78bf` |
| `nonstore` | `scripts/blockers-check.mjs` | `9ec3c13f26bd3834-0c5457bdb238508d-96f9646393d6de8c-331e8af59d9375c2` |
| `eval-cache` | `scripts/calibration.mjs` | `bdef0fb0e2fd5376-9cfc9293b99a4023-13214476a8625774-0ddd2c169a1fd522` |
| `stream, cli-cache` | `scripts/capture-tx.mjs` | `2ad2f5978b8742ee-7c3e56037f54c7e8-cc905b819ac3dc72-7eb0fb81002ef4db` |
| `nonstore` | `scripts/check-all.mjs` | `4f935caa41dc00db-718f570ea140f501-489d8b72d9ca8a6b-15c27925e6073f52` |
| `nonstore` | `scripts/check-commit-scope.mjs` | `039505320449289a-dd82a889b4fbfa0b-704e9aced97e14db-b2139506f47dbde9` |
| `nonstore` | `scripts/check-frontier-boundary.mjs` | `9745f9c55ca3f8e4-9218de7b261bc207-7438191e538a0dd5-9a88142f194c012e` |
| `nonstore` | `scripts/check-protected.mjs` | `d1c8bf6d243974fa-6ac8fc518e2c9c75-8963d76db296c708-89aab8458e0e930c` |
| `nonstore` | `scripts/check-recorded-fixtures.mjs` | `4d1f25fe2c57fd3f-f0e892da043c9942-5208f940bb329cc5-01c46205e60ed62b` |
| `nonstore` | `scripts/ci-workflow-schema.mjs` | `e8d5a8eb1f85584f-d1eb4875c5bacd90-09a77d5f5c8e0cde-f5674e06ae68d75c` |
| `nonstore` | `scripts/claims.mjs` | `67a4c5a8430b44ed-ef7a2eeae142994d-37a640a4324141c7-ab54855463c631c4` |
| `nonstore` | `scripts/cli-check.mjs` | `4d0c5e6a171bd46e-0f87caa09e4844bc-3f05d0f64b0c64c9-8946b37d74dc0f10` |
| `nonstore` | `scripts/compliance-sites.mjs` | `3c7db9f60573a0a9-c000897c0f245e3c-4a33c0ce45ce6ddf-530c86c834668c3d` |
| `nonstore` | `scripts/commands-doc.mjs` | `448f67503a489ace-277a9fbb6613a3c9-aaddacda8a21226e-e2947681a79faef6` |
| `nonstore` | `scripts/counts.mjs` | `f1fc53077483ef77-042c2d218d74fe33-df5f3219eb1aee6c-85d5549fe76a2afd` |
| `nonstore` | `scripts/dependency-check.mjs` | `2bae411914fd097e-d664b45bdc320bc1-d37c5f395b261179-9803249293970884` |
| `nonstore` | `scripts/dev-server-r1.mjs` | `e719dbb2ec416531-ea81a76e87eb8c65-84f0fb36f28bfa65-267325a77fcec273` |
| `nonstore` | `scripts/dev-server-r2.mjs` | `9102aba3cfece55d-e74d8f10554dcf46-dcd429f99ef86ff9-659413f0d56a41f2` |
| `nonstore` | `scripts/dev-server.mjs` | `b65639bd815f9482-b71d55b57c316cb8-fbf4797c30b455ee-e7ef012b004d7132` |
| `stream, cli-cache` | `scripts/discover-tx.mjs` | `7ee0aca6e66743ec-f20c02ec30a6605d-5b1afc956377d5be-88ca218dc0eaadf5` |
| `nonstore` | `scripts/e2e.mjs` | `ff3c690a1e30c120-0309856e380c851f-4333bf29aa7b7fb3-1449d16a57472343` |
| `eval-cache` | `scripts/eval-holdout.mjs` | `30665268e8a0180d-74e9325c0805ed9d-f6e93bf192a6b58c-8b6c0b954e448e81` |
| `nonstore` | `scripts/findings-refs-check.mjs` | `c980fa09e0a5a49c-b1d5d3bbf820ff71-5cc29fec2caf602a-7ba16e67172cc0fc` |
| `nonstore` | `scripts/flaky.mjs` | `da1a99a14798a597-d5488c8802217fbf-466dbb7c9123633c-3eab04f1b3935731` |
| `nonstore` | `scripts/gate-mutations-early.mjs` | `c64a08e448553ae2-5f2c17ea8c4995f7-55c2e103f79968bf-9014d1b168da1b7a` |
| `nonstore` | `scripts/gate-mutations-late.mjs` | `a453485f95f7296d-c37d2886f8a38abe-a62b4f1b11055a84-6f63b2ab9879fa38` |
| `nonstore` | `scripts/gate-mutations-middle.mjs` | `350b7918d626e522-7d8652a83b10080e-71bde88a0da21d1a-49d2c977582a79eb` |
| `nonstore` | `scripts/gate-mutations.mjs` | `1a3f82597b6dfa49-12c02e3df4383f7a-1f5523213c1ecd9d-e0af7a19804ad48a` |
| `nonstore` | `scripts/forbidden-source-check.mjs` | `a5be75eb0b38e597-f485cc736d6e9f97-4641b20c144ab25c-17118481a31bdba4` |
| `nonstore` | `scripts/frontier-status.mjs` | `8daa1d17742bd1c2-04bc42d96d87b6b7-ccaca6683a9f9759-8225d87001f084e6` |
| `nonstore` | `scripts/frontier-todos.mjs` | `b8f63c8e875235f8-416e37700b269d5b-92fd16fc33ee4491-23a329b7545127a7` |
| `nonstore` | `scripts/gate-timings.mjs` | `521b00fa04ab9395-b42d10a364b2240e-0219ffd2e54f1079-a55583434881fa7d` |
| `nonstore` | `scripts/gen-api-changelog.mjs` | `f5c4c1681c1650ab-ebd13050c0f6c288-ae02300622050886-7555d76b4b2c7e3d` |
| `nonstore` | `scripts/gen-api-client.mjs` | `b3818a338265934b-11c0c90b77fe8077-5ffd34ae5793d9c2-dab242865c274271` |
| `nonstore` | `scripts/gen-api-docs.mjs` | `ccf69c1d4555de9b-7fc1c3ee2fc79c3b-7a0f56e3b3ed9b06-6b43251977d4703b` |
| `nonstore` | `scripts/handoff-index.mjs` | `dfb64cc79a867527-c320566604d9bcdd-380fd3e74cdf5dac-abd4727eac56e34e` |
| `nonstore` | `scripts/history-pins.mjs` | `f81673b70a292aa6-cfbafa17d6962143-aac07067c92fab3b-c4e00a895fae8afc` |
| `nonstore` | `scripts/i18n-check.mjs` | `67e119e0a62e9b8b-77c584d78455f4b0-b090d04748fe9d61-40cd683d6ef7da31` |
| `nonstore` | `scripts/index.mjs` | `683a0f4dab94bfe2-981d2e410c6aa2b9-0851410ba46bbab3-eebbdf96783c37b3` |
| `labels` | `scripts/label-capture.mjs` | `be27452bed030c63-17fdc44a6d29d075-bf7ffa9fb9068bf0-c9167bf1c4da25eb` |
| `labels` | `scripts/label-decay.mjs` | `37d365e41c6ce4f3-b0bf6861fd9a288c-e9d4aa87b2e0a419-5cac8f6a0cde98ce` |
| `nonstore` | `scripts/ledger-refs-check.mjs` | `ce3e9ca833a0f544-0e72f2ab1c3c184f-ad8f11bf4fd07316-3944415c3b9aef62` |
| `nonstore` | `scripts/licence-check.mjs` | `8f4f38e9b02fb50b-2a75335e39d9123b-5fde79004a5969cf-9030292b4efd3f6c` |
| `nonstore` | `scripts/lifecycle-doc.mjs` | `3c0c665b6b408c4c-47abe04d5a19ee89-40fbc7eac72c73e3-5fb1a618a77d7e08` |
| `alerts` | `scripts/liquidity-watch.mjs` | `d0bbd97d470657e9-9625059966cc4fa1-05348402ed3abdb8-c408c2647e87c188` |
| `nonstore` | `scripts/map-check.mjs` | `d018794834ac07ff-8cac26763b859bc0-ef8e1124952020ab-2a06279beeca7754` |
| `nonstore` | `scripts/matrix-check.mjs` | `dffbd15a668600ed-2493eccc0a69af36-b1bd91cb511636fd-052cb5669495dcd3` |
| `eval-cache` | `scripts/matrix-offline.mjs` | `36c6f858ed19232b-b90405eb6450e781-e627b1d2b6dafde0-ecfcfd587b85f1b4` |
| `nonstore` | `scripts/meteora-offsets.mjs` | `a787f967c12c3dba-b307d99e4eec7617-b4653f46a56d36b6-1e3a63907a0f396d` |
| `nonstore` | `scripts/migrations-check.mjs` | `5574256495b7cf8d-5a9b3e6696b64442-1846659db407c54a-8d49da85dba281f7` |
| `nonstore` | `scripts/openapi-compat.mjs` | `e2460d7b59a9f726-59f105640190642e-c5c4a4f2263ad5ec-9a5d4f018a4d34bb` |
| `nonstore` | `scripts/openapi.mjs` | `20bf1a55acf6724a-4f748a798a34c495-44a0771f40c88539-ff072a41ef639816` |
| `nonstore` | `scripts/package-readmes.mjs` | `b63f8b8fbb34b5ed-fbb33e74ab868762-aef19d893356db6d-8cda4e681836205f` |
| `nonstore` | `scripts/package-sections.mjs` | `95f2164545db1168-41ce6a9a851d89aa-f83ebb3326a0bd67-31344e16da3f4269` |
| `nonstore` | `scripts/ops-status-metrics.mjs` | `d428ed8bb21b9d0c-2741f12bb9a9c822-b0e6a6c89688a00b-06268e42dfe57b35` |
| `nonstore` | `scripts/perf-budgets.mjs` | `9281683634cae212-fbe0c4b03ed398da-2658dd8058b1b4b6-6da03b0ea484acd4` |
| `nonstore` | `scripts/plan-check.mjs` | `b09162b373540fc6-f854bb9061a569e0-2eb94fce3501424d-d25c62f684173924` |
| `nonstore` | `scripts/program-drift.mjs` | `f51df520c7d860a4-aa1e52745722d1e1-11ca7e2d9470317a-739a072fe1069bdb` |
| `nonstore` | `scripts/project-docs.mjs` | `55fe99227dc1b342-1a3125d17fd49cc8-53a708dbb981e05d-f832d566caff8439` |
| `nonstore` | `scripts/r3-audit-status.mjs` | `ccd216969aef5d49-87dd72c1afeaa272-823f006c38be1407-b23e51d522168b6e` |
| `nonstore` | `scripts/ranks-check.mjs` | `b0d8c145d1bfbea2-3b84bd060e522059-97295928bd5dcaea-3d2d7ea5d2f2e84c` |
| `stream, cli-cache` | `scripts/record-rpc.mjs` | `7c0835baa74833a2-57ece9230f4fa670-9af11f4cc54f256d-8ee1cb0dd1bff3c8` |
| `nonstore` | `scripts/recorded-corpus.mjs` | `a16010dd51713102-d69176dc89460159-88c408be19d5afbd-3e50867d4acf1d76` |
| `stream, cli-cache` | `scripts/recorded-tx-check.mjs` | `f5a4efd8e5d1932f-c5e5c2c4c3f78fe5-8eb448162fbe4e02-f47edf5ffddd62a3` |
| `nonstore` | `scripts/register-git.synthetic.mjs` | `eccc18b9dd1417b9-e92732106accc9f2-ab696c0b12fce9e6-6bbd3439d451d8a8` |
| `nonstore` | `scripts/register-self-row.mjs` | `38a68a006fa06f9f-e22a8af6e03e34b5-dbc5cd7352e0c6fb-1497f9e6f78d0095` |
| `nonstore` | `scripts/registers-refresh.mjs` | `735d36fb6292d8bb-670653e5a7092c9b-c7e5f10d26c7586b-2482e35fe6f03159` |
| `nonstore` | `scripts/review-surface.mjs` | `5c69c23d0cb91278-c6d5a3cbea7fde93-3a3141ca33a4bc7c-30ce7e16d7d0a46a` |
| `nonstore` | `scripts/recon-decisions.mjs` | `724a0451150379e0-23d41d1bc9b8b09b-2f362f78a14cd016-117959fe426d46c6` |
| `nonstore` | `scripts/recon-fence-sites.mjs` | `b91b9a5bbcd1a710-4fdf935f89282d84-3acbb7ea6cc655ff-da8b6e038465f18a` |
| `nonstore` | `scripts/routes-doc.mjs` | `ff221a06e6c12619-5ba12c52c86e5c6c-c6a9b0c1fe28b421-22474bb29259b62f` |
| `nonstore` | `scripts/runner-preflight.mjs` | `eca8533342ab0c3e-3ce16689a6442bef-02c0a6f4dade74be-fd709bc3d7378efa` |
| `cli-cache` | `scripts/sample-launchlab.mjs` | `581867411c6841f7-94ef5377c4e65104-6a150b6348d7689a-4517f44554a5f8c5` |
| `cli-cache` | `scripts/sample-launchpads.mjs` | `581867411c6841f7-94ef5377c4e65104-6a150b6348d7689a-4517f44554a5f8c5` |
| `cli-cache` | `scripts/sample-pools.mjs` | `08bfc6c4ed7d74a0-4aaf67f984625f71-c96672de6b0d9c17-96767a6737be6805` |
| `cli-cache` | `scripts/sample-pump-launches.mjs` | `581867411c6841f7-94ef5377c4e65104-6a150b6348d7689a-4517f44554a5f8c5` |
| `nonstore` | `scripts/sbom.mjs` | `2283dd258cc77318-bf7ed06813d8c8b0-19045b82df0bd88d-1b090065e0690d88` |
| `eval-cache` | `scripts/score-authorities.mjs` | `a8803d18c08afee8-8e54fd1aa8393f73-32ecb54a38e4ffac-cf73ad2aace1d5dc` |
| `eval-cache` | `scripts/score-combined.mjs` | `8fd3521d392dff2a-1c2c0cb6d7996415-66e96db0c963b108-f1ae4e23935345d2` |
| `eval-cache` | `scripts/score-holders.mjs` | `543f8771d7ef723a-7705eaee49d5fefb-93cc3a26327649c5-dacf60e09e209cb6` |
| `eval-cache` | `scripts/score-labels.mjs` | `7d6ee1136908fc0d-8d37de15b40cd998-3153300d39c32edb-5b2493b45e8aeeaf` |
| `eval-cache` | `scripts/score-owner-count.mjs` | `bef2465e506ab6e5-82afe72857532bfd-7fbf77d4189c6724-a9893017b221f539` |
| `eval-cache` | `scripts/score-queue.mjs` | `212f65653d0b9fb6-e074583392994933-7ea18696fbfa4965-49a85b12e116e379` |
| `eval-cache` | `scripts/score-signals.mjs` | `d652a94ca61b490f-a126f861b7f300af-1efe77943f6feb89-c20569136b4e9e92` |
| `nonstore` | `scripts/secret-scan.mjs` | `3862c37d162aecd0-d860bada6ae7099d-b8da36dc6b40d905-63d520e1f53fcb94` |
| `nonstore` | `scripts/security-scan-io.mjs` | `1fa39748ae287b1e-d9f1be38d11fc5f4-01e1e1c7e1b5b187-c05f757c848a5b21` |
| `project, privacy-requests` | `scripts/seed.mjs` | `0df1f98f0573d7d5-00a569e8dc6493c5-55de5cf808fd2170-fa314c6f2ccf370b` |
| `nonstore` | `scripts/selftest.mjs` | `09d998125b500091-ff2d940a69809660-1c3998364792731a-9e5f26bda0d09ab7` |
| `nonstore` | `scripts/serve-args.mjs` | `2476151283b672dd-4509ec54462829c9-cb75ac1c8f34ff6a-4c36dd1fd83eb765` |
| `nonstore` | `scripts/serve-doc.mjs` | `4bd7ad57b8b69c49-6639de60aea08046-6c54a5a3b65dea38-b0e41aafafd991dc` |
| `runner-events, auth-keys` | `scripts/serve.mjs` | `710d9c4a71816be2-3c1d53f2dd302f37-3d6d8a3ebd2831b8-5e4ef53d6db38916` |
| `cli-cache` | `scripts/source-probe.mjs` | `78f638c7ad894deb-38ff5eaa31e8aaac-e3903b4749256e8b-9e88e3b77e851a90` |
| `nonstore` | `scripts/skip-record.mjs` | `8bebbcbe7daefbac-bed761f24666aaf4-0c27e4dc31c78920-70bc69588394ba16` |
| `nonstore` | `scripts/slo.mjs` | `4126345d1c07be6b-b86b29dce0e58acb-1deaff8cc2bf7ff1-e2c97ce4d98e76ee` |
| `nonstore` | `scripts/source-rows.mjs` | `b6215c77c268ba32-8fad09f2523e1336-3377474b9c49e63e-2a05eeda0f0b006c` |
| `nonstore` | `scripts/sources-check.mjs` | `3fd60b5b34f2919f-89657fd5dc803501-464f3bf13f1d05c3-7b8ea027972ebab4` |
| `nonstore` | `scripts/supply-chain-inventory.mjs` | `99ced562dae26b27-10787933e632b175-0ec3a6367920827e-5c03aa2aa511da84` |
| `nonstore` | `scripts/test-reporter-pinned.mjs` | `1a7516b5aca9894b-bbbe70b749e41943-f30d472d0e8c5b0a-92dabb90b47635c1` |
| `nonstore` | `scripts/test-todos.mjs` | `2a502ad877fba2ed-aad78b4914e56e93-15f270749da2cb34-1572ab12f998bff1` |
| `nonstore` | `scripts/tsgo-canary.mjs` | `3a9f03f40bd13527-2e8d8b5443fd2825-08cdf6e978c8ef5a-7adb0332c3013788` |
| `nonstore` | `scripts/unverified.mjs` | `0bab277110d0fd38-c3d9698664c7ab87-3add835d20274170-ab2c9b5c681a4465` |
| `nonstore` | `scripts/urls-check.mjs` | `0a5d33a9ac263255-2f72000caab10a54-dd1276fd6999cbbb-36180117845155d2` |
| `cli-cache` | `scripts/validator-send.mjs` | `c0e93bf2ab20c309-e29ade59ef2bc1c5-ad4040c39e020a1b-6b3c833521d25c78` |
| `cli-cache` | `scripts/validator.mjs` | `dc3e2ad7bd8cd70a-30051092f2072686-fe8909a3444120ff-e19883783cbd9646` |
| `stream, cli-cache` | `scripts/verify-chain.mjs` | `aeb0c2fd21d3230c-787f050fefbdd157-62a016decc82062b-6cdacc62d514aee4` |
| `nonstore` | `scripts/verify-index.mjs` | `7771f86bd2c4603d-9f4ac17a8c9fa5c4-c5e400484fd94234-1f4001e4ccb4edd9` |
| `nonstore` | `scripts/verify-meteora-idls.mjs` | `fb12fdcdc0ecf300-9f712d2aca9f336d-d384639c4fdd03a5-e19bfd6c7a4fe06e` |
| `cli-cache` | `scripts/watchlist.mjs` | `6e2eaa087fdf4cf6-78913b028de49907-5e1c8f31dca3b039-e31c97a1395849f2` |
| `nonstore` | `scripts/with-tmpdir.mjs` | `33a276367c6cfe70-8e92e8c0b0f6da24-eed88e2efcf8d466-e599cc0bbfbdb02a` |
| `nonstore` | `apps/web/src/app.tsx` | `6d89e5c5797957c7-50143e5d60f73bd9-2e56010c0bde5912-07b9c914f5eb6212` |
| `nonstore` | `apps/web/src/case-trail.tsx` | `cb9b4bb89f624849-69d4b60ac8bf9100-587170fd44b68d69-9410832634d41215` |
| `nonstore` | `apps/web/src/components.tsx` | `4eb0abf3bc8a4e2f-000c35d2e6d111df-6eff3dbe549c7201-8f49013337f12264` |
| `nonstore` | `apps/web/src/lifecycle.tsx` | `221ec408c380c909-1ef919899835dcaf-e7ebeb675e69a076-356c61289e021088` |
| `nonstore` | `apps/web/src/observation.synthetic.ts` | `32527ff18920776b-c6ee859ccbcba289-7060c536a12410f1-f394d1c2d763d07b` |
| `nonstore` | `apps/web/src/contract-screen.tsx` | `d51d8a84481f432e-ba0b960d22b082f9-13afbc0ae5b61c76-8d29ac1074417674` |
| `nonstore` | `apps/web/src/intent-screen.tsx` | `80b4da387cc880f3-f55c367e35149fe4-a7a353b22bda5564-a404861d2abec780` |
| `nonstore` | `apps/web/src/preview.ts` | `70e51f56518689f9-e3460269a1c532d1-4ff39bee0c51cf5d-72b5b0d86b5ca451` |
| `nonstore` | `apps/web/src/release-two-fixture.ts` | `53195cb494010e29-c9ea636a8f5da149-592f4c0fa3ea14e0-5ef9e8e2cdb85c77` |
| `nonstore` | `apps/web/src/release-two.tsx` | `b1eebdc4ab45e21f-6088ff0efb97166c-af60e2ac388740ef-d02bbd1576717a39` |
| `nonstore` | `apps/web/src/screen-witness.synthetic.tsx` | `fde3dfb0cc4c70c2-1a5031d7e1e4dbd3-6e24129c977a5455-2aae75019135671e` |
| `nonstore` | `apps/web/src/transfer-review.synthetic.tsx` | `bdb2ff1d49174622-01f712cd574ec79e-e07b0fdc3624fcef-a409a37db359304d` |
| `nonstore` | `apps/web/src/screens.tsx` | `c882451cd7eac026-c83050d996125aa9-d80f26ea7771efac-1a426cd257784e47` |
| `execution` | `packages/frontier-compliance/src/review.ts` | `f7a2df508394a5ab-e9a5b12cff868e19-d38090562998cd68-1cba12b8acfa324d` |
| `nonstore` | `packages/frontier-gates/src/cluster.ts` | `943d984901d6d895-e7656b3db330ff6c-c68de7e233d5496b-bbfab656d1f22481` |
| `nonstore` | `packages/frontier-gates/src/decisions.ts` | `868ddd953d39e131-979b198d6d835198-3e1d90b331f4e1d1-118eff64d75cbe57` |
| `nonstore` | `packages/frontier-gates/src/errors.ts` | `fa85d20e92b34be3-00e25cc2d8afe794-c58d162b981eca46-02d2bc32e5f1cab4` |
| `nonstore` | `packages/frontier-gates/src/flags.ts` | `82596a5729c5709b-40041f692b249bfe-cb2ba0b849bea8e1-3b767403da379ccc` |
| `nonstore` | `packages/frontier-localnet/src/harness.localnet.ts` | `fb687ddbb4220109-18e250be39c6c687-b85e05696acfb855-e0882bf185b9bed0` |
| `nonstore` | `packages/frontier-localnet/src/selection.ts` | `cedeab76588ee782-e5a65c0748cc9fbd-5e58de8a22d7a17e-e6ace8870b2d2323` |
| `nonstore` | `packages/frontier-gates/src/keys.ts` | `d416c956d93328a3-d4e6d5ff963bb0ac-e6bc81c258456a98-040ce67465dc236b` |
| `execution` | `packages/frontier-reconcile/src/alerts.synthetic.ts` | `d23cae02ec530c8b-b8d5a7e3e962c9b9-6964853033378ba0-95ad4f0a0b292874` |
| `execution` | `packages/frontier-reconcile/src/journal.synthetic.ts` | `59ad71b8167fdd46-e1ed9f3ba0577721-1ab6023ae8d27736-21ac3076087479d9` |
| `nonstore` | `packages/frontier-reconcile/src/model.synthetic.ts` | `82eda85a442fa730-fe31a11e1d1cd73f-39f0e73a4115bb4c-2e1196bb18e5242e` |
| `nonstore` | `scripts/frontier-reconcile-kit.synthetic.mjs` | `a07e0800e4c7d31c-d89405a4ea15ac57-f19a86d6f539e7ec-465a913067e3c671` |
| `nonstore` | `scripts/frontier-reconcile-mutations.synthetic.mjs` | `502599ae7c78287e-c6b7aaa7219a3797-d34b874fd57a9b00-f9f9736798f80eb7` |
| `execution` | `packages/frontier-fees/sql/0001_f3_consent.sql` | `0ea48bac8e0625bb-26570a801dc6a8c3-8049b5bf2e09fd53-84733ad69d989889` |
| `nonstore` | `packages/frontier-fees/src/consent.ts` | `3239e863b796b254-8c6e4f3d8d85a0cc-1cc44b11538674b5-f391299bd850326b` |
| `nonstore` | `scripts/frontier-fees-kit.synthetic.mjs` | `c36d783c3b956bc1-696638bcb4688e8a-71c4bc7973dd49ac-44a388bb6fa2b303` |
| `nonstore` | `packages/frontier-fees/src/outcome.ts` | `fcb641ab3c4e189f-1e8eba8ce053c2ba-b0db7ac68c1a2cf1-2d25f0753843b418` |
| `nonstore` | `packages/frontier-fees/src/quote.ts` | `c44a842118549375-a6446d8abce9e364-5f06a48cbd9ac8ae-1991afcab1a3a06c` |
| `execution` | `packages/frontier-fees/src/store.ts` | `9e0327212df70173-3d8604bc90a429ee-26798d0a3e01f45d-2fee3afa984f9266` |
| `nonstore` | `packages/frontier-fees/src/waterfall.ts` | `26c6f6b09a395877-7acc11210ab35480-69767299ba9bb6f9-869969c67eeba149` |
| `ledger` | `packages/frontier-ledger/src/clock.ts` | `42bccf29b54d6537-76b7ee77e6ae5e32-94094a8fb102950b-9063ab03779c4283` |
| `ledger` | `packages/frontier-ledger/src/holders.ts` | `fbea1bb51508e837-b53e180a54a6c260-4180a8375f493e85-c620e7e74182d161` |
| `execution, ledger` | `packages/frontier-e2e/harness/file-journal.synthetic.mjs` | `8983246f81e4436e-55513632b519a71d-87307747a1a6f13e-4d664271d980fb18` |
| `execution, ledger` | `packages/frontier-e2e/harness/recovery-harness.synthetic.mjs` | `b76d7067b6148071-20cace09c13a839b-0f19f4c4206a6c9c-296cf4b29d93b114` |
| `ledger` | `packages/frontier-ledger/src/recovery-state.synthetic.ts` | `14b2e28c723dc964-5702b65ef4b8d4a7-39cfa197faa20afe-4bd9dc6125f4ef69` |
| `ledger` | `packages/frontier-ledger/src/replay.ts` | `b1ad06632e841c24-a4b1e33a90a3888e-83bcfa0701ba3645-30106e994c9b3283` |
| `ledger` | `packages/frontier-ledger/src/alerts.synthetic.ts` | `95687076faee85fd-ea870085b45996a0-cf1a7bf610dd3f59-4df6b91e61b4e7ad` |
| `ledger` | `packages/frontier-ledger/src/session.ts` | `8ad5d72b6d066c38-b9c2f4cd33c51b20-56ce97c11c5e821f-255bde953fd0a47a` |
| `nonstore` | `packages/frontier-solana/src/conduct.ts` | `d5da80da484cb4ba-ebd3757f4a02bb1f-e0bc691c5aa99256-45750d47fe0aa0b2` |
| `nonstore` | `packages/frontier-solana/src/instruction-data.ts` | `d9a901241c891530-6f39641cdcdc8249-f6a81fa8543a04bb-dbf33e0f428e96f0` |
| `nonstore` | `packages/frontier-solana/src/launchlab-layout.ts` | `a5d84a4f24362795-8edbde8e50de109c-aa94d17e1bc2d9be-0792dc910efdac30` |
| `nonstore` | `packages/frontier-solana/src/measurement.ts` | `c8619d766614bf1e-292c001a29199dc8-9a83cccd5f32c30e-63ea309f1d4de807` |
| `execution` | `packages/frontier-wallet/src/reservation.ts` | `f482ad9b649fa0ec-6cd5867e26d590b3-9ff0e68e84893e46-ba47a2b32914d6f2` |
| `execution` | `packages/frontier-wallet/src/session.ts` | `2c45e8efe1e8b03c-ef291859c8294f00-4b956a5516d933f3-29b1fe6d47f28b84` |
| `nonstore` | `packages/frontier-curve/src/corpus.ts` | `a5a137f037133621-1095f224e03040d2-42191f131310cc50-63f21f240a9f8824` |
| `nonstore` | `packages/frontier-curve/src/engine.ts` | `c12963d167bc7a84-dee6cddb296439bc-51d7fc245dccdc1e-b16e9d412d80501b` |
| `nonstore` | `packages/frontier-curve/src/policy.ts` | `d1efcc5525faf4d7-167295173a993996-66224e028ad1acd9-1a50d86c08989c18` |
| `nonstore` | `packages/frontier-curve/src/model.synthetic.ts` | `a82bdfd4b3c72b40-9a7c59e484b2b07f-a28701c19799b586-fc019213ebe5cb9f` |
| `execution, ledger` | `scripts/frontier/store-durability.synthetic.mjs` | `45d800ec630d8e01-78fbc3f512cbeb92-32e31d40bf51211b-2414bef4af831058` |
| `execution, ledger` | `scripts/frontier/store-worker.synthetic.mjs` | `80d1ff251b18a979-e63c6b15e213a523-5fa6da17f0aa662e-e75d5508086403c5` |
| `nonstore` | `scripts/frontier/sdk-quotes.synthetic.mjs` | `08053814e4492351-dc4d04e14f107e75-ca4b693574977c95-35ed35548657353f` |
| `nonstore` | `scripts/frontier/blocking-questions.mjs` | `53b8d09f4a2ea90b-906c019364f7f747-2efce566097ebcb0-28c7b617a189110e` |
| `nonstore` | `scripts/frontier-gates.mjs` | `52d75df813b7d3d9-e6e51029ea9c17bd-f188ea750542a686-d0f00fd0f216f277` |
| `nonstore` | `scripts/frontier-ledger-kit.synthetic.mjs` | `1d38c77e237aadb8-a15817b50adc3ede-49e2f8c2d46b3636-81a2fe7e7677b65e` |
| `nonstore` | `scripts/frontier-ledger-properties.mjs` | `80d1ff251b18a979-e63c6b15e213a523-5fa6da17f0aa662e-e75d5508086403c5` |
| `nonstore` | `scripts/frontier/corpus-lane.recorded.mjs` | `b223fd4ac873a462-7f44d232d9fba563-73b6f7148a5a42f8-8f28b341ce1d3a58` |
| `nonstore` | `scripts/frontier/launchlab-observed.mjs` | `205f6a292af760ff-2a62f2d634f60183-f7b62ff1c34e91ff-673fc8e58ef44ed0` |
| `nonstore` | `scripts/frontier/meteora-diff.mjs` | `aec2361c408fb2f0-6c6042294fa682f4-9a2ceeb9f3a40681-c149f957e82cda95` |
| `nonstore` | `scripts/frontier/meteora-probe.mjs` | `4d1500257dff7dea-e3499a8c466cd7e5-3cd7519530dfec61-037048cd4fbecf74` |
| `nonstore` | `scripts/frontier/devnet-meteora.mjs` | `f8c14bb9ce24b24d-fecda5acdad7d7b4-4d5a2bdef2705fe7-858441f099b06366` |
| `nonstore` | `scripts/frontier/f2-inventory.recorded.mjs` | `e61ce44746375a66-4b8f344ec0b25590-201c124f71180159-ec4df9e3c10ae031` |
| `nonstore` | `scripts/frontier/localnet-wallet.mjs` | `23135f9d9566dd72-592174d0aa778cf9-d680e5c2ca3309e3-e4fda978cf74dde5` |
| `nonstore` | `scripts/frontier/devnet-e2e-rehearsal.mjs` | `b5fc0a01e74cb6b2-7fcef325eef17c72-d5ddf23c5b9eb3b5-4a95e8d15be036e3` |
| `nonstore` | `packages/frontier-liquidity/src/controller.synthetic.ts` | `088e770fb4650931-c2684a51e75629d7-7db32b4f4d6bbf32-ff9784b74c82198a` |
| `nonstore` | `packages/frontier-settlement/src/destination.localnet.ts` | `8d581bbe97599915-6654c9df5ef58a7b-e28e6ef62cb99597-2652dc0a95a955d1` |
| `execution` | `packages/frontier-migration/src/coordinator.synthetic.ts` | `7f68fad4e0d11e68-30b57b6d13b17ac0-7f890c80241ef2e1-4280e3866e3cc8df` |
| `nonstore` | `packages/frontier-curve/src/calibration.synthetic.ts` | `8f3fb9183e7a11ba-522d3fccab81cc49-9d4907127137928d-5d35629f245d1cd6` |
| `support` | `packages/frontier-ledger/src/payment-review.synthetic.ts` | `7a34c598e8a2e0d8-a6a950abc5da1ad7-dacc00b9e02ce712-77f9b6e448e0a5ca` |
| `evidence` | `packages/frontier-solana/src/pause.synthetic.ts` | `36dd37bf95e7b3f4-2387aec998c96699-0e4dbf509b681f62-2d301b3c2f76ca5f` |
| `privacy-requests, search, notifications, cli-cache` | `packages/support/src/retention-job.ts` | `c9048ce02e12c1f5-d6bd8eaafc29a435-26821ae585919854-6060bc9c7bc28787` |
| `nonstore` | `packages/support/src/retention-policy.ts` | `d426e66a3936c189-e329446115067f5b-0da1a34bb41d49cd-d5ba25e977601e30` |
| `privacy-requests` | `scripts/retention-purge.synthetic.mjs` | `efe65f8563c830ff-2d1807423b1e9e19-d5efce97c8473841-c2c229233d125391` |
| `nonstore` | `packages/server/src/routes/webhooks/http.ts` | `a0fea776e0b75673-de10a1da0a75d12d-473a665d48484faa-e68408cb530302b5` |
| `notifications` | `packages/webhooks/src/service.ts` | `be78eb789abf51aa-2a46990b5b940216-e3f60452a157691d-06c2e5e31422d5d0` |
| `nonstore` | `packages/webhooks/src/sources.ts` | `c7c00104b56cda5b-32d316cf55011722-44ef6d878b689b5d-cf01438008782cbe` |
| `nonstore` | `scripts/oracle-diff-f1.mjs` | `01f574c60a3932e0-e6ae10c343e15a2f-c534d9aca9b4ba7a-13302968021410ca` |
| `nonstore` | `scripts/oracle-diff-f2-dbc.mjs` | `c2eb6e0a7ac2daca-fdf4fd711e7a6cb6-24230c3a03afa6dd-ec9dd6faa177e36e` |
| `nonstore` | `scripts/oracle-diff-f2.mjs` | `445e0e5f9100919f-172390968a7cc326-b85086f281dbe726-bccd8c0474f13709` |
| `nonstore` | `scripts/oracle-diff-f3-outcomes.mjs` | `f162434530aa377d-3946d8573ca42281-1015b1ab174a27ef-4d96318bd098125b` |
| `nonstore` | `scripts/oracle-diff-f3-retry.mjs` | `535303754d450830-5e8bcda38889c572-32cd140c9d31608c-2f9bc131cd90f871` |
| `nonstore` | `scripts/oracle-diff-f4-trace.mjs` | `92aafd0b01bc5352-cbd494084545c40a-a4529bf2d8e392e9-1c7b44ca1c83498b` |
| `nonstore` | `scripts/oracle-diff-f4.mjs` | `d2aab58dc31cbf3e-839d9de442d1639a-e939f3dfafc5c10e-92824781f52368e4` |
| `nonstore` | `scripts/oracle-diff-f5-history.mjs` | `9a0627eb90d4ec29-3df07dec44a9cded-ba3b8fbad040594f-c7fae1e71c87fd48` |
| `nonstore` | `scripts/oracle-diff-f5-period.mjs` | `b1c8890db545242b-d2e55a14ca396d29-1921bdc3515184ec-3eb70a7d01ce4375` |
| `nonstore` | `scripts/oracle-diff-round4.mjs` | `5f4fcc37f00ba71a-abcaf0b2b4c66d3c-a54b5ea87e8efe70-87b1932c5c238319` |
| `nonstore` | `scripts/oracle-diff.mjs` | `d304a901e68bb147-9211e39da1cbc46f-ac7ecff3e108cfd1-6f88c6e65b035960` |
| `nonstore` | `packages/stream/src/bar-coverage.ts` | `6b7b754f903ec232-0d1db50503df691a-32f7cd0516f690a5-0a330a0dc928f559` |

A07b staged changes to the existing auth binding file before publication. Retention and deletion review for auth-bindings remains open.

alpha-01 adds the private-alpha access core as its own group. It keeps an in-memory, hash-chained event log of waves, invitations, redemption confirmations and access states, plus a refusal log with exact reasons. It holds person IDs and never a contact detail. To deliver a confirmation, the host looks up the restricted contact record for that person ID. Codes and confirmations exist only as SHA-256 hashes. No real personal data may enter it before W38 is met and Q05 answers, so its retention stays decision-needed.

A12b localnet program state falls under project history. It stores synthetic position, mint, fee intake and authority references and an amount floor and fee allowance. The test removes the temporary validator ledger. Project retention and privacy review remain open. The client computes a witness in one call.

A13b stores synthetic launch bindings, plans, reservation phases, attributed receipts and graduation markers in an in-memory execution journal. Execution retention and deletion review remain open.

F14 synthetic terms acceptance joins the execution group. It records the subject, scope, document version and digest, acceptance time, synthetic lane and test profile. The Q05 retention review stays open.

A17b holds synthetic payment terms, revision, effective principals and fixture attestation references in memory per proposal. The pause registry holds synthetic layout identifiers, account bindings and freshness limits for the lifetime of a test decoder. Support and evidence retention reviews remain open. Calibration uses a call-local set to reject duplicate sample IDs.
The shared recorded-candidate reader checks the existing S80 directories and reads validated evidence through the corpus reader. The F15 report emits aggregate intake counts.

A19b's web state examples and transfer disclosure use public synthetic UI fixtures.
Only the isolated browser test host composes the existing F3 in-memory execution
store. Its synthetic grants, balances and journal last for one test. Execution
storage and retention review stays open.

A20b constructs one test-profile synthetic listing case in memory at preview startup. Only the decision, appeal and review times, outcomes and asset identity reach the archive reader. Market-listing visibility and retention review remain open.

A30 stores synthetic return-control IDs and scroll offsets in a page-local map cleared on scope invalidation. Browser history receives a numeric lookup key. R2 fixture envelopes, profile labels, read errors and retry counters live in the mounted panel. The existing display-density preference remains the only localStorage value.

A14c retains the synthetic comparison contract in the local test port until the fixture releases it. Its temporary set checks collection identifiers for duplicates.

S113 adds an isolated synthetic retention reference workspace for policy
coverage, exclusive-record expiry, count-only job audits, withdrawal from
its primary/search/notification/cache/export views, and in-memory replay
fencing. Its synthetic source records, copied payloads, tombstones, bundle
IDs, and counts belong to the privacy-requests model; the derived views
also represent search, notifications and cli-cache. The fixed CLI fixture
and explicitly selected policy fixture have no operational store bindings.
Actual configuration, store instance coverage, durable withdrawal and legal authority remain
open; see the [retention runbook](runbooks/retention.md).

S114 adds test-profile detached checkpoint copying through the CLI. Its
manifest and checkpoint descriptor contain the synthetic checkpoint ID,
member names, versions and byte integrity facts. Member data is copied
unchanged, including original trigger/time values; the supported native
journal and repository and synthetic JSON exports cover runner-events,
project, cli-cache and the privacy-requests reference. The CLI parser's
argument map is not a domain store. Backup retention, access, durable
withdrawals, complete operational store coverage and release after
restore remain unresolved; the snapshot itself is not purged by the
S113 reference. See [backup and restore](runbooks/backup-restore.md).
