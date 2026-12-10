# Frontier seams — F13 review packet

**Review baseline:** wave 3, prompt 76, `2727583`. Recon contracts are
not frontier implementations. This is a navigation aid for independent
review, not permission to activate a seam. See the checked
[frontier TODO registry](../frontier-todos.md) (284 occurrences at this
baseline) for every marker, including test and synthetic scenario sites.
The tables below cover the current source seams, grouping repeated
markers for one interface, and distinguish a callable stub, an
interface-only port, a withheld field, and a qualification gap. Markers
in documentation generators and test harnesses do not supply effect ports.

## Boundary and common semantics

- [Shared error and denial contracts](../../packages/frontier/src/index.ts):
  `FrontierPendingError` (compatibility alias `NotImplementedError`),
  `isFrontierPending`, and `frontierDeny`. Pending errors, explicit
  denials, unavailable data and interface declarations are not approval.
  A caller must preserve that distinction.
- [Boundary gate](../frontier-boundary.md): recon may depend on the
  interface package, never on an implementation or app. The import scanner
  is static checking, not a runtime sandbox. Frontier implementations
  consume public recon interfaces; dev-only kit invocations belong in
  isolated tests, not in production paths.
- [Decision register](../frontier/decisions.json): Q01–Q17 are unanswered.
  The [design index](../frontier/README.md) and each design's acceptance
  requirements and OPEN register remain authoritative for qualification.
  No implied approval follows from a fixture, planning config, schema,
  synthetic reservation or stored record.
- [Frontier contract kits](../frontier-contract-kits.md), introduced in
  [prompt 57](../handoff/wave3-57-frontier-contract-kits.md), use existing
  interfaces. A result is pass, fail, frontier-pending or vector-needed.
  The last two are explicitly not passing acceptance. The prompt 57
  handoff records all **153** checks pending against stubs and separately
  tested assertion sensitivity using synthetic controls. It does not
  certify authoritative logic or independently computed financial values.

## F1–F5: primary contracts with development-only kits

