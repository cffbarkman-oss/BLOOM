# Wave 3 review checklist (human / frontier)

Date: 2026-12-05. Review range: integrated wave-2 head `fc16b41` to
wave-3 prompt 78 head `1957b62` (prompts 39–78). Prompt 79 consolidates
the documentation. This is a review queue, not an independent F13
approval, a deployment inventory, or permission to exercise effects.
Code written, tests passing, independent review and production readiness
are four different states. Check off items with reviewer, accepted
revision, evidence and outstanding limitations; leave unknowns open.

Start with the [prompt history](INDEX.md), [wave status](WAVE3-STATUS.md),
[verification gates](../verification.md), [audit backlog](../audit/OPEN.md),
and the prompt-77 [F13 packet](wave3-77-f13-review-packet.md):
[surface inventory](../review/attack-surface.md),
[threat model](../review/threat-model.md),
[known gaps](../review/known-gaps.md),
[frontier seams](../review/frontier-seams.md) and the six data-flow
documents for [ingest](../review/data-flows/ingest.md),
[API](../review/data-flows/api.md), [social](../review/data-flows/social.md),
[support](../review/data-flows/support.md), [market](../review/data-flows/market.md)
and [paper](../review/data-flows/paper.md).

## 1. Protected scopes and release blockers

Recorded checks at the consolidation baseline:

- `node scripts/check-protected.mjs`: **89 regions, 12 whole-path protections, pass**.
- `node scripts/check-commit-scope.mjs`: **40 wave3 commits, pass**.
  The history check compares each wave-3 commit with each parent,
  independently of the net diff.
- No net diff in the whole protected scopes between `fc16b41` and
  `1957b62`: execution, txbuilder, wallet, launch, rewards, simulate,
  embedded, auth, orders keeper, runner market, frontier implementation
  packages (`packages/frontier-*`) and apps. The shared recon
  `packages/frontier` contract package is not an implementation package.
- The [protected manifest](../audit/protected-regions.json) and
  [approval record](../audit/protected-changes.md) have no changes after
  creation at `228df07` (prompt 40); the approval table has no exceptions.
  F17 KEEP `571d010` remains in effect. The gate proves selected text
  continuity, not correctness or approval of adjacent code changes.

Reviewer actions:

- [ ] Confirm all gate results and scope against the final accepted ref;
  review the pure CLI move (`228df07`) using the
  [snapshot evidence](../audit/cli-move-snapshot.synthetic.json) and
  [handoff](wave3-40-protected-regions.md). Later intentional read-path
  changes are not covered by the earlier byte-equal snapshot.
- [ ] Verify the [frontier package boundary](../frontier-boundary.md),
  including dynamic loading outside static analysis, and no application
  or financial implementation crossing it. Recon still owns interface
  definitions only; no new third-party runtime dependencies.
- [ ] Resolve or expressly retain each non-fixed audit item using
  [OPEN](../audit/OPEN.md) (53 unresolved at prompt 78: 9 partial,
  23 open, 20 document-only, 1 frontier). Do not treat document-only
  or protected legacy behavior as fixed or as an inert stub.
- [ ] Review F16 residuals and F17/AUD-016 (original commit `571d010`,
  read-path residual `d008e1b`, frontier review pending). Protected
  money paths are not authorized by a green recon check.
- [ ] Preserve [Q01–Q17](../frontier/decisions.json) as unanswered
  until recorded owner evidence exists; inspect the [TODO registry](../frontier-todos.md)
  (284 markers at prompt 78) and [F1/F3/F4/F5 contract kits](../frontier-contract-kits.md).
  All 153 kit cases reported frontier-pending on the stubs in prompt 57;
  pending and vector-needed are not acceptance passes.
- [ ] Obtain an independent F13 review, resolve qualification and actual
  release decisions in the [frontier design index](../frontier/README.md).
  Do not infer production readiness from local synthetic tests.

## 2. Priority diffs for focused independent review

