# API contract changelog

The OpenAPI document is generated from the typed route and wire definitions and
the surface registry. Version is derived from `@bark/api`'s package version.
Run `node scripts/openapi.mjs --write` after an intentional contract change,
then `node scripts/openapi.mjs --check`. Append the automated comparison
with `node scripts/gen-api-changelog.mjs --write`; verify drift with
`node scripts/gen-api-changelog.mjs --check` (read-only, also in the aggregate
check). It compares the checked-in OpenAPI document to the locally resolved
`origin/main` (or existing `BARK_BASE_REF` override), never fetches, and reports
initial adoption only when that readable commit lacks the document.
Comparisons use canonical document digests for each base/current
pair, not a wall-clock date. A new pair appends to the history, while the
same pair and no-diff comparisons are idempotent. Generated blocks are
drift-checked and are not a replacement for the manual migration notes.

A detected breaking change requires a dated version entry describing what changed,
why, and how a client should migrate, plus the exact digest pair printed by
`--check` (a line `- Contract: <previous SHA-256> -> <next SHA-256>`).
An earlier entry cannot acknowledge a different contract. Regenerating the
document alone does not acknowledge a breaking change. CI compares the change
against the base of the PR or push, not only the generated file in the checkout.

## 0.1.0 — 2026-12-04

- Initial machine-readable contract and standalone read/draft client. Records
  remain evidence-qualified; no execution, consent, claim, signing or
  settlement is implemented. Launchpad consent/claims are existing 501
  frontier denials; legacy order POST remains unimplemented. The client
  denies all three locally.
- Existing wire representations are retained. Legacy amount fields without
  denomination metadata remain decimal strings; mint/asset identity and
  decimals are documented where the actual response supplies them. No missing
  identity or decimals are inferred.

## 0.1.0 — 2026-12-04 (health observations, wave3-42)

- `GET /health` adds required nullable `lastAppendedAt`,
  `newestEventTime` and (when indexer status is present)
  `freshnessWindowMs`. `lastEventAt` remains present but now aliases the
  maximum accepted event block time instead of the last append-order event
  time. Clients needing the append-order timestamp should read
  `lastAppendedAt`; neither timestamp is wall-clock ingestion time.
- Store state adds `stale-unknown`; its count, recency and history are
  unavailable on a failed refresh. Indexer state distinguishes `starting`,
  `stopped`, `failed`, `stale`, `unknown` and `ok`. Previously degraded
  indexer states now identify the reason, and stale successful cycles no
  longer report ok. Existing aggregate status enum and HTTP 200 are
  unchanged. Adapters must supply a validated freshness window for ok.
  Consumers should regenerate their response types/validators, treat
  nullable observations as unavailable, and handle the new component states
  instead of inferring readiness from the presence of a response.
- Contract: d7b6d8b44321955d632b58621c64a0279c24a6483d2303e0e7fb09c72754fd4d -> a8a17ae9155f67c9520747e7247ee2b055381ed27c87ff5370b7137280b9d2cd

## 0.1.0 — 2026-12-04 (read server and legacy token pages, wave3-43)

- `GET /launches` supports the optional shared route-scoped `cursor` and
  returns `nextCursor` only when more first-trade summaries remain.
  Clients should follow the returned opaque cursor until it is absent,
  handling 400 `invalid_cursor` and the shared stale-position restart.
  The unsupported `status` filter is not part of the contract and is
  now explicitly rejected rather than silently ignored. No lifecycle
  status is inferred from the presence of trade observations.
- `GET /tokens/{mint}` and `GET /tokens/{mint}/page` now return 409
  with `identity-mismatch` when registrations, stored trade subjects
  or supplied venue snapshots disagree. The successful JSON identity
  and page shapes are unchanged. Programmatic page composition now
  requires the caller's trade subject, and server venue snapshots
  require explicit matching mint and chain. The HTML facts include
  supplied authenticity cautions or state their unavailability.
- All HTTP 401 responses include `WWW-Authenticate: Bearer`. No
  grant, credential, quota or error-envelope semantics are changed.
- Regenerate clients and update strict response validators for the
  optional launch continuation and expanded public error-code enum.
  The prior closed schemas reject these additions, so the compatibility
  gate treats them as response changes even for routes whose actual
  error behavior is unchanged. Clients migrating from before wave3-42
  must also apply the health-observation changes above.
- Contract: a8a17ae9155f67c9520747e7247ee2b055381ed27c87ff5370b7137280b9d2cd -> 2223628e9876d8b5a762d50ed603dbaad861ca6d1acc35d91404c67e8d88992c
- Contract: d7b6d8b44321955d632b58621c64a0279c24a6483d2303e0e7fb09c72754fd4d -> 2223628e9876d8b5a762d50ed603dbaad861ca6d1acc35d91404c67e8d88992c

## 0.1.0 — 2026-12-04 (bounded indexed history, wave3-47)

- Trade, marker, candle and registered-token-page JSON responses optionally
  expose `partial: true` and `nextCursor`; stale retained observations
  optionally expose `stale: true`. The trade position encoding is retained.
  Candle, marker, chart SVG and both registered-page routes accept optional
  bounded `limit` and opaque `cursor`. Candle windows contain whole
  preaggregated buckets, newest window first; markers remain replay-ordered
  ascending. Limits default to 500 (SVG 90, trades 50), and are capped at
  500 (trades 200). Advance the returned cursor for another window instead
  of treating an individual response as full history.
