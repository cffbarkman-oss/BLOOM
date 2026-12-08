# Wave 4 human review checklist and round-4 queue

Date: 2026-12-07. Evidence baseline: round-2 head `d7704ce` through
S130 at `ca5bbe6f` on the runner-selected continuation branch
`frontier/round3b-2026-12`. S131 adds consolidation and its narrow handoff-index support; review the
actual final draft revision and repeat the applicable checks after any
subsequent changes. This document is a review queue, not a gate verdict.

Start with the [wave 4 history](WAVE4-STATUS.md), [handoff index](INDEX.md),
[frontier status](../frontier/STATUS.md), [frontier gate register](../frontier/GATES.md),
[original audit backlog](../audit/OPEN.md), [round-3/F13 finding backlog](../audit/R3-OPEN.md),
[assumptions](../frontier/ASSUMPTIONS.md) and [state of the project](../state-of-the-project.md).
The two audit backlogs are distinct: at this baseline the original audit
has 23 unresolved rows; the R3/F13 register has 73 findings in total,
23 model-reviewed closures, one reopened and 49 other unresolved
(including pending independent review). Do not add the two backlogs
together as unique defects; related rows can describe the same boundary.

For each checkbox record the reviewer, independence from the author,
reviewed revision, accepted evidence, verdict, residual IDs and owner
of follow-up. No box is checked merely by a green test, candidate
implementation or earlier model review. Verify evidence is labelled
synthetic, localnet, recorded third-party observation or independent
qualification as appropriate. Missing facts stay unknown. Never use
mainnet, real funds, committed credentials or signed/sent devnet
transactions for this review; no funded devnet signer is available.

## 1. Release authority and effects boundary — highest priority

- [ ] T3 and Charlie: confirm the actual stack, base and head, the
  S83 register rollover and S87 STOP/skip provenance. Inspect every
  prompt commit against its parent, not just the net diff.
  S109/S110 have no reachable prompt commit, corresponding handoff or
  verified skip reason in this baseline; recover the runner records
  before declaring them complete. Preserve the explicit historical
  Astra skip inferences and STOP dispositions without guessing at
  their causes.
- [ ] Review the [granular scope and protected manifest](../audit/protected-regions.json),
  [scope record](../audit/commit-scope.json), [protected change approvals](../audit/protected-changes.md)
  and [frontier boundary](../frontier-boundary.md). Independently
  review S85 and S99 against A27's six outstanding R3-RECON findings:
  parent-established authority, transitive local exports and recorded
  read provenance. Confirm exceptions name the exact allowed files,
  scope, reviewers and approved region digests as applicable. Do not
  accept a candidate's asserted authority in place of independent approval.
- [ ] Inspect the [recon decision fence](../frontier/recon-fences.md)
  and Astra gate implementation, including legacy and composed entry
  points, profile/cluster selection and unavailable provider/store
  ports. Non-test paths must refuse with the applicable typed pending
  error; never promote a test grant into real permission. Examine
  F16/F17 retained behavior, not just newly written stubs.
- [ ] Owner: Q01–Q17 and N1–N7 are still unanswered. N8 permits an
  independently authored **test-only** checker without a production
  import; N9 approves high-severity unsellable **unattributed** when
  token-program attribution is unavailable (AUD-044). Neither approval
  closes any release gate. Review all assumptions for strict test-only
  scope, no implied candidate, custody, fee, region or policy selection.
- [ ] Independently recheck all six R3-RECON author fixes in
  [S99](wave4-99-fix-r3-recon-findings.md) against
  [A27](astra-A27-review-sol-gates-and-recon-r3.md), and obtain the
  outstanding author-split review of subsequent Sol work (A39).
  Do not mark findings closed without a recorded review disposition.

## 2. Financial integrity, custody, signing and lifecycle — critical effects

The independent S89–S98 reviews and S100 closure review are important
bounded evidence, not approval of the implementation or its deployment.
Use the registered review reports for all outstanding rows, including
those with later author fixes.