| Frontier / owner decisions | Recon interface and present limit | Contract kit and current evidence |
| --- | --- | --- |
| [F1 — curve](../frontier/curve-engine-and-final-fill.md), Q01/Q03 | [CurveEngine](../../packages/curve/src/engine.ts): `solve`, `priceAt`, `quoteBuy`, `quoteSell`, `graduationThreshold`, `recalibrateForDeductions`. The six `StubCurveEngine` methods throw F1 pending; state, quote and exact rational return types are contracts, not qualified values. | `@bark/curve/test-kit`: 32 cases accepting `CurveEngine`; [kit and controls](../../packages/curve/test/contract-kit.synthetic.test.ts), [scaffold tests](../../packages/curve/test/scaffold.test.ts). Full exact independent vectors, provider differences, and additional binding witnesses still required. |
| [F2 — final fill](../frontier/curve-engine-and-final-fill.md), Q01 | [ProviderFillAdapter](../../packages/curve/src/types.ts): `adaptFinalFill(unknown): ProviderFillObservation`; interface only. [Capture](../../scripts/capture-tx.mjs) leaves historical account-data evidence null; [recorded transaction check](../../scripts/recorded-tx-check.mjs) qualifies shape, not provider parity. | No F2 kit from prompt 57; [recorded transaction tests](../../packages/curve/test/recorded-tx.test.ts), [capture tests](../../scripts/capture-tx.synthetic.test.mjs), [fixture qualification limits](../recorded-fixtures.md). Real provider integer and executed-balance qualification remains pending. |
| [F3 — fee waterfall and consent](../frontier/fees-and-consent.md), Q03 | [Quote stubs](../../packages/quote/src/stubs.ts): `computeWaterfall(QuoteRequest, FeeSheetObservation): FeeWaterfall` and `consumeConsent(ConsentContext): Consent` throw; `isConsentValid(ConsentContext): boolean` returns false. No authoritative math or consumption. | `@bark/quote/test-kit`: 53 cases accepting these three functions. [Kit controls](../../packages/quote/test/contract-kit.synthetic.test.ts), [stub tests](../../packages/quote/test/stubs.test.ts), [property harness](../../packages/quote/src/harness.ts). Missing canonical envelope, durable fence/authority, complete policy and evidence ports remain vector-needed for future implementations. |
| [F4 — reconciliation and lifecycle](../frontier/reconciliation.md), Q01 | [reconcile](../../packages/lifecycle/src/reconciliation.ts): `ReconciliationInput → ReconciliationRecord`, throws. [GUARDS](../../packages/lifecycle/src/guards.ts): `Readonly<Record<GuardName, LifecycleGuard>>`; all twelve deny: validateDraft, beginFunding, observePublication, observeCurveTrading, observeGraduationPending, beginMigration, observeGraduation, observeDirectPool, recordIncomplete, requireReconciliation, recordCreatorDeparture, recordFailure. Candidate table membership is not permission. | `@bark/lifecycle/test-kit`: 52 cases accepting `reconcile` and `guards`; [kit controls](../../packages/lifecycle/test/contract-kit.synthetic.test.ts), [table tests](../../packages/lifecycle/test/table.test.ts), [property harness](../../packages/lifecycle/src/harness.ts). Scalar comparison is not whole-effect reconciliation. Qualification and positive guard conjunctions need richer witnesses. |
| [F5 — authoritative claims ledger](../frontier/claims-ledger.md), Q03 | [Ledger stubs](../../packages/ledger/src/stubs.ts): `accrue(AccrualPeriod, JournalEntry[])`, `settle(ClaimRequest, Entitlement[])`, `splitCreatorShare(AssetAmount, SplitDirection[])`, `holderWeights(AccrualPeriod, HolderObservation[])` each throw; `canClaim(ClaimRequest, ClaimStatus)` returns false. Status facts are not claim eligibility. | `@bark/ledger/test-kit`: 16 cases accepting accrue, settle and optional splitCreatorShare/holderWeights; [kit controls](../../packages/ledger/test/contract-kit.synthetic.test.ts), [stub tests](../../packages/ledger/test/stubs.test.ts), [property harness](../../packages/ledger/src/harness.ts). Actual funding provenance, durable settlement and authoritative entitlement qualification remain open. |