- Partial/stale responses declare `X-Bark-History-Partial`,
  `X-Bark-History-Cursor`, and/or `X-Bark-History-Stale`; inspect these
  headers for SVG and HTML responses, whose existing MIME types are retained.
  See [bounded history windows](read-routes.md#bounded-history-windows).
- Chart candle quote precision may now be explicitly supplied (including
  null when unknown), never inferred from quote identity.
- Existing clients with closed response schemas must regenerate to accept the
  additional optional history and candle fields. No existing required field
  is removed; defaults now return a bounded window rather than all rows.
- Contract: 2223628e9876d8b5a762d50ed603dbaad861ca6d1acc35d91404c67e8d88992c -> f3c8fb2bd5b56be51efd2597f0ffbce9fef02a04f43788e4e9237596532f5708

## 0.1.0 — 2026-12-04 (social eligibility denial, wave3-54)

- `GET /social/rooms/{roomId}/eligibility` now returns
  `{eligible: false, reason: "eligibility-unknown"}` for stale, missing,
  unknown or otherwise unqualified holder or subscription evidence. This
  replaces the former `unknown` and `stale` reasons; both were denials.
  Explicit source unavailability and known-negative reasons retain their
  existing meanings. No authorization is conferred by an earlier result.
- Regenerate client validators and handle the new denial together with any
  existing denial reason; never interpret missing evidence as a grant.
- Contract: f3c8fb2bd5b56be51efd2597f0ffbce9fef02a04f43788e4e9237596532f5708 -> 1f284c552f105e726e487b9f0dd42e85d498bca8048a0b7c10eac2ea1a7c7237

## 0.1.0 — 2026-12-04 (route contract verification, wave3-55)

- The OpenAPI response headers now explicitly describe the existing
  `Cache-Control: no-store` policy of launchpad, marketplace, intelligence,
  social/messaging, admin metrics and successful health responses. This is
  an existing server behavior, not a new storage or publication policy.
- The standalone read/draft client validates documented response status,
  media, body and required headers; unexpected status or shape returns
  `invalid-response`. Documented errors still expose their typed code
  and request ID. Local financial denials and excluded writes remain
  non-forwarded.
- The wave3-54 eligibility-response change remains acknowledged when
  comparing the regenerated contract to its earlier baseline.
- Contract: f3c8fb2bd5b56be51efd2597f0ffbce9fef02a04f43788e4e9237596532f5708 -> 11d59269908d7441cf4e4a90e80d58f086e7d3d5089ca59489145051a4be4163

## 0.1.0 — 2026-12-04 (release-one read views, wave3-61)

- Adds ten private, synthetic-only GET operations under `/v1/views/r1/`.
  Each requires a verified read key, explicit bound `launchpad:read` grant,
  matching mode and synthetic host read configuration. Successful results
  are labelled synthetic, evidence-qualified and action-blocked; no financial
  fields, quote authority, claimability or effect are computed.
- These paths and response schemas are additive. The existing launchpad,
  market, evidence and social contracts and clients are not changed.
  See [R1 view field mapping and fixture contract](views-r1.md).

## 0.1.0 — 2026-12-04 (release-two read models, wave3-62)

- Add eleven GET-only synthetic screen DTOs under `/v1/views/r2/`, with
  exact read scope (admin for listing operations), explicit private host
  bindings, no-store responses and blocked financial actions. Conditional
  watchlist and embed capabilities default off; neither enables delivery
  or public distribution. Existing routes and contracts are unchanged.

## 0.1.0 — 2026-12-05 (synthetic notifications, wave3-63)

- Added `GET /notifications/inbox` and bodyless
  `POST /notifications/inbox/{notificationId}/ack`. Both require an exact
  read credential and a trusted host-bound notification principal; ack also
  requires an explicit social-write grant and is idempotent by owned item.
  Neither admin nor trade authority implies these grants. The synthetic
  service is unavailable by default (501 `not_implemented`).
- Inbox pages contain fixed neutral status messages and internal view links,
  not account identifiers, destinations, amounts, or delivery receipts.
  Both routes are private/no-store. The standalone read/draft client exposes
  the inbox read only; acknowledgement remains excluded from its interface.
  This is additive to existing contracts and does not authorize external
  sending, wallet tracking, or claim eligibility.

## 0.1.0 — 2026-12-05 (cross-entity search, wave3-64)

- Adds `GET /v1/search`, a read-only, synthetic cross-entity search route.
  A verified read credential, trusted principal binding and explicit
  synthetic search configuration are required. Visibility is rechecked
  before ranking, total counts and suggestions. Results report a versioned
  ranking and neutral similar-name labels; no risk, popularity or other
  endorsement score is implied. Query and viewer scope bind the opaque cursor.
- This is additive; existing token and marketplace search contracts remain
  unchanged. See [the search backend guide](search.md).

## 0.1.0 — 2026-12-05 (private wallet activity, wave3-65)

- Adds private synthetic tracking metadata and finalized activity reads under
  `/v1/wallet-tracking`. The service defaults off pending Q14. Exact read
  scope and a bound principal are required; list changes additionally require
  the host's social-write grant. Read responses report partial or unknown
  coverage, not comprehensive wallet history.
- The notification inbox category enum and logical link constraint now include
  `wallet-activity` and `/v1/wallet-tracking`. This category remains off unless
  explicitly configured for synthetic activity and opted in by the recipient.
  Older exhaustive clients must accept this additional category. No external
  wallet notifications, automation or ranking are enabled.
- See [private tracking backend](wallet-tracking.md).
- Contract: c70644617de4e3c48ae20f431c179cc24ad2f218dd852e85ffed3545397b78cf -> b0c99c42d6fee402cdb08c71909a45dca8693eccc3d2dff0eade61dfd7e67bdf
- Contract: 4cd7a45def9b33aec57bd5602ba7cbf98c6d6b07519b1e6bd0c0f1d988fce00a -> b0c99c42d6fee402cdb08c71909a45dca8693eccc3d2dff0eade61dfd7e67bdf

## 0.1.0 — 2026-12-05 (moderation workspace, wave3-66)

- Adds seven private synthetic moderation routes under `/v1/moderation`.
  The queue requires a bound admin or global moderator, or an independently
  assigned reviewer; the original decision requires the explicit global
  moderator role. Reports and affected-owner appeals have a separate
  host-bound write grant. No staff grant exposes reporter identity, raw
  evidence references or private messages through these routes.
- Normal social profile/post reads and feed items can include optional
  `moderationLabels` with an existing ground and the status
  `reported-not-verified`. Regenerate closed-schema readers before
  enabling the workspace. Absent labels convey no safety verdict; raw
  owner-only histories remain unchanged. No other social field is removed
  or made required. Token/launch decisions only record policy-pending
  escalation, never an automatic market effect.
- The wave3-65 notification enum/link expansion remains acknowledged when
  comparing to its earlier baseline.
- Contract: b0c99c42d6fee402cdb08c71909a45dca8693eccc3d2dff0eade61dfd7e67bdf -> 2b62488bfbc8284f10b855e7fb87526639b63a81eb436e9ec05d766417bc1114
- Contract: c70644617de4e3c48ae20f431c179cc24ad2f218dd852e85ffed3545397b78cf -> 2b62488bfbc8284f10b855e7fb87526639b63a81eb436e9ec05d766417bc1114

## 0.1.0 — 2026-12-05 (creator content records, wave3-67)

- Adds seven private, opt-in synthetic routes under
  `/v1/creator/projects/{projectId}`: metadata revision history, media
  descriptors, draft submission records and announcement scheduling/edit
  history with local publication markers. Exact ordinary read scope plus an
  explicit current host-bound owner is required. Mutations require an
  additional creator-write grant and an idempotency key.
- Draft validation is structural and local, not identity verification or
  launch approval. Media descriptors contain hash, MIME type and byte size
  only; no upload or content inspection. Submit records only
  `frontier-pending (F6/F8/F9)`; it never creates, signs or sends anything.
  Announcement admission and local publication are not public delivery.
- All responses are private/no-store. The standalone client supports the
  two reads; every creator mutation is excluded. Existing route shapes
  and grants are unchanged. Prior wave3-66 social-label schema changes
  remain acknowledged when comparing to its earlier baseline.
- Contract: b0c99c42d6fee402cdb08c71909a45dca8693eccc3d2dff0eade61dfd7e67bdf -> 3e545322f3d613e00cd8f982f986f1bbd6014dc3821ee0af8f240dc2199b6b5a

## 0.1.0 — 2026-12-05 (support extensions, wave3-68)

- Adds six private, default-off synthetic routes under `/v1/support`:
  owner and admin redacted JSON case exports, screened attachment metadata,
  routing and reassignment history, assignment queues and category SLA
  reporting. Exact ordinary read scope and a current bound host principal
  are required; admin paths need a distinct support admin grant. Owner
  paths verify opening requester identity. Both mutations additionally
  require the host's support write grant and expected version (stale
  revisions return 409); there is no retry-token promise.
- Attachments accept bounded UTF-8 text or canonical base64 for allowed
  types. The decoded limit is 32 KiB; the JSON transport limit is 64 KiB
  (escaping may reduce usable input). Only hash, size, MIME type and local
  metadata version are recorded. Text screening is not a safety guarantee.
- Reports are elapsed-time observations, not service promises, and exports
  omit raw content and financial instruction details. Deletion remains
  frontier pending; money-related cases remain unresolved. No payment,
  compensation or deletion operation is added. All dispatched responses
  are private/no-store and no-referrer.
- The standalone client exposes the four reads; both mutations remain
  excluded. Existing route schemas and grants are unchanged.

## 0.1.0 — 2026-12-05 (listing requests, wave3-69)

- Adds nine default-off synthetic listing operations under `/v1/listing`.
  The eight restricted routes require exact `admin` key scope and an explicit
  host-bound principal in a mutually exclusive requester, listing
  reviewer or assigned independent reviewer role. Writes additionally
  require a write grant and a single retry key. Replays return only the
  recorded request receipt; read current state via an authorized detail or
  staff queue. An unrelated requester or unassigned independent reviewer
  cannot read the private request or evidence references.
- The admission decision remains the existing Bark-only default. No caller
  override, relist action, external admission, fee, escrow or payment is
  added. Public removal notices are synthetic, explicitly publication
  granted, redacted and checked on each read. Existing market history is
  retained while market discovery and cross-entity search exclude removed
  assets immediately through the shared workflow.
- The three GET routes are available in the standalone client. Six mutations
  are excluded. Existing route contracts and grants are unchanged; all
  dispatched listing responses are no-store and no-referrer.

## 0.1.0 — 2026-12-05 (observed candles, wave3-70)

- Adds the additive public GET `/v1/market/:asset/candles` for listed,
  synthetic projection assets. It requires explicit chain identity,
  commitment, interval and aligned Unix-second bounds. Ranges are bounded
  at 1,000 buckets, and page sizes at 200. No-store applies to results and
  errors. Unconfigured service returns 501; assets not visible return 404.
- All pages include the disclosure `display-only: not an executable price`.
  Exact base-unit volumes and rational price witnesses are decimal strings;
  displayed decimal OHLC prices expose their rounding. Empty buckets carry
  null observations rather than carried-forward prices. Mixed or missing
  denominations cannot be aggregated as comparable prices.
- Continuation cursors are bound to the asset, range, interval, commitment
  and observed snapshot. Invalid or stale cursors return 400. Every page
  carries 24h statistics ending at the requested exclusive bound; USD is
  unavailable. The standalone read client validates the closed DTOs.
  Legacy candle routes and their numeric contracts are unchanged.

## 0.1.0 — 2026-12-05 (rate limiting, wave3-73)

- All HTTP 429 responses include required `Retry-After` delay-seconds.
  Existing rate-limit capacities, window durations, error envelopes and
  route policies are unchanged. The delay reflects the refusing budget;
  a client should wait before retrying. This additive response header does
  not confer any grant or success guarantee.

## 0.1.0 — 2026-12-05 (privacy requests, wave3-74)

- Adds five synthetic-only, private privacy-request routes. A bound owner
  with exact read scope and a separate write grant can register their own
  export or deletion request. Active requests of the same kind coalesce;
  creation does not execute a job and accepts no subject override or retry key.