| Review | Evidence | Independent acceptance obligation |
| --- | --- | --- |
| [ ] G2 / F1 | [S89](wave4-89-review-g2-f1.md), [A28](astra-A28-fix-r3-findings-f1-f5.md), [R3 review](../audit/R3-REVIEW-G2.md) | Independently established invariants, both test-policy domains and full boundary/floor optimality evidence; no production policy choice from the tested candidates. R3-G2-002 remains open; Q01 remains unresolved. |
| [ ] G3 / F3 | [S90](wave4-90-review-g3-f3.md), [A03c](astra-A03c-f3-consent-store-rerecord.md), [A28](astra-A28-fix-r3-findings-f1-f5.md), [A36](astra-A36-store-multiprocess-crash-harness.md), [R3 review](../audit/R3-REVIEW-G3.md) | Review exact binding of consents to displayed terms, refusal matrix, independent witness and durable reservation/recovery contract, including concurrency and replay. Synthetic multi-process evidence does not qualify the Q08 database or the unapproved Q03 fee sheet. |
| [ ] G4 / F4 | [S91](wave4-91-review-g4-f4-e2e.md), [A22c](astra-A22c-e2e-engine-reintegration.md), [R3 review](../audit/R3-REVIEW-G4.md) | Independent full-state, lifecycle and prefix coverage, conservative unknown-effect handling, attributable evidence and continuous balance witnesses with qualified process-loss recovery. Synthetic composed behavior is not native qualification. |
| [ ] G5 / F5 | [S92](wave4-92-review-g5-f5.md), [A24](astra-A24-f13-fixes-ledger.md), [A28](astra-A28-fix-r3-findings-f1-f5.md), [A36](astra-A36-store-multiprocess-crash-harness.md), [R3 review](../audit/R3-REVIEW-G5.md) | Independent accounting invariants and role, period, backing, provenance, snapshot/tail and scoped-read review, with selected-store recovery and separately qualified delivery. Preserve unavailable settlement and fee-policy authority. |
| [ ] G7a / F2/F6 | [S93](wave4-93-review-g7a-f2-f6.md), [A29](astra-A29-fix-r3-findings-f2-f11.md), [A31](astra-A31-f6-launchlab-observed-roles.md), [A32](astra-A32-f6-meteora-evidence-pack.md), [A33](astra-A33-recorded-corpus-lane.md), [R3 review](../audit/R3-REVIEW-G7a.md) | Pinned, permitted and deployment-specific provider binding, action-specific ABI/account and role evidence, state/outcome attribution and final-fill boundary coverage. No inferred account role or synthetic parity can qualify a native deployment. N3/N5 and Q01 remain unresolved; the missing BR-2026-12-01-016 cannot be treated as reviewed. |
| [ ] G7b / F7/F8 | [S94](wave4-94-review-g7b-f7-f8-localnet.md), [A34](astra-A34-f7-f8-localnet-integration.md), [A35](astra-A35-f7-reproducible-build-authority.md), [controller audit packet](../frontier/F7-AUDIT-PACKET.md), [R3 review](../audit/R3-REVIEW-G7b.md) | Independently reproduce the localnet-only build, deployed binary and authority evidence; establish failure atomicity, prefix protection, deployment provenance for the entire session, durable recovery/deduplication and independent custody restrictions. Review ephemeral validator key handling versus signer closure without committing key material. External reviewer must assess the eventual exact deployment and transitive authority graph. Q01/N2/N4 remain unresolved. |
| [ ] G8 / F9/F10/F11 | [S95](wave4-95-review-g8-f9-f10-f11.md), [A14c](astra-A14c-f10-localnet-segregated-settlement.md), [A25](astra-A25-f13-fixes-f11-measurement.md), [A37](astra-A37-f9-wallet-localnet-e2e.md), [R3 review](../audit/R3-REVIEW-G8.md) | Exact display/authorization and recovery binding, external wallet and custody review, durable shared authority, attributable independent funding/destination review and measured conduct outcomes with qualified coverage. Localnet and offline agreement are not funded-use or MEV efficacy evidence. Q02/Q03/Q04/Q06/Q08 remain unresolved. |
| [ ] G11 / F15/F16/F17 | [S98](wave4-98-review-g11-f15-f16-f17.md), [A06c](astra-A06c-f16a-per-id-rework.md), [A07c](astra-A07c-f16b-per-id-rework.md), [A30](astra-A30-fix-r3-findings-ui-f14-f16.md), [R3 review](../audit/R3-REVIEW-G11-frontier.md), [F17 review](../audit/F17-REVIEW.md) | Review order recovery, freshness, chronology, unknown denominations, explicit mode admission, sellability verdict continuity under N9, retention, migration evidence and F15 calibration provenance. Leave unresolved protected keeper and rewards boundaries open; local reporting fixes do not settle remaining effects. |