The [kit source-to-check map](../frontier-contract-kits.md#source-to-check-map)
identifies case IDs, source design sections, checkable observations and
vector-needed cases for F1/F3/F4/F5. Wave-2 property harnesses remain
complementary; the [prompt 35 handoff](../handoff/wave2-35-frontier-test-harnesses.md)
records their narrower synthetic evidence. Reviewers must not promote
either kit's currently pending runs to full acceptance.

## Additional frontier contracts (F6–F13, F17)

| Frontier | Recon seam and current contract | Outstanding qualification |
| --- | --- | --- |
| [F6 — on-chain integration](../frontier/meteora-raydium-transactions.md), Q01 | [ProviderAdapter](../../packages/lifecycle/src/provider.ts) offers async draft, plan and observe. `MockProviderAdapter` returns synthetic metadata-only, unsigned, non-broadcastable plan data, with unavailable observations; [provider tests](../../packages/lifecycle/test/provider.test.ts). [CreatorContent.submit](../../packages/community/src/creator-content.ts) returns a pending LaunchRequest, not a plan or effect; no build port. | Qualified provider/authority/effect interfaces and reviewed integration remain frontier work. |
| [F7 — liquidity and locks](../frontier/liquidity-controller-and-lp-locks.md), Q01 | R1 lifecycle and studio projections below withhold control/protection/pause. No authoritative controller contract is established by these projections. | Reviewed liquidity-control and lock evidence. |
| [F8 — migration](../frontier/migration.md), Q01 | R1 lifecycle projection withholds migration/successor/dual parity. [CreatorContent.submit](../../packages/community/src/creator-content.ts) leaves migration pending; `PipelineResult.lifecycleFinality` is null (F4). Synthetic linkage tests do not authorize migration. | Qualified lifecycle and successor evidence, separate authorized effects. |
| [F9 — wallet authority](../frontier/wallet-signing.md), Q02 | [CreatorContent.submit](../../packages/community/src/creator-content.ts) has no signing or dispatch. R1 account/project fields and launchpad/client denials below do not grant funds or wallet control. | Reviewed identity, signer authority, recovery/exit and consent bindings; legacy protected wallet/auth/execution paths are not proof of the new contract. |
| [F10 — on-chain settlement](../frontier/onchain-settlement.md), Q01/Q03 | [Support case replay](../../packages/support/src/case.ts) rejects closure of unresolved financial history despite supplied reconciliation facts; [payment boundary tests](../../packages/support/test/payment-boundaries.synthetic.test.ts). No settlement port supplied there. | Independently proven settlement, fund/authority contract and resolution evidence. |
| [F11 — conduct and MEV](../frontier/anti-snipe-mev.md), Q01/Q04 | [Legacy Pump curve quote](../../packages/pumpfun/src/curve.ts), `quoteBuy`, explicitly excludes unqualified tax logic. [Curve tests](../../packages/pumpfun/test/curve.test.ts) retain the pending case. This is a limitation on the existing legacy helper, not a launch-protection mechanism. | Approved conduct policies, native evidence and independent review; no guarantee of mitigation. |
| [F12 — UI](../frontier/ui.md), Q13/Q08 | Recon wire views and DTOs are inputs to future UI, not a new app. No F12 callable marker in this registry. | Host choice, reviewed presentation/accessibility and signer-channel qualification. |
| [F13 — independent review](../frontier/README.md#f13-independent-security-review) | Review requirement rather than callable stub. This packet, [audit status](../audit/OPEN.md) and named test [evidence map](../audit/regressions.json) are inputs to review, not its verdict. | Independent source/test and specialist reviews per applicable gate. |
| F17 — retained audit change | AUD-016: `571d010` KEEP, read residual `d008e1b`; [protected runner market adapter](../../packages/runner/src/market.ts) remains subject to review. See [OPEN](../audit/OPEN.md) and [protection record](../audit/protected-changes.md). | Frontier review of the retained change; do not infer closure or change the protected adapter. |

## Read, wire and local refusal seams

These selection/response contracts intentionally emit pending or unavailable
facts for the named boundary. They are not requests to derive missing
values from reduced stored records. See [R1](../handoff/wave3-61-r1-read-models.md)
and [R2](../handoff/wave3-62-r2-read-models.md) for current view tests,
and the [route contract verification](../handoff/wave3-55-api-fuzz-contract.md).
The registry supplies exact marker lines and test TODOs.

| Source interface | Frontier(s) and output boundary |
| --- | --- |
| [R1 discovery](../../packages/api/src/views/r1/discovery.ts), `buildDiscovery` | F1: pending price/volume facts. |
| [R1 studio](../../packages/api/src/views/r1/studio.ts), `draftSelection`, `projectDisclosures`, `buildStudio` | F1/F5: withheld qualified supply/allocation; F3: fee/creator-buy disclosure pending; F7: protection pending. |
| [R1 project](../../packages/api/src/views/r1/project.ts), `buildProject` | F1/F2/F3/F5/F7/F8/F9: pending inventory, reserves, final fill, protection, migration, balance and intent; not an executable account view. |
| [R1 lifecycle](../../packages/api/src/views/r1/lifecycle.ts), `lifecycleSelection`, `buildLifecycle` | F2/F4/F7/F8: withheld amounts, final fill, reserve, migration, protection, transfer and reconciliation data. |
| [R1 quote](../../packages/api/src/views/r1/quote.ts), `buildQuote` | F3: immutable executable review unavailable; does not lift reduced quote to authoritative status. |
| [R1 claims](../../packages/api/src/views/r1/claims.ts), `buildClaims`; [receipt selection](../../packages/api/src/views/r1/receipts.ts), `claimFactSelection` | F5: record presence and identity only; amounts, entitlement and settlement pending. |
| [R1 account](../../packages/api/src/views/r1/account.ts), `accountView` | F9: wallet/balance/proof/independent recovery pending; F14: eligibility pending. |
| [R1 community](../../packages/api/src/views/r1/community.ts), `communityView`; [support](../../packages/api/src/views/r1/support.ts), `supportView` | F14: eligibility/intake/delivery not approved; F15: support payment amount pending. |
| [R2 market](../../packages/api/src/views/r2/market.ts), `buildTerminal` | F3/F6: preview non-binding; executable quote and execution pending. |
| [R2 conditional](../../packages/api/src/views/r2/conditional.ts), `buildWatchlist` and `buildEmbed`; [R2 social](../../packages/api/src/views/r2/social.ts), `buildR2Community` | F14: alert delivery, public embed distribution and real identity/content release pending. |
| [R2 paper](../../packages/api/src/views/r2/paper.ts) | F15: reference simulator not verified; calibrated, quote review and simulation actions pending in these DTOs. |
| [R1 peripheral selection](../../packages/server/src/routes/r1/peripheral.ts), `payment` | F15/F4: imported payment label is not permission or reconciled spend. |
| [Launchpad frontier adapter](../../packages/server/src/routes/launchpad/frontier.ts), `frontierPending` and `validateFrontierBody` | F3/F5/F9: typed 501 denial; only inert reference bodies. Actual consent/claims/signing not provided; [tests](../../packages/server/test/launchpad-frontier.test.ts). |
| [BarkApiClient](../../packages/api-client/src/index.ts) | F3/F5/F9: local 501 on registered client frontier operations; not forwarded. [Client tests](../../packages/api-client/test/client.synthetic.test.ts). |
| [PipelineResult](../../packages/projection/src/pipeline.ts) | F4: `lifecycleFinality: null`; [pipeline tests](../../packages/projection/test/pipeline.synthetic.test.ts). |
| [Project CLI](../../packages/cli/src/project-cmd.ts), `rpcProjectionUnavailable`; [replay CLI](../../packages/cli/src/replay-cmd.ts) | F4/Q09: explicit RPC project/replay requests refused without network or checkpoint effect. Current [replay handoff](../handoff/wave3-76-ingest-replay-tooling.md). |
| [Lifecycle documentation generator](../../scripts/lifecycle-doc.mjs) | F4: records denials, not transition authorization. |

## F14 — compliance-sensitive seams (Q05 and related decisions)

[Compliance design](../frontier/compliance.md) covers real-purpose
processing, release, publication, consent, eligibility, appeals, and
retention/holds. Each current source marker below points to an explicit
limit, not to an approved production adapter. The corresponding current
[TODOS and tests](../frontier-todos.md) have individual source locations.

| Interface / source | Present limit; what needs review |
| --- | --- |
| [evaluate](../../packages/compliance/src/evaluate.ts), `(matrix, context, now) → EligibilityDecision` | Private synthetic predicate only; not legal eligibility or permission for an action. |
| [reviewRetention](../../packages/compliance/src/retention.ts), `RetentionRule? → "review-required"` | No approved real retention/erasure rule. |
| [PrivacyRequests / PrivacyStorePort](../../packages/compliance/src/privacy.ts) | Synthetic in-process export/delete reference; no qualified durable queue, real adapters, lawful disposal or restore evidence. |
| [promotionalReuseStatus](../../packages/community/src/social-consent.ts) | Unavailable, even if a consent record exists; no publication/reuse effect port. |
| [AnnouncementScheduler](../../packages/community/src/announcement-scheduler.ts) | Requires synthetic configuration; creator communication/public purpose and retention not qualified. |
| [ModerationWorkspace](../../packages/community/src/moderation-workspace.ts), `effectiveAction` | Synthetic workflow; financial-target and escalation decisions remain policy pending. No market or economic effect. |
| [messagingReleaseStatus](../../packages/messaging/src/backend.ts) | Unavailable; legal retention, hold and erasure unqualified. |
| [Intelligence reader](../../packages/evidence/src/intelligence.ts) | Synthetic projection only; developer attribution/provider use not approved. |
| [Seed reader](../../packages/harness/src/seed-read.ts) | Real-data read model remains unavailable even when explicitly requested. |
| [Replay model input](../../packages/cli/src/replay-models.ts), `requireSynthetic` | Synthetic context required; real-purpose audience, retention and recovery unqualified. |
| [ListingWorkflow](../../packages/market/src/listing-workflow.ts) | Synthetic, single-writer repository only; real roles/admission/publication/retention and store qualification pending. |
| [SourceAudience](../../packages/notify/src/sources.ts), [NotificationEngine / notificationReleaseStatus](../../packages/notify/src/engine.ts) | Synthetic source/audience port, private fixture evaluation; release unavailable. |
| [ExternalChannelAdapter](../../packages/notify/src/delivery.ts) | Email, push and webhook disabled; interface-only external transport. |
| [PaperCompetitionPort / UnavailablePaperCompetitions](../../packages/paper/src/record-reporting.ts) | Public paper competitions/leaderboards unavailable, no owner approval. |
| [managedProjectView](../../packages/projection/src/privacy-view.ts) | Synthetic privacy narrowing; not deletion of source facts or lawful erasure classification. |
| [SearchSourcePorts](../../packages/search/src/sources.ts) | Synthetic identity/discovery/audience bindings only; real policy and retention pending. |
| [confusableSkeleton](../../packages/search/src/tokenizer.ts) | Partial normalization reference only; not a universal identity or abuse classifier. |
| [requestCaseDeletion](../../packages/support/src/export.ts), `(caseId, principal, policy) → never` | Throws pending; no approved destruction or holds workflow. |
| [ProductAnalyticsPipeline](../../packages/telemetry/src/product-analytics.ts) | Synthetic, consent-scoped collection reference; real identity, purpose, retention and salt lifecycle unapproved. |
| [WalletTrackingStore / walletTrackingReleaseStatus](../../packages/wallet-tracking/src/store.ts), [walletActivityNotificationAccess](../../packages/wallet-tracking/src/alerts.ts) | Private synthetic tracking only, no real-data enablement; release unavailable, Q14/Q05/Q08 pending. |

F14 HTTP adapters retain separate synthetic host admission and scope
requirements. They do not establish actual identity, lawful eligibility,
retention or real service qualification. Source locations:

| HTTP adapter | Review boundary |
| --- | --- |
| [R1](../../packages/server/src/routes/r1/http.ts), [R2](../../packages/server/src/routes/r2/http.ts) | No synthetic host configuration, no service; no implicit real source substitution. |
| [Listing](../../packages/server/src/routes/listing/http.ts) | Real listing eligibility/publication, role separation and purpose pending. |
| [Notification](../../packages/server/src/routes/notify/http.ts) | Private synthetic inbox only. |
| [Paper](../../packages/server/src/routes/paper/http.ts) | Synthetic scoped accounts; rules response remains unavailable (F14-18). |
| [Privacy](../../packages/server/src/routes/privacy/http.ts) | Synthetic service only; live identity and rights/holds/restore qualification pending. |
| [Search](../../packages/server/src/routes/search/http.ts) | Real-purpose discoverability/authority pending. |
| [Wallet tracking](../../packages/server/src/routes/wallet-tracking/http.ts) | Real-purpose tracking unqualified; must be enabled synthetic backend. |

Representative denial tests: [compliance eligibility](../../packages/compliance/test/eligibility.synthetic.test.ts),
[privacy](../../packages/compliance/test/privacy.synthetic.test.ts),
[social consent](../../packages/community/test/social-consent.synthetic.test.ts),
[messaging release](../../packages/messaging/test/backend.synthetic.test.ts),
[moderation workspace](../../packages/community/test/moderation-workspace.synthetic.test.ts),
[notification delivery](../../packages/notify/test/delivery.synthetic.test.ts),
[privacy replay](../../packages/search/test/privacy-replay.synthetic.test.ts)
and [wallet tracking release](../../packages/wallet-tracking/test/core.synthetic.test.ts).
Applicable design acceptance tests remain open; no F14 contract kit was
provided by prompt 57.

## F15 — smaller boundary items

[Design register](../frontier/README.md#f15-small-boundary-items).
These are distinct from the financial implementation seams, and no prompt-57
kit exists for them.

| Recon interface | Present limit and evidence |
| --- | --- |
| [Meteora reader](../../packages/bags/src/index.ts), DAMM v2 pool decode; [account projection](../../packages/projection/src/accounts.ts) | Pool-wide status does not establish action-level pause/exit; action mask not qualified. [Projection tests](../../packages/projection/test/projection.test.ts), [decoder review](../venue-decoders.md). |
| [AstraSolContractClient / prediction mapping](../../packages/evidence/src/astrasol.ts) | Synthetic interface consumer only; prediction values withheld. Real capability/source binding and prospective evaluation unqualified. [Mapping tests](../../packages/evidence/test/astrasol-mapping.synthetic.test.ts). |
| [ModelCard](../../packages/evidence/src/modelcard.ts) | Reported held-out facts do not establish prospective/calibrated models. [Tests](../../packages/evidence/test/modelcard.synthetic.test.ts). |
| [CalibrationSource / CalibratedSimulator](../../packages/paper/src/simulator.ts) | Describe-port only; `simulate(PaperOrder, PaperQuoteInput)` throws F15. [Simulator tests](../../packages/paper/test/simulator.test.ts). |
| [Paper records](../../packages/paper/src/records.ts) | Limit intent is a record, not a trigger/fill model. [Records tests](../../packages/paper/test/records.synthetic.test.ts). |
| [RANKING_CONFIG / SearchIndex](../../packages/search/src/search.ts) | Explicit synthetic order, no approved real-world rank policy or additional signal qualification. [Search tests](../../packages/search/test/core.synthetic.test.ts). |
| [Support case validation](../../packages/support/src/case.ts); [payment ports](../../packages/support/src/payments.ts) | `approvePayment(ProposedPaymentInstruction, approval)` and `executePayment(ApprovedPaymentInstruction, execution)` throw F15; proposed/approved/executed data types do not establish independent authority. [Payment tests](../../packages/support/test/payments.test.ts). |

The R1 support / R2 paper / peripheral payment DTO seams above also
carry F15. The [registry](../frontier-todos.md) additionally links
historical decoder-source documentation and synthetic harness acceptance
expectations. These are never evidence of a resolved boundary.

## F16 — retained remediation gaps

These are **not** all inert stubs, and must not be described as fully
fail-closed merely because a marker is present. Existing residual
behavior is documented in [OPEN](../audit/OPEN.md) and
[known gaps](known-gaps.md). The F16 source markers at this ref are:

| Source | Narrow contract; residual deferred |
| --- | --- |
| [chartQuote](../../packages/cli/src/chart-page.ts), [readFills](../../packages/cli/src/commands/fill-input.ts) | Legacy analytics admission retains one compatible named denomination. Reviewed multi-denomination accounting/reporting is pending. |
| [Dataset evidence audit](../../packages/eval/src/dataset.ts) | Missing label-import diagnostics remain a blocker; protected CLI integration not reviewed. |
| [Market-intel metrics](../../packages/market-intel/src/metrics.ts) | Unknown denomination means no monetary evidence synthesized. |
| [Subscription state](../../packages/solana/src/ws.ts) | Local cancellation contract tested; protected transport correlation/isolation pending (AUD-071). |
| [ReadJsonHttpClient](../../packages/venues/src/http.ts) | Sanitized read diagnostics; protected raw/transaction-adjacent paths pending (AUD-113). |

The checked [registry](../frontier-todos.md) retains F16 test-only markers
as well as these source markers. Use the [audit status and regression
catalog](../audit/OPEN.md) for the complete F16/F17 finding dispositions.
The review must distinguish retained protected code, document-only
findings, and actual tested denials; these are not interchangeable.
