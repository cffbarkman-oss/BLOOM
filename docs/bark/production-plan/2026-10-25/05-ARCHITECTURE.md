# System architecture and control boundaries

Selected planning architecture: a modular application with strongly separated financial execution, shared intelligence, media and external-provider boundaries. Do not start with dozens of microservices or a self-built blockchain/bridge. The [domain contracts](baseline/DOMAIN-CONTRACTS.md) remain authoritative for money, policy intersections, reservations, ordering, idempotency, event envelopes, accounting and recovery.

```mermaid
flowchart TD
  Web[Desktop web] --> Edge[Bark API and realtime gateway]
  Mobile[Native mobile] --> Edge
  Edge --> Product[Accounts social workspace billing competitions]
  Edge --> Research[Research and evidence adapters]
  Research --> Shared[Authorized shared Astra intelligence]
  Research --> Data[Qualified factual data providers]
  Edge --> Policy[Deterministic authority and reservation service]
  Agent[Assistant copy and mandate proposals] --> Policy
  Policy --> Ledger[PostgreSQL ledger and outbox]
  Ledger --> Exec[Isolated execution workers]
  Exec --> Signer[User-authorized signer]
  Signer --> Venue[Qualified venues and bridges]
  Venue --> Recon[Receipts and reconciliation]
  Recon --> Ledger
  Product --> DB[Product database and object storage]
  Edge --> Media[Scoped media sessions]
  Edge --> Analytics[Allowlisted consent-aware analytics]
```

## Modules and deployment units

| Unit | Responsibility | Deploy / scaling boundary |
|---|---|---|
| Web shell | React/TypeScript, Next candidate for navigation/server-rendered surfaces; client-rendered dense terminal | CDN/managed frontend; no secrets or root signing material |
| Mobile | React Native/Expo candidate aligned with paused scaffold; native modules where required | Separate iOS/Android builds; share contracts/tokens, not forced desktop layouts |
| Product API | Accounts, profile, audience checks, entitlements, groups, events, settings | Modular service initially; horizontally scalable stateless request layer |
| Realtime gateway | Subscription authorization, stream sequencing, snapshots, reconnect | Persistent connections and per-tenant topic policies; coalesce display updates only |
| Evidence gateway | Shared Astra and licensed external adapters, provenance/cache/freshness | Independent quota/circuit breakers; immutable source IDs and upstream families |
| Financial control | Orders, mandates, reservations, decoded intent approval, accounting | Restricted database access and deterministic commands; explicit financial audit events |
| Execution workers | Nonce/blockhash leasing, provider submission and receipt reconciliation | Continuously running regional workers; split signing authority from general application code |
| Simulation | Causal market/paper/event execution and versioned accounting | Separate accounts/queues/storage namespaces; no signer or real provider write credentials |
| AI gateway | Retrieval, routing, citations, tool proposals, feedback and evaluations | No money authority; bounded user-specific read scopes, injection-resistant tool schemas |
| Media adapter | Voice/video/live sessions, recording/transcoding where approved | Managed provider initially; per-room audience tokens; costs meter by participant/egress |
| Operations | Audit, incidents, observability, configuration, supplier health | Privileged roles, immutable audit trail, independent financial admin restrictions |

Use PostgreSQL transactions for durable domain state, ledger postings and outbox. Separate schemas/access roles for financial, social and analytics domains; row-level policies are defense in depth, not a substitute for API authorization. Valkey-compatible cache for disposable reads/rate limits and, if proven necessary, queue acceleration; financial truth survives total cache loss. Object storage holds permitted evidence/media/replays with retention/audience metadata. Start with PostgreSQL search for bounded community/search metadata; qualify a search engine or analytics warehouse only when measured workload requires it. No tick-by-tick analytics in the transactional database.

## Contract versions and trust

Version assets by exact chain ID and contract/mint, never ticker. Keep integer base units encoded as strings and explicitly scaled prices. Browser numbers may render values; financial calculations use tested exact arithmetic. Same asset ticker on different chains is not fungibility proof. Provider responses are untrusted inputs until normalized, schema-checked and attributed.

