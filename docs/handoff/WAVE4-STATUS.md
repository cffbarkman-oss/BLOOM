# Wave 4 status — round-3 Sol consolidation

Snapshot of reachable history at `ca5bbe6f` on
`frontier/round3b-2026-12` (continuation of the round-3 work based on
`d7704ce`), 2026-12-07, before the runner commits S131.
The planned Sol inventory is S83–S131 inclusive (**49 prompts**).
Through S130 there are **46 committed results: 16 pass, 30
pass-with-limitations; zero recorded STOP or skip; two unknown
(S109/S110)**. S131 is the current consolidation with a measured local result; it has
no recorded runner trailer in this precommit snapshot. Unknown is not a successful result,
a STOP, or proof a prompt was never attempted.

Read the [generated handoff index](INDEX.md), [frontier status
register](../frontier/STATUS.md), [open original audit](../audit/OPEN.md)
and [open R3/F13 audit](../audit/R3-OPEN.md) as the authoritative current
records. This is a point-in-time report, not a replacement generated
register. Historical dispositions come from reachable `Prompt:` and
`Result:` trailers and the linked handoffs. The table is in numeric
prompt order; actual run order interleaves Astra and places S105/S106
before S103/S104. Limits are summarized as of the individual handoffs,
with follow-up explicitly noted where recorded. “—” in the findings
column means no new registered finding or closure reported there, not
absence of risk. S109/S110 have no committed result available; notably
S111 documents only ignored build artifacts from an earlier S110
attempt. A redacted runner record or an authorized rerun is needed to
resolve these two gaps. No cause is inferred for either.

Runtime counts below are the final recorded full-workspace test counts
(registered / pass / TODO / fail), including the system tests that are
also rerun separately, excluding separately executed script and E2E
suites. They come from INDEX and individual verification records, not
a new execution. Counts are **3,860 / 3,725 / 135 / 0** at S83,
**4,413 / 4,266 / 147 / 0** at S130 (delta +553 / +541 / +12 / 0).
The shared tree includes Astra work; this delta is not attributable to
Sol alone. S130 additionally reports system 90/90, offline E2E 19/19
and 80/80 repository checks. The suite counts do not prove closure of
frontier TODOs or human, external, counsel or owner authorization.

