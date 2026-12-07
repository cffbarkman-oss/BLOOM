# API contract changelog

The OpenAPI document is generated from the typed route and wire definitions and
the surface registry. Version is derived from `@bark/api`'s package version.
Run `node scripts/openapi.mjs --write` after an intentional contract change,
then `node scripts/openapi.mjs --check`.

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