EvidenceEnvelope v1: entity, field/unit, source/upstream-family, observation/receipt times, block/finality, value or explicit unknown/unavailable, coverage, confidence explanation, method version, correction lineage, audience and redistribution constraints. ExecuteIntent v1: actor/account/mode, policy version, chain/actions/assets/recipient, value/fee/slippage/expiry bounds, idempotency key and signed digest. AccountingEvent v1: immutable ID, effective/posting times, exact postings, evidence/intent/attempt references and correction link. CapabilityManifest v1: service/version, supported field/chain/action set, rights/eligibility, freshness target and validated status. These are planned contracts, not a claim AstraSol currently implements them.

Schema changes are additive where possible, versioned where meaning changes, and validated against old/new consumer fixtures. Deploy expand/migrate/contract changes with replay and rollback. Do not delete old event meaning or silently reclassify previously signed permissions. Provider substitution requires semantic contract tests, not only matching JSON shape.

## Private demo within one product

Keep one source repository and component system, with separately built/deployed demo and production configurations. Demo has invite-only access, synthetic tenants, seeded event clocks and conspicuous persistent simulation labels. Simulated future launchpad flows are permitted only when labelled. Demo is not personal practice paper: practice can use real market data but virtual balances; event paper additionally freezes competition capital and rules.

Server-side mode and account type determine capability—not a client toggle. Demo deployment has no production secrets, provider write endpoints or network access to the signing service. Financial commands reject demo account IDs at the live boundary even if a caller tampers with flags. Object paths, analytics projects, queues, credentials and tenant seeds are separate. Screens, receipts, exports, screenshots and shared links carry mode. No conversion of demo balances, achievements or payouts into live entitlements.

Acceptance: malicious mode changes cannot sign; tenant isolation holds; demo resets do not alter production; replay clocks deterministic; public search/indexing disabled; export labels survive cropping where feasible; user can distinguish simulated insight from measured live evidence. Reset erases only authorized demo data. Demo does not become a fork maintained in parallel.

## Execution speed and failure target

Preserve the owner's sub-500 ms aspiration and less-than-one-failure-per-1,000 objective. Instrument separately: input acknowledgement, authorization, quote, submit acknowledgement, provider acceptance, inclusion, economic settlement and finality. Never label a 200 ms acknowledgement as a settled cross-chain trade. Some cross-chain settlement and chain-finality constraints cannot honestly be promised below 500 ms.

Optimize warm routes, provider-region placement, persistent connections, bounded parallel quote work, transaction preparation and decoded permission reuse within the approved mandate. Never sacrifice fee/risk limits or issue duplicate economic trades to improve displayed success rates. A solver can improve liquidity/latency but introduces credit/refund/counterparty constraints; do not describe it as atomic settlement. Maintain the approved external execution/financing model.

Latency and reliability reports stratify by network, venue, action, liquidity, congestion, region and device; disclose denied, rejected, expired, uncertain and partial outcomes rather than hiding them. Zero failures in 1,000 cases is insufficient for a 95% upper failure bound below 0.1%; approximately 3,000 independent zero-failure cases are needed even before stratification and correlated outages. Use exact confidence intervals and incident fault tests; a pooled average cannot cover an unsupported network.

## Shared intelligence without deadlock

Bark can build complete adapters, evidence UX and tests with synthetic fixtures while shared services mature. Owner-approved external factual providers can serve qualified fields; no shadow duplicate Astra inference engine. Critical deep-chain capabilities require a real validated shared delivery or an owner-approved alternative before public release. No full architecture rewrite is required to replace a provider. The dependency remains visible in the critical path.

## Configuration, administration and recovery

Admin can pause new risky actions, revoke compromised service credentials, adjust prospective settings within delegation and manage product operations. Admin cannot sign as users, rewrite accrued claims, erase audit events or retroactively remove protections. Emergency configuration is audited, time-bounded and reviewed. Recovery restores application state and financial reconciliation before reopening entries; external obligations remain observable. Client outage, worker death, provider timeout, chain reorg, payment webhook replay and data deletion across indexes all have existing inherited contracts.
