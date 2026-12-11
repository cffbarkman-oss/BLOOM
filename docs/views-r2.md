# Release-two view contracts

These are local, synthetic-only GET view APIs implementing the read side of
[UI-SPEC §4](frontier/UI-SPEC.md#4-release-2--marketplace-terminal-intelligence-social-and-paper-account).
The screen model is not UI, independent review, production approval or authority.
No provider is acquired or selected by the HTTP server. No existing legacy
service is automatically wired into these views; the host supplies narrow
read ports through `ServerOptions.r2` and attests `synthetic: true`.

## Shared state and transport

- Eleven routes in the [registered route table](routes.md) and
  [OpenAPI contract](openapi.json); generated read client only. Exact
  ordinary read key scope, except R2-10 which requires exact admin scope.
  Trade authority implies neither. Private reads additionally use bound
  host data sources for the selected account/mode, not query-selected accounts.
- All success DTOs have `screen`, explicit `mode`, `synthetic: true`,
  presentation `state`, `freshness`, `action: "blocked"` and screen-specific
  `data`. The eight presentation states parallel R1: loading, empty,
  partial, stale, blocked, error, frontier-pending and observed. Local
  fixtures exercise the seven required non-observed states per screen,
  plus observed discovery.
  Only a qualified observed empty population is empty; a missing source
  is unknown/unavailable. Source observation time is not composition time.
  Freshness is stale when explicitly observed; otherwise not established.
- All responses no-store. Strict path and query keys, no duplicates or
  request bodies, explicit mode, stable sanitized error/request reference,
  shared per-route budgets; disabled/unconfigured capability is 501
  `not_implemented`. No mutation route, provider order, signing material,
  notification dispatch or frame renderer. Exact base-unit records use
  decimal strings, not floating-point display amounts.
- These fixtures and hosts are not a real identity, permission, listing,
  eligibility, provider/asset/denomination or account-distribution
  integration. Q02/Q05/Q07/Q08/Q09/Q14 and F13/F14 remain open.
  No public rollout or new admission rule.

## Field-source table

The entries below map the read contract to existing repository observations;
omitted or unqualified fields retain explicit unknown, unavailable or
frontier-pending status. No evidence observation is a safety verdict.

### R2-01, R2-02, R2-03 and R2-10 — Marketplace and intelligence

| Screen | Field | Source and limitation |
| --- | --- | --- |
| R2-01 marketplace | Catalog result state, local counts, sort/match/order and coverage | `MarketService.discovery/search`: existing listed projection and search index. No rerank, sponsor placement, cursor or legacy mint-history fallback. Unknown catalog masks historical placeholder zero counts. |
| R2-01 marketplace | Identity, canonical token, ranking inputs, stage, commitment, listing, stream coverage and ages | Individual source `Evidence` wrappers; captured leaf values only. Original time, source, confidence, method/coverage retained. Listing is administrative. Only existing default Bark-origin admission records qualify catalog; wider recorded policy rejected, not reevaluated. |
| R2-02 terminal | Project, indicative USD and chart/history observations | `MarketService.project`: bounded by the supplied captured snapshot; chart interval, candle OHLC/trade count, marker and narrowed trade metadata. No fabricated candles, trader identities, unqualified volume/size, fee marker amounts, provider merge, actor IDs or authority. The chart window/denomination are unavailable (Q09). The four disclosure regions are retained. |
| R2-02 terminal | Non-binding exact-input route preview, reported fee/expiry fields | Optional `MarketService.quote` read-only local captured port, only for observed default-listed canonical project token and matching simulation/devnet/localnet request; paper never uses this preview port. Echoed request and observed input must match. Separate source fields are copied exactly, including observed zero; no minimum/debit/fee derivation. Unknown validity never authorizes. |
| R2-02 terminal | Executable review, provider execution plan and consent | `frontier-pending` F3/F6; no enabled continuation. |
| R2-03 intelligence | Token facts, risk observations, method cards, coverage/age | `MarketService.evidence` bundle for matching token only. Explicit method/value allowlist (venue facts, risk contributions, indexed trade counts and chronology), selected-entry quality counts and original per-observation provenance; no overall grade, predicted outcomes, arbitrary provider payload, or attribution. Detector interpretation with missing card unavailable. |
| R2-03 intelligence | Capped token-account snapshot, supply fraction, independent holder count | `MarketService.holders`; optional independent `IntelReader.holders` only when chain, commitment and canonical mint match, never merged. Owner fields withheld (Q05); capped denominator null. Raw exact token base units only, with canonical asset and unavailable decimal mapping; fractions copy positive observed denominators, no holder/owner census inferred. Intel creator/history APIs (including token bundle's internal creator attribution) remain uncalled. |
| R2-10 listing operations | Identity, recorded origin state, admission reason/reference and ordered public listing history | Admin-scoped GET; `MarketService.project` public actor-stripped listing evidence only. No admission evaluation, review/delist port, relist, appeal policy, mutation or money authority. Default policy only (Q07). |

R2 marketplace observations use the existing numeric Unix-second transport and
market field-age contract. Discrete counts/slots/basis points/decimal metadata
are validated as nonnegative safe integers before publication; the wire retains
the compatible numeric representation for lossless normalization by a consumer.
Raw base-unit observations are canonical decimal strings (bigint in source);
continuous reported indicative price/percentage values remain finite numbers.
Research's independent coverage/provenance fields retain null where unestablished.
No arithmetic of monetary fields is performed.

### R2-05, R2-06 and R2-07 — Social and moderation

| Screen | Field | Source and limitation |
| --- | --- | --- |
| R2-05 project social hub | project identity, separate announcements and discussion | Existing viewer-specific `CommunityQueries.announcements/chat` in the same synthetic community store as R1-09. Host-approved project scope and bound credential, mode and synthetic event are required; no role or posting authority inferred. Each panel retains its own source observation time, coverage and unknown confidence. The original post time, typed plain content, origin and statement/endorsement labels are preserved; X references are claimed only. |
| R2-05 visibility refresh | feed metadata, freshness, pagination, composer and reports | Existing `CommunityQueries.feed` gives bounded per-viewer invalidation metadata only, with no post payload, raw author/actor IDs or private reasons. Empty means no visible entries in both complete selected streams; missing and truncated panels remain partial. First 50 entries per panel, no raw private cursor; links are inert labels, approved aliases and broader private transports (Q02/Q04/Q05/Q08) remain unavailable; no writes or realtime feed. |
| R2-06 profile | independent approved display fields, reputation, performance and subscription | `SocialService.profile` applies current audience, block/mute and moderation. Only handle, display name and typed bio, never wallet associations, raw IDs, links, or private fields of another principal. Missing and hidden have the same unavailable presentation; independent authorized synthetic `Reputation/SubscriptionStatus` records retain their separate reference and time. Missing is unknown, not unsubscribed. Independently qualified performance is unavailable (community type is merely a report reference). No rank or authority. |
| R2-06 preferences | own settings | Viewer-scoped `PreferenceStore.get` and `SocialService.ownRelations` are separate stores, not merged: only the owner's enabled mute/block target identifiers, at most 50 per list, with coverage and observation time. No preference mutation, payment, wallet verification or cross-viewer preference lookup. Explicitly observed empty settings are not an empty identity, absence of moderation or permission. |
| R2-07 moderation and appeals | scoped action metadata, reasons, state and appeal chronology | Host-approved optional project selector uses `CommunityQueries.ownModeration/ownAppeals`; separately bound `SocialModerationService.ownActions/ownAppeals` for social moderation. Own affected case IDs, recorded role/action/ground/reason and target class only; no target/actor/appellant/reviewer IDs or hidden originals. Preserve active/reversed and pending/decided with timestamps and observed decisions; never an inference of misconduct or cross-case reversal. First 50 rows per list with actual returned coverage. Staff queues, raw audit, reviewer decision transport, support links and private cursors remain unavailable (Q04/Q06/Q08); F14 real-purpose policy remains pending. |

### R2-08 and R2-09 — Paper

| Screen / field | Source | Limitation |
| --- | --- | --- |
| R2-08 identity/status/balance/history | Explicit host principal-to-paper-account binding and pre-existing `PaperLedger.snapshot`-shaped read result | Account ID, opening/reset links, active/retired status, exact fictional base-unit amounts, bounded latest 50 records per collection with snapshot-local counts and coverage. Creator binding is omitted, including nested allocation receipts. No balance arithmetic in the DTO. Absent binding is denied; only an explicit host-observed not-created state is empty. Base-decimal interpretation, equity and reset allocation remain unknown. |
| R2-08 performance | Existing supplied `PaperPerformance` report (prompt 37 `@bark/paper` and `@bark/pnl` reporting) | Copy distinct period and lifetime fields, nonannualized exact TWR, separate annualized XIRR, flow-neutral PnL, FIFO, weighted-average rational costs and FIFO pairing count. Never recompute from partial holdings/marks. Reject invalid scope, mode, denomination, time windows and denominators. Suppress ambiguous FIFO totals and unrealized PnL with missing marks. Missing/error remains unknown/unavailable. |
| R2-08 rank, reset, incentives | Paper domain policy / unresolved Q03, Q08 | Rank method, thresholds and rank unknown; leaderboard unassigned; live rewards ineligible. No reset/refill, account creation, allocation defaults or rewards/settlement. |
| R2-09 review and recorded receipt | Exact scoped receipt in the existing local paper snapshot (optional `receiptId` selector); no quote/simulation port | Idle or recorded ledger observation, never a chain settlement. The recorded receipt is not an executable quote or pending order authority. Quote, review and simulation stay frontier-pending F15 (Q03/Q08/Q09); no fee/fill computation or calling a simulator. |
| R2-08/09 model | Actual snapshot reference disclosure, or missing disclosure if source absent | Every screen is paper-only and carries the `ReferenceSimulator` / `reference-naive` label, fictional USD cent denomination, not-verified notice, and model calibration pending F15. Observed seed/fixed delay/impact label preserved, never invented for missing data. |

### R2-04 — Watchlist and alerts

| Field | Source / limitation |
| --- | --- |
| `lists[].id, projects[].projectId` | PrivateWatchlistStore.forAccount(bound account).list; explicit host credential/mode/event binding, first 50 lists and first 50 entries each. Retain delisted and unresolved refs, disclosing partial coverage. No export or modification. |
| `name,address,listingStatus` | Matching MarketService.project snapshot, independent source, observed time, confidence and coverage; no copied account or actor IDs. Only recorded labels, no listing decision. Missing source stays unknown. |
| `alertRules,dryRun,delivery` | No approved rule snapshot/evaluation or dispatch port. Unavailable/pending F14; no wallet surveillance, criteria evaluation, destinations, monitoring claims or delivery. |
| feature flag | `r2.flags.watchlistAlerts` defaults false (TODO Q14), 501 when off regardless of bound store. |

### R2-11 — Embedded chart

| Field | Source / limitation |
| --- | --- |
| `observations.identity` | Exact host-approved synthetic subject, matching MarketService.project canonical token observation and recorded default listing. No real partner signature, account association or canonical public link. |
| `observations.chart` | Selected market chart interval and last up to 50 stored OHLC observations, exact checked seconds and indicative continuous prices; no inferred candle, qualified volume, fee, flow or marker data. Coverage is partial even for captured data; unknown chart is not an empty window. |
| `distribution,publicRelease` | F14 pending / not-approved. Synthetic demo only, exact read credential, trusted host grant, matching origin and unexpired finite clock required before any chart access. Invalid/unconfigured requests return neutral errors. No frame/origin transport approval, signing or third-party distribution. |
| feature flag | `r2.flags.embed` defaults false (TODO Q14), 501 when off. No fallback to legacy public chart endpoints. |

## Web preview

The 11 R2 screens use generated GET methods on the local
contract host. Marketplace and watchlist links bind the selected project.
Paper views retain their paper label and recorded units. The standalone
preview supplies no approved partner origin, so the embed read is refused.
The API contract test separately exercises the explicitly synthetic partner.
Chromium checks each rendered state with IBM Equal Access. Keyboard tests exercise the pending controls. Independent G9 and assistive-technology reviews remain open.

The paper account links each returned ledger receipt to a scoped paper
trade read. Its ID stays in memory. R2-10 supplies the current listing
and the status of the appeal capability. The contract does not supply
the historical listing decisions and appeal timestamps in the older archive.