| Review | Range / evidence | Review obligation (not yet independently verified) |
| --- | --- | --- |
| [ ] | [39–41 guardrails and status](wave3-39-audit-status-truth.md), [40 protection](wave3-40-protected-regions.md), [41 package boundary](wave3-41-frontier-boundary-gate.md) | Status precedence, commit provenance, protection selectors and history range, CI integration, dependency/licence isolation and the limits of the static gates. |
| [ ] | [42 health](wave3-42-health-store-freshness.md), [43 server surface](wave3-43-server-surface-tokenpage.md), [44 exact CLI](wave3-44-cli-exact-inputs.md), [45 remaining CLI lows](wave3-45-cli-lows.md), [46 transport](wave3-46-decoder-ws-transport-lows.md), [47 residual lows](wave3-47-remaining-lows.md) | Freshness and unavailable-state semantics, response/error and HTML escaping boundaries, exact input/identity validation, read-only decoder/transport changes adjacent to protected code, denomination handling and partial audit dispositions. |
| [ ] | [48 regression map](wave3-48-audit-regression-map.md), [regressions](../audit/regressions.json), [mutation record](../audit/MUTATION-CHECK.md) | Historical mutation verification was STOPped; named passing tests do not establish historical mutation sensitivity. Reassess independent evidence for each applicable finding. |
| [ ] | [49 ledger/API](wave3-49-harden-ledger-api.md), [50 community/support](wave3-50-harden-community-support.md), [51 evidence/market](wave3-51-harden-evidence-market.md), [52 paper/harness](wave3-52-harden-paper-harness.md) | Append/replay integrity, scoped identity and visibility, private support redaction, exact data/state contracts and synthetic isolation. Local test-kit coverage is not durable effect authorization. |
| [ ] | [53 ingest](wave3-53-verify-ingest-read-paths.md), [54 social privacy](wave3-54-verify-social-privacy.md), [55 API contracts](wave3-55-api-fuzz-contract.md), [56 ops/CLI](wave3-56-verify-ops-cli-supplychain.md) | Source provenance and commitment, Raydium original-source comparison unavailable, Q04/Q05 unresolved; review grants, policy, generated wire and client contracts, telemetry and supply-chain assumptions. |
| [ ] | [57 kits](wave3-57-frontier-contract-kits.md), [58 capture](wave3-58-recorded-tx-fixtures.md), [59 SQL](wave3-59-sql-repository-parity.md), [60 compliance](wave3-60-compliance-plumbing.md) | Independent exact acceptance vectors, opt-in capture/provider provenance and licence, DDL/adapter parity and actual database authority (Q08), eligibility and retention owner approval (Q05); reference schemas are not deployed policy. |
| [ ] | [61 R1](wave3-61-r1-read-models.md), [62 R2](wave3-62-r2-read-models.md) | Read-only synthetic host binding, conjunction of grants/modes, cursor/coverage provenance, pending financial disclosures; conditional embed and watchlist features remain off absent explicit synthetic grants. |
| [ ] | [63 notifications](wave3-63-notifications.md), [64 search](wave3-64-search.md), [65 wallet tracking](wave3-65-wallet-tracking-read.md) | Recipient scope, visibility at read and replay, retention/dedupe/restart, eligibility and private metadata. Qualify rank and confusable policy, source completeness, opt-in tracking (Q14), external channels stay disabled. |
| [ ] | [66 moderation](wave3-66-moderation-workflow.md), [67 creator](wave3-67-creator-project-content.md), [68 support](wave3-68-support-extensions.md), [69 listing](wave3-69-listing-workflow.md) | Independent role separation, journal/sidecar and visibility integrity, unapproved content and moderation policy, media metadata and secret screening limits, independent authority for support payment, listing admission and appeals. Q04/Q05/Q06/Q07/Q08 remain open. |
| [ ] | [70 candles](wave3-70-candles-market-data.md), [71 paper records](wave3-71-paper-orders-records.md), [72 AstraSol](wave3-72-astrasol-contract.md) | Display-only observed price and quote denomination, commitment and chronological uncertainty, paper-only intent records/calibration denial, exact source/model binding and withheld predictions. No authority for execution or calibrated performance. |
| [ ] | [73 quota](wave3-73-rate-limit-abuse.md), [74 privacy](wave3-74-privacy-export-delete.md), [75 analytics](wave3-75-product-analytics-events.md), [76 replay tooling](wave3-76-ingest-replay-tooling.md) | Host subject binding and local versus distributed quotas; privacy field classification, held/unknown scope, restore fences, no real erasure; consent/salt lifecycle and pseudonym linkage; scratch isolation, partial source coverage and no live adoption. No assumed retention or real processing. |
| [ ] | [77 review packet](wave3-77-f13-review-packet.md), [78 ADRs/runbooks](wave3-78-docs-adrs-runbooks.md) | Verify inventories against accepted code; operational guidance, unresolved incident owners and standards not yet deployment qualified. |