S100's [closure review](wave4-100-review-closure-r3-fixes.md)
records only specific independently confirmed findings as closed and
R3-G9-002 as reopened. In particular A31–A38 are later author work and
need new independent review evidence.

## 3. Compliance, privacy, publication and identity — high priority

G10 has three recorded high-severity residuals, R3-G10-002 through
R3-G10-004. Review S102 and A30 changes against the actual call sites
and the independent [S97 assessment](wave4-97-review-g10-f14.md);
implementation of hooks is not independent G10 closure.

- [ ] Review [compliance hook inventory](../compliance-hook-sites.md),
  the [F14 counsel packet](../frontier/F14-COUNSEL-PACKET.md), and
  [R3-G10 report](../audit/R3-REVIEW-G10.md): verify complete scoped
  policy evidence, live authority/revocation/generation binding, public
  publication and private read/export/erase admission, including
  legacy hosts and migration output. Require qualified current scope
  and verified negative traces; unknown authority denies.
- [ ] Independently inspect [S113](wave4-113-retention-purge-jobs.md)
  and [S114](wave4-114-backup-restore-tooling.md), plus the
  [privacy inventory](../privacy-data-map.md) and [restore runbooks](../runbooks/).
  Check every actual instance, processor, backup and scratch copy,
  hold/withdrawal continuity across replay and restore, authenticity
  and retention fences. Q05/Q08/Q09 and actual store coverage remain
  open; a synthetic purge result is not legal erasure.
- [ ] Review [S116 HTTP controls](wave4-116-server-security-hardening.md),
  [S117 outbound deliveries](wave4-117-outbound-webhooks.md) and
  [S118 watchlists](wave4-118-watchlists-price-alerts.md) for bounded
  request handling, approved recipient/destination/source access,
  confidentiality, revocation and durable retry/dedupe policy. The
  synthetic delivery transport is not real external disclosure or
  permission for production egress.
- [ ] Review [S119 portfolio](wave4-119-portfolio-read-view.md),
  [S120 rankings](wave4-120-paper-leaderboards-rankings.md),
  [S121 community](wave4-121-community-abuse-hardening.md),
  [S122 help](wave4-122-onboarding-help-content.md) and
  [S123 i18n](wave4-123-server-i18n-en-sv.md) for bound principal,
  purpose-limited projection, scoped moderation and appeal, source
  completeness, locale/reviewer authorization, privacy export and
  independent retention/recovery. No public competition, person-level
  linkage, automatic adjudication or real wallet tracking is approved.
  Q02/Q04/Q05/Q06/Q07/Q08/Q09/Q14 remain applicable.
- [ ] Obtain Charlie/counsel's signed, versioned policy and independent
  qualification of applicable storage and effects. Pending appeal,
  unavailable external delivery and protected Telegram reply-flow
  work remain distinct from passing synthetic local tests.

## 4. API, source and operational integrity

| Review | Evidence | Human checks |
| --- | --- | --- |
| [ ] Audit residuals | [S88](wave4-88-f13-recon-fixes.md), [S103](wave4-103-audit-partials-batch-1.md), [S104](wave4-104-audit-partials-batch-2.md), [OPEN](../audit/OPEN.md) | Verify each recorded bounded fix; retain unknown amounts and ambiguous chronology instead of fabricating values. Independently review protected quote/chart/wallet/keeper/watcher/subscriber and transport residuals, including F17. |
| [ ] Read contracts | [S105](wave4-105-typed-read-model-client.md), [S106](wave4-106-contract-dev-server.md), [S125](wave4-125-api-docs-changelog.md), [API reference](../api-reference.md) | Current generated OpenAPI/client compatibility, response/schema and route scope, fixture identity, auth/grants and error semantics. The six in-memory scenarios do not establish standalone artifact drift coverage. No generated client may acquire unauthorized effects. |
| [ ] Performance and ingest | [S107](wave4-107-read-api-performance-budgets.md), [S108](wave4-108-ingest-soak-replay-determinism.md), [S111](wave4-111-helius5-read-paths.md), [S115](wave4-115-observability-slos-alerts.md) | Review deterministic synthetic measurement, bounded replay/restart, partial coverage and freshness semantics, fail-closed provider/cluster scope, bounded telemetry, and alert/report behavior. No production latency, throughput, freshness or provider qualification; S111 private brief comparison is unavailable. |
| [ ] Corpus | [S101](wave4-101-devnet-corpus-capture-run.md), [recorded corpus](../recorded-corpus.md), [A33](astra-A33-recorded-corpus-lane.md) | Keep historical observations and synthetic traces separate. Review retention permission, source integrity, missing prestate and intent/outcome binding of the held captures. The 423 third-party observations are outside Git; none is admitted as F2/F6/F15 qualification evidence. Do not loosen capture or secret screening for admission. |
| [ ] Persistence | [S112](wave4-112-sql-migration-runner-lint.md), [S113](wave4-113-retention-purge-jobs.md), [S114](wave4-114-backup-restore-tooling.md), [A36](astra-A36-store-multiprocess-crash-harness.md) | DDL/reference schema vs actual adapter, exact quantity/absence encoding, atomicity claims, revisions and crash/restore/retention fences. Root migration runner and baseline migrations remain scope-blocked; Q08 selection and independently exercised real adapter are necessary for operational claims. |
| [ ] UI and operator use | [S96](wave4-96-review-g9-ui-static.md), [A38](astra-A38-ui-api-client-a11y-tooling.md), [S124](wave4-124-operator-cli-doctor-status.md), [R3-G9](../audit/R3-REVIEW-G9.md) | Independent static review of post-S100 UI/client revision; human assistive-technology and risk-comprehension tests for all R1/R2 screens, pending/error/partial states, focus/status continuity (R3-G9-002), exact disclosures and no real effects. Archived requester history remains outside S106 contract host coverage. CLI status reports evidence rather than approval. |

