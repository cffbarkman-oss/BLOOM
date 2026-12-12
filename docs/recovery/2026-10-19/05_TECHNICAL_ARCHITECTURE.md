# BLOOM TECHNICAL ARCHITECTURE

**Owner revision — 2026-10-19, after the recovery snapshot:** [current owner direction](../../OWNER_DIRECTION_2026-10-19.md) governs the explicit changes below. The original version remains at `0bb590d` (PR #5); reports 01/02/09 and visual/reviewer artifacts are historical and unchanged. Option B confirms early account/trader-identity/social architectural consideration. Technology choices and all detailed contracts remain proposals; AI access/packaging is open. Recommendations remain proposals; no implementation is authorized.

19 October 2026. Existing state is evidenced at `a1eb2d0dbc6944dc354e11ae6f0d1438ecc1097f`. Everything described as future architecture is a recommendation for review, not a technology decision or implementation grant. Sources: [R02–R14 and C01–C07](09_HISTORICAL_SOURCE_INDEX.md). AstraSol was not inspected; no readiness of its systems is asserted.

## Existing architecture: static design assets

The repository currently contains Markdown specifications and wireframes, seven self-contained HTML/CSS/SVG sources and seven PNGs. The HTML has no scripts or provider calls. Search and Assistant inputs are readonly; illustrated controls have no product behavior. The only executable project utility is `scripts/check-static.py`, invoked by `.github/workflows/quality.yml` to verify preserved documents/review hashes and artifact structure.

There is no frontend framework, backend service, database/schema, user identity, entitlement, provider adapter, market stream, historical store, search index, analytical engine, AI integration, billing, production observability or deployment configuration. The “provider interface” in existing documents is a proposed abstraction. `ui-contract-v0.3-provisional` is fenced documentation, not an implemented/shared API. A framework install would be new application work and is outside this assignment.

## Architectural objectives and non-negotiable boundaries

Bloom owns the human product: semantic UI, evidence navigation, saved work, accounts/trader identities, community publishing/groups/chats/reputation/moderation, permissions and consumer experience. Under confirmed Option B, these future community foundations are considered alongside initial Solana intelligence; exact first-release implementation remains open. AstraSol-owned domains remain discovery, market data, smart wallets, social, risk/safety, history/outcomes, reasoning, temporal and regime intelligence. The UI can specify what it needs; that does not transfer engine ownership.

Future sharing requires a stable validated capability, a real second-consumer need, explicit authorization and a versioned contract. Bloom must not read AstraSol's development/production database, import its code, share trading credentials, enqueue execution, inspect experiments or force a refactor. A live market provider contract is not permission to create a parallel market engine in Bloom. Where approval/capability is absent, design against labeled mocks or return unavailable.

Developer reputation and bundle/insider engines remain unresolved ownership questions. Bloom may define consumer requirements without implementing these engines. Chart presentation and user portfolio workflow are Bloom concerns; the necessary underlying data/analytical ownership must still be agreed. A portfolio UI does not authorize a shadow chain indexer.

## Recommended first application architecture

Start with one understandable deployable application and a bounded worker, after separate approval. A TypeScript/React web UI, a server/API layer in the same codebase and PostgreSQL for user/product records are reasonable candidates because they provide typed contracts, accessible component composition and familiar relational integrity. They are **R choices**, not existing dependencies or fashionable prerequisites. Compare a full-stack framework against a small React/server setup using actual hosting, cache, streaming and developer needs before choosing. No packages are installed here.

Keep code boundaries by responsibility, not premature microservices: presentation; domain contract/adapters; evidence/snapshot assembly; product persistence; authorization/entitlement; background jobs; and observability. Initially a persistent database job table/outbox can handle bounded alert/export/report work. Add dedicated queue/cache services only when workload and failure isolation justify their operational cost.

```mermaid
flowchart LR
  U[Human researcher] --> UI[Bloom web UI]
  UI --> API[Bloom product API / authorization]
  API --> P[(Product records: users, notes, lists, rules)]
  API --> E[Evidence assembly and approved adapters]
  E --> M[Clearly labeled mock fixtures during design]
  E --> I[Future approved read-only intelligence interface]
  I --> V[Capability owner: validation and data operations]
  API --> J[Bounded jobs / outbox]
  J --> N[User-authorized notifications and exports]
```

All nodes except static mock artifacts are proposed. The capability owner's internals are opaque. The diagram deliberately provides no path to AstraSol's trading system. A future execution service would require a separately approved architecture and threat model, with no Assistant permission to call it.

## Community product boundaries — documentation only

Option B requires early consideration of identity, permission, privacy and future social dependencies; it does not select an authentication provider or implement a schema, service or API. Full network operation is not required before the first useful intelligence launch.

| Concern | Bloom-owned community responsibility | Analytical/authority boundary |
|---|---|---|
| Trader profiles and publishing | Profile identity and posts/thoughts/memes; eligibility, edits and visibility policies | Identity/wallet linking and public performance remain D18/D19/D37. User claims are not validated wallet analytics. |
| Asset discussions/groups/chats | Membership, message permissions/limits, groups by interest/rank/country/creator and administrative roles | No asset ownership prerequisite for asset discussion; posting eligibility and moderation remain D39. No roles/limits selected here. |
| Reputation/progression/benefits | Community status and its future display, abuse/correction and benefit policies | D38 methods open. Subscription and verified performance are distinct; rank-linked commercial benefits are unresolved. |
| Moderation and retention | Reporting, review/appeal responsibilities, content/privacy and retention requirements to define | No moderation service/algorithm selected. Member content is not implicitly licensed for intelligence or AI reuse. |
| Social intelligence | Display approved evidence/coverage through authorized interfaces | AstraSol-owned external social/reasoning engines remain separate. Community scope does not authorize duplicate sentiment, influence or wallet-classification engines. |

The actual future Bloom blockchain, multi-chain launchpad and pump.fun marketing token are three distinct initiatives. No L1/L2 model, consensus, stack, token relationship, treasury authority or economic mechanism is selected. Chain feasibility/support/order and launchpad operating model remain open; visual customization precedes a separately reviewed mechanics offering. No community permission, reputation badge or subscription grants signing, trading, token issuance or treasury authority. DeFi lending/borrowing/staking/liquidity/yield remain candidates; traditional stocks are out of scope and tokenized stocks/RWAs are unapproved.

## Frontend and interaction architecture

Build accessible semantic components rather than port fixed-size screenshot HTML verbatim. Shared primitives should include entity identity, typed measurement, evidence link/drawer, coverage indicator, state/reason display, observed/inferred label, comparison table, timeline, and chart/table alternatives. Design tokens can encode the reviewed identity, but current colors/type are unapproved. Do not turn prototype CSS variables into final branding by implementation convenience.

Route identities use chain plus canonical address; source-specific IDs remain separate. Search must distinguish syntactically valid addresses from actual mint accounts and unsupported entities. UI state contains current entity, scope/period, source/pool selection and snapshot, independent of account preferences. Cancel or ignore obsolete responses when a user changes token so late replies cannot populate the wrong page.

Each section loads independently, retains last valid evidence with visible stale state, and exposes an explicit unavailable/error cause. Use cached server state keyed by entity/source/method/scope, not only symbol or URL. Do not infer availability from truthiness: a measured zero/false is valid, null is not a passing observation. A mock cannot become a live result through a global theme switch. New-user explanations and professional density are views over the same evidence, not separate data policies.

Charts consume approved normalized series. Chart-library rendering rights, user data-feed rights and entitlement to save/export are separate. TradingView Advanced Charts' public-use terms need assessment for private/paid workspaces; Lightweight Charts and full charting products have different capabilities/licenses (W02). Do not assume a retail TradingView subscription licenses embedding its complete product/data.

## Data contracts and evidence semantics

Retain v0.3 as historical baseline. Propose a separately versioned next contract with executable examples only in a future approved task. Do not silently alter AstraSol requirements or the prototype's five-flag rules.

| Contract concern | Existing v0.3 | Proposed extension and reason |
|---|---|---|
| Entity identity | Token address | Explicit chain, entity type and canonical mint/address; avoid cross-chain/symbol collisions. |
| Availability | Field enum mixes loading/mock/live/unavailable/unknown/stale/error | Separate resolution status, origin kind and freshness internally, with a deterministic mapping to visible states. Preserve the accepted unknown/unavailable distinction. |
| Time | `fetched_at`, stale threshold | Event time, source observation/computation time, fetch time, snapshot/slot/finality and clock uncertainty. Refetching a historical result does not refresh its event time. |
| Scope/units | Mostly prose | Currency, amount units/decimals, venue/pool, window and numerator/denominator/exclusions. Essential for concentration, liquidity, volume and P&L comparisons. |
| Evidence | ID/description array | Stable source record/transaction references, supported claim relation, access/retention restrictions and snapshot links; no credentials in URLs. |
| Confidence | High/medium/low/null | Name the confidence subject and method/version; probability only if validated/calibrated. Attribution is separate from outcome quality. |
| Method/coverage | Per-field coverage and section N/M | Method and field-set version, source/window/universe coverage and known gaps. Field-count completeness is not risk completeness. |
| Failure | State only | Bounded reason codes, retryability, last successful observation and degradation policy; no internal secret/error leakage. |
| Applicability | No explicit distinct category | Unsupported/not-applicable reasons, separately reviewed before changing risk denominators. No silent exclusion to improve apparent coverage. |
| Synthesis | Citation IDs | Evidence snapshot hash/version, claim support, generated time, input coverage and stale propagation. |

Possible future consumer response concept, **illustrative documentation only**:

```text
entity: {chain, kind, canonical_id}
contract_version, snapshot_id, requested_scope
result: {resolution, origin_kind, value, unit, reason}
time: {event_at, observed_at, computed_at, fetched_at, slot, finality}
scope: {window, venues, denominator, exclusions}
method: {name, version, validation_reference}
coverage: {fields_observed, fields_total, known_gaps}
confidence: {subject, level, calibration_reference_or_null}
evidence: [{id, source_record, supports, visibility, retention_policy}]
```

Important invariants: unavailable/unknown/error values cannot be rendered as safe/false/zero; inferred statements require supporting evidence; evidence entity/time scope must match the claim; stale inputs make dependent synthesis/alerts visibly degraded; mock outputs remain labeled in every representation/export. For the historical prototype, observed count includes only live/mock non-null fields, and source-match/transfer-restriction unavailable flags never count. A future live-quality metric should distinguish synthetic coverage from real coverage instead of treating mock observations as production evidence.

Never let each micro-panel independently choose a current timestamp and then imply one coherent snapshot. Snapshot assembly can expose mixed-time results when unavoidable, with explicit labels. Reconciliation rules must be deterministic and versioned; incompatible providers remain alternative observations, not silent averaging.

## API and backend design

Proposed product endpoints include token-page assembly, evidence lookup, market/screener queries, wallet/developer research, saved snapshots/notebooks, watchlists, alert rules and portfolio views. Example route families such as `/v1/tokens/{chain}/{mint}` are naming proposals, not deployed APIs. Use typed request validation, structured errors, pagination, request IDs and explicit as-of/source/method parameters. Expensive queries are bounded jobs with status/cancel and a quoted workload limit where feasible.

The backend authenticates users where required, enforces entitlements and tenancy before retrieval, applies provider/query budgets, and assembles approved domain outputs. Browser clients do not receive provider credentials. Sensitive account actions use deliberate server-side authorization; hiding a premium button is not access control. Anonymous read-only token research can be supported if the selected data license/cost policy permits it.

Public/private API products should come later. Define version support, schema/method change notices, deterministic pagination, rate/quota limits, export entitlements and rights revocation. API access is a distinct redistribution product; a consumer subscription does not automatically allow raw data resale. Use idempotency keys for mutating product requests and future billing/job submissions to avoid duplicate work under retries.

## Ingestion, streaming and historical data

Intelligence-owner services should retain responsibility for domain ingestion, chain parsing, validation and historical correctness. Bloom adapters should consume authorized outputs and maintain only licensed consumer caches/snapshots necessary for its product. Any new provider route into Bloom must be reviewed for overlap and ownership before integration; direct public access is not an exception to non-duplication.

Streaming contracts need sequence/event identity, source event time, observed finality, resume/backfill support, duplicates and corrections. Start with polling at an agreed useful cadence if it meets the first user job. Server-sent events may suit one-way update delivery; WebSockets become useful for complex subscriptions. Choose through measured concurrency/latency needs, not an initial “sub-second” promise.

The browser receives normalized updates with capability/source status and bounded fanout. Deduplicate events and reject obsolete versions; gaps trigger a resumable snapshot refresh. Network disconnect cannot leave a frozen chart presented as live. Pool/chain reorganization/finality corrections must revise affected observations and derived reports. A retry budget prevents upstream outages from multiplying load.

Historical comparisons require point-in-time availability and method versions. Preserve dead/delisted assets where rights/coverage permit. Record when a label was learned as well as the event it describes, preventing future knowledge from entering an earlier replay. Raw chain history and an analytical warehouse remain with the approved domain owner unless another architecture is explicitly authorized.

## Storage, search and analytical processing

| Data type | Recommended initial home | Growth trigger / constraint |
|---|---|---|
| Users, roles, sessions/references, lists, notebook metadata, alert rules and entitlements | Relational product database, candidate PostgreSQL | Integrity and clear tenancy more valuable than polyglot complexity. Identity secrets preferably stay with chosen identity provider. |
| Licensed evidence snapshots/report versions | Relational metadata plus object storage only when useful | Retention/redistribution rights must permit persistence; revocation/deletion obligations apply. Do not copy private source datasets for convenience. |
| Jobs/outbox/delivery records | Database-backed bounded worker | Dedicated queue when throughput/reliability requirements exceed this approach. Keep repeat-safe processing and leases. |
| Consumer caches | In-process/DB initially, optional Redis later | Add shared cache for measured fanout/latency; keys include source/method/entity/scope/rights, with bounded TTL and stale labeling. |
| Token/name search | Approved indexed metadata and simple relational search | Dedicated search engine only when scale/relevance needs justify it. Canonical address matches rank above ticker guesses. |
| Large analytical/history queries | Approved intelligence API/warehouse owned by the relevant capability | Columnar engine only under measured workload and ownership agreement; do not create a shadow AstraSol warehouse. |
| Relationship graphs | Consume typed edge/graph output | A graph database is not automatically needed; choose after query/scale evidence and engine ownership resolution. |

Analytics processing should separate descriptive product calculations from domain inference. Formatting a provider field or assembling a saved report is Bloom work; inventing a smart-wallet classifier or risk detector is not. Portfolio lot-accounting ownership is a specific agreement to settle, with reproducible ledger tests and data-source contracts, rather than silently bundled into a UI task.

## AI research service

Preferred future shape: Bloom owns page context, permission checks, presentation, quotas and saved research; an authorized shared reasoning capability handles approved analysis, or another separately authorized ownership decision is made. Do not build a duplicate AI/historical comparison engine because a chat panel is easy to implement.

Retrieval selects permitted evidence by entity, time, license, user and method. Responses return structured claims/citations and supported calculations, plus gaps. Validate citation existence, source scope and factual support; unsupported answers abstain or narrow the question. Cache by evidence/method version and entitlements, never across private tenants. Prompt/version/model metadata supports evaluation and reproducibility without exposing internal instructions in the UI.

Treat token metadata, social posts, news and research imports as untrusted input. They must not change tool permissions or exfiltrate data. Tool permissions are read-only and query/cost bounded. Execution, signing and automation activation are absent from Assistant tools by design, not just forbidden by a prompt. Quality evaluations should cover fabricated comparables, missing citations, stale/mixed sources, null-to-safe errors, fake grades, private-data access and embedded hostile instructions.

## Accounts, authorization, billing and privacy

Choose a maintained identity provider rather than inventing authentication. Passkeys or conventional login are options; wallet-based login is not required for public-address research. Scope account, private address groups, notebooks and teams by server-enforced ownership/roles. Default-deny access checks apply to evidence lookup, exports, background jobs and saved conversation retrieval, not only pages.

Entitlements should be explicit feature/usage grants independent of visual plan labels. The earlier premium-only Assistant/free-summary policy is explicitly reopened. AI access, models, prices, quotas and free-versus-paid packaging are open; locked mockups are historical. Subscription entitlement, community reputation and verified performance are separate concepts; payment must not automatically grant expertise/trust/performance status. If billing is later selected, use verified webhooks and a durable entitlement state machine: pending, active, past-due/grace if approved, cancelled and expired. Retries must be idempotent; a client claim of payment never grants access.

Public blockchain addresses can become sensitive personal data when linked to account identity or private labels. Minimize retention, separate public evidence from private annotations, document deletion/export and explain what cannot be deleted from the chain or a licensed source. AI transcript retention, model data-processing settings, jurisdiction, notification consent and team ownership need explicit policy decisions before operation.

## Alerting and observability

Rules evaluate named typed fields/events with source/method/window, quality gate, threshold, dedup key and cooldown. Define crossings and rearming, not only “value greater than X.” A stale/unavailable source can pause evaluation and create a service-state record; it must not be interpreted as condition false. Persist trigger snapshot and delivery state. An outbox separates detection from user-authorized notification delivery; bounded retries/dead letters avoid duplicate spam and infinite cost.

Operational visibility should include source coverage/lag, event gaps/corrections, request success/latency, cache age, queue depth, alert trigger/delivery delay, AI groundedness/abstention, query/provider/AI spend and entitlement failures. Logs carry request/entity/method IDs but redact credentials, private prompts and personal address labels by policy. Separate a product outage from a source outage. Surface meaningful degradation to users with truthful coverage, not generic “all systems operational.”

Initial service objectives must be negotiated from actual provider measurements and user need. Do not promise 99.99% or sub-second coverage. Define a useful fresh token lookup, stale-data grace, acceptable failure/coverage rates and alert-delay budgets; measure first, approve thresholds, then make public claims. Backup/restore, access logs, incident response and data correction are part of operation, not optional polish.

## Security and future execution boundary

Minimum application design includes input validation, output escaping/sanitization for token/social metadata, strict outbound URL handling against SSRF, rate limits, secret storage, least privilege, session protection and tenant access tests. Provider keys stay server-side; environments/accounts separate development, staging and later production. Never log seed phrases/private keys; no feature here requires them. Dependency pinning/license review and independent review apply when code is actually introduced.

Future execution requires a separate threat model for quote integrity, transaction construction, approvals, routing, replay/duplicates, wallet state, limits, failure reconciliation and incident support. A non-custodial design still requires service/jurisdiction assessment and proper security. Research integration must not inherit execution privileges. No signing API, transaction relay, custody service or funds-handling component is authorized now.

## Proposed AstraSol integration contract and readiness gates

| Capability | Potential shared output | What must be proven before Bloom consumption |
|---|---|---|
| Discovery | Token universe/events with inclusion criteria and event times | Coverage/start time, duplicates/missing events, point-in-time identity and source approval. |
| Market | Named pool/venue prices, liquidity, trades/history | Units/decimals/quote currency, finality, lag, gaps/corrections and venue coverage. |
| Wallets | Holdings/activity/classifications and supported performance | Label evidence, history completeness, cost basis and validation of any ranking claim. |
| Risk/safety | Independent named checks, applicability and limits | Method versions, stale/null behavior, false-positive/negative evaluation and no all-clear inference. |
| Social | Matched mentions/context with source rights/coverage | Token matching, sampling/language/bot limits, retention and measured incremental usefulness. |
| History/outcomes | As-of observations and later outcomes | No future leakage, failed assets, survivorship, source gaps and immutable/corrected versions. |
| AI/reasoning | Evidence-grounded claims/comparison outputs | Citation support, abstention, private-data boundaries, cost limits and no execution tools. |
| Temporal/regime | Window-aware features/context | Agreed definitions, validation scope and uncertainty; no assumed predictive edge. |
| Developer/bundle | Future typed attribution/relationship evidence | Owner decision first; no mature engine assumed or built through this package. |

For each approved capability: name an owner; record a stable validation reference; agree consumer contract and service/usage budget; use separate read-only credentials, quotas and cache; validate fixtures and actual allowed outputs in Bloom; test source outage/corrections/staleness; establish support/version-retirement and rollback-to-unavailable. The integration must have no access to AstraSol's trading, database, internal agent workflow or reserved compute. Source API scope never expands automatically.

The original audit verified none of those source prerequisites. Historical maturity notes describe October 1 context only. This bounded owner-direction update establishes no fresh CONTROL waiting state and does not inspect or message AstraSol/CONTROL. Implementation planning must preserve that distinction.

## Scaling and acceptance sequence

First establish correctness in one useful read-only token slice. Measure source fanout and cache hit rate before adding more services. Add worker isolation for slow reports/alerts, then streaming fanout where polling is inadequate, and analytical/search stores only for demonstrated scale. Coalesce subscriptions to the same entity and cap per-user queries; one popular token should not cause one upstream request per viewer. Protect source-owner capacity with hard budgets and backpressure.

Before a public product, demonstrate correct entity resolution, null/false/stale handling, snapshot consistency, citation support, tenant/entitlement isolation, source rights, bounded spend, recovery/restore and meaningful operational alerts. Test outages and corrections, not only happy-path fixtures. These are proposed quality gates in [Document 8](08_DEVELOPMENT_ROADMAP.md), distinct from the current structural checks. Owner approval of this written architecture is not an instruction to provision or deploy it.