- Bound owners can read their own status and completed, unexpired export
  bundle. Bundles carry a SHA-256 manifest and per-store payload digests.
  Incomplete, expired or non-owned bundles are unavailable, not empty exports.
- Exact admin credentials plus distinct host review/run grants permit review
  of request metadata and execution of a registered synthetic job, never
  disclosure of export contents. Unconfigured routes return 501. Unresolved
  Q05 retention remains review-required; no real legal retention or erasure
  approval follows. All dispatched privacy responses are no-store and
  no-referrer. The three GETs enter the standalone read client; both POSTs
  remain excluded. Existing route contracts and budgets are unchanged.

## 0.1.0 — 2026-12-06 (discovery provenance, wave4-88)

- `GET /launchpad/discovery` now always labels an observed discovery
  envelope, page and detached rows with `synthetic: true`, including
  pages with no results. The R1 discovery view preserves the same inner
  labels and its existing synthetic host attestation. No observed
  recorded-provider replay is admitted. Unknown/unavailable responses
  still express missing evidence; absence of a replay label is not evidence
  of a recorded observation.
- Inner page and row labels are additive optional wire fields for historical
  already-labelled synthetic fixtures, but are required on the canonical
  producer and server port. An observed discovery envelope must now have
  the true label; a missing or contradictory label is not accepted as an
  observed page on the server. Existing strict response validators must
  regenerate to accept the new properties (the prior schemas were closed),
  and clients must not treat absent provenance as recorded or qualified
  data. No operation, cursor format or existing response field is removed.
- Replay validates project IDs against the existing pure and route-scoped
  cursor encoding limit (including JSON/UTF-8 overhead); identifiers outside
  it fail admission instead of producing an unpageable read model.
- Contract: 05e204a18b2eb0089ca3ae60e6342b03f52ac2d82490df92665359ed4c98fd6c -> ed52a4e71de340f177f9580d180927c1e7d8063844ba74551dd79395eb096c44

## 0.1.0 — 2026-12-06 (Q05 recon compliance, wave4-102)

- Q05-restricted listing and publication operations, promotional and gated
  content disclosure, and privacy jobs now refuse in non-test profiles.
  Ordinary factual research and owner-only status/history retain their
  existing grants. Mixed search excludes restricted documents before
  ranking, counts, suggestions or pagination.
- Adds the typed `compliance-pending` error to the shared error envelope.
  Tagged effect/publication operations document a 501 response carrying
  either the existing unconfigured-service error or the Q05 refusal. Clients
  using closed error enums or the prior 501-specific schema must regenerate;
  no former error code, route, authorization grant or success field is removed.
- OpenAPI tags identify the covered Q05 boundaries, not public approval.
  Offline synthetic test mechanics are unchanged. Counsel-approved scopes and
  independent G10 review remain required.
- Contract: ed52a4e71de340f177f9580d180927c1e7d8063844ba74551dd79395eb096c44 -> 3f5b8166828497bfdf359438e7c3cb09d10a088f45f82d5b97f7cb4695d9bdc4

## 0.1.0 — 2026-12-06 (generated typed read client, wave4-105)

- Add operationId-named methods and corresponding request/response aliases
  for the declared read operations (including all R1 and R2 view-model
  routes). Existing `client.request(methodAndRoute, input)` calls remain
  supported. Named methods delegate to the same input validation, transport
  and declared response validation; no new effect or write method is exposed.
- Generate client source directly from `docs/openapi.json` with
  `node scripts/gen-api-client.mjs --write`; the offline
  `api-client-drift` gate checks exact generated output independently of the
  existing server contract and compatibility gate.
- Add read-state, error, cursor and exact base-unit parsing helpers. Unknown,
  unavailable, partial and stale observations retain their original
  provenance and remain non-authoritative. No wire schema, route, scope,
  financial denial or OpenAPI version changes.

## 0.1.0 — 2026-12-06 (read-only audit partials, wave4-103)

- `GET /wallets/{address}` adds required `unknownCostTrades`, the subset
  of malformed indexed trade observations whose cost/amount evidence is
  unknown or invalid. It is not additive to `malformedTrades`. Such
  observations are excluded from reporting totals and the missing-evidence
  list discloses that exact PnL is unavailable. Existing amount strings
  and ambiguity markers retain their types. Clients with closed response
  schemas should regenerate; no effectful route is changed.
- Metrics open/last use event time within each known quote series, with
  stable replay ties and `orderUnknown` when chain and clock evidence
  conflict. Explicit unknown quote activity does not yield a SOL price.
- Contract: 3f5b8166828497bfdf359438e7c3cb09d10a088f45f82d5b97f7cb4695d9bdc4 -> e2ad95283bff2eb99c4a1ec9a1230caa73f3e1fa9a98996f5dff53c8f37dc0d5

## 0.1.0 — 2026-12-06 (observed market watchlists, wave4-118)

- Five authenticated synthetic watchlist management routes add owner-scoped
  observation rule CRUD. Writes use the separate watchlist write grant and are
  not forwarded by the standalone read client.
- `GET /notifications/inbox` now also admits the opt-in `market-alert`
  category with canonical internal market candle or project/holders source
  links. All existing categories and link shapes are retained. This response
  extension changes a closed enum and link pattern; strict consumers must
  regenerate types/validators before opting into this category. Missing
  preferences and unavailable source/rule access continue to deny notices.
- Contract: 9dfa91941e63b9aaa67135d49747d292c5c1c5e6fe74a6bd925698655f7b5069 -> 43427e99a3e79ea792176dc2d3d2332bcdf9add8ca9c0fb48f774bdd348cd2d9
- Contract: e2ad95283bff2eb99c4a1ec9a1230caa73f3e1fa9a98996f5dff53c8f37dc0d5 -> 43427e99a3e79ea792176dc2d3d2332bcdf9add8ca9c0fb48f774bdd348cd2d9

## 0.1.0 — 2026-12-06 (private indicative portfolio, wave4-119)

- Add read-only `GET /v1/wallet-tracking/{trackingId}/portfolio` and
  `GET /v1/wallet-tracking/{trackingId}/portfolio/history`. Both require
  exact read scope, current private tracking membership and an injected
  synthetic reporting model bound to the same tracking store. No user/price
  selectors, request bodies, mutation or execution endpoints. Both success
  shapes (including history snapshots) carry `synthetic: true` and
  `indicative: true`.
- Base-unit amounts and rational prices are decimal strings, not JSON numbers.
  Unknown price, precision or amounts remain explicitly unknown. Historical
  observations do not establish current holdings or spendable balances.
  Existing wallet-tracking activity and metadata contracts are unchanged.
  Regenerate the standalone client for the additive read methods.
- The cumulative comparison with S117 still includes S118's previously
  reviewed closed inbox enum/link extension (see the entry above). No
  further inbox changes in S119; strict inbox consumers from S117 must
  regenerate for the same market-alert category and internal links.
- Contract: 9dfa91941e63b9aaa67135d49747d292c5c1c5e6fe74a6bd925698655f7b5069 -> b6dbd9d75d30e7a1a956cde78405161e3e517d0c872ca8ca90d3bd30001edc9f

## 0.1.0 — 2026-12-07 (S120 synthetic rankings)

- Add two default-off GET contracts: /v1/paper/leaderboard?period=day|week|all-time
  and /v1/creators/rankings. Both need exact read scope and a host-bound
  ranking principal, with no-store/no-referrer. Regenerate clients to use
  these new operations. Every data envelope and row is labelled synthetic;
  paper also carries simulated, and creator also carries observed. No
  public production publication, competitor eligibility, prizes, monetary
  metrics or write operation. Existing unavailable paper-rules contract is
  unchanged. See [rankings](rankings.md).

## 0.1.0 — 2026-12-07 (S122 onboarding and help content)

- Add ten default-off help-content operations under `/v1/help-content`:
  localized published list, item and search; editorial list and history;
  draft creation, versioned edit, review submission, independent reviewer
  publication and withdrawal. Exact read scope, current host role, and
  synthetic-only compliance gates apply. No production publication.
- Reader DTOs exclude editorial principal IDs and never return drafts.
  Publication and discovery are locale-specific. Mutations use a current
  expected version (creation is unique) rather than replaying private data
  or accepting an author or reviewer identity from the caller.
- Regenerate the client for the five additive read operations. Editorial
  mutations remain excluded from the generated read client. Existing routes
  and data shapes are unchanged. See [help content](help-content.md).

## 0.1.0 — 2026-12-12 (order states and error codes, api-order-state-contract)

- `GET /orders/{requestId}`: `state` and `history[].state` now list every
  state the route returns. Added `unknown-pending-reconciliation` (outcome
  unknown, do not retry; the order is held until reconciliation) and
  `reconciled-absent` (finalized reconciliation found no execution). The
  route already returned both; the generated client rejected such bodies
  as `invalid-response`, including landed orders whose history holds the
  unknown state.
