# F13 review packet — STRIDE threat model

Snapshot: wave-3 prompt 77, starting revision `2727583` (prompt 76),
2026-12-05. This is a defensive **review input**, not the independent F13
review, a security certification, permission to deploy, or a finding that
a deployment is safe. See the [F13 design brief](../frontier/README.md#f13-independent-security-review),
[attack-surface inventory](attack-surface.md), [data flows](data-flows/),
[frontier seams](frontier-seams.md), and [known gaps](known-gaps.md).

## Scope, assets and trust assumptions

- Protect identity/role binding and credentials; private social content,
  support cases, preferences, account records and export data; raw and
  derived chain observations, source/coverage/finality metadata; historic
  journals, checkpoints, policy decisions and evidence; and availability
  of read services. The prospective economic assets and signing authority
  at the frontier are especially sensitive and are **not** entrusted to
  a local reference test.
- External clients, provider/chain observations, submitted content,
  upstream metadata and file/CLI input are untrusted data. Host-chosen
  bindings, stores, clocks, adapter configuration and provider selection
  are *assumptions* of the local contracts, not automatically authenticated
  by a structurally valid record. A synthetic marker is not an identity
  or proof of provenance.
- HTTP clients cross into the server at B3; subsequent host/domain calls
  and redacted outputs cross B4–B8. A route's credential scope is not
  itself a domain owner grant. Local package calls do not constitute a
  process isolation or authorization boundary by themselves.
- B1/B2 distinguish external observation from durable/replayed evidence;
  B9 covers operator and build-time trust. B10 is the effect-authority
  seam, including legacy surfaces that are **not** qualified by the new
  launchpad stubs. B11 covers outbound alert transport and responses.
  Operational telemetry and local product analytics cross B8. The six data-flow documents follow the same domains; these
  boundary IDs are review labels, not runtime gate names.
- Trust ordering: a missing/unavailable/stale observation is not a safe
  zero, confirmed is not finalized, read visibility is not consent, and
  local receipt/idempotency state is not an authoritative financial
  reconciliation. No independent accuracy, legal, or provider qualification
  follows from the existence of a passing unit test.

## Reading the matrices

Each boundary explicitly considers **S**poofing, **T**ampering,
**R**epudiation, **I**nformation disclosure, **D**enial of service and
**E**levation of privilege. Threats are adverse outcomes to prevent;
the right column is the residual qualification/review requirement,
not a reproduction procedure. Evidence is deliberately limited to the
named test cases and source contracts. In particular, local replay tests
are not proof of cross-process atomicity or cryptographic nonrepudiation,
and bounded deterministic request properties are not transport hardening
or capacity tests. A TODO is not passing acceptance evidence. The
[canonical unresolved audit inventory](../audit/OPEN.md) and
[regression map](../audit/regressions.json), including the limits of the
[historical mutation disposition](../audit/MUTATION-CHECK.md), remain
authoritative for individual audit findings; this model assigns no
new audit closures.

## B1 — External provider / chain records → ingest and decoder boundary

Assets: program/account identity, transaction facts, exact units,
commitment, observation coverage. Sources include configured RPC,
venue/account decoders and recorded fixtures. Source contracts:
[RPC adapter](../../packages/projection/src/sources/rpc.ts),
[pipeline](../../packages/projection/src/pipeline.ts),
[venue decoder provenance](../venue-decoders.md).
The independent evidence from [prompt 53](../handoff/wave3-53-verify-ingest-read-paths.md)
is limited to offline source/artifact checks and synthetic observations.

| STRIDE | Threat and existing mitigation / evidence | Open risk or review requirement |
| --- | --- | --- |
| S | False source or wrong program identity: RPC configuration admission and registry identity are checked. [RPC source tests](../../packages/projection/test/rpc-source.synthetic.test.ts) (configured endpoint admission); [pipeline tests](../../packages/projection/test/pipeline.synthetic.test.ts) (configured registry validates decoder/program identity; RPC source cannot be relabelled as fixture data). | Q09 provider identity, integrity and availability; live source/provenance not established by fixture tags. |
| T | Incorrect transaction facts or mixed commitment: RPC response/metadata validation, quarantine, and distinct commitment tracks. [RPC read contract](../../packages/rpc/test/read-contract.synthetic.test.ts) (wrong-method protocol classification); [pipeline tests](../../packages/projection/test/pipeline.synthetic.test.ts) (unknown/disabled programs; independent commitment tracks). | AUD-068/069/071 partial; F16 protected legacy callers remain unresolved. Raydium full pinned release provenance is unverified-offline; no deployed ABI qualification. |
| R | Untraceable provider assertions or timing: pipeline retains separate source checkpoints and normalizes occurrence identity. [Pipeline tests](../../packages/projection/test/pipeline.synthetic.test.ts) (legacy duplicate event IDs with separate source checkpoints). | Retained source labels and observed ordering are not signed attestations or proof of finality/completeness. |
| I | Provider errors disclose private configuration or diagnostics: typed read-port error mapping. [RPC read contract](../../packages/rpc/test/read-contract.synthetic.test.ts) (AUD-113/121 host-only public diagnostic). | AUD-113 remains partial, including protected paths; qualification of external provider credential and privacy management is open. |
| D | Stalled reads or malformed source input prevent progress: bounded retry and deadline behavior, including ignored cancellation. [RPC source tests](../../packages/projection/test/rpc-source.synthetic.test.ts) (retry backoff and deadline with stalled fetch/body); [RPC durability tests](../../packages/rpc/test/replay-durability.synthetic.test.ts) (stalled block/version metadata). | Q09 service quotas/SLA, live transport resource limits and operational recovery remain unqualified. |
| E | External observations treated as authoritative transition, settlement or execution permission: projection keeps lifecycle finality unknown; fixture pipeline rejects RPC source. [Pipeline tests](../../packages/projection/test/pipeline.synthetic.test.ts) (both synthetic routes with unknown lifecycle finality; RPC source admission). | F4/F6/F8/F10 need authoritative reconciliation and provider qualification; F17/AUD-016 keeper-adapter review pending. |

## B2 — Observations / journal → stores, checkpoints and replayed models

Assets: original records, first accepted occurrence, reproducible
projections, freshness and corruption evidence. Inspect
[pipeline store](../../packages/projection/src/pipeline-store.ts),
[runner store](../../packages/runner/src/store.ts), and
[ledger store](../../packages/ledger/src/store.ts). References:
[store parity handoff](../handoff/wave3-59-sql-repository-parity.md) and
[offline replay handoff](../handoff/wave3-76-ingest-replay-tooling.md).

| STRIDE | Threat and existing mitigation / evidence | Open risk or review requirement |
| --- | --- | --- |
| S | Incorrect store partition or replay provenance: validated registry snapshot and source/window binding. [Pipeline restart tests](../../packages/projection/test/pipeline-boundaries.synthetic.test.ts) (registry snapshot throughout a source read); [CLI replay tests](../../packages/cli/test/replay.synthetic.test.ts) (view snapshot rows and scope). | Host-controlled source, ownership and coherent snapshot assumptions must be qualified; local hashes do not verify an upstream authority. |
| T | Lost or altered evidence: first accepted facts retained on contradiction, compatible enrichment and persist-before-checkpoint semantics. [Stream replay merge tests](../../packages/stream/test/replay-merge.synthetic.test.ts) (contradictory replay; known position); [pipeline restart tests](../../packages/projection/test/pipeline-boundaries.synthetic.test.ts) (durable boundaries); [ledger tests](../../packages/ledger/test/store.test.ts) (refuse corrupt/torn/duplicate rows without rewrite). | Local single-owner and tested child-process interruption cases only. Review Q08 multiwriter consistency, store integrity, rollback/restore and power-loss durability. |
| R | Unrecorded gaps or ambiguous replay: unresolved observations and corruption stay visible. [Runner durability tests](../../packages/runner/test/durability.synthetic.test.ts) (unknown slot evidence, quarantine after reopen); [CLI replay tests](../../packages/cli/test/replay.synthetic.test.ts) (corrupt journal and sparse baseline gaps reported). | Durable history and checksums are not authenticated append-only evidence against an untrusted store operator; backup/checkpoint custody open. |
| I | Local records or snapshots disclose subjects or financial references: [privacy data map](../privacy-data-map.md) lists review-required stores; [product sink tests](../../packages/telemetry/test/product-sinks.synthetic.test.ts) check private file and link refusal for that specific store. | File access controls are store-specific; no global at-rest encryption or safe-backup claim. Q05 per-store purpose, retention and access; Q08 infrastructure. |
| D | Broken or interrupted persistence masquerades as healthy: [runner freshness tests](../../packages/runner/test/store-freshness.synthetic.test.ts) (torn/disappearing file; mismatched image not published); [CLI replay tests](../../packages/cli/test/replay.synthetic.test.ts) (killed rebuild has no completion marker, live bytes intact). | Unqualified fleet recovery, high-volume journal growth, storage exhaustion and backup restore. |
| E | Local replay overwrites live authority or derived data confers settlement: [CLI replay tests](../../packages/cli/test/replay.synthetic.test.ts) (read-only deterministic projection, scratch cannot alias live); [pipeline tests](../../packages/projection/test/pipeline.synthetic.test.ts) distinguish commitment/finality. | No tested atomic adoption protocol; no qualified production restore, effect fence or reconciliation authority (Q08/F4). |

## B3 — HTTP client / credential → dispatch, scopes, host ports and response

Assets: route/method scope, current principal, request/response schema,
privacy of errors, idempotency and availability.
Inspect [route registry](../../packages/api/src/routes.ts),
[server dispatch](../../packages/server/src/server.ts),
[identity adapter](../../packages/server/src/routes/launchpad/identity.ts),
[idempotency store](../../packages/server/src/routes/launchpad/idempotency.ts),
[rate limiter](../../packages/server/src/rate-limit.ts),
[client schema](../../packages/api-client/src/schema.ts).
[Prompt 55](../handoff/wave3-55-api-fuzz-contract.md) describes its
bounded route and response contracts at that snapshot; later routes have
their own tests. [Prompt 73](../handoff/wave3-73-rate-limit-abuse.md)
documents the shared admission budget.

| STRIDE | Threat and existing mitigation / evidence | Open risk or review requirement |
| --- | --- | --- |
| S | False credential/principal: exact key scopes and distinct domain host grants. [Scope/rate system matrix](../../packages/integration/test/scope-rate-contract.synthetic.test.ts) (each domain's grant requirements); [Bearer challenge test](../../packages/server/test/auth-challenge.synthetic.test.ts) (missing or malformed authorization); [key-store tests](../../packages/auth/test/keys.test.ts) (hash-only store, unknown and expired key refusal). | Q02 production identity binding, credential/session lifecycle and revocation; host grant trust, not a tested external identity service. |
| T | Altered/ambiguous inputs, returned views or replay: bounded body validation and scope-bound cursors; response schema/media validation by client. [Launchpad hardening tests](../../packages/server/test/launchpad-hardening.synthetic.test.ts) (bounded JSON and read-query validation); [client response contract](../../packages/api-client/test/response-contract.synthetic.test.ts); [POST contract](../../packages/integration/test/post-contract.synthetic.test.ts). | No universal parser safety claim; compatibility requirements describe declared routes, not arbitrary transport/proxy behavior. |
| R | Disputed draft or record write: stable local identity and stored reply semantics; conflict on differing request. [Launchpad hardening tests](../../packages/server/test/launchpad-hardening.synthetic.test.ts) (reservation state machine and account/route namespace); [POST contract system tests](../../packages/integration/test/post-contract.synthetic.test.ts) (stored result/conflict). | Local receipt not durable global effect authority or proof of who acted; Q08/F3/F4 durable semantics and uncertain-effect reconciliation. |
| I | Error disclosure or unexpected visibility: public typed error boundary and response templates. [Surface contract](../../packages/server/test/surface-contract.synthetic.test.ts) (legacy error envelope); [observability suite](../../packages/server/test/observability.synthetic.test.ts) (no addresses/bodies/credential URLs in templates); [privacy HTTP](../../packages/server/test/privacy-http.synthetic.test.ts) (redacted, scoped export). | No blanket privacy or full cache/proxy/log pipeline guarantee; review every adapter's view and host binding. |
| D | Oversized inputs or exhausted service capacity: bounded body reader and shared route/subject ceilings. [Launchpad hardening](../../packages/server/test/launchpad-hardening.synthetic.test.ts) (oversized/invalid UTF-8); [rate-limit suite](../../packages/server/test/rate-limit.synthetic.test.ts) (distinct budgets, restart); [scope/rate matrix](../../packages/integration/test/scope-rate-contract.synthetic.test.ts) (declared budgets and typed 429). | Local quotas are not distributed coordination, load qualification, or abuse adjudication; Q04 thresholds and Q08 infrastructure remain unresolved. |
| E | Read/trade/admin credential confused with domain-specific authority: exact grants checked independently; financial routes deny. [Launchpad hardening](../../packages/server/test/launchpad-hardening.synthetic.test.ts) (all routes, grants and account modes; frontier input still denies every effect); [scope/rate matrix](../../packages/integration/test/scope-rate-contract.synthetic.test.ts). | Future host integrations must preserve deny-by-default and revalidate authorization; legacy protected routes/effect helpers have separate review scope. |

## B4 — Social / messaging actor → content, relationships, moderation and delivery

Assets: stable principal, posts, room membership, private messages,
preferences, notification audience and consent. Source contracts:
[community backend](../../packages/community/src/social-backend.ts),
[messaging gates](../../packages/messaging/src/gates.ts),
[moderation workspace](../../packages/community/src/moderation-workspace.ts),
[notification engine](../../packages/notify/src/engine.ts).
See the existing [social threats and policy limits](../social-threats.md)
and verification [prompt 54](../handoff/wave3-54-verify-social-privacy.md).

| STRIDE | Threat and existing mitigation / evidence | Open risk or review requirement |
| --- | --- | --- |
| S | Identity/holder impersonation: display name and wallet declaration are not identity; gates need current attributed evidence. [Social privacy](../../packages/community/test/social-privacy.synthetic.test.ts) (presentation text not authenticated identity); [messaging gates](../../packages/messaging/test/gates.synthetic.test.ts) (exact project, asset and principal). | Q02 trusted attribution; Q04 identity/confusable presentation and anti-scam policy. |
| T | Unauthorized content/membership change or restored removed data: creator/author and current visibility checks; gated restoration; replay retains state changes. [Messaging domain](../../packages/messaging/test/domain.synthetic.test.ts) (edit undo and tombstones); [social privacy](../../packages/community/test/social-privacy.synthetic.test.ts) (removed posts remain absent). | Q04/Q05 moderation, link/media, disclosure and restoration policies; historic structural admission is not present-day permission. |
| R | Disputed report, appeal or consent: journaled case decisions and revision-specific consent. [Moderation workspace suite](../../packages/community/test/moderation-workspace.synthetic.test.ts) (chain replay/checkpoint and independent appeal); [consent suite](../../packages/community/test/social-consent.synthetic.test.ts) (revoke and reopen). | Audit authenticity, actor binding and custody remain host assumptions; no external attestation or legal evidence guarantee. |
| I | Private profile/room/DM or notification disclosure: visibility filters, current block and consent before access, scoped inbox. [Social privacy](../../packages/community/test/social-privacy.synthetic.test.ts) (private/absent normal projection); [messaging domain](../../packages/messaging/test/domain.synthetic.test.ts) (friend/request consent, current block replay); [notification core](../../packages/notify/test/core.synthetic.test.ts) (inbox ACK isolation). | Q05 discovery, relationship metadata and content retention; not full existence concealment. External delivery and real-media processing not qualified. |
| D | Spam, reports or unbounded delivery: stable-account and room/domain budgets; notification configured capacity and dedupe. [Messaging domain](../../packages/messaging/test/domain.synthetic.test.ts) (budget across rotation, reopened window); [notification core](../../packages/notify/test/core.synthetic.test.ts) (dedupe and atomic capacity refusal). | Q04 approved thresholds, abuse handling and appeals; Q08 coordination and tested capacity; no auto-adjudication assurance. |
| E | Unauthorized channel entry, DM or staff override: fresh gate evidence and recipient acceptance; independent appeal. [Messaging gates](../../packages/messaging/test/gates.synthetic.test.ts) (missing/stale/contradictory evidence); [moderation HTTP](../../packages/server/test/moderation-http.synthetic.test.ts) (explicit grants, independent appeal, recheck after input); [notification delivery](../../packages/notify/test/delivery.synthetic.test.ts) (external delivery disabled). | Q02/Q05 qualified evidence and grant issuance, Q04 independent staff policy; F14 publication/external delivery remain open. |

## B5 — Support requester / staff → case trail, attachments, export and payment boundary

Assets: private case payloads, requester identity, attachment metadata,
audit and resolution evidence. Inspect [support repository](../../packages/support/src/repository.ts),
[workspace](../../packages/support/src/workspace.ts),
[attachment intake](../../packages/support/src/attachments.ts),
[payment stubs](../../packages/support/src/payments.ts);
see [support extension handoff](../handoff/wave3-68-support-extensions.md).

| STRIDE | Threat and existing mitigation / evidence | Open risk or review requirement |
| --- | --- | --- |
| S | Case/requester or staff impersonation: owner/admin scope is explicit. [Support export tests](../../packages/support/test/export.synthetic.test.ts) (only opening requester or host admin); [scope/rate system matrix](../../packages/integration/test/scope-rate-contract.synthetic.test.ts) (distinct support grants). | External identity and staff grant lifecycle Q02/Q06 not established by synthetic host. |
| T | Changed history or incorrect attachment metadata: closed bounded input, validated append and optimistic version. [Attachment tests](../../packages/support/test/attachments.synthetic.test.ts) (closed input; hashes/type signature; strict metadata); [case store properties](../../packages/support/test/state-store-properties.synthetic.test.ts) (damaged journal refusal, competing append winner). | Basic type signatures and hashes are not malware scanning or signed provenance; Q08 concurrent store/restore qualification. |
| R | Untraceable resolution/reassignment: actor/time/prior-queue references and separate decision records, missing evidence remains unresolved. [Routing tests](../../packages/support/test/routing.synthetic.test.ts) (reassignment retains history); [audit tests](../../packages/support/test/audit.test.ts) (reconciliation gates and correction/compensation records). | Actor attestations, legal holds and Q06 separation-of-duty implementation require review. |
| I | Case attachments or export disclose raw secrets/private payloads: conservative screening and metadata-only attachment output, scoped export. [Secret-boundary tests](../../packages/support/test/secret-boundary.test.ts) (rejection before repository write); [export tests](../../packages/support/test/export.synthetic.test.ts) (omit underlying payloads). | Detector misses explicitly demonstrated in [secret tests](../../packages/support/test/secrets.test.ts); binary data not text-screened, no content safety guarantee. Q05 retention/disclosure. |
| D | Excessive input or stalled handling: attachment size validation and bounded routing history. [Attachment tests](../../packages/support/test/attachments.synthetic.test.ts) (closed and bounded); [routing tests](../../packages/support/test/routing.synthetic.test.ts) (capacity refusal without partial append). | Production volume, worker recovery and SLA policy unqualified; local SLA status is not operational guarantee. |
| E | Staff support decisions create payment authority or resolve uncertain financial outcomes: payment approval/execution throw; export cannot remove pending disposition by relabeling. [Payment boundary tests](../../packages/support/test/payment-boundaries.synthetic.test.ts); [export tests](../../packages/support/test/export.synthetic.test.ts) (relabeling financial case). | F10/F15, Q06/Q05 payment role separation and settlement evidence are open, not implemented by a support case. |

## B6 — Market / intelligence input → listings, search and read-only previews

Assets: asset/origin identity, listing history, market evidence,
price denomination, private watchlists, preview meaning.
Inspect [AstraSol contract consumer](../../packages/evidence/src/astrasol.ts),
[admission](../../packages/market/src/admission.ts),
[listing workflow](../../packages/market/src/listing-workflow.ts),
[candle projection](../../packages/market/src/candle-projection.ts),
[market routes](../../packages/market/src/routes.ts),
[search](../../packages/search/src/search.ts).

| STRIDE | Threat and existing mitigation / evidence | Open risk or review requirement |
| --- | --- | --- |
| S | False listing origin or authority: default admission needs explicit observed Bark origin, external and unknown remain pending. [Market domain properties](../../packages/market/test/domain-hardening.synthetic.test.ts) (explicitly observed origins); [listing HTTP](../../packages/server/test/listing-http.synthetic.test.ts) (admin and distinct principal roles). | Host-supplied origin must be qualified; Q07/Q09 external admission and source provenance. [AstraSol request-binding tests](../../packages/evidence/test/astrasol-contract-http.synthetic.test.ts) exercise synthetic identity/version matching, not provider authentication. |
| T | Incorrect market ranking, time, units or cached removed listing: validation of evidence and commitment-specific projections; workflow removal invalidates visibility. [Read-model hardening](../../packages/market/test/read-model-hardening.synthetic.test.ts) (evidence age and denominator separation); [candle projection](../../packages/market/test/candle-projection.synthetic.test.ts) (requested chain/commitment and removal). | AUD-021/033/053/054/064 residual denomination and protected legacy consumer scope; no authoritative valuation or calibrated intelligence claim. |
| R | Disputed listing or removal: closed transition history preserves review decisions and timestamps. [Workflow tests](../../packages/market/test/listing-workflow.synthetic.test.ts) (roles/time; reopen; independent appeal); [market repository system tests](../../packages/integration/test/market-store.synthetic.test.ts) (failed persistence does not advance listing). | Host actor attribution, durable production history and review process require Q08/Q07. |
| I | Private watchlists or hidden search data disclosed: no private selector in market route inventory; visibility before page/total/suggestion. [Market policy HTTP tests](../../packages/server/test/market-policy.synthetic.test.ts); [search HTTP](../../packages/server/test/search-http.synthetic.test.ts) (invisible matches cannot alter results). | Q05 data correlation and discoverability; not proof all future clients preserve privacy. |
| D | Unbounded search/feed or inconsistency: bounded scope and query validation; do not report inconsistent partial snapshots as current. [Market domain hardening](../../packages/market/test/domain-hardening.synthetic.test.ts) (query limits); [read-model hardening](../../packages/market/test/read-model-hardening.synthetic.test.ts) (inconsistent pages); [search load suite](../../packages/search/test/load.synthetic.test.ts). | Resource usage under production workload, adversarial source volume and coordinated rate limits remain unqualified. |
| E | Quote/score/read preview mistaken for approval, safety verdict or order placement: preview carries nonbinding discriminator and no placement/approval metadata. [Preview contract](../../packages/market/test/preview-contract.synthetic.test.ts) (response boundary); [read-model hardening](../../packages/market/test/read-model-hardening.synthetic.test.ts) (partial/missing/observed preview discriminator). | F6/F12 transaction and UI disclosure; F15 model calibration, Q07 policy. [AstraSol mapping tests](../../packages/evidence/test/astrasol-mapping.synthetic.test.ts) withhold prediction and reject unqualified model input; the actual service contract remains Q09. No inference that older protected execution adapters are safe. |

## B7 — Paper user / simulated source → fictional records and reporting

Assets: paper identity/account namespace, exact fictional records,
simulation disclosure, historical reset/archive boundary.
Inspect [paper records](../../packages/paper/src/records.ts),
[ledger](../../packages/paper/src/ledger.ts),
[simulator](../../packages/paper/src/simulator.ts),
[reporting](../../packages/paper/src/record-reporting.ts).
Evidence: [prompt 52 hardening](../handoff/wave3-52-harden-paper-harness.md),
[prompt 71 records](../handoff/wave3-71-paper-orders-records.md).

| STRIDE | Threat and existing mitigation / evidence | Open risk or review requirement |
| --- | --- | --- |
| S | Live or demo identity presented as paper or wrong account: explicit paper context, owner grant and synthetic service. [Paper record tests](../../packages/paper/test/records.synthetic.test.ts) (invalid/cross-account/non-paper rejected); [paper HTTP](../../packages/server/test/paper-records-http.synthetic.test.ts) (default off, trusted principal and write grant). | Q02 real identity namespaces; separate modes must remain isolated in production composition. |
| T | Incorrect quantities, simulated facts, or history after reset: exact supplied records and validation; no limit execution, independent archive. [Paper ledger hardening](../../packages/paper/test/ledger-hardening.synthetic.test.ts) (record kinds/exact seed/chronology); [records tests](../../packages/paper/test/records.synthetic.test.ts) (reset archived history, no carried balances; limit intentions only). | F15 calibrated fills and market calibration missing; no real execution or authoritative economics validation. |
| R | Disputed recorded cancel/reset or report: local receipts, transition history and detached archive. [Paper HTTP](../../packages/server/test/paper-records-http.synthetic.test.ts) (idempotent cancel/reset); [record tests](../../packages/paper/test/records.synthetic.test.ts) (detached receipt/history). | Local receipt is not financial reconciliation, authenticated external audit or multiwriter proof. Q08. |
| I | Cross-user or cross-mode record access: account-scoped cursor and export boundaries. [Records tests](../../packages/paper/test/records.synthetic.test.ts) (account-scoped paging, cross-account refusal); [reporting tests](../../packages/paper/test/record-reporting.synthetic.test.ts) (refuse live/demo identities and caller-selected context). | Q05 subject mapping, retention, sharing and export policy; production clients not reviewed. |
| D | Excess history or invalid reporting data causes failure: bounded HTTP history and typed malformed cursor refusal; unknown observations remain unavailable. [Records tests](../../packages/paper/test/records.synthetic.test.ts) (cursor validation); [reporting tests](../../packages/paper/test/record-reporting.synthetic.test.ts) (missing observations and reset boundary). | Capacity, large archive management and recovery at scale need Q08 qualification; no deployment load result. |
| E | Simulation used as real execution, competitive result or transferable value: no HTTP fill amounts/competition results; calibrated simulator denies. [Paper HTTP](../../packages/server/test/paper-records-http.synthetic.test.ts) (scoped observations only); [domain hardening](../../packages/paper/test/domain-hardening.synthetic.test.ts) (calibrated simulator never reads source/returns a result); [reporting tests](../../packages/paper/test/record-reporting.synthetic.test.ts) (competition unavailable). | Q05/F14 public competition policy and F15 calibration; money-moving legacy paths excluded from these assertions. |

## B8 — Private domain data → privacy jobs, notifications, logs and analytics

Assets: subject binding, access choices, private exports, retained records,
operator diagnostics, analytics consent and pseudonym unlinkability
requirements. Inspect [privacy service](../../packages/compliance/src/privacy.ts),
[privacy HTTP](../../packages/server/src/routes/privacy/http.ts),
[privacy inventory](../privacy-data-map.md),
[product analytics](../../packages/telemetry/src/product-analytics.ts),
[product sinks](../../packages/telemetry/src/product-sinks.ts),
[logger](../../packages/telemetry/src/logger.ts).
[Prompt 74](../handoff/wave3-74-privacy-export-delete.md) stopped at
unanswered Q05 questions; [prompt 75](../handoff/wave3-75-product-analytics-events.md)
is a synthetic-only reference.

| STRIDE | Threat and existing mitigation / evidence | Open risk or review requirement |
| --- | --- | --- |
| S | Self-selected export subject, telemetry timestamp or consent: subject and clock bound separately by local trusted host. [Privacy HTTP](../../packages/server/test/privacy-http.synthetic.test.ts) (reject client-selected subject; recheck binding); [analytics tests](../../packages/telemetry/test/product-analytics.synthetic.test.ts) (untrusted payload cannot set consent or time). | Q02 trusted subject mapping and lifecycle; Q05 purpose-specific identity binding and consent. |
| T | Altered suppression, retention or analytics records: retention review does not rewrite append-only source history; derived withdrawal suppresses replayed rows; closed event schema. [Privacy tests](../../packages/compliance/test/privacy.synthetic.test.ts) (tombstone replay, sidecar detach); [analytics tests](../../packages/telemetry/test/product-analytics.synthetic.test.ts) (untrusted version/amount/hash fields). | Q05 deletion/hold/restore decisions, Q08 restore fencing. No physical erasure or tamper-proof product analytics store asserted. |
| R | Disputed consent/export/purge event: scoped receipt/history and expiry, revocation prevents further collection; unresolved purge stays explicit. [Privacy tests](../../packages/compliance/test/privacy.synthetic.test.ts) (failed purge retry receipts, recomputable export hashes); [analytics tests](../../packages/telemetry/test/product-analytics.synthetic.test.ts) (immediate revocation). | No qualified durable consent receipt or legal audit trail for analytics, no proof of third-party deletion. |
| I | Sensitive logs, export bundles or event payloads: redacted diagnostics, scoped private exports, minimized categorical analytics and HMAC wallet pseudonyms. [Observability tests](../../packages/server/test/observability.synthetic.test.ts) (generated sensitive shapes absent from events/collectors); [privacy HTTP](../../packages/server/test/privacy-http.synthetic.test.ts) (private redacted expiring export); [analytics tests](../../packages/telemetry/test/product-analytics.synthetic.test.ts) (wallet salt and generated sensitive fields). | Pseudonyms are linkable within an epoch, not anonymous; Q05 salt lifecycle, allowed uses and disclosure. No guarantee of absence of all sensitive data or all-store export. |
| D | Missing stores, interrupted purge, corrupt or incomplete metrics: fail closed instead of fabricating successful empty result. [Privacy tests](../../packages/compliance/test/privacy.synthetic.test.ts) (incomplete inventory; failed purge); [product metrics](../../packages/telemetry/test/product-metrics.synthetic.test.ts) (incomplete vs complete-empty). | Q08 production worker, restore and bounded export capacity; Q11 metric definitions/targets unresolved beyond candidate counts. |
| E | Unapproved collection, disclosure or deletion: privacy synthetic context required, real analytics denied even with local consent; release gates separate. [Eligibility tests](../../packages/compliance/test/eligibility.synthetic.test.ts) (real deployment cannot consume synthetic permit); [analytics suite](../../packages/telemetry/test/product-analytics.synthetic.test.ts) (production rejected); [privacy suite](../../packages/compliance/test/privacy.synthetic.test.ts) (review-only stores retained). | F14/Q05 counsel/owner authority not replaceable by a synthetic grant; no real collection, legal retention or erasure approval. |

## B9 — Operator / local filesystem / build dependencies → CLI and runtime

Assets: local filesystem and process permissions, read-tool integrity,
runtime configuration, source and build provenance. Inspect
[CLI documentation](../commands.md), [operator replay runbook](../runbooks/replay.md),
[env documentation](../env.md), and
[aggregate gate list](../../scripts/check-all.mjs).
[Prompt 56 verification](../handoff/wave3-56-verify-ops-cli-supplychain.md)
records the actual offline checks and their limits.

| STRIDE | Threat and existing mitigation / evidence | Open risk or review requirement |
| --- | --- | --- |
| S | Unqualified build/dependency or operator input represented as trusted: reviewed dependency/notice policy, lockfile and local marked inputs. [Supply-chain gate tests](../../scripts/supply-chain.test.mjs) and [read CLI tests](../../packages/cli/test/read-cmd.synthetic.test.ts). | Registry and build-agent identity, artifact provenance and authorized operating identities require external qualification. |
| T | Dependency/source drift or damaged local input: [lockfile gate](../../scripts/lockfile-check.mjs), [protected-region gate](../../scripts/check-protected.mjs), [read CLI tests](../../packages/cli/test/read-cmd.synthetic.test.ts), and [protected-region selftests](../../scripts/check-protected.synthetic.test.mjs). | Region hashes constrain wave-3 edits; they do not validate protected behavior. No guarantee against a compromised toolchain or writable deployment. |
| R | Untraceable build or operator actions: generated SBOM, commit-scope checks and scoped replay report. [SBOM tests](../../scripts/sbom.test.mjs), [commit-scope tests](../../scripts/check-commit-scope.synthetic.test.mjs), [replay tests](../../packages/cli/test/replay.synthetic.test.ts) (deterministic comparison). | Local Git and report records are not independent signed provenance, deployment attestation or operator accountability. |
| I | Accidental credentials or raw diagnostic leakage: [secret scan](../../scripts/secret-scan.mjs) and [security scan selftests](../../scripts/security-scan.synthetic.test.mjs) cover prohibited environment files and removed intermediate-history markers; [CLI verifier tests](../../packages/cli/test/moderation-verify.synthetic.test.ts) (summary only). | Shape scanning is incomplete and cannot prove absence of secrets. Environment/log/file custody and deployment permissions require review. |
| D | Invalid options or missing files disrupt operation: explicit input validation and failure status; [exact CLI amount tests](../../packages/cli/test/exact-amount.synthetic.test.ts), [CLI output contract](../../packages/cli/test/output-contract.synthetic.test.ts) (artifact failure not JSON success), [runner durability](../../packages/runner/test/durability.synthetic.test.ts) (failed append retains gap). | Q08 resource/capacity planning, operational incident and recovery exercises; distinct legacy command contracts need review. |
| E | Read tools treated as authorization for mutation or production use: verified ten scoped read tools and offline replay path; [read CLI tests](../../packages/cli/test/read-cmd.synthetic.test.ts), [CLI replay tests](../../packages/cli/test/replay.synthetic.test.ts) (scratch/live separation). | Older explicit write/provider/financial commands are not covered by these read-only assertions. Operator privilege separation and flags must be independently reviewed. |

## B10 — Recon contracts / legacy financial helpers → frontier effects and host authorization

Assets: prospective consent, protected principal, earned entitlements,
one-effect fencing, wallet authority and eventual settlement evidence.
Scope includes protected legacy packages as separate unresolved review items;
a denial at a new launchpad route does not validate those implementations.
Inspect [frontier boundary](../frontier-boundary.md),
[contract kits](../frontier-contract-kits.md),
[seam inventory](frontier-seams.md), and [unresolved audit](../audit/OPEN.md).

| STRIDE | Threat and existing mitigation / evidence | Open risk or review requirement |
| --- | --- | --- |
| S | Fake owner approval, signer identity or evidence of eligibility: owner-decision predicate is a record status only, not gate verdict; synthetic role and local consent are not effect authority. [Frontier gate tests](../../packages/frontier/test/gate.test.ts) (unresolved questions and status-only predicate); [ledger stubs](../../packages/ledger/test/stubs.test.ts) (claim gate remains denied with recorded facts/consent). | Q02/F9 signer/session and authoritative consent validation; Q01/Q03/Q05/Q06/Q09 dependencies. |
| T | Changed quote, inconsistent ledger/settlement or invalid transition: currently relevant financial operations explicitly refuse, with structural record tests. [Ledger stub tests](../../packages/ledger/test/stubs.test.ts) (frontier error; no calculation); [launchpad hardening](../../packages/server/test/launchpad-hardening.synthetic.test.ts) (frontier references still deny every effect). | F1–F10 exact provider and authoritative economic parity; F16 all protected findings and F17 review remain open. |
| R | Duplicate/uncertain financial outcome or claim denied acknowledgement: [local reservation tests](../../packages/server/test/launchpad-hardening.synthetic.test.ts) verify completed draft result handling/namespace only. [Ledger stub tests](../../packages/ledger/test/stubs.test.ts) explicitly mark actual once-only claim behavior TODO. | No durable financial effect fence, actual consent consumption or authoritative reconciliation demonstrated by these tests; F3/F4/F5/F10. |
| I | Signing material, private authorization or financial data crossing public seams: launchpad closed optional reference body validation and no-effect HTTP contract. [Launchpad secret fields](../../packages/server/test/launchpad-secret-fields.test.ts); [support secret boundary](../../packages/support/test/secret-boundary.test.ts). | F9 isolated wallet/recovery/signing boundary; protected legacy and third-party paths require independent disclosure review. |
| D | Uncertain external effect stalls recovery or pressure induces unsafe retry: current new financial stubs deny. [Launchpad frontier tests](../../packages/server/test/launchpad-frontier.test.ts) exercise unclassified denial and retain reconciliation TODO. | Recovery, expiry, finality, funding availability, qualified execution and pause/exit behavior need frontier test kits and acceptance (F4/F6/F7/F8/F10/F15). |
| E | Implementation direction or low-trust inputs grant effects: recon source gate prohibits dependency on frontier implementations or apps; new financial effect stubs deny. [Frontier-boundary gate selftests](../../scripts/check-frontier-boundary.synthetic.test.mjs), [launchpad frontier tests](../../packages/server/test/launchpad-frontier.test.ts). | Static import gate is not a runtime sandbox; F13 review of all implementation gates, Q08 composition, F16/F17 protected paths, and external review where required. |

## B11 — Legacy alert decision / configured outbound channel → external delivery

Assets: notification recipient and destination configuration, message
content, delivery outcome and local dedupe/state. Inspect
[alert engine](../../packages/alerts/src/engine.ts),
[delivery](../../packages/alerts/src/delivery.ts),
[network channel adapters](../../packages/alerts/src/network-channels.ts),
and [notification delivery boundary](../../packages/notify/src/delivery.ts).
The old generic alert library has configurable network channel adapters;
this is distinct from the synthetic notification service whose external
delivery remains disabled.

| STRIDE | Threat and existing mitigation / evidence | Open risk or review requirement |
| --- | --- | --- |
| S | Incorrect account/recipient association: [Telegram binding tests](../../packages/auth/test/telegram-binding.test.ts) exercise one-time challenge, expiry and binding state; [wallet proof tests](../../packages/auth/test/wallet-proof.test.ts) reject foreign or changed proof. | These are local identity contracts, not proof that the selected external transport or recipient is authorized for private content. Q02/Q05/F9. |
| T | Notification rendering changes semantics: bounded grapheme-safe truncation, escaped Telegram text, suppressed Discord mentions. [Network channels suite](../../packages/alerts/test/network-channels.test.ts) (escaping, clamping and mentions). | External platform rendering, provider-side processing and delivery content review unqualified. |
| R | Undelivered alert reported as received: explicit channel outcomes and separate send/failure counts. [Delivery tests](../../packages/alerts/test/delivery.test.ts) (failing channel counted; only named channels); [network channel tests](../../packages/alerts/test/network-channels.test.ts) (HTTP/network outcomes). | A transport success is not proof of recipient receipt. Durable delivery/retry semantics and operational incident accountability need review. |
| I | Private notification or destination data disclosed: synthetic notification preview keeps destination origin only and avoids diagnostics. [Notification delivery tests](../../packages/notify/test/delivery.synthetic.test.ts). | Legacy adapter returns failure diagnostics and includes delivery content; review log/output boundaries, data minimization and destination credentials. Do not infer legacy redaction from the synthetic preview test. |
| D | Alert load or transport failure disrupts observation: [alert engine tests](../../packages/alerts/test/engine.test.ts) exercise dedupe/failure isolation; [liquidity recovery tests](../../packages/alerts/test/liquidity-watch-recovery.synthetic.test.ts) (bounded stalled response). | No general fleet-wide delivery guarantee or remote-service capacity qualification. Review bounded retries, storage and shutdown for each composed transport. |
| E | Untrusted destination or low-trust actor acquires outbound network authority: local payload builders validate destination syntax; the new notification service keeps external delivery disabled. [Network channel tests](../../packages/alerts/test/network-channels.test.ts), [notification delivery tests](../../packages/notify/test/delivery.synthetic.test.ts). | Syntax checks are not destination authorization or network egress isolation. F14/Q05/Q09 destination admission, recipient consent and qualified transport remain open; do not activate network delivery on this packet's evidence. |

## Review priorities and acceptance

1. Review the [OPEN audit dispositions](../audit/OPEN.md) before declaring
   remediation. F16 and F17 are retained; in particular, AUD-016's
   keeper-facing market adapter is not modified or qualified by the
   read-path regressions.
2. Keep the documented [owner decisions](../frontier/decisions.json) and
   [frontier TODOs](../frontier-todos.md) open. Prioritize real identity,
   privacy/legal policy, abuse and moderation, protected economic
   authority, storage and provider qualification. These are blockers for
   affected activities, not implicit defaults or features to enable.
3. Verify source and test names in this packet against the review revision
   and record separately: claim tested, fixture/assumptions, actual
   assertion, observed result, untested domain and independent reviewer
   verdict. Consult [verification index](../verification.md) and
   [local limits](../verification-local.md); a passing regression map
   does not establish mutation sensitivity or exhaustive test coverage.
4. Independently assess integration and deployment boundaries (host
   authorization, infrastructure and secrets, supply chain, transport,
   load, recovery and data governance), then each effect gate and
   independently qualified implementation. Until then this packet
   establishes a documented local evidence base, not a positive risk
   verdict or production readiness.