| Prompt / handoff | Runner result | Commit | Runtime tests after | Work delivered and recorded limitations | Findings (changes at this prompt, or residuals) |
| --- | --- | --- | --- | --- | --- | --- |
| [wave4-83](wave4-83-self-referencing-registers.md) | pass | `51198775` | 3,860 / 3,725 / 135 / 0 | Self-referencing handoff, status and audit/protection registers validated at introduction and later HEAD. Exact history still required. | — |
| [wave4-84](wave4-84-node-portability-ci-matrix.md) | pass-with-limitations | `a7b56bd7` | 3,860 / 3,725 / 135 / 0 | Pinned test reporter and Node 22/24 matrix. Node 24 full local check unavailable at this prompt; later focused Node 24 tests do not establish hosted matrix completion. | — |
| [wave4-85](wave4-85-commit-scope-and-protected-granularity.md) | pass | `2692baec` | 3,860 / 3,725 / 135 / 0 | Commit scope and granular protected-region gates. Historical approvals preserved; independent A27/S99 follow-up below. | — |
| [wave4-86](wave4-86-recon-owner-decision-fence.md) | pass | `8853b847` | 3,868 / 3,733 / 135 / 0 | Shared recon decision fence and call-site inventory; no protected call sites installed and no decision selected. | — |
| [wave4-87](wave4-87-skip-records-and-stop-taxonomy.md) | pass | `5a3ce06e` | 3,868 / 3,733 / 135 / 0 | Skip record and STOP taxonomy support; three historical Astra skip causes are explicitly inferred, not verified. | — |
| [wave4-88](wave4-88-f13-recon-fixes.md) | pass | `a436d688` | 3,946 / 3,812 / 134 / 0 | Synthetic discovery provenance, including empty pages, and pagination ID validation. | F13-RECON-001/002 fixed locally; A27 independently confirms bounded closure. |
| [wave4-89](wave4-89-review-g2-f1.md) | pass-with-limitations | `89720164` | 3,958 / 3,824 / 134 / 0 | G2 model verdict fail. Both curve derivations reviewed; reference, complete vectors, coverage/optimality and provider qualification absent (Q01/Q03). | Opened R3-G2-001–003. |
| [wave4-90](wave4-90-review-g3-f3.md) | pass-with-limitations | `dad72499` | 3,958 / 3,824 / 134 / 0 | G3 model verdict fail. Fee projection, binding, independent comparisons, complete races/durability and V2 evidence incomplete; fee/store decisions Q03/Q08 and qualified effects absent. | Opened R3-G3-001–005; independently confirmed F13-ASTRA-008. |
| [wave4-91](wave4-91-review-g4-f4-e2e.md) | pass-with-limitations | `718be5d3` | 3,958 / 3,824 / 134 / 0 | G4 model verdict pass-with-conditions on bounded synthetic evidence. Fourteen mutation controls pass on Node 22/24; full independent state, V2, composition, process-loss and native evidence absent. | Opened R3-G4-001–004; independently confirmed F13-ASTRA-002. |
| [wave4-92](wave4-92-review-g5-f5.md) | pass-with-limitations | `c3bbe515` | 3,958 / 3,824 / 134 / 0 | G5 model verdict fail. Deferred vectors, authorization, independent conservation/history, durable recovery and delivery remain open. | Opened R3-G5-001–005; independently confirmed F13-ASTRA-001/007. |
| [wave4-93](wave4-93-review-g7a-f2-f6.md) | pass-with-limitations | `bc647f6c` | 3,958 / 3,824 / 134 / 0 | G7a model verdict pass-with-conditions on observed reads and synthetic parity. Deployment-specific ABI, full layouts, native corpus, coverage and permitted source review (BR-016) absent. | Opened R3-G7a-001–004; independently confirmed F13-ASTRA-003. |
| [wave4-94](wave4-94-review-g7b-f7-f8-localnet.md) | pass-with-limitations | `f4a79b9b` | 3,958 / 3,824 / 134 / 0 | G7b model verdict fail. Bounded synthetic localnet controller/coordinator tests pass; native custody, runtime atomicity/coverage, session provenance, durable chain-derived recovery, per-prefix protection and key-retention qualification need independent evidence. | Opened R3-G7b-001–006. |
| [wave4-95](wave4-95-review-g8-f9-f10-f11.md) | pass-with-limitations | `7b4a0a3c` | 3,958 / 3,824 / 134 / 0 | G8 model verdict fail. Wallet/device and shared authorization qualification, executable settlement (then absent; A14c later lands), measurement outcome/coverage and external review remain open. | Opened R3-G8-001–005; independently confirmed F13-ASTRA-004/005/006. |
| [wave4-96](wave4-96-review-g9-ui-static.md) | pass-with-limitations | `855d5ae8` | 3,958 / 3,824 / 134 / 0 | G9 model verdict fail. Static synthetic UI review complete; real assistive technology, approved content, risk comprehension and actual receipt evidence absent. | Opened R3-G9-001–007; independently confirmed F13-ASTRA-009/010. |
| [wave4-97](wave4-97-review-g10-f14.md) | pass-with-limitations | `1cdc2a30` | 3,958 / 3,824 / 134 / 0 | G10 model verdict fail. Direct/adjacent publication and privacy scope, approved counsel matrix, revocation and native delivery qualification incomplete. | Opened R3-G10-001–006; independently confirmed F13-ASTRA-011. |
| [wave4-98](wave4-98-review-g11-f15-f16-f17.md) | pass-with-limitations | `e0a9aeed` | 3,958 / 3,824 / 134 / 0 | G11-frontier model verdict fail. Conservative F16 fences and retained F17 ordering reviewed; recovery, authority, inventory, evidence and legacy protected contracts unqualified. F15 pause/payment/native calibration absent. | Opened R3-G11-001–009; AUD-114/126 open; existing AUD dispositions retained. |
| [wave4-99](wave4-99-fix-r3-recon-findings.md) | pass | `e3099c9d` | 3,958 / 3,824 / 134 / 0 | S99 remedies all six Astra A27 recon findings locally (scope, boundary, capture and drift admission, credential handling, fixture provenance). Sol cannot independently approve its own changes. | R3-RECON-001–006 fixed, pending independent review; all still unresolved. |
| [wave4-100](wave4-100-review-closure-r3-fixes.md) | pass-with-limitations | `46c2e8e6` | 3,979 / 3,845 / 134 / 0 | Independent review of A28–A30; ten bounded defects closed, one R2 keyboard-return issue reopened. Wider qualification and S99 independent review outstanding. | Closed R3-G2-001/003, R3-G3-005, R3-G8-005, R3-G9-001/003–007; reopened R3-G9-002. Reconfirmed F13-ASTRA-002/008. |
| [wave4-101](wave4-101-devnet-corpus-capture-run.md) | pass-with-limitations | `605745d2` | 3,979 / 3,845 / 134 / 0 | 423 accepted public devnet observations validated offline (DBC 3, DAMM v2 315, LaunchLab 0, CPMM 105); four histories incomplete. No S101 records admitted to Git: permission, public-reference review and qualified same-execution evidence required. | F2/F6/F15 and R3-G11-009 remain open. |
| [wave4-102](wave4-102-recon-compliance-hook-wiring.md) | pass-with-limitations | `3a1f8298` | 4,017 / 3,882 / 135 / 0 | Direct recon publication and privacy hooks, coverage gate and denial regressions. Q05 counsel/owner scope and independent G10 review still required; no legal schedule invented. | R3-G10-001/002/003/006 follow-up implemented in part; no finding closure recorded. |
| [wave4-103](wave4-103-audit-partials-batch-1.md) | pass-with-limitations | `7f0a2bea` | 4,058 / 3,923 / 135 / 0 | Local reporting/denomination and chronology hardening. Historical provenance, protected quote output and reviewed per-denomination wallet/chart contracts remain missing. | AUD-021/033/053/054/064 all partial; none closed. |
| [wave4-104](wave4-104-audit-partials-batch-2.md) | pass-with-limitations | `920e369d` | 4,072 / 3,936 / 136 / 0 | Transaction-position, account provenance, reconnect scheduling and sanitized public transport. Protected watcher/keeper/socket/transport paths await scope and review. | AUD-069 locally fixed; AUD-016 frontier (F17); AUD-068/071/113 partial. |
| [wave4-105](wave4-105-typed-read-model-client.md) | pass | `9a1c028b` | 4,029 / 3,894 / 135 / 0 | Generated typed read-model client, all operation contracts and drift checks without changing denied effects. | — |
| [wave4-106](wave4-106-contract-dev-server.md) | pass-with-limitations | `5fe0d437` | 4,043 / 3,908 / 135 / 0 | Loopback contract dev server, six synthetic scenarios in memory. Six standalone scenario fixtures and generated-byte drift checks blocked by path scope. | — |
| [wave4-107](wave4-107-read-api-performance-budgets.md) | pass | `856c71d1` | 4,077 / 3,941 / 136 / 0 | Offline read-API benchmark, advisory/opt-in enforcing budgets, profiled read-store improvements and regressions; not a production SLA. | — |
| [wave4-108](wave4-108-ingest-soak-replay-determinism.md) | pass | `315ab312` | 4,085 / 3,949 / 136 / 0 | Seeded ingest/restart/replay/rebuild soak, bounded journal scan and measured resource report. | AUD-016/F17 KEEP unchanged. |
| wave4-109 | unknown / unrecorded | unknown | unknown | Decoder fuzzing: no reachable commit, handoff or skip record. Need runner disposition or authorized rerun; do not infer success or failure. | Unknown. |
| wave4-110 | unknown / unrecorded | unknown | unknown | Pump.fun Block-0 drift: no reachable commit, handoff or skip record. S111 documents ignored outputs from an earlier attempt only; need runner disposition or authorized rerun. | Unknown. |
| [wave4-111](wave4-111-helius5-read-paths.md) | pass-with-limitations | `338821b0` | 4,093 / 3,957 / 136 / 0 | Helius RPC/DAS read adapter and strict refusal boundary. Exact BR-2026-12-04-018 comparison unavailable; supply authorized report/excerpt. | AUD-113 partial. |
| [wave4-112](wave4-112-sql-migration-runner-lint.md) | pass-with-limitations | `09d79c17` | 4,093 / 3,957 / 136 / 0 | Lint and package migration inventory; root SQL baseline (22 migrations), runner, test and config blocked by scope. Variant-dependent absence retained; approved Q08 driver/isolation/recovery required. | — |
| [wave4-113](wave4-113-retention-purge-jobs.md) | pass-with-limitations | `87f62049` | 4,111 / 3,974 / 137 / 0 | Synthetic retention, cascade and audit contracts; config/retention.json blocked by scope. Real adapters, complete copies, holds/deletion and restored tombstones await Q05/Q08/Q09. | — |
| [wave4-114](wave4-114-backup-restore-tooling.md) | pass-with-limitations | `ccbbb514` | 4,130 / 3,992 / 138 / 0 | Offline synthetic checkpoint backup/verify/restore; actual store/format inventory, authenticated checkpoint coverage, media/recovery and disposal/retention await Q05/Q08/Q09. | — |
| [wave4-115](wave4-115-observability-slos-alerts.md) | pass-with-limitations | `7cff03fc` | 4,155 / 4,017 / 138 / 0 | Metrics, synthetic compiler, status exporter and probe; SLO/rule and four dashboard artifacts blocked by scope. Q09 source/threshold and deployment qualification pending. | — |
| [wave4-116](wave4-116-server-security-hardening.md) | pass | `83d61810` | 4,181 / 4,043 / 138 / 0 | HTTP defensive hardening and offline regressions; no production security qualification claimed. | — |
| [wave4-117](wave4-117-outbound-webhooks.md) | pass-with-limitations | `3766d76d` | 4,220 / 4,081 / 139 / 0 | Synthetic read-event webhook subscriptions, signed retry worker and egress/SSRF defenses. Real recipient consent, provenance, secure delivery and durable retry require Q05/Q08 and independent review. | — |
| [wave4-118](wave4-118-watchlists-price-alerts.md) | pass-with-limitations | `1ec88af3` | 4,257 / 4,117 / 140 / 0 | Synthetic private watchlists/alerts and notification/webhook composition. Q05/Q08/Q09 privacy, durable delivery, source provenance/completeness and actual email/push transport remain open. | — |
| [wave4-119](wave4-119-portfolio-read-view.md) | pass-with-limitations | `da7b4c39` | 4,278 / 4,137 / 141 / 0 | Synthetic holdings and indicative valuation/history, privacy export/read contract. Q05/Q08/Q09/Q14 policy, durable observation and source qualification absent. | AUD-021/033/053/054/064 remain partial. |
| [wave4-120](wave4-120-paper-leaderboards-rankings.md) | pass-with-limitations | `c9bfa95e` | 4,307 / 4,164 / 143 / 0 | Synthetic paper/creator ranking mechanics, anti-gaming review hints. Public competition unassigned; complete cohort/source and moderation authority require Q04/Q05/Q06/Q08/Q09. | — |
| [wave4-121](wave4-121-community-abuse-hardening.md) | pass-with-limitations | `e5a059c7` | 4,336 / 4,192 / 144 / 0 | Synthetic community abuse review and throttling, holds/appeals and restricted metrics. Q02/Q04–Q08 identity, conduct, appeal, editorial and storage authority; external workflow/public HTTP presentation unavailable. | — |
| [wave4-122](wave4-122-onboarding-help-content.md) | pass-with-limitations | `4aea5121` | 4,360 / 4,214 / 146 / 0 | Synthetic onboarding/help draft backend and review/search. Six content/help/en articles blocked by scope; public release, content/accessibility sign-off, Q05/Q08 still open. | — |
| [wave4-123](wave4-123-server-i18n-en-sv.md) | pass-with-limitations | `a79aaea5` | 4,387 / 4,240 / 147 / 0 | English and machine-draft Swedish server catalogues, notification/alert copy. Protected Telegram execution replies await explicit scope, locale binding and F16 review. | — |
| [wave4-124](wave4-124-operator-cli-doctor-status.md) | pass | `11ac2b88` | 4,407 / 4,260 / 147 / 0 | Offline operator doctor/status commands; local inventory, not gate approval. | — |
| [wave4-125](wave4-125-api-docs-changelog.md) | pass | `9d00f775` | 4,407 / 4,260 / 147 / 0 | Generated API reference and compatibility changelog plus offline drift gates; financial availability unchanged. | — |
| [wave4-126](wave4-126-todo-tests-and-flakes.md) | pass-with-limitations | `8be8928c` | 4,407 / 4,260 / 147 / 0 | Owned TODO inventory and repeat detector; known timing flake fixed. Protected reward-unit migration remains unqualified; stable sample does not prove flake absence. | AUD-112 original fixed status unchanged; F16 residual and R3-G11-008 open. |
| [wave4-127](wave4-127-gate-mutation-tests.md) | pass | `7b2a4c0f` | 4,413 / 4,266 / 147 / 0 | Repository gate negative controls (validator preflight advisory); offline synthetic process evidence, not qualification. | — |
| [wave4-128](wave4-128-supply-chain-sbom.md) | pass | `03c13f53` | 4,413 / 4,266 / 147 / 0 | Complete lockfile SBOM/attribution and license/integrity gates; no dependency qualification or release approval. | — |
| [wave4-129](wave4-129-ci-workflow-artifacts.md) | pass | `1be16489` | 4,413 / 4,266 / 147 / 0 | Parallel CI jobs, artifact reports and explicit dispatch-only lanes; live hosting execution and qualification not attested. | — |
| [wave4-130](wave4-130-docs-refresh-adrs.md) | pass | `ca5bbe6f` | 4,413 / 4,266 / 147 / 0 | Process ADRs, architecture, project state and runner/review boundaries refreshed. | — |
| [wave4-131](wave4-131-wave4-consolidation.md) | local pass-with-limitations; trailer pending | pending runner commit | 4,413 / 4,266 / 147 / 0 | This consolidation packet, review checklist, draft PR text and narrow handoff-index support; full local check exit 0. S109/S110 remain unrecorded. The runner writes the final trailer and hash. | No finding closure asserted by consolidation. |

