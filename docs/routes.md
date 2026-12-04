# Routes

Generated from the route table in @bark/api. Regenerate with node scripts/routes-doc.mjs.

The CLI column is the counterpart a local operator has, or none with a reason in docs/surfaces.json.

| Method | Path | Auth | Rate limit | Type | CLI | What it does |
| --- | --- | --- | --- | --- | --- | --- |
| GET | /health | none | 600 / 60s | json | none | liveness plus the indexer's last processed slot |
| GET | /tokens/:mint | none | 120 / 60s | json | page | the token page view-model |
| GET | /tokens/:mint/page | none | 60 / 60s | html | page | the token page as one static html document |
| GET | /tokens/:mint/candles | none | 120 / 60s | json | none | candles built from trades for one interval |
| GET | /metrics | key | 60 / 60s | json | none | per-route counts and latency percentiles for a dashboard or scrape |
| GET | /tokens/:mint/metrics | none | 120 / 60s | json | none | derived trade metrics: volume, sides, attribution and concentration |
| GET | /tokens/:mint/chart.svg | none | 120 / 60s | svg | page | the candle chart as SVG, for link previews, OG images and embeds |
| GET | /tokens/:mint/markers | none | 120 / 60s | json | none | launch, fee-change, reserve-release and graduation markers |
| GET | /tokens/search | none | 60 / 60s | json | none | search by mint, symbol or name |
| GET | /trades | none | 120 / 60s | json | none | paginated trades, newest first |
| GET | /launches | none | 60 / 60s | json | none | launches by status, paginated |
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

## Launchpad, market, intelligence and social route policies

These are scaffold contracts, not production approval. A launchpad scaffold needs the injected account-scoped ports and explicit grant; the frontier-pending routes always deny valid effect requests with 501. All market, intelligence and social routes need a configured service; otherwise a valid request returns 501 not_implemented, distinct from a financial frontier denial. Social routes also require a verified read credential with an explicit trusted host principal binding; read+social-write additionally requires an explicit host write grant. Trade and admin do not imply social authority. Social mutations return acknowledgement only, not a historical private response or permission to publish.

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