- `error` is now typed as `null` or one of the bounded codes the route
  already returns: `transaction-reverted`, `sender-rejected`,
  `provisional-error`, `upstream-error`. It was previously undeclared.
- Response values are unchanged. Clients should regenerate their types and
  validators, show an `unknown-pending-reconciliation` order as "Outcome
  unknown. Don't retry." rather than as an error or a safe state.
- Contract: 53aeb4d6ff991a6459e055ca40b65307113e3cce2d1781c23cf61f2f262d0334 -> 97f09134076e12492fd92e3e3f97b5d6b4534b3471a69812df8d59d9417d2150

## 0.1.0 — 2026-12-28 (quote asset of wallet amounts, b64-l2-02-wallet-quote-units)

- `GET /wallets/{address}`: every position has a new required `quote` with
  `mint` and `decimals`. It names the asset of that position's `costBasis`,
  `averageCost` and `realizedPnl`. Until now a profit of 50 USDC and a profit
  of 0.05 SOL both read `"realizedPnl": "50000000"`.
- The body has a new required `realizedPnlByQuote`: one entry per quote asset,
  with `quote`, the number of `positions` and their total `realizedPnl`. The
  entries follow the order in which the positions first name each asset. A
  wallet without positions gets an empty list.
- `null` means that the indexed trades never said. It is not SOL, and unknown
  decimals are not 0. Only the native mint implies 9 decimals by itself.
  Several positions without a `mint` share one entry, although their assets may
  differ.
- `realizedPnl` and every `missing` note keep their meaning and text. The
  older total is still one sum over all positions, so it has no unit when
  `realizedPnlByQuote` has more than one entry.
- Clients should regenerate their types and validators: the response is closed
  and has new required fields. Show amounts with their `quote`, and read
  `realizedPnlByQuote` instead of `realizedPnl`. Never add two entries, and
  show an amount with a `null` in its `quote` as raw units.
- Contract: 978679f9313e032e328dd85bc9e20e7d7ad15b8b453961bfe77b5fff1a264def -> 6a7fcbc902a440e919907e95eb6aeed65f62859cd2478a9eee680fb839e01fbb

## 0.1.0 — 2027-01-01 (inbox read state, b70-l5-01-inbox-serves-read-labels)

- `GET /notifications/inbox`: every item has a new required `read`: `read`,
  `unread` or `unknown`. Until now a client only got `acknowledgedAt: null`.
  After a service restart, a notice read before looked like a new one.
- The page has two new required fields. `coverage` is `complete`, `partial`,
  `stale` or `unknown`, and says how much of the read history is known.
  `unread` counts the whole inbox, not only the page.
- `unread` is `null` while anything is unknown. It is never 0 for "not known".
  An empty page means "nothing new" only when `coverage` is `complete`.
- Items, their order, paging and the acknowledgement are unchanged.
- Clients should regenerate their types and validators: the response is closed
  and has new required fields. Use `read` instead of testing `acknowledgedAt`,
  and never show `unknown` as unread.
- Contract: 6a7fcbc902a440e919907e95eb6aeed65f62859cd2478a9eee680fb839e01fbb -> 883174fbd9bc05f01a2a473cef63c2e756473c883d009b10c74f7937891a8883

## 0.1.0 — 2027-01-02 (launch alert kind, b70-l4-06-creator-launch-alerts)

- `GET /notifications/inbox`: an item may have a new optional `alert`. It is
  `launch-stage-recorded`, `launch-graduated` or `launch-needs-review`. Only a
  notice of the category `lifecycle` can have it, and only a launch's creator
  gets such a notice. Until now a creator could not tell these notices apart.
- `launch-graduated` needs observed finality. A completed curve is
  `launch-stage-recorded`. So is a direct pool, which never graduates.
- `alert` says what was recorded when the notice was made. It is not the
  launch's status now: open `href` for that.
- All other items have no `alert` field, never a `null`. Their fields, order,
  paging and the acknowledgement are unchanged.
- Clients should regenerate their types and validators. The response is closed,
  so an old validator refuses a page with the new field.
- Contract: 883174fbd9bc05f01a2a473cef63c2e756473c883d009b10c74f7937891a8883 -> 6ef02254f15ae0b88cdfceb17e4093efa15bdc2b5d6a8c9521edf8bd5e4ba792

## 0.1.0 — 2027-01-02 (token page phase, b68-l2-04-page-phase-from-evidence)

- `GET /tokens/{mint}`: `page.phase` has the two new values `target-reached` and
  `unknown`, next to `curve` and `graduated`.
- Until now a raise at or above its target was served as `graduated`, also when
  the token had never left its bonding curve. That raise is now
  `target-reached`. One base unit below the target is still `curve`.
- `graduated` now needs a verified graduation: a finalized migration of this
  token's curve into a pool. `unknown` means that the graduation readings do not
  say, or that they were refused.
- This route gets no graduation readings yet, so it answers `curve` or
  `target-reached` only. `GET /tokens/{mint}/page` prints the same word.
- Clients should regenerate their types and validators: an old validator
  refuses the new values. Never show `target-reached` as graduated, and never
  show `unknown` as `curve`.
- Contract: 6ef02254f15ae0b88cdfceb17e4093efa15bdc2b5d6a8c9521edf8bd5e4ba792 -> c82c00cfeb04d8431fa3b1003a795ae2010002c70f4af36496dfdb100987524d

## 0.1.0 — 2027-01-02 (profile handles in search, b69-l3-d05-profile-handle-in-search)

- `GET /v1/search`: a profile item has a new optional `handle`, in lower case.
  No other kind of item has one. A viewer who may not see the profile does not
  get the handle either.
- For an item with a handle, `components.textMatch` is 3 only when the query is
  that whole handle, with or without `@` and in any case. Until now the owner
  got 2, and a profile that copied the handle as its display name got 3.
- A profile's display name or bio therefore gets 2 at most. Show an exact
  handle match only for an item with a `handle` and a `textMatch` of 3.
- Other items, the component order and the ranking version are unchanged.
- Clients should regenerate their types and validators: the response is closed
  and has a new optional field.
- Contract: c82c00cfeb04d8431fa3b1003a795ae2010002c70f4af36496dfdb100987524d -> 27ed282a5f7128ddae52ae05c3668cfea6ce694341c09e8a5d3b6639b8a99692

<!-- bark-api-changelog:start absent 53aeb4d6ff991a6459e055ca40b65307113e3cce2d1781c23cf61f2f262d0334 23e37ada55aca1b073020d576f36ff7517df6db6 9c64516fc140b1eb5df952acc1e5643f8fe216453dde1a8bf338bb98f67e6d6f -->
## Automated comparison — `0.1.0`

- Base: local commit `23e37ada55aca1b073020d576f36ff7517df6db6` (default `origin/main`; override `BARK_BASE_REF`).
- No OpenAPI document at base commit (initial contract adoption).
- Current document digest: `53aeb4d6ff991a6459e055ca40b65307113e3cce2d1781c23cf61f2f262d0334`.

Generated by `node scripts/gen-api-changelog.mjs --write` using the existing OpenAPI compatibility comparator.
These are contract differences, not independent review, a migration acknowledgment, or production approval.
Categories may overlap; an addition can also be breaking. Other differences are not proven compatible.

### Added (449)