## Audit and finding roll-up, not a release verdict

At the round-2 base the original AUD register contained 187 findings:
134 fixed, 9 partial, 4 frontier, 24 open and 16 document-only.
At S130 it contains **187: 164 fixed, 17 partial, 4 frontier and 2
open** (23 unresolved). Of the 30 additional local fixed dispositions,
only AUD-069 is attributable to S104; the other 29 come from A06c/A07c.
Those fixed dispositions do not establish independent funded-use
qualification. The unresolved original IDs are:

- partial (17): AUD-006, 021, 033, 041, 042, 044, 047, 049, 050,
  053, 054, 064, 068, 071, 105, 113, 183.
- frontier (4): AUD-016, 029, 043, 184.
- open (2): AUD-114 and AUD-126.

The separate R3/F13 register contains **73 findings: 23 bounded
model-reviewed closures, 1 reopened, 49 other unresolved**. Of the 23
closures, 13 are earlier F13 findings (two recon, eleven Astra) and ten
are R3 findings closed in S100. Of the 49 other unresolved findings,
43 remain open and six are S99 local remediations awaiting a reviewer
independent of Sol. The count of unresolved R3/F13 findings including
the reopened item is 50. All 54 Astra R3 review findings originated
in S89–S98; A27 added the six recon review findings.