## 5. Repository verification and sign-off

- [ ] Confirm [S84 Node compatibility](wave4-84-node-portability-ci-matrix.md),
  [S126 TODO/flake inventory](wave4-126-todo-tests-and-flakes.md),
  [S127 gate controls](wave4-127-gate-mutation-tests.md),
  [S128 supply-chain inventory](wave4-128-supply-chain-sbom.md) and
  [S129 CI](wave4-129-ci-workflow-artifacts.md). Check per-file
  TODO ownership and explicit decision IDs, deterministic isolated
  repeat results and negative control coverage. Before/after source
  counts and runtime registrations are different quantities.
  No gate, TODO or test may disappear to create a green result.
- [ ] Verify the current lockfile/SBOM, dependency approvals, package
  graph, forbidden-source policy, pinned tools and gate output.
  Lockfile integrity and a generated SBOM do not replace independent
  audit or licence review. A passing validator preflight is advisory.
  Confirm the [CI policy](../ci.md): all eight Node 22 and 24 build,
  unit, system and gate contexts on the same revision, with named
  gate-report artifacts, and no automatic live/effectful jobs.
- [ ] Run the offline chain against the accepted revision:

  ```sh
  npm ci && npm run build && npm run typecheck && npm test && npm run test:system && node scripts/e2e.mjs && npm run check
  ```

  T3 refreshes the comparison base before this run and performs the
  post-commit verification. S130's measured record is 4413 workspace
  registrations (4266 pass, 147 TODO, zero fail), 90/90 system tests
  included in the workspace count, 19/19 offline E2E steps and 80/80
  aggregate checks. Inspect the S131 handoff for its separate measured
  result; hosted-run evidence must come from the accepted revision.
  Refer to [verification](../verification.md) and
  [local opt-ins](../verification-local.md) for conditional reviews;
  opt-in evidence must be separately labelled and assessed.
- [ ] Review all unresolved AUD rows and the R3/F13 register, with no
  silent transition to closed. Check S130 architecture/ADR and runner
  guidance against the actual code and generated scope/verification
  inventories.

The [canonical gate register](../frontier/GATES.md) has **all eleven
gates open**. Required independent/human signers (none implied by
this checklist):

| Gate | Required signers | Current review focus |
| --- | --- | --- |
| G1 | T3 and Charlie | Accepted integration CI, F17 disposition |
| G2 | Independent F1 reviewer | Invariants and independent oracle |
| G3 | Independent F3 reviewer | Fee and consent review |
| G4 | Independent F4 reviewer | Reconciliation and lifecycle guards |
| G5 | Independent accounting reviewer | Claims, backing and accounting review |
| G6 | Independent F13 reviewer and Charlie for assumptions | API, ingest, projection and security boundary |
| G7 | Frontier reviewer and external F7 reviewer | Native binding, create/trade/graduate and protected principal |
| G8 | Frontier and external reviewers and Charlie | Funded-use security evidence and F16 closure |
| G9 | Independent frontier UI reviewer | Accessibility, disclosures and risk comprehension |
| G10 | Charlie and counsel | Release eligibility and compliance |
| G11 | Charlie | Final reviewed dispositions and release record |