- `GET /health: operation added`
- `GET /intel/creators/{address}/history: operation added`
- `GET /intel/tokens/{mint}/evidence: operation added`
- `GET /intel/tokens/{mint}/holders: operation added`
- `GET /launches: operation added`
- `GET /launchpad/discovery: operation added`
- `GET /launchpad/projects/{projectId}/claim-status: operation added`
- `GET /launchpad/projects/{projectId}/lifecycle: operation added`
- `GET /launchpad/projects/{projectId}/quote: operation added`
- `GET /launchpad/projects/{projectId}/receipts: operation added`
- `GET /launchpad/projects/{projectId}: operation added`
- `GET /market/discovery: operation added`
- `GET /market/projects/{projectId}/evidence: operation added`
- `GET /market/projects/{projectId}/holders: operation added`
- `GET /market/projects/{projectId}/quote: operation added`
- `GET /market/projects/{projectId}: operation added`
- `GET /market/search: operation added`
- `GET /metrics: operation added`
- `GET /notifications/inbox: operation added`
- `GET /orders/{requestId}: operation added`
- `GET /social/appeals/{appealId}: operation added`
- `GET /social/appeals: operation added`
- `GET /social/dm/appeals/{appealId}: operation added`
- `GET /social/dm/appeals: operation added`
- `GET /social/dm/conversations/{conversationId}/events: operation added`
- `GET /social/dm/conversations/{conversationId}/messages: operation added`
- `GET /social/dm/conversations: operation added`
- `GET /social/dm/moderation: operation added`
- `GET /social/dm/reports/{reportId}: operation added`
- `GET /social/dm/requests: operation added`
- `GET /social/feed/asset/{assetId}: operation added`
- `GET /social/feed/home: operation added`
- `GET /social/feed/profile/{principalId}: operation added`
- `GET /social/moderation: operation added`
- `GET /social/posts/{postId}/consents: operation added`
- `GET /social/posts/{postId}/history: operation added`
- `GET /social/posts/{postId}: operation added`
- `GET /social/profiles/{principalId}: operation added`
- `GET /social/relations: operation added`
- `GET /social/rooms/appeals/{appealId}: operation added`
- `GET /social/rooms/appeals: operation added`
- `GET /social/rooms/list: operation added`
- `GET /social/rooms/moderation: operation added`
- `GET /social/rooms/reports/{reportId}: operation added`
- `GET /social/rooms/{roomId}/eligibility: operation added`
- `GET /social/rooms/{roomId}/events: operation added`
- `GET /social/rooms/{roomId}/memberships: operation added`
- `GET /social/rooms/{roomId}/messages: operation added`
- `GET /social/rooms/{roomId}: operation added`
- `GET /tokens/search: operation added`
- `GET /tokens/{mint}/candles: operation added`
- `GET /tokens/{mint}/chart.svg: operation added`
- `GET /tokens/{mint}/markers: operation added`
- `GET /tokens/{mint}/metrics: operation added`
- `GET /tokens/{mint}/page: operation added`
- `GET /tokens/{mint}: operation added`
- `GET /trades: operation added`
- `GET /v1/alerts/watchlists/{watchlistId}: operation added`
- `GET /v1/alerts/watchlists: operation added`
- `GET /v1/creator/projects/{projectId}/announcements/{announcementId}: operation added`
- `GET /v1/creator/projects/{projectId}/content: operation added`
- `GET /v1/creators/rankings: operation added`
- `GET /v1/help-content/editor/{slug}: operation added`
- `GET /v1/help-content/editor: operation added`
- `GET /v1/help-content/search: operation added`
- `GET /v1/help-content/{slug}: operation added`
- `GET /v1/help-content: operation added`
- `GET /v1/listing/projects/{projectId}/removal-notice: operation added`
- `GET /v1/listing/queue: operation added`
- `GET /v1/listing/requests/{requestId}: operation added`
- `GET /v1/market/{asset}/candles: operation added`
- `GET /v1/moderation/cases: operation added`
- `GET /v1/moderation/queue: operation added`
- `GET /v1/paper/accounts/{accountId}/archive: operation added`
- `GET /v1/paper/accounts/{accountId}/export: operation added`
- `GET /v1/paper/accounts/{accountId}/orders: operation added`
- `GET /v1/paper/accounts/{accountId}/performance: operation added`
- `GET /v1/paper/accounts/{accountId}/rules: operation added`
- `GET /v1/paper/accounts/{accountId}: operation added`
- `GET /v1/paper/leaderboard: operation added`
- `GET /v1/privacy/admin/requests/{requestId}: operation added`
- `GET /v1/privacy/requests/{requestId}/bundle: operation added`
- `GET /v1/privacy/requests/{requestId}: operation added`
- `GET /v1/search: operation added`
- `GET /v1/support/admin/cases/{caseId}/export: operation added`
- `GET /v1/support/admin/queues: operation added`
- `GET /v1/support/admin/sla: operation added`
- `GET /v1/support/cases/{caseId}/export: operation added`
- `GET /v1/views/r1/account: operation added`
- `GET /v1/views/r1/activity/{projectId}: operation added`
- `GET /v1/views/r1/claims/{projectId}: operation added`
- `GET /v1/views/r1/community/{projectId}: operation added`
- `GET /v1/views/r1/discovery: operation added`
- `GET /v1/views/r1/lifecycle/{projectId}: operation added`
- `GET /v1/views/r1/project/{projectId}: operation added`
- `GET /v1/views/r1/quote-review/{projectId}: operation added`
- `GET /v1/views/r1/studio/{projectId}: operation added`
- `GET /v1/views/r1/support: operation added`
- `GET /v1/views/r2/community/{projectId}: operation added`
- `GET /v1/views/r2/embed/{projectId}: operation added`
- `GET /v1/views/r2/intelligence/{projectId}: operation added`
- `GET /v1/views/r2/listing-ops/{projectId}: operation added`
- `GET /v1/views/r2/marketplace: operation added`
- `GET /v1/views/r2/moderation: operation added`
- `GET /v1/views/r2/paper/account: operation added`
- `GET /v1/views/r2/paper/trade: operation added`
- `GET /v1/views/r2/profile/{principalId}: operation added`
- `GET /v1/views/r2/terminal/{projectId}: operation added`
- `GET /v1/views/r2/watchlist: operation added`
- `GET /v1/wallet-tracking/{trackingId}/activity: operation added`
- `GET /v1/wallet-tracking/{trackingId}/portfolio/history: operation added`
- `GET /v1/wallet-tracking/{trackingId}/portfolio: operation added`
- `GET /v1/wallet-tracking: operation added`
- `GET /v1/webhooks/subscriptions/{subscriptionId}/deliveries: operation added`
- `GET /v1/webhooks/subscriptions/{subscriptionId}: operation added`
- `GET /v1/webhooks/subscriptions: operation added`
- `GET /wallets/{address}: operation added`
- `POST /launchpad/projects/{projectId}/claims: operation added`
- `POST /launchpad/projects/{projectId}/consent: operation added`
- `POST /launchpad/projects: operation added`
- `POST /market/projects/{projectId}/admission: operation added`
- `POST /market/projects/{projectId}/delist: operation added`
- `POST /notifications/inbox/{notificationId}/ack: operation added`
- `POST /orders: operation added`
- `POST /social/appeals/{appealId}/decision: operation added`
- `POST /social/dm/appeals/{appealId}/decision: operation added`
- `POST /social/dm/conversations/open: operation added`
- `POST /social/dm/conversations/{conversationId}/messages/send: operation added`
- `POST /social/dm/conversations/{conversationId}/messages/{messageId}/deletion: operation added`
- `POST /social/dm/conversations/{conversationId}/messages/{messageId}/edit: operation added`
- `POST /social/dm/moderation/actions: operation added`
- `POST /social/dm/moderation/{actionId}/appeal: operation added`
- `POST /social/dm/moderation/{actionId}/reversal: operation added`
- `POST /social/dm/reports/send: operation added`
- `POST /social/dm/requests/send: operation added`
- `POST /social/dm/requests/{requestId}/decision: operation added`
- `POST /social/follows/{principalId}: operation added`
- `POST /social/friendships/{principalId}: operation added`
- `POST /social/moderation/actions: operation added`
- `POST /social/moderation/{actionId}/appeal: operation added`
- `POST /social/moderation/{actionId}/reversal: operation added`
- `POST /social/posts/{postId}/consent: operation added`
- `POST /social/posts/{postId}/edit: operation added`
- `POST /social/posts: operation added`
- `POST /social/preferences/{principalId}: operation added`
- `POST /social/profile/wallet: operation added`
- `POST /social/profile: operation added`
- `POST /social/rooms/appeals/{appealId}/decision: operation added`
- `POST /social/rooms/create: operation added`
- `POST /social/rooms/moderation/actions: operation added`
- `POST /social/rooms/moderation/{actionId}/appeal: operation added`
- `POST /social/rooms/moderation/{actionId}/reversal: operation added`
- `POST /social/rooms/reports/send: operation added`
- `POST /social/rooms/{roomId}/memberships/{principalId}: operation added`
- `POST /social/rooms/{roomId}/messages/send: operation added`
- `POST /social/rooms/{roomId}/messages/{messageId}/deletion: operation added`
- `POST /social/rooms/{roomId}/messages/{messageId}/edit: operation added`
- `POST /v1/alerts/watchlists/create: operation added`
- `POST /v1/alerts/watchlists/{watchlistId}/delete: operation added`
- `POST /v1/alerts/watchlists/{watchlistId}/update: operation added`
- `POST /v1/creator/projects/{projectId}/announcements/{announcementId}/publish: operation added`
- `POST /v1/creator/projects/{projectId}/announcements/{announcementId}/revisions: operation added`
- `POST /v1/creator/projects/{projectId}/drafts: operation added`
- `POST /v1/creator/projects/{projectId}/media: operation added`
- `POST /v1/creator/projects/{projectId}/submit: operation added`
- `POST /v1/help-content/create: operation added`
- `POST /v1/help-content/{slug}/delete: operation added`
- `POST /v1/help-content/{slug}/publish: operation added`
- `POST /v1/help-content/{slug}/review: operation added`
- `POST /v1/help-content/{slug}/update: operation added`
- `POST /v1/listing/requests/{requestId}/appeal-decision: operation added`
- `POST /v1/listing/requests/{requestId}/appeal: operation added`
- `POST /v1/listing/requests/{requestId}/decide: operation added`
- `POST /v1/listing/requests/{requestId}/remove: operation added`
- `POST /v1/listing/requests/{requestId}/review: operation added`
- `POST /v1/listing/requests: operation added`
- `POST /v1/moderation/escalate-overdue: operation added`
- `POST /v1/moderation/reports/{reportId}/appeal-decision: operation added`
- `POST /v1/moderation/reports/{reportId}/appeal: operation added`
- `POST /v1/moderation/reports/{reportId}/decision: operation added`
- `POST /v1/moderation/reports: operation added`
- `POST /v1/paper/accounts/{accountId}/orders/create: operation added`
- `POST /v1/paper/accounts/{accountId}/orders/{orderId}/cancel: operation added`
- `POST /v1/paper/accounts/{accountId}/reset: operation added`
- `POST /v1/paper/accounts: operation added`
- `POST /v1/privacy/admin/requests/{requestId}/run: operation added`
- `POST /v1/privacy/requests: operation added`
- `POST /v1/support/admin/cases/{caseId}/assignment: operation added`
- `POST /v1/support/cases/{caseId}/attachments: operation added`
- `POST /v1/wallet-tracking/track: operation added`
- `POST /v1/wallet-tracking/{trackingId}/delete: operation added`
- `POST /v1/webhooks/subscriptions/create: operation added`
- `POST /v1/webhooks/subscriptions/{subscriptionId}/delete: operation added`
- `POST /v1/webhooks/subscriptions/{subscriptionId}/update: operation added`
- `components/schemas/ApiError: component added`
- `components/schemas/CreatorAnnouncementEditInput: component added`
- `components/schemas/CreatorAnnouncementPublishInput: component added`
- `components/schemas/CreatorAnnouncementRevision: component added`
- `components/schemas/CreatorAnnouncementSnapshot: component added`
- `components/schemas/CreatorContentSnapshotDto: component added`
- `components/schemas/CreatorDraftInput: component added`
- `components/schemas/CreatorDraftVersion: component added`
- `components/schemas/CreatorLaunchRequest: component added`
- `components/schemas/CreatorMediaInput: component added`
- `components/schemas/CreatorMediaRecord: component added`
- `components/schemas/CreatorMetadata: component added`
- `components/schemas/CreatorRankingRowDto: component added`
- `components/schemas/CreatorRankingsDto: component added`
- `components/schemas/CreatorSubmitInput: component added`
- `components/schemas/CreatorValidationIssue: component added`
- `components/schemas/CreatorValidationReport: component added`
- `components/schemas/DenominatedAmount: component added`
- `components/schemas/ExactFraction: component added`
- `components/schemas/FrontierPendingResponse: component added`
- `components/schemas/HelpContentCreateDto: component added`
- `components/schemas/HelpContentDeletedDto: component added`
- `components/schemas/HelpContentDto: component added`
- `components/schemas/HelpContentEditorialListDto: component added`
- `components/schemas/HelpContentListDto: component added`
- `components/schemas/HelpContentRevisionDto: component added`
- `components/schemas/HelpContentSearchDto: component added`
- `components/schemas/HelpContentUpdateDto: component added`
- `components/schemas/HelpContentVersionDto: component added`
- `components/schemas/IntelDeveloperHistory: component added`
- `components/schemas/IntelTokenEvidence: component added`
- `components/schemas/IntelTokenHolders: component added`
- `components/schemas/LaunchpadAmount: component added`
- `components/schemas/LaunchpadAsset: component added`
- `components/schemas/LaunchpadClaimStatus: component added`
- `components/schemas/LaunchpadDiscovery: component added`
- `components/schemas/LaunchpadDraft: component added`
- `components/schemas/LaunchpadDraftRequest: component added`
- `components/schemas/LaunchpadLifecycle: component added`
- `components/schemas/LaunchpadQuote: component added`
- `components/schemas/LaunchpadReceipts: component added`
- `components/schemas/LegacyCandle: component added`
- `components/schemas/LegacyCandles: component added`
- `components/schemas/LegacyHealth: component added`
- `components/schemas/LegacyHistory: component added`
- `components/schemas/LegacyLaunches: component added`
- `components/schemas/LegacyMarkers: component added`
- `components/schemas/LegacyOrder: component added`
- `components/schemas/LegacySearch: component added`
- `components/schemas/LegacyTokenMetrics: component added`
- `components/schemas/LegacyTokenPage: component added`
- `components/schemas/LegacyTradeEvent: component added`
- `components/schemas/LegacyTrades: component added`
- `components/schemas/LegacyWallet: component added`
- `components/schemas/ListingAppealDecisionInput: component added`
- `components/schemas/ListingAppealInput: component added`
- `components/schemas/ListingAssetDto: component added`
- `components/schemas/ListingMutationReceipt: component added`
- `components/schemas/ListingRemovalNoticeDto: component added`
- `components/schemas/ListingRemoveInput: component added`
- `components/schemas/ListingRequestDto: component added`
- `components/schemas/ListingRequestPage: component added`
- `components/schemas/ListingSubmitInput: component added`
- `components/schemas/MarketAlertAsset: component added`
- `components/schemas/MarketAlertCondition: component added`
- `components/schemas/MarketAlertRule: component added`
- `components/schemas/MarketAlertRuleInput: component added`
- `components/schemas/MarketCandlePage: component added`
- `components/schemas/MarketConfirmedCandle: component added`
- `components/schemas/MarketConfirmedStats: component added`
- `components/schemas/MarketEvidence: component added`
- `components/schemas/MarketFinalizedCandle: component added`
- `components/schemas/MarketFinalizedStats: component added`
- `components/schemas/MarketHolders: component added`
- `components/schemas/MarketListingResult: component added`
- `components/schemas/MarketObservationAge: component added`
- `components/schemas/MarketProject: component added`
- `components/schemas/MarketQuote: component added`
- `components/schemas/MarketSearch: component added`
- `components/schemas/MarketWatchlist: component added`
- `components/schemas/MarketWatchlistDeleted: component added`
- `components/schemas/MarketWatchlistInput: component added`
- `components/schemas/MarketWatchlistList: component added`
- `components/schemas/Message: component added`
- `components/schemas/MessageAppealCase: component added`
- `components/schemas/MessageConversation: component added`
- `components/schemas/MessageEvent: component added`
- `components/schemas/MessageEventPage: component added`
- `components/schemas/MessageModerationAction: component added`
- `components/schemas/MessageModerationState: component added`
- `components/schemas/MessagePage: component added`
- `components/schemas/MessageReport: component added`
- `components/schemas/MessageReportReview: component added`
- `components/schemas/MessageRequest: component added`
- `components/schemas/ModerationAppealDto: component added`
- `components/schemas/ModerationAppealInput: component added`
- `components/schemas/ModerationAppealReviewDto: component added`
- `components/schemas/ModerationAppealReviewInput: component added`
- `components/schemas/ModerationCaseDto: component added`
- `components/schemas/ModerationCasePage: component added`
- `components/schemas/ModerationDecisionDto: component added`
- `components/schemas/ModerationDecisionInput: component added`
- `components/schemas/ModerationReceiptDto: component added`
- `components/schemas/ModerationReportDto: component added`
- `components/schemas/ModerationReportInput: component added`
- `components/schemas/ModerationSweepDto: component added`
- `components/schemas/ModerationTargetDto: component added`
- `components/schemas/NotImplemented: component added`
- `components/schemas/NotificationAcknowledgement: component added`
- `components/schemas/NotificationInboxItem: component added`
- `components/schemas/NotificationInboxPage: component added`
- `components/schemas/PaperLeaderboardDto: component added`
- `components/schemas/PaperLeaderboardRowDto: component added`
- `components/schemas/PaperOrderRecordDto: component added`
- `components/schemas/PaperRecordAccountDto: component added`
- `components/schemas/PaperRecordExportDto: component added`
- `components/schemas/PaperRecordFillDto: component added`
- `components/schemas/PaperRecordHistoryDto: component added`
- `components/schemas/PaperRecordIntentDto: component added`
- `components/schemas/PaperRecordMutationDto: component added`
- `components/schemas/PaperRecordPerformanceDto: component added`
- `components/schemas/PaperRecordRulesDto: component added`
- `components/schemas/PaperRecordTransitionDto: component added`
- `components/schemas/PortfolioHistory: component added`
- `components/schemas/PortfolioHolding: component added`
- `components/schemas/PortfolioPrice: component added`
- `components/schemas/PortfolioSnapshot: component added`
- `components/schemas/PrivacyBundleDto: component added`
- `components/schemas/PrivacyExportRow: component added`
- `components/schemas/PrivacyRequestDto: component added`
- `components/schemas/PrivacyRequestInput: component added`
- `components/schemas/PrivacyStoreProgress: component added`
- `components/schemas/PublicMarketListing: component added`
- `components/schemas/R1Account: component added`
- `components/schemas/R1Activity: component added`
- `components/schemas/R1Claims: component added`
- `components/schemas/R1Community: component added`
- `components/schemas/R1Discovery: component added`
- `components/schemas/R1Lifecycle: component added`
- `components/schemas/R1Project: component added`
- `components/schemas/R1Quote: component added`
- `components/schemas/R1Studio: component added`
- `components/schemas/R1Support: component added`
- `components/schemas/R2Community: component added`
- `components/schemas/R2Embed: component added`
- `components/schemas/R2Intelligence: component added`
- `components/schemas/R2ListingOps: component added`
- `components/schemas/R2Marketplace: component added`
- `components/schemas/R2Moderation: component added`
- `components/schemas/R2PaperAccount: component added`
- `components/schemas/R2PaperTrade: component added`
- `components/schemas/R2Profile: component added`
- `components/schemas/R2Terminal: component added`
- `components/schemas/R2Watchlist: component added`
- `components/schemas/ResearchBundle: component added`
- `components/schemas/ResearchConfidence: component added`
- `components/schemas/ResearchCoverage: component added`
- `components/schemas/ResearchEvidence: component added`
- `components/schemas/ResearchFreshness: component added`
- `components/schemas/ResearchModelCard: component added`
- `components/schemas/ResearchSubject: component added`
- `components/schemas/Room: component added`
- `components/schemas/RoomEligibility: component added`
- `components/schemas/RoomMembership: component added`
- `components/schemas/SearchPage: component added`
- `components/schemas/SearchRankingComponents: component added`
- `components/schemas/SearchResultItem: component added`
- `components/schemas/SocialAcknowledgement: component added`
- `components/schemas/SocialAcknowledgementWithId: component added`
- `components/schemas/SocialAppeal: component added`
- `components/schemas/SocialAppealCase: component added`
- `components/schemas/SocialAppealRecord: component added`
- `components/schemas/SocialMarkup: component added`
- `components/schemas/SocialModerationAction: component added`
- `components/schemas/SocialModerationState: component added`
- `components/schemas/SocialPost: component added`
- `components/schemas/SocialPostConsent: component added`
- `components/schemas/SocialPostConsents: component added`
- `components/schemas/SocialPostPage: component added`
- `components/schemas/SocialProfile: component added`
- `components/schemas/SocialRelations: component added`
- `components/schemas/SupportAssignment: component added`
- `components/schemas/SupportAssignmentInput: component added`
- `components/schemas/SupportAttachmentInput: component added`
- `components/schemas/SupportAttachmentMetadata: component added`
- `components/schemas/SupportAttachmentRecord: component added`
- `components/schemas/SupportCaseExport: component added`
- `components/schemas/SupportQueueSnapshot: component added`
- `components/schemas/SupportRoutingEvent: component added`
- `components/schemas/SupportRoutingSnapshot: component added`
- `components/schemas/SupportSlaCategory: component added`
- `components/schemas/SupportSlaMetric: component added`
- `components/schemas/SupportSlaReport: component added`
- `components/schemas/WalletActivityGap: component added`
- `components/schemas/WalletActivityInterval: component added`
- `components/schemas/WalletActivityItem: component added`
- `components/schemas/WalletActivityPage: component added`
- `components/schemas/WalletActivityProvenance: component added`
- `components/schemas/WalletTrackingDeletion: component added`
- `components/schemas/WalletTrackingInput: component added`
- `components/schemas/WalletTrackingPage: component added`
- `components/schemas/WalletTrackingRecord: component added`
- `components/schemas/WebhookCreated: component added`
- `components/schemas/WebhookDeleted: component added`
- `components/schemas/WebhookDeliveryLog: component added`
- `components/schemas/WebhookDeliveryLogs: component added`
- `components/schemas/WebhookSubscription: component added`
- `components/schemas/WebhookSubscriptionInput: component added`
- `components/schemas/WebhookSubscriptionList: component added`
- `components/securitySchemes/bark-admin: component added`
- `components/securitySchemes/bark-creator-principal: component added`
- `components/securitySchemes/bark-creator-write: component added`
- `components/securitySchemes/bark-help-author: component added`
- `components/securitySchemes/bark-help-editor: component added`
- `components/securitySchemes/bark-help-principal: component added`
- `components/securitySchemes/bark-help-reader: component added`
- `components/securitySchemes/bark-help-reviewer: component added`
- `components/securitySchemes/bark-launchpad-claim: component added`
- `components/securitySchemes/bark-launchpad-consent: component added`
- `components/securitySchemes/bark-launchpad-draft: component added`
- `components/securitySchemes/bark-launchpad-read: component added`
- `components/securitySchemes/bark-listing-independent-reviewer: component added`
- `components/securitySchemes/bark-listing-principal: component added`
- `components/securitySchemes/bark-listing-requester: component added`
- `components/securitySchemes/bark-listing-reviewer: component added`
- `components/securitySchemes/bark-listing-write: component added`
- `components/securitySchemes/bark-moderation-independent-reviewer: component added`
- `components/securitySchemes/bark-moderation-moderator: component added`
- `components/securitySchemes/bark-moderation-principal: component added`
- `components/securitySchemes/bark-moderation-queue: component added`
- `components/securitySchemes/bark-moderation-staff: component added`
- `components/securitySchemes/bark-moderation-write: component added`
- `components/securitySchemes/bark-notification-principal: component added`
- `components/securitySchemes/bark-paper-principal: component added`
- `components/securitySchemes/bark-paper-write: component added`
- `components/securitySchemes/bark-privacy-owner: component added`
- `components/securitySchemes/bark-privacy-principal: component added`
- `components/securitySchemes/bark-privacy-review: component added`
- `components/securitySchemes/bark-privacy-run: component added`
- `components/securitySchemes/bark-privacy-write: component added`
- `components/securitySchemes/bark-ranking-principal: component added`
- `components/securitySchemes/bark-read: component added`
- `components/securitySchemes/bark-search-principal: component added`
- `components/securitySchemes/bark-social-principal: component added`
- `components/securitySchemes/bark-social-write: component added`
- `components/securitySchemes/bark-support-admin: component added`
- `components/securitySchemes/bark-support-owner: component added`
- `components/securitySchemes/bark-support-principal: component added`
- `components/securitySchemes/bark-support-write: component added`
- `components/securitySchemes/bark-trade: component added`
- `components/securitySchemes/bark-wallet-tracking-principal: component added`
- `components/securitySchemes/bark-watchlist-principal: component added`
- `components/securitySchemes/bark-watchlist-write: component added`
- `components/securitySchemes/bark-webhook-principal: component added`
- `components/securitySchemes/bark-webhook-write: component added`