## 3. HTTP route additions

A method/path comparison of the checked-in OpenAPI JSON at `fc16b41`
and `1957b62` finds **96 → 169 operations (+73, zero removed)**.
Below suffixes append to the stated prefix; braces are OpenAPI path
parameters. Use [current route reference](../routes.md),
[OpenAPI](../openapi.json), [surfaces](../surfaces.json),
[generated client](../../packages/api-client/src/generated.ts)
and [F13 route inventory](../review/attack-surface.md#http-routes-169)
for the complete auth, schema, grant, quota and response metadata.
The operation count does not imply a reachable deployment or a permitted
real effect. Existing operations also changed in response/validation
contracts; [API changelog](../api-changelog.md) records additive changes.

| Review | Prompt / prefix | New GET suffixes | New POST suffixes | Count |
| --- | --- | --- | --- | ---: |
| [ ] | 61, `/v1/views/r1` | `/account`, `/activity/{projectId}`, `/claims/{projectId}`, `/community/{projectId}`, `/discovery`, `/lifecycle/{projectId}`, `/project/{projectId}`, `/quote-review/{projectId}`, `/studio/{projectId}`, `/support` | None | 10 |
| [ ] | 62, `/v1/views/r2` | `/community/{projectId}`, `/embed/{projectId}`, `/intelligence/{projectId}`, `/listing-ops/{projectId}`, `/marketplace`, `/moderation`, `/paper/account`, `/paper/trade`, `/profile/{principalId}`, `/terminal/{projectId}`, `/watchlist` | None | 11 |
| [ ] | 63, `/notifications` | `/inbox` | `/inbox/{notificationId}/ack` | 2 |
| [ ] | 64, `/v1/search` | Prefix itself | None | 1 |
| [ ] | 65, `/v1/wallet-tracking` | Prefix itself, `/{trackingId}/activity` | `/track`, `/{trackingId}/delete` | 4 |
| [ ] | 66, `/v1/moderation` | `/cases`, `/queue` | `/escalate-overdue`, `/reports`, `/reports/{reportId}/appeal`, `/reports/{reportId}/appeal-decision`, `/reports/{reportId}/decision` | 7 |
| [ ] | 67, `/v1/creator/projects/{projectId}` | `/announcements/{announcementId}`, `/content` | `/announcements/{announcementId}/publish`, `/announcements/{announcementId}/revisions`, `/drafts`, `/media`, `/submit` | 7 |
| [ ] | 68, `/v1/support` | `/admin/cases/{caseId}/export`, `/admin/queues`, `/admin/sla`, `/cases/{caseId}/export` | `/admin/cases/{caseId}/assignment`, `/cases/{caseId}/attachments` | 6 |
| [ ] | 69, `/v1/listing` | `/projects/{projectId}/removal-notice`, `/queue`, `/requests/{requestId}` | `/requests`, `/requests/{requestId}/appeal`, `/requests/{requestId}/appeal-decision`, `/requests/{requestId}/decide`, `/requests/{requestId}/remove`, `/requests/{requestId}/review` | 9 |
| [ ] | 70, `/v1/market` | `/{asset}/candles` | None | 1 |
| [ ] | 71, `/v1/paper` | `/accounts/{accountId}`, `/accounts/{accountId}/archive`, `/accounts/{accountId}/export`, `/accounts/{accountId}/orders`, `/accounts/{accountId}/performance`, `/accounts/{accountId}/rules` | `/accounts`, `/accounts/{accountId}/orders/create`, `/accounts/{accountId}/orders/{orderId}/cancel`, `/accounts/{accountId}/reset` | 10 |
| [ ] | 74, `/v1/privacy` | `/admin/requests/{requestId}`, `/requests/{requestId}`, `/requests/{requestId}/bundle` | `/admin/requests/{requestId}/run`, `/requests` | 5 |
| | **Total** | **46** | **27** | **73** |

- [ ] Confirm each added scope and bound principal, including role
  independence and mandatory synthetic service admission. Verify unavailable
  responses where not configured; no unintended authority from existing
  keys, request identifiers, private projections or client mutations.
- [ ] Review schema and status compatibility for old operations, route
  precedence, rate-limit headers, client read-only boundary and
  confidentiality of results/errors.
- [ ] Review [serve configuration](../serve-flags.md) and
  [CLI reference](../commands.md) separately for the read operators,
  moderation verification and isolated replay. No network in verification.

## 4. New environment names

Compared with the wave-2 checked-in [.env.example](../../.env.example),
there are three new application variable names, all blank placeholders.
See [environment contract](../env.md). No actual values or credentials
are part of the review.

| Review | Name | Prompt / purpose | Boundary |
| --- | --- | --- | --- |
| [ ] | `BARK_CAPTURE_ENABLED` | 58 / [manual public capture](../recorded-fixtures.md) | Off absent explicit opt-in; read-only capture requires public endpoint and qualified fixture provenance. No live verification. |
| [ ] | `BARK_WALLET_TRACKING` | 65 / [wallet activity](../wallet-tracking.md) | Default off; explicit synthetic prototype only, not real tracking. |
| [ ] | `BARK_PRODUCT_ANALYTICS_WALLET_SALT` | 75 / [analytics](../product-analytics.md) | Wallet-bearing synthetic events rejected if invalid/missing; review private rotation lifecycle, no real collection or anonymity claim. |

Existing `BARK_RPC_URL` is also read by the capture tool,
`BARK_ENV` by analytics (production refusal) and `BARK_DATA_DIR`
by read CLI. New host/test controls include `BARK_BASE_REF`,
`BARK_COMMIT_SCOPE_BASE` for history comparison, `NODE_TEST_CONTEXT`
for isolated script tests, and `TZ` fixed in the synthetic CLI snapshot.
Existing `GITHUB_EVENT_PATH` and `GIT_OPTIONAL_LOCKS` reads were
newly documented at prompt 77, not new runtime controls.
The checked [surface inventory](../review/attack-surface.md) reports
24 names including host and test variables.

- [ ] Qualify host configuration, default-deny opt-ins, environment
  reader scope, and isolation of salts/credentials from logs, source and
  persisted output; review non-environment typed host options as well.

## 5. New and extended storage contracts

Prompt 59 adds **22** reference SQL files across 12 packages, in addition
to eight unchanged historical migrations. The
[persistence map](../persistence.md) enumerates each file, table family,
storage mutation semantics and actual parity run. They are alternatives/
references, not an applied migration or a new database. The later
[privacy data map](../privacy-data-map.md) covers **41** store groups and
435 reviewed storage-evidence files at prompt 78; groups include memory,
journals, projections, host ports and transient copies, not 41 deployed
databases. Review the following additions/extensions on top of that
complete inventory.

| Review | Prompt / store or state | Implementation and required follow-up |
| --- | --- | --- |
| [ ] | 49, launchpad idempotency | In-memory reservation/completion and host port; Q08 atomic durable effect coupling absent. |
| [ ] | 59, SQL reference parity | Project, lifecycle, projection, ledger, community/preferences/social/moderation/consent, support, evidence, market/watchlists/search, paper, messaging, alerts, server idempotency. Q08 actual adapter, migrations, isolation and grants unqualified; evidence snapshot, paper, market legacy watchlists, alerts engine and server idempotency retain adapter TODOs. |
| [ ] | 63, notifications | In-process preferences, event/replay identities, dedupe, inbox and outbox; Q05 retention/delivery, Q08 durable replay. |
| [ ] | 64, search | In-memory derived postings/vocabulary, owner links and source visibility bindings; Q04/Q05/Q08 rebuild and retention, not authoritative source store. |
| [ ] | 65, wallet tracking | Private tracking metadata, retry/generation and activity/occurrence indexes; single-process synthetic Q14/Q05/Q08 boundaries. |
| [ ] | 66, moderation workspace | Additional create-only journal on existing memory/file repository, queue and decision projections; independently trusted anchors, Q04/Q06/Q08 retention, role and storage qualification. |
| [ ] | 67, creator content | Private local draft/announcement/version, submission/retry state; in-memory media descriptor store or injected port; no raw media or qualified external storage. |
| [ ] | 68, support | Routing history, attachment metadata sidecars, exports and SLA views of existing case journal; Q05/Q06/Q08; no attachment bytes or authorized deletion/payment. |
| [ ] | 69, listing workflow | Synthetic versioned repository, decision/removal/appeal history and current listings projection; Q07 admission and Q08 persistence remain open. |
| [ ] | 70, market data | Derived market series/candle/event-time state, commitment tracks; Q09 source/order qualification; no executable price store. |
| [ ] | 71, paper records | In-memory intent records, status/history/reset/archive/export; independent durable paper store and calibrated simulator pending, no live portfolio authority. |
| [ ] | 73, API quota/abuse | In-memory and exclusive local file token-bucket state; persisted high-water/windows plus optional observational signals; no distributed policy or capacity guarantees. |
| [ ] | 74, privacy requests | Synthetic requests/bundles/tombstones/job outcomes and managed visibility sidecar; real store field mapping, lawful holds/retention/disclosure, backup/restore and erasure remain Q05/Q08. Existing immutable source records retained. |
| [ ] | 75, product analytics | In-memory synthetic grants and event sink, private local JSONL sink, count reports; Q05 approved consent/identity, pseudonym/retention, durable lifecycle and Q11 targets absent. |
| [ ] | 76, replay scratch | Isolated private synthetic snapshots/model exports/reports and interrupted run files; Q05/Q08/Q09 retention, qualified source and live adoption absent. |
| [ ] | 58, public capture files | Opt-in public read fixture outputs; operator storage/provenance/privacy policy applies despite public source, not application persistence. |

- [ ] Check actual store instances and owner linkage, including old journals,
  backups, caches, scratch data and external copies. Do not infer coverage
  from a group/table name. Check role permissions, append/recovery integrity,
  idempotency, bounded growth, exports and retention against approved policy;
  local file tests are not fleet-wide atomicity, durability or legal erasure.
- [ ] Obtain Q05/Q08 approvals and qualified per-store adapters before
  real-purpose collection, export, retention enforcement, purge or restore.
  No authoritative ledger/history rewrite; preserve uncertain effects.

## 6. Review exit / integration

- [ ] Read the [ADRs](../adr/) and [operator runbooks](../runbooks/);
  agree incident ownership (Q06), recovery/rollback boundaries and
  acceptance evidence before any operational claim.
- [ ] Record the prompt-79 verification results and reviewed revision;
  distinguish offline verification from independent review, live provider
  qualification and production use. Preserve every historical STOP and
  every unresolved audit/frontier item in the status/canonical registries.
- [ ] If a draft integration PR is desired, the runner decides; do not
  open a PR to main or authorize frontier changes here.
