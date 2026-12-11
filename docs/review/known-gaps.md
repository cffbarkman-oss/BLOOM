# Known gaps — F13 review packet

**Baseline:** wave 3, prompt 76, `2727583`. This is a review queue,
not a new audit or release verdict. Nothing in this packet changes a
finding's disposition. Four states remain distinct: code written,
tests passing, independent review, production readiness. Only the
first two have local verification evidence.

## Canonical audit backlog and F16/F17

The [finding catalog](../audit/findings.json) records 187 findings:
134 fixed, 9 partial, 23 open, 20 document-only, 1 frontier. Thus
53 remain unresolved (25 medium, 27 low and 1 informational).
The generated [OPEN](../audit/OPEN.md) lists **each** unresolved ID,
severity, recorded commit (unknown when none), source status row and
residual disposition. Use the [audit report](../audit/2026-12-AUDIT.md),
[original fix status](../audit/FIX-STATUS.md),
[wave-2 and later status rows](../audit/WAVE2-STATUS.md) and
[fix review](../audit/2026-12-FIX-REVIEW.md) for historical context.
Do not infer a closure from a related test in another package.
Older source coordinates there are historical; resolve the current
symbol at the accepted review ref.

The following grouping accounts for all 53 entries in OPEN. No new
remediation, closure or downgrade is claimed here; each group remains
in the canonical inventory with its exact source references.

| IDs | Disposition in OPEN | Review queue / recorded evidence |
| --- | --- | --- |
| AUD-021, AUD-033, AUD-053, AUD-054, AUD-064 | Partial, medium | F16 denomination, provenance, wallet/report/quote and mixed-series contracts. Local read-path checks only, in [prompt 47](../handoff/wave3-47-remaining-lows.md); protected residuals remain. |
| AUD-068, AUD-071, AUD-113 | Partial, low | F16 protected decoder/watcher, subscription and venue diagnostic scope; [prompt 46](../handoff/wave3-46-decoder-ws-transport-lows.md) preserves narrow read-path work and deferrals. |
| AUD-069 | Partial, low | [Prompt 45](../handoff/wave3-45-cli-lows.md) limits closure to the tested holder-reader scope. Non-holder caller qualification remains open. |
| AUD-016 | Frontier, medium | F17 KEEP `571d010`, read-path residual work `d008e1b` (OPEN reference). Independent frontier review of the protected runner market adapter still required. |
| AUD-006, AUD-007, AUD-008, AUD-009, AUD-029, AUD-040, AUD-041, AUD-042, AUD-043, AUD-044, AUD-045, AUD-046, AUD-047, AUD-048, AUD-049, AUD-050, AUD-052, AUD-151, AUD-152 | Document-only, medium | F16 money-moving scope, no remediation commit recorded in OPEN. Documentation is not closure. |
| AUD-073 | Document-only, low | F16 unit semantics TODO retained; no remediation commit recorded in OPEN. |
| AUD-086, AUD-087, AUD-112 | Open, low | Explicit F16 STOP deferrals in status rows; no remediation commit recorded in OPEN. |
| AUD-099, AUD-100, AUD-101, AUD-102, AUD-103, AUD-104, AUD-105, AUD-106, AUD-110, AUD-111, AUD-114, AUD-149, AUD-157, AUD-158, AUD-159, AUD-160, AUD-168, AUD-183, AUD-184 | Open, low | F16 owner group; OPEN records no disposition in either source table. Missing fix evidence is unknown, not fixed. |
| AUD-126 | Open, info | F16 STOP deferral; no remediation commit recorded in OPEN. |

Follow the [protected-region inventory](../audit/protected-regions.json)
and [frontier boundary](../frontier-boundary.md). A protected-region
hash pass proves the selected protected bytes are unchanged, not that
the behavior is secure. Do not use a green recon check as authorization
to alter protected functions, packages or money paths. The
[seam inventory](frontier-seams.md) and checked [registry](../frontier-todos.md)
link the applicable pending interfaces and tests. Not every F16 finding
has an executable stub; some are retained legacy behavior.