### Deprecated (0)

None reported.

### Breaking (compatibility comparator) (0)

None reported.

### Other differences (descriptive only) (0)

None reported.
<!-- bark-api-changelog:end -->

<!-- bark-api-changelog:start 53aeb4d6ff991a6459e055ca40b65307113e3cce2d1781c23cf61f2f262d0334 97f09134076e12492fd92e3e3f97b5d6b4534b3471a69812df8d59d9417d2150 6cd8018678a5e44b40aba166538dbb0c20c9d570 999e6e524f33d8b18c6fd415ea9c3f9f8f45fb1ba540fdea3dc32a3486de3bf8 -->
## Automated comparison — `0.1.0`

- Base: local commit `6cd8018678a5e44b40aba166538dbb0c20c9d570` (default `origin/main`; override `BARK_BASE_REF`).
- Baseline document digest: `53aeb4d6ff991a6459e055ca40b65307113e3cce2d1781c23cf61f2f262d0334`.
- Current document digest: `97f09134076e12492fd92e3e3f97b5d6b4534b3471a69812df8d59d9417d2150`.

Generated by `node scripts/gen-api-changelog.mjs --write` using the existing OpenAPI compatibility comparator.
These are contract differences, not independent review, a migration acknowledgment, or production approval.
Categories may overlap; an addition can also be breaking. Other differences are not proven compatible.