| Finding group | Total | Bounded model-closed | Reopened | Other unresolved | Follow-up |
| --- | ---: | ---: | ---: | ---: | --- |
| G2 | 3 | 2 | 0 | 1 | [Review](../audit/R3-REVIEW-G2.md) |
| G3 | 5 | 1 | 0 | 4 | [Review](../audit/R3-REVIEW-G3.md) |
| G4 | 4 | 0 | 0 | 4 | [Review](../audit/R3-REVIEW-G4.md) |
| G5 | 5 | 0 | 0 | 5 | [Review](../audit/R3-REVIEW-G5.md) |
| G7a | 4 | 0 | 0 | 4 | [Review](../audit/R3-REVIEW-G7a.md) |
| G7b | 6 | 0 | 0 | 6 | [Review](../audit/R3-REVIEW-G7b.md) |
| G8 | 5 | 1 | 0 | 4 | [Review](../audit/R3-REVIEW-G8.md) |
| G9 | 7 | 6 | 1 | 0 | [Review](../audit/R3-REVIEW-G9.md) |
| G10 | 6 | 0 | 0 | 6 | [Review](../audit/R3-REVIEW-G10.md) |
| G11-frontier | 9 | 0 | 0 | 9 | [Review](../audit/R3-REVIEW-G11-frontier.md) |
| RECON | 6 | 0 | 0 | 6 (pending independent review) | [A27](astra-A27-review-sol-gates-and-recon-r3.md), [S99](wave4-99-fix-r3-recon-findings.md) |
| F13-RECON | 2 | 2 | 0 | 0 | [S88](wave4-88-f13-recon-fixes.md), [A27](astra-A27-review-sol-gates-and-recon-r3.md) |
| F13-ASTRA | 11 | 11 | 0 | 0 | [F13 findings record](../audit/F13-FINDINGS.json) |
| Total | 73 | 23 | 1 | 49 | [Generated unresolved register](../audit/R3-OPEN.md) |