## 6. Recommended round-4 queue, ordered by dependency and risk

These are recommendations, not grants of scope, release decisions or
creation of new findings. All existing IDs remain with their recorded
owners until an authorized assignment changes them.

| Priority | Work / owner to route | Evidence needed to remove the limitation |
| --- | --- | --- |
| P0 | Owner/T3: resolve Q01–Q17 and N1–N7 without implied defaults; obtain independent human, external and counsel reviewer assignments. | Written, scoped owner decisions, actual named independent reviewers and gate-specific signed evidence; preserve N8/N9's narrow approvals and deny-by-default. |
| P0 | Independent review of S99/A27 R3-RECON-001–006, subsequent Sol code (A39), A31–A38 and all outstanding R3-G10 high-severity findings. | Accepted revision-specific closure review of each changed site and residual, not author testimony. |
| P0 | Author-split G2–G5 review and qualification; A36 process-loss review and Q08 durable database selection. | Complete independently derived witness/state coverage, approved store contract and independently observed multi-writer/recovery tests. Missing monetary facts stay unknown; no production arithmetic from a test policy. |
| P0 | G7/G8 native-binding, controller authority, migration, settlement and wallet security review. | A31 sample/role deficit and A32 ABI review evidence, BR-2026-12-01-016 if authorized and supplied, independent A34/A35/A37 reproduction on permitted synthetic/localnet lanes, external exact-deployment/security review and owner decisions. Bark-controlled native transaction qualification evidence is unavailable in this round; any future work requires separate authorization and must respect the applicable safety boundary. |
| P1 | Q05/Q08/Q09 privacy/backups/restore and G10 full-effect review, including R3-G10-001–006. | Qualified actual adapters, scoped policy, current consent/revocation and all-copy retention/restore evidence; external messaging remains off absent authority. |
| P1 | F15/F16/F17 and original AUD residuals. Route protected symbol work only with explicit, independently approved scope. | F16 protected quote denomination and wallet/chart contracts (AUD-021/033/053/054/064); keeper chronology (AUD-016/047); watcher, socket and transport attribution/redaction (AUD-068/071/113); remaining delivery/fee/reward/auth/retention and pending recovery findings in OPEN/R3-OPEN. Review the N9 E2E contract and R3-G11-008 reward-unit migration before converting TODOs. |
| P1 | G9 independent A38 review and reopened R3-G9-002; dated listing appeal read contract. | Requester-bound dated detail contract in S106 host/R2 model under authorized scope; human risk-comprehension and assistive-technology review; retain all original archive assertions. |
| P2 | Recover evidence for S109/S110 and address their unfinished decoder/Pump.fun work if no accepted record exists. | Actual runner execution/skip records, authorized deterministic decoder robustness validation and permitted read-only drift evidence with provenance. Unknown disposition is not a failed or successful test. |
| P2 | Finish scope-blocked review artifacts from S106, S112, S113, S115 and S122. | Runner-approved exact paths for six scenario fixture JSONs, root SQL runner/baseline/tests, retention config, six SLO/alert/dashboard artifacts and six help drafts; generate/check them without weakening scope; independent policy and durability review where required. |
| P2 | S101/A33 recorded-data lane and S111 source inventory. | Documented permitted retention/redistribution, independent public-reference/secret review and admitted capture provenance; complete required historical evidence, permitted endpoint observations and authorized BR-2026-12-04-018 comparison. Do not count third-party structural observations as an execution or calibration qualification cohort. |
| P2 | Product/operations approval, S107/S108/S115 load and source qualification, S117–S123 production policy, R2 read completeness. | Representative approved observations, completeness/freshness criteria, actual qualified store, role and disclosure approval, independent operational and privacy evidence. No hosted SLO, actual email/push, live telemetry or public feature claim from fixtures. |
| P3 | Continue S126 TODO reviews, S127 gate controls, S128 SBOM and S129 CI artifact review as the stack evolves. | Reproduce affected evidence on the accepted revision, resolve tests only when their prerequisites truly clear, keep all required contexts and generated inventories green on both Node versions. |

T3 can paste the separate [draft PR description](PR-ROUND3.md); neither
this queue nor a green check authorizes a merge. Retain all unresolved
findings, unavailable evidence and release fences until the applicable
authorized signers have explicitly accepted them.