### Added (0)

None reported.

### Deprecated (0)

None reported.

### Breaking (compatibility comparator) (1)

- `GET /orders/{requestId}: response changed: 200 application/json`

### Other differences (descriptive only) (1)

- `components/schemas/LegacyOrder: component changed`
<!-- bark-api-changelog:end -->

<!-- bark-api-changelog:start 97f09134076e12492fd92e3e3f97b5d6b4534b3471a69812df8d59d9417d2150 978679f9313e032e328dd85bc9e20e7d7ad15b8b453961bfe77b5fff1a264def 43d182976a716dbfa537b2c94792176cad859c8d 3079fd641560ed0587b0ee841c0db170f8fa0d3042d51524bcba9734256dae27 -->
## Automated comparison — `0.1.0`

- Base: local commit `43d182976a716dbfa537b2c94792176cad859c8d` (default `origin/main`; override `BARK_BASE_REF`).
- Baseline document digest: `97f09134076e12492fd92e3e3f97b5d6b4534b3471a69812df8d59d9417d2150`.
- Current document digest: `978679f9313e032e328dd85bc9e20e7d7ad15b8b453961bfe77b5fff1a264def`.

Generated by `node scripts/gen-api-changelog.mjs --write` using the existing OpenAPI compatibility comparator.
These are contract differences, not independent review, a migration acknowledgment, or production approval.
Categories may overlap; an addition can also be breaking. Other differences are not proven compatible.