R3-G9-002 remains reopened in the register even though later A38
adds synthetic typed-client browser coverage; independent review of
the changed implementation and human accessibility review remain
outstanding. Likewise A31–A38 and A14c add evidence but do not by
themselves close the S89–S100 findings. R3-G10-002 and related items
have S102 implementation follow-up without independent closure.
The two high-level ledgers (original AUD, R3/F13) can overlap in
subject matter; do not add their counts as independent hazards.

## Gate state

The [generated GATES register](../frontier/GATES.md) lists all eleven
G1–G11 as **open**. S89–S98 and A27 supply limited cross-model
review findings, not formal gate passage. S100 closes bounded findings
only. G7a/G7b and G11-frontier/recon are review slices of their parent
gates; green local repository checks, synthetic and localnet
evidence, and third-party recorded devnet reads do not qualify the
required native or funded-use evidence. There is no funded devnet
signer, no devnet sending/signing, and no mainnet authorization in
this round. Q01–Q17 and N1–N7 remain unanswered; N8/N9 are limited
recorded owner decisions, not permission to activate money paths.

The next human review is described in [WAVE4-REVIEW-CHECKLIST.md](WAVE4-REVIEW-CHECKLIST.md).
Round-4 work and remaining sign-offs are summarized in the [draft PR
packet](PR-ROUND3.md) and [S131 handoff](wave4-131-wave4-consolidation.md).