## Harden-loop findings and remaining scope

The separate wave-1 harden loop stopped after 05; the
[wave-2 integration handoff](../handoff/wave2-14-integrate-wave1-and-audit.md)
records the waiver. The follow-up [harden sweep](../wave1-hardening.md)
and prompts 49–52 cover additional packages. HB identifiers are
**prompt-local** (not global AUD identifiers). The rows below summarize
their recorded fixes without reassigning a status to any audit finding.

| Historical finding / handoff | Locally evidenced disposition | Residual review obligation |
| --- | --- | --- |
| HG-01, [wave-1 hardening](../wave1-hardening.md#findings--residual-scope) | Open: partial projection/physical-row coverage contract. Prompt 76 adds separate dry-run physical-row/uncertain-ordering counts and sidecar diagnostics. | Qualified source extent, interval metadata and provider completeness still require Q08/Q09; local replay hashes do not establish finality. |
| HG-02, [wave-1 hardening](../wave1-hardening.md#findings--residual-scope), [51](../handoff/wave3-51-harden-evidence-market.md) | Local retained listing-schema and repository checks tested. | Admission/source/binding and actual store policy remain Q07/Q08/Q09. |
| HG-03, [50](../handoff/wave3-50-harden-community-support.md) and [52](../handoff/wave3-52-harden-paper-harness.md) | Both community and harness raw config integer/repeated-field follow-ups recorded addressed. | Other JSON contracts cannot inherit guarantees about upstream numeric spelling after decoding. |
| [49 — ledger and launchpad](../handoff/wave3-49-harden-ledger-api.md) | No new HB ID. Added seeded append, replay, schema, grant/mode and pending-denial checks. | Single-owner file store and in-memory idempotency, not atomic multi-process financial effects; F3/F4/F5/F9. |
| [50 — community/support](../handoff/wave3-50-harden-community-support.md#5-hb-findings-and-audit-disposition) HB-01–04 | Literal URL type validation, raw community policy loading (HG-03), conservative support secret screening, bounded UTC SLA timestamps. | Q04/Q05 policy, support screening false negatives/positives, Q06 independent payment authority, Q08 production storage. |
| [51 — evidence/market](../handoff/wave3-51-harden-evidence-market.md#5-hb-findings-and-audit-disposition) HB-01–07 | Sparse data refusal, confidence domains, canonical observation time, deterministic history ordering, checkpoint representation, explicit commitment, observation-kind checks. | Qualified source observations, policy and production store not established. |
| [52 — paper/harness](../handoff/wave3-52-harden-paper-harness.md#5-hb-findings-and-audit-disposition) HB-01–05 | Raw paper/harness parsing (HG-03), scenario parsing, independent generated snapshot and seed read view. | Paper model is simulation only; calibrated inputs, ranks, durable store and binding remain open. |

The single-writer journal tests pin specific local replay and interruption
contracts; they do not establish power-loss or cross-process durability,
recognition of deleted complete rows, actual database authorization,
or transactional effect coupling. [Prompt 59](../handoff/wave3-59-sql-repository-parity.md)
adds reference SQL and abstract repository parity contracts, not a
production database or executed SQL acceptance run. Its five adapter
TODOs retain gaps for evidence, paper, market, alerts, and server
idempotency stores. See [persistence](../persistence.md).

## Verification verdicts and limits (prompts 48–56)

These are the historical local verdicts from the cited commits/handoffs,
not a rerun of historical builds. Review the named tests at the current
revision and the exact scope stated in each handoff.

| Prompt / evidence | Recorded local verdict | Still open / not established |
| --- | --- | --- |
| [48 — audit regression map](../handoff/wave3-48-audit-regression-map.md) | Executed named fixed/partial regression references via an aggregate gate; no newly closed ID. | **STOP:** historical implementation mutation verification not performed. [MUTATION-CHECK](../audit/MUTATION-CHECK.md) lists 15 selected IDs with no mutation results. Named-test execution is evidence integrity, not sensitivity to historical fixes. AUD-187 checks documentation guidance, not a deployed embed host. |
| [49 — ledger and launchpad](../handoff/wave3-49-harden-ledger-api.md) | Local schema, replay, deny, property and launchpad route/grant/mode contracts. No STOP. | Durable SQL replay, multiple writers, trusted identity, authoritative entitlement/effect idempotency and actual reconciliation. |
| [50 — community and support](../handoff/wave3-50-harden-community-support.md) | Local moderation, store, visibility, screening and SLA contracts; four HB fixes. No STOP. | No production publication/eligibility, semantic content classification, assured secret screening or approved support payment. |
| [51 — evidence and market](../handoff/wave3-51-harden-evidence-market.md) | Evidence metadata, listing/search/watchlist and non-binding preview checks; seven HB fixes. No STOP. | No real-data/admission policy, provider or absolute accuracy qualification; no execution. |
| [52 — paper and harness](../handoff/wave3-52-harden-paper-harness.md) | Local mode isolation, synthetic simulation labels, parser, seed and coverage tests; five HB fixes. No STOP. | No calibrated simulator, execution, independent financial oracle, qualified runtime, or real-data store. |
| [53 — RPC read source](../handoff/VERIFY-24-29.md#24--rpc-event-source) | Tested default inactivity, configured strict local read port, explicit commitment, bounded refresh semantics, structural recorder. | No provider connectivity/admission or real-source completeness claim. |
| [53 — projection](../handoff/VERIFY-24-29.md#25--indexer-projection-pipeline) | Tested synthetic source/decode/fold, real local process-interruption boundaries, detached registry and explicit coverage gaps; RPC project path denied. | No machine-loss, multiwriter or authoritative migration/finality evidence. |
| [53 — venue decoders](../handoff/VERIFY-24-29.md#26--venue-read-decoders) | Retained Meteora MIT SDK archives checked against exact excerpts; Raydium tests matched retained excerpts. | **STOP:** original full Raydium IDL source comparison unavailable offline; layouts unqualified. No deployed ABI qualification. DAMM action-level state remains unavailable. |
| [53 — evidence and evaluation](../handoff/VERIFY-24-29.md#27--intelligence-developer-history-and-holders), [held-out protocol](../handoff/VERIFY-24-29.md#28--held-out-evaluation-pipeline) | Reproducible local synthetic evidence and frozen report artifacts, train/test separation, no promoted forecasts. | Missing temporal launch observations and sparse scored outcomes limit the report (see matrix); prior pooled exposure and no prospective qualification. |
| [53 — market reads](../handoff/VERIFY-24-29.md#29--marketplace-read-paths) | Tested listing persistence and feed, scoped watchlist/search, non-binding preview and admin-only mutations. | Q07 admission, Q08 storage/binding, Q09 provider/freshness policy, F3/F6 execution. |
| [54 — social privacy](../handoff/wave3-54-verify-social-privacy.md) | Tests for local visibility/block, scoped eligibility denial, quota principal binding, moderation removal and replay, synthetic consent. | **STOP:** Q04 identity/link/media and abuse policy; Q05 discoverability, retention, deletion and holds. Conservative presentation rules are not global impersonation detection; owner history and tombstone metadata are not legal erasure. |
| [55 — API contract](../handoff/wave3-55-api-fuzz-contract.md) | Historical 96-route policy matrix, schema/status/media/header, idempotency, local client exclusion and financial denial tests; no STOP. | Exact route count is specific to that revision; consult current inventory. Host identity and durable atomic reservations not established by injected bindings and in-process windows. |
| [56 — ops, read CLI and supply chain](../handoff/wave3-56-verify-ops-cli-supplychain.md) | Scoped logging/metrics/health contracts, ten read CLI tools with schemas and no external calls, licence/secret metadata and branch-scan controls. No STOP. | No universal redaction, real source/secret absence, dependency authenticity, production capacity or hosted CI verdict. Older provider/write/financial commands do not inherit the ten read tools' contract. |

Prompts 49–52 measured execution coverage and seeded input families;
neither is exhaustive verification over the domain. Prompt 55's
response-shape and rate-window tests are not deployed throughput,
global quota guarantees, or load tests. The
[verification limits](../verification-local.md) document supply-chain
scope: declaration/shape/marker checks and selected history, not
licensing/provenance approval or proof that credentials are absent.

## Later boundaries that remain open at this baseline

- **Decisions:** [decisions.json](../frontier/decisions.json) records
  unanswered Q01–Q17; the [frontier design index](../frontier/README.md)
  and [source register](../frontier-source-register.md) record the
  dependencies and review/qualification obligations. Accept no silent
  defaults for source admission, entitlement, identity, costs, fee policy
  or financial authorization. The [contract kits](../frontier-contract-kits.md)
  report pending rather than completed frontier acceptance.
- **Real-data authorization and privacy:** [prompt 60](../handoff/wave3-60-compliance-plumbing.md)
  adds synthetic compliance plumbing; [prompt 74](../handoff/wave3-74-privacy-export-delete.md)
  explicitly STOPs for Q05 legal basis, retention, legal holds, disclosure
  and erasure policy. The [privacy data map](../privacy-data-map.md)
  inventories stores and per-store gaps. Local exported/narrowed results
  or tombstones do not establish lawful rights processing or physical
  erasure (including backups and downstream/public copies). Original
  records remain retained; no guessed retention default is approved.
- **Host authority and operating capacity:** [prompt 73](../handoff/wave3-73-rate-limit-abuse.md)
  adds local defensive budget controls with policy decisions open.
  Current tested bounds are not distributed capacity, concurrency,
  incident escalation or real identity guarantees. Q02/Q05/Q08/Q09,
  reserved recovery/incident resources and real storage configuration
  require independent qualification.
- **Read-model release:** [prompt 61](../handoff/wave3-61-r1-read-models.md)
  and [62](../handoff/wave3-62-r2-read-models.md) expose pending/unavailable
  states. Later notification, search, wallet tracking, moderation,
  creator content, support, listing, candles and paper work (63–71)
  provides scoped local references, not public or financial effects.
  [AstraSol](../handoff/wave3-72-astrasol-contract.md) remains a contract,
  not a qualified predictor or real provider integration.
  See [frontier seams](frontier-seams.md) for the actual interfaces.
- **Analytics:** [prompt 75](../handoff/wave3-75-product-analytics-events.md)
  has no real-data activation; Q05 purpose, identity, consent,
  erasure/retention and salt lifecycle remain unapproved. Q11 remains
  unanswered; no metrics target is established.
- **Replay:** [prompt 76](../handoff/wave3-76-ingest-replay-tooling.md)
  adds isolated synthetic dry-run rebuild and comparisons. Atomic
  promotion/adoption, real-source and real-context admission, genuine
  provider completeness, coherent live snapshot qualification and
  production recovery remain Q05/Q08/Q09/F4. Local digests are not
  proof of truth or proof of all history.
- **Money and authority:** F1–F11, F16 and F17 are not discharged by this
  review packet. Protected regions and unchanged tests are boundaries
  on recon work. Independent specialists must review authoritative
  amount, consent, settlement, lifecycle, signing, LP/migration and
  other effect-bearing contracts before any applicable release.
- **Independent F13:** The canonical audit statuses, tested source
  references, and this packet are material for reviewers. Neither the
  existing local verification suites nor packet generation is the
  independent review. No deployment or production readiness claim.

Every unknown above is an explicit review/decision gap; lack of data
never establishes zero, absence of harm, eligibility, or a safe effect.