### Added (0)

None reported.

### Deprecated (0)

None reported.

### Breaking (compatibility comparator) (0)

None reported.

### Other differences (descriptive only) (1)

- `components/schemas/LegacyOrder: component changed`
<!-- bark-api-changelog:end -->

<!-- bark-api-changelog:start 978679f9313e032e328dd85bc9e20e7d7ad15b8b453961bfe77b5fff1a264def 6a7fcbc902a440e919907e95eb6aeed65f62859cd2478a9eee680fb839e01fbb e97eb7b2598527d2295b6b9b07ef618a1992ed10 e9e723291d13ccf2da18b72f6f1b4f54a60f4ed693c7edf893e1127bc10c0052 -->
## Automated comparison — `0.1.0`

- Base: local commit `e97eb7b2598527d2295b6b9b07ef618a1992ed10` (default `origin/main`; override `BARK_BASE_REF`).
- Baseline document digest: `978679f9313e032e328dd85bc9e20e7d7ad15b8b453961bfe77b5fff1a264def`.
- Current document digest: `6a7fcbc902a440e919907e95eb6aeed65f62859cd2478a9eee680fb839e01fbb`.

Generated by `node scripts/gen-api-changelog.mjs --write` using the existing OpenAPI compatibility comparator.
These are contract differences, not independent review, a migration acknowledgment, or production approval.
Categories may overlap; an addition can also be breaking. Other differences are not proven compatible.

### Added (2)

- `components/schemas/LegacyWallet/properties/positions/items/properties/quote: schema definition added`
- `components/schemas/LegacyWallet/properties/realizedPnlByQuote: schema definition added`

### Deprecated (0)

None reported.

### Breaking (compatibility comparator) (1)

- `GET /wallets/{address}: response changed: 200 application/json`

### Other differences (descriptive only) (1)

- `components/schemas/LegacyWallet: component changed`
<!-- bark-api-changelog:end -->

<!-- bark-api-changelog:start 6a7fcbc902a440e919907e95eb6aeed65f62859cd2478a9eee680fb839e01fbb 883174fbd9bc05f01a2a473cef63c2e756473c883d009b10c74f7937891a8883 336978f663071510cf23c0a65c03f26f34568948 60446d9b058a9eefa71d1fd9e016a7ce550e6acb458f8b504757caf4686622f4 -->
## Automated comparison — `0.1.0`

- Base: local commit `336978f663071510cf23c0a65c03f26f34568948` (default `origin/main`; override `BARK_BASE_REF`).
- Baseline document digest: `6a7fcbc902a440e919907e95eb6aeed65f62859cd2478a9eee680fb839e01fbb`.
- Current document digest: `883174fbd9bc05f01a2a473cef63c2e756473c883d009b10c74f7937891a8883`.

Generated by `node scripts/gen-api-changelog.mjs --write` using the existing OpenAPI compatibility comparator.
These are contract differences, not independent review, a migration acknowledgment, or production approval.
Categories may overlap; an addition can also be breaking. Other differences are not proven compatible.

### Added (3)

- `components/schemas/NotificationInboxItem/properties/read: schema definition added`
- `components/schemas/NotificationInboxPage/properties/coverage: schema definition added`
- `components/schemas/NotificationInboxPage/properties/unread: schema definition added`

### Deprecated (0)

None reported.

### Breaking (compatibility comparator) (1)

- `GET /notifications/inbox: response changed: 200 application/json`

### Other differences (descriptive only) (2)

- `components/schemas/NotificationInboxItem: component changed`
- `components/schemas/NotificationInboxPage: component changed`
<!-- bark-api-changelog:end -->

<!-- bark-api-changelog:start 883174fbd9bc05f01a2a473cef63c2e756473c883d009b10c74f7937891a8883 6ef02254f15ae0b88cdfceb17e4093efa15bdc2b5d6a8c9521edf8bd5e4ba792 7b77e81247342b919ec0dc3081d1b7b3d1e6294d dd3b9bbed1fe4c9cfc957aee605612e64faa4de408f8d943d07dc3e83a735b2b -->
## Automated comparison — `0.1.0`

- Base: local commit `7b77e81247342b919ec0dc3081d1b7b3d1e6294d` (default `origin/main`; override `BARK_BASE_REF`).
- Baseline document digest: `883174fbd9bc05f01a2a473cef63c2e756473c883d009b10c74f7937891a8883`.
- Current document digest: `6ef02254f15ae0b88cdfceb17e4093efa15bdc2b5d6a8c9521edf8bd5e4ba792`.

Generated by `node scripts/gen-api-changelog.mjs --write` using the existing OpenAPI compatibility comparator.
These are contract differences, not independent review, a migration acknowledgment, or production approval.
Categories may overlap; an addition can also be breaking. Other differences are not proven compatible.

### Added (1)

- `components/schemas/NotificationInboxItem/properties/alert: schema definition added`

### Deprecated (0)

None reported.

### Breaking (compatibility comparator) (1)

- `GET /notifications/inbox: response changed: 200 application/json`

### Other differences (descriptive only) (1)

- `components/schemas/NotificationInboxItem: component changed`
<!-- bark-api-changelog:end -->

<!-- bark-api-changelog:start 6ef02254f15ae0b88cdfceb17e4093efa15bdc2b5d6a8c9521edf8bd5e4ba792 c82c00cfeb04d8431fa3b1003a795ae2010002c70f4af36496dfdb100987524d aec36ec6e489e9e244d8514092837d4052e693bf 6bc904dffda13c4917b711267b84a1fcda7502c9d9d55a859c171713b7d240e2 -->
## Automated comparison — `0.1.0`

- Base: local commit `aec36ec6e489e9e244d8514092837d4052e693bf` (default `origin/main`; override `BARK_BASE_REF`).
- Baseline document digest: `6ef02254f15ae0b88cdfceb17e4093efa15bdc2b5d6a8c9521edf8bd5e4ba792`.
- Current document digest: `c82c00cfeb04d8431fa3b1003a795ae2010002c70f4af36496dfdb100987524d`.

Generated by `node scripts/gen-api-changelog.mjs --write` using the existing OpenAPI compatibility comparator.
These are contract differences, not independent review, a migration acknowledgment, or production approval.
Categories may overlap; an addition can also be breaking. Other differences are not proven compatible.

### Added (0)

None reported.

### Deprecated (0)

None reported.

### Breaking (compatibility comparator) (1)

- `GET /tokens/{mint}: response changed: 200 application/json`

### Other differences (descriptive only) (1)

- `components/schemas/LegacyTokenPage: component changed`
<!-- bark-api-changelog:end -->

<!-- bark-api-changelog:start c82c00cfeb04d8431fa3b1003a795ae2010002c70f4af36496dfdb100987524d 27ed282a5f7128ddae52ae05c3668cfea6ce694341c09e8a5d3b6639b8a99692 1507d9930b7c4f9a55fa7583a22be019473a1a78 873565e75bb8bff884462eece56bbc1ee8a426c0b1f466349049b4579c0d61da -->
## Automated comparison — `0.1.0`

- Base: local commit `1507d9930b7c4f9a55fa7583a22be019473a1a78` (default `origin/main`; override `BARK_BASE_REF`).
- Baseline document digest: `c82c00cfeb04d8431fa3b1003a795ae2010002c70f4af36496dfdb100987524d`.
- Current document digest: `27ed282a5f7128ddae52ae05c3668cfea6ce694341c09e8a5d3b6639b8a99692`.

Generated by `node scripts/gen-api-changelog.mjs --write` using the existing OpenAPI compatibility comparator.
These are contract differences, not independent review, a migration acknowledgment, or production approval.
Categories may overlap; an addition can also be breaking. Other differences are not proven compatible.

### Added (1)

- `components/schemas/SearchResultItem/properties/handle: schema definition added`

### Deprecated (0)

None reported.

### Breaking (compatibility comparator) (1)

- `GET /v1/search: response changed: 200 application/json`

### Other differences (descriptive only) (2)

- `components/schemas/SearchRankingComponents: component changed`
- `components/schemas/SearchResultItem: component changed`
<!-- bark-api-changelog:end -->
