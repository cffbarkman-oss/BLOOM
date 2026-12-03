# Quote waterfall, fees and consent enforcement

## 1. Goal and scope

F3 replaces the three fail-closed stubs in `@bark/quote` with exact, evidence-aware quote composition and a single-use authorization gate for **one new economic attempt**. Provide a complete, immutable review of what the operation may cost, what may leave each payer, what must arrive at each required recipient, and under what conditions. Bind the review to the authorized account, action, route, quote hash, policy, expiry and operation budget. No fee forecast is an accrual, no acknowledgement of a quote is a wallet signature, and no receipt of a submitted transaction proves settlement.

The vision tags below are taken from the supplied FRONTIER-WORK, BLOCKING-QUESTIONS and prompt descriptions; they are not additional product decisions.

- **[DECIDED]** All monetary arithmetic uses bigint base units with explicit asset identity and decimals. Separate service, creator, restricted support, venue/LP, provider, gas, bridge, spread/impact and financing; show all-in costs for every route, minimum receipt, total potential debit and recovery/cancellation conditions. Separate actual expense, potential expense and recoverable reserve. Preserve fractions internally. Consent is quote-specific, scope-specific, expiring, single-use; changed economic terms or recipient require fresh review. Enforce cumulative retry bounds. Wallet connection, subscription, support case, API authentication or a paper order never grants live trading authority.
- **[DECIDED]** Curve graduation backing accumulates from buyers; never demand that backing from the creator upfront. Direct funded pools have distinct principal, payer and recovery terms. Referral comes **out of** Bark's service contribution, not as an extra trade take (prompt 01); creator-share splits apply only to the creator share (prompt 06). Restricted funds and beneficiary liabilities are not operating money. Pay the asset owed; conversion needs separate consent, off by default. The marketplace is a discovery/routing surface, not a venue, and adds no seller commission or Bark-native creator/restricted-support fee fields to its quote type (prompt 11).
- **[PREFERRED]** Configuration A planning rates: 60 bps service, 3 creator, 5 restricted support, 12 pool. These are parameters in `config/configuration-a.json`, not production fees. The initial synthetic common-base rounding model is aligned with F1; the sequential example in section 4 is a separate illustrative composition. Graduated-pool fees are separate and not inferred from curve fees. The other planning values and possible reward charges in prompt 06 are likewise not approvals.
- **[UNDECIDED]** Q03 is a hard blocker: approved route fee sheets, bases, rounding, funding sources, payer/recipient rules and reward funding. Q01 provider/asset/rounding/final fill, Q02 identity and signing, Q08 durable production store, and Q09 quote evidence/freshness require the interfaces and decisions below. Conditional release dependencies Q04/Q05 are not permissions to add anti-snipe costs or make legal claims. See OPEN register.
- **[IDEA]** Future expansion is not a requirement: bridge, financing and later cross-network routes are extensible disclosure categories only here. No implementation or authorization of a bridge, borrowing, margin or other network in F3. No new vision idea is promoted to [DECIDED].

F3 depends on prompt 03, F1 and Q03; consume F2's qualified provider predictions when available. Ownership boundaries: F1/F2 compute curve and provider integer economics; F3 normalizes, discloses, binds and limits them. F4 owns authoritative reconciliation and lifecycle permission; F5 owns entitlement, fractional carry and claims journal; F6 builds and verifies actual transactions and F9 signs under independently reviewed wallet authority. F7/F8/F10 own protected liquidity, migration and settlement. F12 owns accessible presentation (cannot remove required disclosures); F11 owns conduct/anti-snipe policy; F14 owns counsel-approved eligibility. F3 neither chooses a venue nor constructs, signs or broadcasts a transaction. No UI, key custody, new on-chain program, claims payment, price oracle, legal determination or production deployment is part of this item.

Simulation, LiteSVM, localnet and devnet first; no mainnet signing or funds without explicit owner approval. No secrets, private keys or signed transaction bodies in quote/consent/API/audit data. Missing evidence is unknown, never zero or safe. Confirmed progress is never finalized settlement, even on a runtime where commitment levels happen to return the same block.

## 2. Blocking questions and options

All recommendations in this section are **OPEN** until the owner decides. They are implementable alternatives, not an approved fee sheet. F3 can build a deterministic, synthetic-only path and a denial-first gate before those answers, but may not declare the hard Q03 gate complete or enable real money movement.

### Q03: fee sheet, charges and funding (hard)

Split Q03 into explicit decisions. Approve an immutable sheet and route qualification together; never allow a mutable admin override to bypass review.

| Decision | Options and trade-offs | Recommendation |
| --- | --- | --- |
| Q03-A: composition and rates by action and route | (a) Common quote base, approved grouped rates: transparent, aligns with F1 synthetic engine; may not represent real venue order. (b) Sequential bases, stage-specific rounding: closer to layered deductions, but order changes effective rate. (c) Provider-native calculation plus separately approved Bark stages: exact provider parity possible, requires explicit included/excluded fees and recipient mapping. (d) No fee-bearing production route until parity and fee policy established. | **OPEN F3-O1:** (a) for synthetic tests, qualify (c) for each production route; approve actual rates, action, stage basis, side of deduction, caps, tier boundaries, payer, collection and activation/expiry. Do not assume 80 bps or a particular graduated-pool fee. |
| Q03-B: rounding and dust | (a) Aggregate ceil per common-basis stage, allocate by largest remainder: monotone net input and exact total; individual shares not all rounded up. (b) Ceil each charge independently: easy per-charge cap, overcharges tiny trades relative to aggregate; may break monotone inversion. (c) Provider integer rounding exactly and Bark allocation only on its own share: fidelity, greater adapter/test surface. | **OPEN F3-O2:** (a) for planning, (c) for production subject to proof. Agree tie order, minimum trade/dust refusal, fractional entitlement carry vs collected integer, rounding of flat/capped rates and exact-out inversion; do not absorb dust into operating funds by default. |
| Q03-C: payer, reserve and fee recipients | (a) Actor pays their own debit and network expense, fee allocations go to explicitly identified segregated recipients; simplest review. (b) Explicitly funded sponsor pays a named subset (e.g. gas), separate budget/authority and no implicit reimbursement. (c) Third-party/user pays pass-through fee or reserve under separately disclosed obligation; more authorities and recovery rules. | **OPEN F3-O3:** (a) unless an approved funded sponsor route qualifies. Decide creation charge(s), payer for every debit, refund/close authority, destination, LP fee retained vs distributed, migration fee funding and net pool accounting, restricted custody and beneficiary destination. Curve backing from buyers is not a fee. |
| Q03-D: rewards, referral, financing and conversion | (a) No optional reward programme, conversion, financing or automatic subsidy until separately funded and approved. (b) Referral/rebate paid only from funded service share; exact allocation and recipient, no additional user fee. (c) Separately funded reward programme with audited cap, assets, vesting/claim policy and restricted budget; new conversion/debit requires own review. | **OPEN F3-O4:** initially (a), then (b)/(c) with F5 and funded entitlement proof. Decide which actions incur claims/service charges and who pays; prompt 06's preferred $5 claim threshold, 2% charge cap, boost limit lesser of $1,000 or 5% per project per 30 days, 24h accrual, 7d/30d notice/replacement are planning inputs to F5, not automatically payable or converted to SOL. |
| Q03-E: retry spend and user-facing caps | (a) Exactly one attempt per consent; each new attempt requires fresh review within the original operation's cumulative bound. (b) One review for a bounded operation then separately scoped per-attempt authorizations (requires additional policy and authority review, not reuse of original consent). (c) No automatic retries at all after dispatch, only reconciliation and explicit distinct next action. | **OPEN F3-O5:** (a) with (c) as the default for unresolved or completed economic effects. Approve per-route max attempts including first, total gross debit caps per payer/asset (including failed gas), send quota, lifetime and any operational/non-economic retransmission policy. Until approval use single-attempt synthetic cases plus explicit synthetic retry policy for tests; no background replacement signatures. |

Q03 minimum deliverable from owner: an approved, versioned fee sheet covering each enabled action/route/mode, all nine categories (including evidenced nonapplicability), percentage bases and ordered stages, integer and fractional rounding, minimums/maximums, payer/source and recipient/authority roles, fund classes, collection and timing, no duplicate collection, reward/referral budget, cancellation/refund/failed-attempt costs, and aggregate attempt/debit bounds. A freeze/revoke mechanism and effective interval must ensure invalid policies cannot admit new operations. The sheet must declare whether each amount is fixed, a bounded variable, provider-native, included in another charge, an embedded economic effect, or inapplicable. Unknown is not inapplicable. A fee sheet whose only fields are id/version/evidence reference is not sufficient.

### Other dependencies

| Question | 2–4 concrete options and trade-offs | Recommendation and pre-answer work |
| --- | --- | --- |
| Q01 (hard for real provider work): route, mint, provider deductions, timing and final fill | (a) Qualify Meteora DBC → DAMM v2 and direct pools, permitted MIT SDKs but require provider parity. (b) Qualify Raydium LaunchLab → CPMM/direct pools by independent public-fact implementation; licence and authority review, no GPL SDK dependency. (c) Keep only paper/test calculations until one route qualifies. | **OPEN F3-O6:** start (c), study (a) first per F1/F2 doc. Need exact gross/net transfer semantics, fee modes, mutable parameters, mint extensions, max debit/min net output enforceability, state/fee freshness, timeout, reserve/beneficiary and final-fill proof per route. Mock adapter and projection of unknown before selection. |
| Q02 (hard for F9): account, wallet and delegated authority | (a) Explicit authenticated account plus user-controlled wallet, separate approval and signature per attempt. (b) Embedded wallet with separately reviewed session/authority/exit/recovery; additional custody and revocation risk. (c) Read-only and nonbroadcastable synthetic identity only. | **OPEN F3-O7:** (c) immediately, (a) initial live candidate only after F9/security review. Develop server-derived principal/scope and fake signer-bound permit contract; never treat prompt 07 API key or wallet binding as permission to move money. |
| Q08 (hard for production persistence/repository): store and canonical stack | (a) Transactional reference in-memory store for deterministic tests, with a single-writer crash-tested test store. (b) Owner-selected durable transactional operational database with unique constraints/serializable compare-and-set and durable attempt records. (c) Single-authority event log with transactional projection, fencing and verified recovery; greater operational burden. | **OPEN F3-O8:** (a) now, (b) likely production choice. No driver/host choice or merge into Bark Core without Q08 authorization. No multi-worker execution on unsafe file stores. Define contract and run concurrency/restart/fault-injection suite on actual selected store before release. |
| Q09 (soft until route enabled): observations and freshness | (a) Qualified direct RPC/account data and exact versioned adapter for selected provider; narrow coverage, strongest provenance. (b) Provider quote feed plus independent current on-chain verification; latency/coverage benefits, reconciliation and trust costs. (c) Synthetic fixtures only; no live claim. | **OPEN F3-O9:** (c) now, (a) preferred initial qualification; decide per-field age/slot and coverage requirements (including reference price if spread shown), clock trust, source conflicts, retention and cost. Missing source or stale economic evidence prevents consent; never infer from market-intel scores. |
| Q04 (conditional F11): launch conduct if dynamic/anti-snipe charge applies | (a) Exclude any route with an unqualified or undisclosed conduct-dependent fee. (b) Allow only owner-approved bounded rule whose inputs and integer result are provider-verified on each quote. (c) Separate synthetic evaluation, no live eligibility. | **OPEN F3-O10:** (a)/(c) until written policy and F11 review. F3 supports evidence/expiry and fee-rule version, not design of anti-snipe or MEV. No undocumented tax or default-zero charge. |
| Q05 (release only, hard for F14): eligibility and terms | (a) Simulation-only until matrix approved. (b) Enable only explicit counsel-approved jurisdiction/action matrix with version-bound gate and revocation. (c) Leave affected routes disabled if requirements cannot be enforced. | **OPEN F3-O11:** (a) now, (b) only on owner/counsel sign-off; fail-closed eligibility hook. No legal claim, eligibility inferred from wallet connection, or public commitment. |

Q10 multichain/bridges is not blocking this Solana-only work; financing likewise has no approved implementation decision. Q06 support operations, Q07 listing admission, Q12 paper ranks and Q13 UI are not sources of trading permission. Before owner answers: build pure rational/integer helpers, fixture sheets marked synthetic, strict normalized fee/effect rows, quota arithmetic, immutable review schema, atomic store contract, seeded model tests, and read-only preview/refusal. Do not wire a real effect path while unresolved.

## 3. On-chain programs and official SDKs

F3 is off-chain policy and authorization. On-chain facts below are **published, checked 2026-12-03**; they describe candidate interfaces, not matched deployment or approved economics. F1/F2's `curve-engine-and-final-fill.md` covers more detailed provider math. F3 should consume its qualified results rather than recreate that math. The source refs resolve to dated URLs in section 8.

| Program | Public program IDs and interface facts relevant to F3 | Official artifacts |
| --- | --- | --- |
| Meteora Dynamic Bonding Curve (`dynamic_bonding_curve`) | Published IDL 0.2.2, `dbcij3LWUppWqq96dh6gJWwBifmcGfLSB5D4DuSMaqN` (SDK lists mainnet/devnet). `swap2` uses `SwapParameters2` and binds pool/config, payer, input/output token accounts, base/quote vaults/mints/token programs and referral token account. `PoolConfig`, `VirtualPool` are fee/config/state evidence. `EvtSwap2` is swap-result evidence, not a settlement certificate. `claim_trading_fee`, `claim_creator_trading_fee` and their versioned variants exist; no authority or payout guarantee inferred from their presence. | [M1–M3] |
| Meteora DAMM v2 (`cp_amm`) | Published IDL 0.2.5, `cpamdpZCGKUy5JxQXB4dcpGPiikHawvSWAd6mEn1sGG` (SDK lists mainnet/devnet). `swap2` uses `SwapParameters2` and includes payer, pool, in/out token accounts, A/B mints/vaults/token programs and referral token account. `Pool`, `Config`, `Position`, `EvtSwap2`; `claim_position_fee` includes position NFT account and signer. LP fee receipt and control must be proven separately from the underlying principal. | [M4–M6] |
| Raydium LaunchLab (`raydium_launchpad`) | Published IDL 0.2.0; mainnet `LanMV9sAd7wArD4vJFi2qDdfnVhFxYSUg6eADduJ3uj`, documented devnet `DRay6fNdQ5J82H7xV6uq2aV3mNrUZ1J4PgSKsWgptcm6`. `GlobalConfig`, `PlatformConfig`, `PoolState`; `buy_exact_in`/`sell_exact_in` take amount in, minimum out, share fee rate; exact-out variants take amount out, maximum in, share fee rate (IDL u64). `TradeEvent`; `claim_creator_fee`, `claim_platform_fee`, `migrate_to_cpswap` exist. Inspect bound configuration and fee destinations, not caller-supplied share fee as policy. | [R1–R3] |
| Raydium CPMM (`raydium_cp_swap`) | Published IDL 0.2.0; mainnet `CPMMoo8L3F4NbTegBCKVNunggL7H1ZpdTHKxQB5qKP1C`, documented devnet `DRaycpLY18LhpbydsBWbVJtxpNv9oXPgjRSfpF2bWpYb`. `AmmConfig`, `PoolState`; `swap_base_input(amount_in, minimum_amount_out)` and `swap_base_output(max_amount_in, amount_out)` (u64); payer, config, pool, token accounts/mints/programs and vaults. `SwapEvent`. | [R1, R4, R5] |

Fee-specific implications of the published interfaces:

- DBC documents quote-token or output-token fee collection depending on config. Partner/creator/protocol/referral allocations and actual fee claimability must be determined from the selected pool/config, actual collection mode, fee parameters, rights and qualified integer result. DAMM v2 describes base and dynamic trading fee inputs, configurable collection mode, subdivisions to fee recipients and possible compounding. Native subdivisions of an included charge are not extra debits. Read fee rules and mutable account/authority state, including mint transfer effects; do not map a provider's creator fee to Bark's 3 bps, or assume a claimed LP fee is a withdrawal of principal. [M2, M3, M5, M6]
- LaunchLab docs describe protocol, platform and creator economics; CPMM describes trading fee allocation to LP/protocol/fund plus an independent creator fee where configured. Collection-time subdivisions of fee revenue are not a new swap charge. Exact applicability, denominator, base, integer order, transfer effects and beneficiary entitlement require qualified evidence, not a copied Raydium SDK. [R2–R5]
- No rate for any of these programs is approved by this document. Dynamic/config-dependent rates, pool creation costs, protocol and other migration deductions, provider fee subshares, and extra fees on token movements are separate evidence entries. Do not sum native fees already included in the provider's net quote again. Verify a route's actual executable limits on the user's **gross** debit and recipient's **net** receipt, including fees, extras, any partial final fill and all downstream transfers. If a program's exposed amount limit protects only an intermediate amount, a compliant end-to-end bound must be demonstrated by F2/F6 or the route is denied. **OPEN F3-O6/O12:** actual runtime parity, instruction and account compatibility, current authorities/capabilities, exact fee/native split/limit semantics and source/runtime identity. No need to invent offsets, fees or APIs.

### Network cost, account reserves and finality

- Solana's transaction charge comprises base and optional priority fees, paid by the fee payer; executed failure can still incur transaction fees. For legacy/v0 messages, priority fee is `ceil(CU_limit × micro_lamports_per_CU / 1_000_000)` lamports, calculated on requested units. Do not add that estimate on top of a full message fee. Use `getFeeForMessage` against the intended exact message; a null result is not a zero fee. F6 verifies compute budget, runtime fee calculation (including any precompile signature charges, not just message signer count) and payer plus any separately approved tip/relay transfer; restrict initial qualification to legacy/v0, deny v1 until qualified (S1 describes v1 priority fee as an absolute lamport amount rather than a price×limit formula; OPEN F3-O6/O12); no assumed hardcoded network price. [S1, S2, S3]
- `getMinimumBalanceForRentExemption` returns the lamport requirement for an account size. That amount is a debit/lock if needed, not automatically a lost fee or recoverable by the user. Require observed existence, creation requirements, funder, owner/close authority and recovery recipient/conditions. Until verified, disclose recoverability unknown, refuse to promise a refund. [S4]
- Token-2022's transfer fee extension includes `TransferFeeConfig` on mint and `TransferFeeAmount` on token accounts. It withholds part of a transfer; the recipient's credit can be lower than the transferred amount. Qualify per-transfer effective configuration, epoch and authorities, including claim/refund transfers. Initially accept only verified supported mint/program combinations (recommend no transfer-fee or hook mints until tested, OPEN F3-O6/O12); no generic assumption that transfer is lossless. [S5]
- `getLatestBlockhash` returns blockhash and last valid block height. `simulateTransaction` evaluates at chain state without broadcasting; successful simulation is not actual execution. `getSignatureStatuses` searches a recent cache unless history search is requested; a missing signature response alone cannot prove no effect. `getTransaction` supplies transaction/metadata including balance evidence when available. A transaction's instructions execute atomically on Solana; separately submitted transactions or an external provider leg do not gain that atomicity, and failure gas is not rolled back. Persist status, commitment, slot, context and actual deltas; require F4 finalized evidence and reconciliation for release of budget, not confirmed progress or inferred elapsed time. [S3, S6–S10]

### Licence and dependency record

No new runtime dependency in `@bark/quote`; use Node's existing `node:crypto`, bigint, and the workspace types. F2/F6 may supply observations from the following permitted SDKs subject to dependency review, not call an arbitrary SDK from the consent gate.

| Package / artifact | Version and licence verified 2026-12-03 | Decision |
| --- | --- | --- |
| `@meteora-ag/dynamic-bonding-curve-sdk` | 2.0.1, MIT (registry and packaged LICENSE) [M1] | Permitted MIT SDK only; retain notices; use version and integrity pin. |
| `@meteora-ag/cp-amm-sdk` | 1.5.1, MIT (registry and packaged LICENSE) [M4] | Permitted MIT SDK only; retain notices; use version and integrity pin. |
| `@raydium-io/raydium-sdk-v2` | 0.2.87-alpha, GPL-3.0 [R6] | **Excluded**: no dependency, vendoring, translation or copying. Learn interface facts from official public docs/IDL and observe test execution; any licence decision about redistribution of IDLs or different SDK requires owner/counsel review. No eligible Raydium SDK established here. |
| `fast-check` | 4.11.0, MIT, present dev-only on recon-loop lockfile [T1] | Reuse for property/model tests. |
| `pure-rand` | 8.4.2, MIT, existing transitive dev-only dependency [T2] | No new dependency; preserve lock/integrity. |

Do not use the noncommercial Meteora on-chain source repositories or copy code from them; the two SDKs above are distinct. No other external SDK is selected. **OPEN F3-O13:** owner/licence reviewer must verify exact artifacts, notices, permitted transitive dependencies, IDL redistribution and any SDK import before F2/F6 use. Pin SDK tarball integrity, IDL digest, program executable/deployment identity (including loader/upgrade state), config, mint/token programs, cluster/genesis and qualification corpus; a published program ID or current SDK version is insufficient evidence. F3 never updates to an unqualified dependency or silently tolerates upstream changes.

## 4. Interfaces and data flow

### 4.1 Existing contracts and necessary evolution

Recon-loop inspection: `origin/build/recon-goal-loop-2026-12` at `bed2b9996e9350d1b31d2cb1726fbccac4d9e5f8` includes prompts 00–04. Current frontier checkout is separate; later entries below are prompt specifications, not assertions that packages already exist. Before implementing, inspect the actual branch and handoffs again. Maintain explicit schema compatibility, or migrate/expire old quotes; older hashes/consents must never authorize newer effects.

| Package / file | Existing or prompt-specified contract; F3 requirement |
| --- | --- |
| `@bark/quote`, `packages/quote/src/types.ts` (03, observed) | `AssetIdentity {chain, assetId, decimals}`, `AssetAmount {asset, units: bigint}`, `ExactFraction {numerator, denominator: bigint}`, `FeeAmount = Unknown \| {amount: AssetAmount, exactUnits: ExactFraction \| Unknown}`; `FeeWaterfall` nine fields; `CostSplit` three `CostAmounts` arrays or unknown. A category can be mixed-asset/multi-recipient: single FeeAmount is insufficient. Extend reviewed schema to bind detailed fee rows, explicit applicability, basis and caps, payer/recipient, fund class, route evidence and predicted vs observed state. Keep existing names where possible; projection of a category into one amount only when denomination and semantics permit. |
| Same `types.ts` | `Quote` = `DisclosureData` with mandatory `AggregateRetryBound {maxAttempts,totalPotentialDebit}`; id/action/asset/recipient/route/expiry/minimumReceipt/totalPotentialDebit/idempotencyKey/waterfall/costs/cancellationConditions/recoveryConditions/orderEntryPreview. Creation adds payer/gas/reserve/minimums; `CreationReserve.graduationFunding` is buyers-over-time for curve creation. Non-create payer optional currently: bind all payers for every executable action. Min receipt may require a vector/proof of resource creation, not only one scalar amount. Requested input, exact-in/out mode, expected receipt, complete economic effect/authority and evidence are absent or incomplete; add these in versioned envelope. `ConsentScope` kind quote-review, action/accountId/quoteId/routeId/recipient/idempotencyKey. `Consent` id/quoteHash/scope/grantedAt/expiresAt/use (unconsumed or consumed with consumedAt). Extend scope to trusted identity/session generation, project, mode/cluster and operation, not merely recipient text. |
| `packages/quote/src/disclosure.ts`, `schemas/{quote,disclosure,consent}.schema.json` | `validateDisclosure(input): DisclosureIssue[]` only checks presence/shape; `createDisclosure` brands structural completeness. It allows unknowns, negative bigint and nonpositive fraction denominator, and non-creation disclosure may omit retry bound. Add semantic validation and strict wire parse before granting, updating schemas/tests; structural completeness is necessary not sufficient. |
| `packages/quote/src/hash.ts` | `canonicalJson` sorts object keys, preserves array order, serializes bigints as decimal strings, rejects non-JSON shapes. `quoteHash(quote): string` is SHA-256 of canonical JSON, not a signature or consent. Existing hash tests mutate every leaf. Introduce domain/version-bound complete reviewed payload, including fee sheet content and effect commitment, not mutable references outside hash. |
| `packages/quote/src/interfaces.ts` | `FeeSheetProvider.getFeeSheet(route,asset): Promise<FeeSheetObservation>`; `FeeSheet` only id/version/evidenceReference; status observed/unknown/unavailable. `QuoteSource.getQuote(QuoteRequest): Promise<QuoteObservation>`, request action/asset/recipient/route/requestedAmount/idempotencyKey; observation observed/unknown/unavailable/synthetic. Fake source is synthetic, only looks up idempotency key, does not match economics. Add resolved fee policy and qualified observation envelope; do not treat its observed flag as authorization, or give fake quotes live status. |
| `packages/quote/src/stubs.ts` | `computeWaterfall(request: QuoteRequest, feeSheet: FeeSheetObservation): FeeWaterfall` throws; `isConsentValid(context: ConsentContext): boolean` false; `consumeConsent(context: ConsentContext): Consent` throws. `ConsentContext` currently caller-supplied quote, consent/unknown, expectedScope, now, attemptsUsed/unknown, debitSoFar, priorGateRejections. Extend computation input and return type; validation is advisory only, consumption must be a durable atomic transition with reservation, not a returned edited object. Context populated by trusted service/store, never from user counters. Replace todo tests in `test/stubs.test.ts` when relevant behaviour exists, retain unsupported-deny cases. |
| `@bark/curve` `src/types.ts`, `engine.ts`, `harness.ts` (02, observed) | `CurveEngine` methods solve/priceAt/quoteBuy/quoteSell/graduationThreshold/recalibrateForDeductions. Arithmetic `Quote<S>` has gross consumed amountIn, net amountOut, exactAmountOut, `FeeComponents {service,creator,restrictedSupport,pool,total}` in quote base units and stateAfter. F3 outward quote is distinct. Bind configuration and use F1 calculation once; F2 `ProviderFillAdapter`, `ProviderFillObservation`/ `ProviderFinalFill` only normalize qualified amounts; actual wallet debit/credit and provider fee evidence require richer envelope (F2 doc). |
| `@bark/project` `src/types.ts` (01, observed) | `AccountReference` distinct paper/demo/live/event (eventId), `Evidence<T>` observed/unknown/unavailable, `Amount`/project vs chain asset identity, `FeeDisclosure.referralSource: "barkServiceContribution"`, `FeeSheet` and `ProviderBinding` placeholders. Map canonical asset/identity explicitly; retain project identity through migration. |
| `@bark/lifecycle` `src/provider.ts`, `states.ts`, `guards.ts`, `reconciliation.ts` (04, observed) | `ProviderAdapter.draft/plan/observe`; `UnsignedProviderPlan` metadata-only, not broadcastable. `LifecycleStepRecord` separates confirmation/finality; `GUARDS` deny; `reconcile(ReconciliationInput): ReconciliationRecord` throws, verdict matched/mismatched/unresolved with evidence of difference. F4 supplies authoritative attempt reconciliation/no second effect; absence of F4 permission denies. |
| `@bark/ledger` `src/{types,store,status,config,stubs}.ts` (06, specified) | Four fund classes, `JournalEntry`, `Entitlement`, `AccrualPeriod`, `ClaimRequest`/`ClaimReceipt`, `BeneficiaryInstruction`, `SplitDirection`; `accrue/settle/splitCreatorShare/holderWeights` throw, `canClaim` denies. Hand off reconciled actual fee facts with source/recipient, idempotent event ref, exact fractional basis, sheet and rule version; no quote forecast as earnings or journal. |
| `@bark/api`, `@bark/server` `packages/server/src/routes/launchpad/` (07, specified) | Quote read-only and consent submission scoped then 501 frontier-pending; separate read/draft/consent/claim scopes, `IdentityProvider` TODO(Q02), existing API-key implementation only. Mutations require Idempotency-Key; replay original result, unknown outcome reconciliation-required. Money wire strings + asset decimals; mixed modes rejected; reject secret/signed-transaction fields. Keep handler thin, no caller-asserted quote or consent consumption. |
| `@bark/support` `src/types.ts`, `case.ts` (09, specified); `@bark/evidence` `src/evidence.ts` (10, specified) | Reference quotes, consents and reconciliation by ID; case cannot resolve unknown money effect; separate compensation/correction. Neither support nor evidence/risk grading authorizes trade. Evidence observations carry source/time/coverage/confidence. |
| `@bark/market` `src/routes.ts` (11, specified), `@bark/paper` `src/simulator.ts` (12, specified) | `RouteQuoteService` passes through venue quote fees and expiry; public marketplace quote schema has no Bark-native creator/restrictedSupport fields. Internal F3 normalization uses explicit N/A where proved, not extra charges or leaking native curve fields to marketplace. `FillSimulator`/`ReferenceSimulator` use known all-in price and reject unknown/unavailable; labelled synthetic, no live permission or rewards. |
| `@bark/harness` or `scripts/launchpad-harness/` (13, specified) | Mock `ProviderAdapter`/`QuoteSource`, unsigned nonbroadcastable plans and scripted receipts; deterministic clock and ids. Upgrade expiry, changed recipient, double-submit, unknown outcome and interruption scenario assertions; unresolved functionality remains not-covered. |

Reuse `@bark/orderentry/src/entry.ts` `Quote`/`Preview` for freshness/lamport preview only; `OrderEntry` is mutable/in-memory and not a multi-asset authorization store. `@bark/execution/src/gates.ts` `GateContext`/`Rejection` are local arithmetic gate facts, not proof of authority; existing lamport-only fields and number block heights cannot serve as generic limits. `@bark/execution/src/confirmation.ts` `OrderConfirmationStore` is not F3 consent; `order-store.ts` `FileOrderStore` is not crash-safe multi-worker CAS (including its corrupt-read-as-empty behavior); do not use as an authority ledger. `settlement.ts` `reconcileSwap` is naming/reference only; its clipped delta and optional float ratio are not authoritative reconciliation. `@bark/launch/src/fees.ts`/`routes.ts` existing split/dust policy and extra referral bps conflict with the new model; do not reuse `totalPlatformFeeBps` or automatic protocol rounding dust. `fee-schedule.ts` only reference for F11.

Existing schemas use number for decimals, time and attempt count (metadata); amounts and block-height freshness already bigint where specified. At old-schema ingress require exact, nonnegative safe integer metadata, validate bound and convert to bigint once for decisions. New authorization schema uses bigint counters, heights, time and rational numerator/denominator (decimal strings on wire), no floating amount, rate, exponent, timestamp arithmetic or implicit conversion. Decimal exponent is validated bounded metadata from a qualified mint, never a user-provided reinterpretation of quantity. Persist schema version; version migration cannot grant or restore authority.

### 4.2 Normalized calculation contracts

The following are proposed **signature sketches** in `@bark/quote`, not names of existing SDK APIs. Forward type refs resolve to the review types in §4.5. Choose exact schema version after review; use a new version rather than casting incompatible scaffold types. Align fund-class identifiers with prompt 06 and [F5](claims-ledger.md); this type is a policy descriptor, not authority to post ledger amounts. Extend the reviewed action enum jointly with F4/F6/F8/F10 for explicitly authorized migration, protection and settlement effects where the existing QuoteAction has no corresponding value (OPEN F3-O6); do not hide such a debit under swap or create. Existing fee/request/source names remain entry points; replace the insufficient stub parameter lists together with callers/tests. Typed evidence follows the existing three-state pattern with separate synthetic label. No default production fee sheet.

```ts
type EvidenceValue<T> =
  | { readonly state: "observed"; readonly value: T; readonly sourceRef: string }
  | { readonly state: "unknown" }
  | { readonly state: "unavailable"; readonly reason: string };

type FeeCategory = keyof FeeWaterfall;
type MoneyVector = readonly AssetAmount[];
type PayerVector = readonly {
  readonly payerId: string;
  readonly amounts: MoneyVector;
}[];
type FundClass = "user-funds" | "restricted-programme-funds" |
  "beneficiary-liabilities" | "bark-operating-money";
type ReceiptVector = readonly {
  readonly recipientId: string;
  readonly destinationAccount: string;
  readonly amounts: MoneyVector;
}[];
type FeeTreatment = "input-withheld" | "output-withheld" |
  "additional-debit" | "included-allocation" | "embedded-impact";
type RateRule =
  | { readonly kind: "flat"; readonly amount: AssetAmount }
  | { readonly kind: "rational"; readonly rate: ExactFraction;
      readonly basisId: string; readonly minimum?: bigint; readonly maximum?: bigint }
  | { readonly kind: "qualified-native"; readonly ruleRef: string }
  | { readonly kind: "not-applicable"; readonly policyRef: string };

interface FeeRule {
  readonly ruleId: string;
  readonly category: FeeCategory;
  readonly stageId: string;
  readonly payerId: string;
  readonly sourceId: string;
  readonly recipientId?: string;
  readonly recipientAuthorityRef?: string;
  readonly asset: AssetIdentity;
  readonly treatment: FeeTreatment;
  readonly allocationOf?: string;
  readonly fundClass: FundClass | "external-fee" | "informational";
  readonly charge: RateRule;
  readonly roundingPolicyId: string;
}

interface ResolvedFeeSheet extends FeeSheet {
  readonly digest: string;
  readonly status: "synthetic" | "owner-approved" | "revoked";
  readonly action: QuoteAction;
  readonly route: QuoteRoute;
  readonly asset: AssetIdentity;
  readonly applicabilityDigest: string;
  readonly effectiveFrom: bigint;
  readonly effectiveUntil: bigint;
  readonly rules: readonly FeeRule[];
  readonly orderedStages: readonly string[];
  readonly budgetPolicyRef: string;
}

type FeeLine =
  | { readonly ruleId: string; readonly applicability: "not-applicable";
      readonly policyRef: string; readonly category: FeeCategory }
  | { readonly rule: FeeRule; readonly applicability: "applies";
      readonly basis: EvidenceValue<AssetAmount>;
      readonly exactUnits: EvidenceValue<ExactFraction>;
      readonly predictedUnits: EvidenceValue<bigint>;
      readonly maximumUnits: EvidenceValue<bigint>;
      readonly evidenceRefs: readonly string[] }
  | { readonly ruleId: string; readonly category: FeeCategory;
      readonly applicability: "unknown"; readonly reason: string };

interface ProviderEconomics {
  readonly snapshotRef: string;
  readonly deploymentRef: string;
  readonly grossTradeDebit: PayerVector;
  readonly grossReceipt: ReceiptVector;
  readonly netReceipt: ReceiptVector;
  readonly providerFeeLines: readonly FeeLine[];
  readonly expectedPrincipal: MoneyVector;
  readonly partialFillRef?: string;
}

interface QuoteRequestV2 {
  readonly operation: OperationKey;
  readonly action: QuoteAction;
  readonly route: QuoteRoute;
  readonly asset: AssetIdentity;
  readonly requestedAmount: AssetAmount;
  readonly amountMode: "exact-in" | "exact-out" | "creation-plan" | "other-plan";
  readonly payerAndRecipientBindingRef: string;
  readonly idempotencyKey: string;
}
interface FeeSheetSelection {
  readonly request: QuoteRequestV2;
  readonly routeBindingDigest: string;
  readonly environment: ReviewedQuote["environment"];
  readonly asOf: bigint;
}
interface FeeSheetProviderV2 {
  readonly getFeeSheet: (selection: FeeSheetSelection)
    => Promise<EvidenceValue<ResolvedFeeSheet>>;
}
interface QuoteSourceV2 {
  readonly getEconomics: (request: QuoteRequestV2, routeBindingDigest: string)
    => Promise<EvidenceValue<ProviderEconomics>>;
}
interface WaterfallInput {
  readonly request: QuoteRequestV2;
  readonly feeSheet: EvidenceValue<ResolvedFeeSheet>;
  readonly provider: EvidenceValue<ProviderEconomics>;
  readonly networkAndReserveEvidenceRefs: readonly string[];
  readonly candidatePlanRef: string;
}

interface QuotedCosts {
  readonly phase: "quoted-not-incurred";
  readonly fixedExpenseIfExecuted: EvidenceValue<PayerVector>;
  readonly predictedExpense: EvidenceValue<PayerVector>;
  readonly maximumExpense: EvidenceValue<PayerVector>;
  readonly recoverableReserve: EvidenceValue<PayerVector>;
}
interface WaterfallProjection {
  readonly categories: Readonly<Record<FeeCategory, readonly FeeLine[]>>;
  readonly costs: QuotedCosts;
  readonly perPayerAttemptDebit: EvidenceValue<PayerVector>;
  readonly minimumNetReceipt: EvidenceValue<ReceiptVector>;
  readonly candidateReceipt: EvidenceValue<ReceiptVector>;
  readonly economicEffectRef: string;
}
type WaterfallResult =
  | { readonly status: "reviewable"; readonly value: WaterfallProjection }
  | { readonly status: "preview-only"; readonly value: WaterfallProjection;
      readonly reasons: readonly string[] }
  | { readonly status: "refused"; readonly reasons: readonly string[] };

declare function computeWaterfall(input: WaterfallInput): WaterfallResult;
```

These sketches require an immutable typed effect/basis table indexed by refs (see 4.3–4.5); `EvidenceValue` is not a claim that simulation is observed settlement. Store actual observation time/slot, commitment, source ID, digest, coverage and environment in each referenced evidence record, and bind its digest. Represent unknown throughout, including in cost arrays; never create arbitrary zero amounts from unpopulated refs. Require each of the nine category arrays to be nonempty (one explicit N/A or unknown entry if no charge can be calculated), every row assigned to its correct category, and no duplicate rule/effect ID. `QuotedCosts` separates fixed, predicted and capped expense from reserve by payer and asset; preserve `CostSplit` as a faithful read-only V1 projection where possible. Resolve `FeeSheetProvider` by action/route/asset/project/config/mode/environment/time (extend the current signature); the applicability digest binds the immutable full matching criteria; verify approved content digest, immutable policy registry and applicability/interval. Sheet digest is over immutable sheet terms excluding the digest field and separately stored approval/revocation metadata; approval registry binds digest and current policy generation. Same id/version with different terms bytes is invalid. FeeSheetProviderV2 and QuoteSourceV2 above sketch evolved contracts; outputs do not certify the data supplied. For actual fee transfers or retained/liability allocations, require real destination and authority evidence. Embedded impact has no transfer recipient or custody class, and native external expenses are not one of Bark’s four owned/liability fund classes; do not invent recipients or ledger accounts merely to satisfy a shape. N/A rows have no fee effect. Synthetic sheets and observations remain in synthetic namespace, even if test code labels them observed. Approve no paper/preview-only output as a real permit.

### 4.3 Exact waterfall and cost semantics

All terms below are positive or explicitly zero integer money unless stated as rational; validate signs, rational denominator >0, rate range and every cap. Use checked range for any bounded provider integer at adapter edge (e.g. IDL u64); bigint itself is unbounded, enforce sane input lengths, number of stages/recipients/amounts and precision before computation. Use no JS floating amounts or display-price round trips. Fraction representation reduced by gcd, denominator positive, zero as 0/1. Sort canonical payer/asset keys and reject duplicate rows in totals rather than silently merging inconsistent metadata. Two amounts may be added only with identical chain/environment, asset identity and verified decimals (and payer for debit accounting); native SOL and wrapped token accounts are not implicitly identical. Explicit wrap/unwrap is a reviewed effect.

A fee rule specifies the economic basis: gross consumed input, fee-exclusive input, gross proceeds, remaining balance after named stage, explicit flat charge, approved actual/expected notional in named asset, native qualified result, or explicit nonapplicability. Stage order is acyclic and frozen. Fees based on a conversion require the exact approved rational conversion rate, reference source, time/freshness, rounding and liability cap, not an assumed stablecoin parity. Proof of basis comes from qualified F1/F2 result or an explicit effect schedule; no guessed valuation. Fee mode identifies deduct-from-input/proceeds, additional debit, included suballocation, or embedded economic effect. Same category may have multiple fees/denominations. A line's fee amount and its exact fractional charge are both kept; do not write a rounded charge back as unrounded basis.

| Category | Computation, payer/recipient and non-double-counting rules |
| --- | --- |
| Service | Approved rate/flat rule at named basis, e.g. 60 bps synthetic. Pay only from specified payer to specified service contribution account; any referral/rebate is an allocation of that contribution, not an added user charge. Keep gross service vs net operating allocation distinct. |
| Creator | Approved creator share (3 bps synthetic) and asset, source, recipient/authority; no holder/charity split here, F5 applies policy to creator share only after reconciled fee accrual. Do not equate any provider-native creator charge with this line without verified mapping; included allocations reference their parent. |
| Restricted support | 5 bps synthetic; dedicated restricted fund destination, not a general subscription, authorization or operating revenue. Cannot fund other charges from protected or user principal. |
| Venue or LP | 12 bps synthetic curve example; real venue math, fee collection and retained-vs-distributed LP rules from F2. Distinguish fee, provider suballocation, actual retained liquidity and principal; no automatic extra pool rate on graduation. |
| Provider | Provider/routing/creation/migration/mint transfer fees, if applicable, separate raw line per charge/recipient/asset, with native total vs included shares. Transfer fee on an input or output leg is counted once on that leg; include actual gross and net movements and fee withholding. No surprise separate Bark layer. |
| Gas | Base/priority message fee plus separately approved network relay/tip transfers if applicable. Count exact message fee once; separate failure-capable expense and recoverable account funding. Fee payer, reimbursement (if any, distinct approved charge), asset and recipient/authority rule bound. |
| Bridge | Mark explicit N/A for a qualified non-bridge route. If future route permitted: source/destination gas, provider/bridge charges, conversion, in-transit and destination spendability evidence; no enabled bridge without new review and approved limits. |
| Spread or impact | Non-transfer economic loss vs a time/size/side/asset-aligned reference. For exact-in with reference same-size net-independent output R and comparable execution output E, report adverse gap max(0,R−E) in output units and ratio gap/R if R>0; for exact-out use comparable excess input max(0,E_in−R_in) in input units. Use consistent fee-free basis to isolate impact, show any favourable difference separately, identify embedded fees/impact to avoid adding either again. Exact rational reference with conservative display and coverage. No price/benchmark => unknown, never zero or favourable. Never a second transfer/debit unless an explicitly charged markup line is separately listed and accounted. |
| Financing | Explicit N/A only where no credit/financing is used. If ever approved, separately bound asset/principal/rate-time interval/cap/payer/recipient and payoff conditions. Unbounded or unknown interest denies. No credit or margin code in F3. |

Flat amount in the rule's asset is already an integer; percentage rate `n/d` gives exact fee `B*n/d` on integer basis B. For a positive exact rational x/y, floor is quotient, ceil is quotient plus one iff remainder nonzero. For capped/minimum rates compare exact rationals to explicit bounds **before** the sheet's approved rounding; provider-specific rule may define a different order, so qualify it and use its stated order. Never silently clamp an over-cap fee or mutate rate to fit budget. For the planning convention, in each common-basis stage (nonnegative rates, no caps/flat rules and sum bps b<10,000), let D=10,000 and G actual consumed gross in quote base units (not unused max budget).

1. Exact fee for component i: `G*b_i/D`. Total charged F = `ceil(G*sum(b_i)/D)`. Net `N=G−F=floor(G*(D−b)/D)`.
2. Allocate `floor(G*b_i/D)` to each; remaining `F−sum(floors)` units go one each to the largest positive fractional remainders, tie order service, creator, restrictedSupport, pool (same as F1). No zero-rate component receives dust. Total allocation equals F. For other group types require explicit tie order by rule ID, not iteration order. Do not round up each component and then round/charge the total again.
3. For planning sequential composition, run the next stage on the preceding integer net; retain both exact *stage* fee fractions (using integer stage bases) and ideal unrounded composition `1−product(1−r_j)` as a labelled analytic witness. Stage rounding effects can differ from rounding once at the final total. Refuse input whose intended principal/receipt rounds to zero for a trade; do not charge for an unusable quote.
4. For exact-out inversion of one common stage, least gross to deliver N is `ceil(N*D/(D−b))`; independently verify integer net at candidate and predecessor. For a sequence of such stages invert in reverse order, verify forward parity. For capped, tiered, amount/time dependent or provider native, a constant-rate inverse is invalid unless its domain proved. F2 supplies matched native result; otherwise refuse. On buy F1 charges quote-side fees from consumed gross; on sell fees come from integer gross quote proceeds, floor output first per F1. Respect final-fill cap, actual consumption and net reserves; never extrapolate from the originally requested cap or calculate fee on unused budget. LP fee destination and backing distinction remain Q03.

Allocation vs debit semantics: a parent charge has one economic effect ID. The sum of leaf allocations (including any retained/native/remainder shares) must equal its actually charged integer; allocations are not additional wallet debits. An included allocation with ambiguous parent or cross-asset total is invalid. All stage transfers/custody changes have stable logical effect IDs, mapped to source/destination/denomination evidence, so a provider total, a native transfer deduction, F1 `FeeComponents.total` and the same child fees cannot all be counted as independent costs. If F1/F2 has computed included fees, F3 validates and displays them; **do not apply them again**. F3 is not an additional fee-taking program.

### 4.4 Totals, illustrative cases and disclosure

Define an immutable per-attempt effect schedule as a set of qualified outcome branches (success, failure with charged gas, partial, known pre-dispatch refusal, etc.), with each transfer or lock tied to payer, asset, source account, destination account/authority and economic role. Detailed schedule is hashed; refs to it resolve to immutable bytes. Do not sum alternative branch charges as though all happen; if combinations cannot be proven exclusive, use a conservative sum or refuse. For a successful attempt:

- Define each authorized payer boundary as the fully listed source accounts and controlling authority. For budget purposes count the first gross outgoing debit across that boundary, not each onward routing hop of the same funds. Distinct additional user/sponsor debits still count; internal own-account locks and account funding are explicit outgoing commitments with their own effect identities counted once. Bind the boundary and evidence; ambiguous ownership or overlap denies. Gross trade debit in each input asset already contains input-withheld fees. If using principal-first representation, gross = principal + **unique** input-withheld fees (including native transfer deduction); user net output = gross output − **unique** output-withheld fees. Additional debit fees and reserve locks are separate outgoing amounts. Output deductions do not increase the input debit or count as a second output transfer. Do not net receipts against debit limits even if same asset. Asset conservation is on actual movements and liabilities in each denomination, never on an aggregate USD valuation.
- For each payer p and asset a, define outgoing `D_s(p,a)` in possible outcome s = gross trade input + direct funding principal + unique additional debit fees + account/reserve funding + other approved outgoing effects in that outcome; include only permitted amounts and no overlap between terms. Non-applicable terms are explicit absence; unverified terms invalidate the bound. `A(p,a)=max_s D_s(p,a)` (or a documented conservative upper bound). Payer-specific attempt cap A must cover all permitted effects, including fees on failure, partial fills and fees in assets other than traded asset. Bound not enforceable at signer/provider => refuse. No credit for an expected future refund, rebate, output or residual.
- In V1-compatible cases `Quote.totalPotentialDebit` projects the per-attempt maximum vector (by asset, for the authorized payer); `aggregateRetryBound.totalPotentialDebit` is across all attempts, **not** the single-attempt cap, and never equal by default. V2 uses per-payer vectors, keeps separate user vs sponsor amounts and discloses both; do not make user appear liable for sponsor debit or vice versa. Expose a V1 projection only when all of its scalar/single-category fields faithfully represent the V2 facts. Unrepresentable in a legacy schema is not economic evidence unknown: a multi-payer/multi-asset quote needs V2, not manufactured zeros or unknowns in V1. Minimum receipt vector specifies net spendable credit after all output-side deductions, at named recipient(s); for creation bind intended resource identity, mint/authority and funded asset conditions as well as minimums, not a dummy zero trade receipt. Unknown or unsupported effect semantics => preview-only.
- `CostSplit.actualCost` at review is not a finalized historical fact: represent phase explicitly. In a quote, present the fixed/committed nonrecoverable expense if the stated path executes (with expected variable charge shown separately as prediction); if no such known value, unknown. `potentialCost` is the upper bound on nonrecoverable expense for admitted outcomes, **inclusive** of any fixed/expected expense, not a second charge; bind this basis in V2 schema and UI label. For actual reconciliation use observed nonrecoverable expenses only; no overwrite of reviewed quote. `recoverableReserve` is separately denominated funds locked with proven recovery condition/recipient; still included in maximum debit. Uncertain recoverability must be labelled unknown; deny creation if necessary recovery conditions cannot be established. Principal exchanged/funded is not a fee, protected principal is not recoverable account reserve, and spread/impact is an informational cost embedded in execution, not another debit. Show these separately alongside the cost vectors.
- Keep a known zero amount only when rule and evidence establish zero (e.g. zero-rate approved component); N/A when the route provably does not use a category. A fee category with unknown actual cost but a **proven** approved bound can show unknown actual and bound separately; initial F3 recommendation is deny consumption if any applicable economic term needed to know/verify the reviewed effect is unknown (OPEN F3-O1/O9 on supporting bounded variable terms). Never approve an unbounded cost; never collapse unknown into an empty amount list. If only an informational comparator is missing, permit preview with unknown impact; initial execution still denies until policy explicitly establishes how to review that unknown. Preserve partial known observations without claiming a complete total.

Illustrative arithmetic, not a live quote, approved BPS schedule, dollar conversion or full all-in charge. Take a synthetic $1,000-equivalent curve buy gross with common first-layer quote base, BPS from the PREFERRED config. All other categories remain N/A only for an explicitly no-other-fees synthetic fixture; otherwise unknown. No gas/rent/provider fee assumed.

| Item | Exact rational in illustrative dollars | Synthetic quote asset, 6 decimals (base units) |
| --- | ---: | ---: |
| Gross | 1000 | 1,000,000,000 |
| Service 60/10,000 | 6 | 6,000,000 |
| Creator 3/10,000 | 3/10 | 300,000 |
| Restricted support 5/10,000 | 1/2 | 500,000 |
| First-layer total 68/10,000 = 17/2500 = **0.68%** | 34/5 = 6.80 | 6,800,000 |
| Remaining after first layer | 4966/5 = 993.20 | 993,200,000 |
| Sequential venue/LP 12/10,000 of 993.20 | 7449/6250 = 1.19184 | 1,191,840 |
| Combined deductions | 49949/6250 = 7.99184 | 7,991,840 |
| Net for curve pricing in this example | 6200051/6250 = 992.00816 | 992,008,160 |

Combined effective fraction is `1−(2483/2500)*(2497/2500)=49949/6250000` = **0.799184%**. At the illustrated six decimals all component charges are exactly integral. On the same gross base instead, LP is $1.20, total 80/10,000 = 0.8% = $8.00, net $992.00. In a two-decimal synthetic currency, sequential LP exact charge is 119.184 minor units, ceil = 120 minor units; payable integers differ from analytic percentage. This is why the fee sheet must specify ordering and rounding, and why display must show amount and labeled rate/basis. With actual unknown provider or gas charges, these are only known subtotals; do not show $7.99184 as the actual all-in total. A $1,000 **fee-exclusive** request is a different basis from this gross-debit example.

Synthetic retry/cost vector for tests: one payer, asset X trade gross 1,000 units (includes an approved fee 8, principal 992), asset G per-attempt gas cap 10 and account reserve 30 if created, total caps A=(X:1000,G:40). Initial operation cap B=(X:1000,G:50), maxAttempts=2. A finalized first attempt whose only outgoing debit is G:10 leaves budget (X:1000,G:40); after explicit fresh review a second attempt with identical per-attempt caps fits exactly. If first instead is unknown, hold A and refuse every replacement even if arithmetic headroom exists. If gas grows by 1 on the proposed next attempt, G:10+41>50 => deny even with new consent. If first successfully spends any X as part of the intended trade, no automatic second purchase; F4 closes or reconciles partial and requires separately authorized continuation. Reserve returned later is not a credit to cumulative gross debit. No real mint, rate, fee or network implied.

Creation review explicitly lists: all payer accounts (creator vs sponsor), service/provider charge, gas, nonrecoverable account costs, recoverable reserve and conditions, token/quote funding principal for direct pool, optional creator buy as separate reviewed action, setup minimums, maximum attempts and per-asset caps. Curve-only launch creation cannot demand the future graduation net quote target upfront or classify it as rent. If provider requires a different funding arrangement, refuse that curve route rather than reclassifying backing.

Required review content before consent: project/action/asset/mode/route identity; exact requested amounts and basis; payer/source and each recipient/authority; all applicable charge lines and fee sheet version; denomination, rate/basis/rounding/cap, included-vs-additional distinction; expected net receipt, minimum net receipt, gross outgoing amount and maximum debit per payer/asset; reserve, refund/cancel/recovery conditions and actor; aggregate remaining/initial caps, max attempts, expiry/freshness, source/evidence and unsupported/unknown conditions. F12 must show the exact same immutable normalized terms as the hash, not a summary that omits a fee or recipient. Localized rendering may not change economics. Approval records bind reviewed disclosure version and digest of the exact immutable served review content (including the selected render/localization metadata); no pre-checked blanket consent. A re-quote with even improved terms is distinct review, not silent substitution.

### 4.5 Immutable review, scope and hashing

Introduce schema-versioned reviewed quote envelope in `packages/quote/src/types.ts` or `review.ts` with explicit effect rows (this is a proposed V2 contract). Replace V1 single-amount fee fields, optional payer and number expiry/attempt metadata with V2 detailed vectors and bigint metadata. Retain all required disclosure semantics; only derive the original `Quote` for read-only compatibility when faithful, never hash an incomplete V1 projection as V2. No mutable lookup outside the digest except verified identity, current policy/chain facts and status. Use roles and typed source/destination identities, not names that can be resolved differently later. A derived plan commitment covers the complete allowed semantic effect (not merely the provider's promised output). F6 must demonstrate an actual unsigned message conforms to that commitment, including account keys/owners, writable/signing roles, instruction set, amounts/limits, allowed programs, lookup-table resolution if used and transfer/inner-effect constraints. No signing at this layer.

```ts
interface DebitEffect {
  readonly effectId: string;
  readonly payerId: string;
  readonly sourceAccount: string;
  readonly destinationAccount: string;
  readonly destinationAuthorityRef: string;
  readonly amountMaximum: AssetAmount;
  readonly treatment: "principal" | "fee" | "reserve";
  readonly feeRuleId?: string;
}
interface ReceiptRequirement {
  readonly recipientId: string;
  readonly destinationAccount: string;
  readonly destinationAuthorityRef: string;
  readonly minimum: AssetAmount;
  readonly spendabilityConditionsRef: string;
}
interface EffectBranch {
  readonly branchId: string;
  readonly conditionRef: string;
  readonly debits: readonly DebitEffect[];
  readonly requiredReceipts: readonly ReceiptRequirement[];
}
interface ApprovedEffect {
  readonly branches: readonly EffectBranch[];
  readonly planDigest: string;
  readonly routeBindingDigest: string;
  readonly authorityPolicyDigest: string;
  readonly resourceConstraintsRef: string;
}
interface OperationKey {
  readonly principalId: string;
  readonly account: AccountReference;
  readonly networkGenesis: string;
  readonly operationId: string;
  readonly projectId: string;
}
interface RetryLimits {
  readonly maxAttempts: bigint;
  readonly maximumGrossDebit: PayerVector;
  readonly operationExpiresAt: bigint;
}
interface BudgetSnapshot {
  readonly operationVersion: string;
  readonly attemptsUsed: bigint;
  readonly reconciledGrossDebit: PayerVector;
  readonly unresolvedReservedDebit: PayerVector;
  readonly remainingGrossDebit: PayerVector;
  readonly remainingAttempts: bigint;
}
interface ReviewedQuote {
  readonly schema: "bark-reviewed-quote-v2";
  readonly environment: "synthetic" | "litesvm" | "localnet" | "devnet" | "mainnet";
  readonly operation: OperationKey;
  readonly quoteId: string;
  readonly idempotencyKey: string;
  readonly action: QuoteAction;
  readonly asset: AssetIdentity;
  readonly route: QuoteRoute;
  readonly requestedAmount: AssetAmount;
  readonly amountMode: "exact-in" | "exact-out" | "creation-plan" | "other-plan";
  readonly actingAuthorityRef: string;
  readonly authorityGeneration: string;
  readonly feeSheetDigest: string;
  readonly policyDigests: readonly string[];
  readonly evidenceDigests: readonly string[];
  readonly effect: ApprovedEffect;
  readonly projection: WaterfallProjection;
  readonly payerAttemptLimits: PayerVector;
  readonly minimumReceipts: readonly ReceiptRequirement[];
  readonly retryLimits: RetryLimits;
  readonly reviewedBudget: BudgetSnapshot;
  readonly cancellationConditionsRef: string;
  readonly recoveryConditionsRef: string;
  readonly creationRequirementsRef?: string;
  readonly freshness: EvidenceValue<{
    readonly observedAt: bigint;
    readonly lastValidBlockHeight: bigint;
    readonly blockhash: string;
  }>;
  readonly issuedAt: bigint;
  readonly expiryAt: bigint;
  readonly reviewDisclosureVersion: string;
  readonly disclosureContentDigest: string;
}
interface BoundConsentScope {
  readonly base: ConsentScope;
  readonly domain: "bark-quote-consent-v2";
  readonly operation: OperationKey;
  readonly actingAuthorityRef: string;
  readonly authorityGeneration: string;
  readonly effectDigest: string;
}
interface ConsentRecord {
  readonly id: string;
  readonly quoteHash: string;
  readonly scope: BoundConsentScope;
  readonly reviewEvidenceRef: string;
  readonly reviewChallengeId: string;
  readonly servedDisclosureDigest: string;
  readonly grantedAt: bigint;
  readonly expiresAt: bigint;
  readonly use: { readonly status: "unconsumed" } |
    { readonly status: "consumed"; readonly consumedAt: bigint;
      readonly attemptId: string } |
    { readonly status: "revoked" };
}
declare function reviewedQuoteHash(reviewed: ReviewedQuote): string;
```

For create, creationRequirementsRef is required and resolves to immutable payer/gas/reserve/minimum requirements (including the graduation-funding tag and resource creation conditions); otherwise its applicability must be explicitly validated. For all actions the effect/projection/receipt rows bind each payer, source and recipient, minimum net credit and per-attempt gross cap. The budget snapshot is a complete authoritative projection at the reviewed operation version: require that version/counters/holds and remaining bound still match on consume (otherwise re-review). Check both initial and remaining cap independently, never derive a new initial bound from a snapshot. Bind all referenced immutable bytes by content hash; retain raw normalized reviewed object separately from its digest (the digest is not included inside itself). Compute disclosureContentDigest over the exact canonical served economic-content projection plus render/version/locale metadata before the reviewed hash is formed, excluding hash/digest/challenge self-references. The review view then carries that content, reviewed hash and single-use challenge separately; the grant records the corresponding served content digest and challenge. This avoids a circular digest and ensures the reviewed terms and localized content both match. Review mode/domain and environment are mandatory; live account + devnet is a distinct namespace from paper and mainnet, and mainnet execution remains disabled. A plain digest supplied by the client is not trusted. Reviewed quote hash = SHA-256 over UTF-8 of canonical JSON of the typed envelope, prefixed with a fixed domain separator and schema version (choose exact domain in schema, e.g. literal "bark-reviewed-quote-v2:" followed by the canonical bytes). No concatenation of variable-length unframed fields. Consent has its separate domain, binds that digest and scope, not an arbitrary signature over a displayed amount. Preserve existing V1 `quoteHash` contract for read-only old records; reject V1 at V2 consent gate. Extend hash stability tests and publish test vectors with canonical wire bytes and digest.

Strict ingress: validate against versioned schemas on original wire shape before conversion; reject duplicate JSON keys, unknown fields, missing required leaves, invalid decimal strings (no negative, exponent, whitespace, leading zeros except "0"; signed deltas use distinct canonical signed-integer type), unsafe numeric metadata, nonpositive denominators, inconsistent identity/decimals, duplicate asset/payer totals, forbidden fields, oversized structures, malformed references and synthetic/live mixing. Canonical JSON only after typed decode, validated integers and normalized ratios; bigint and numeric-looking string intentionally share wire representation at typed amount field, never allow ambiguous string-vs-number semantics within a schema. Freeze deep copies and persist canonical bytes. Deterministic order for order-insensitive vectors by fully typed key; preserve order for stages and ordered effects. Review hashes are over normalized bytes; no omitted undefined, defaulted economics or hidden additional object fields. Any representation normalized equivalently must mean the very same review; different economic/authority field or recipient must change the hash or be rejected. Content hash binds bytes, not who authorized them; server authenticates grant and verifies authority separately.

Review/expiry rules:

- Store server-generated immutable quote id, operation id, schema, issue time, expiry, all fee/recipient/effect digests and source snapshots. Build expected scope independently from authenticated principal, authorized account/mode/wallet binding, server-held operation and quote; client may name quote/hash and affirmative review, not set account entitlement, counters, recipient override, consent status or clock.
- Distinguish review grant from consumption. Grant only after the current reviewed quote passes structural/semantic/eligibility checks, identity/authority and scope, fresh policy, bound plan and explicit per-review confirmation; persist server-generated consent ID, reviewed hash, immutable scope, trusted review evidence/time, exact served disclosure digest and unique review challenge ID bound to current authenticated session/generation, expiry (no later than quote/operation/evidence/authority/fee-sheet expiry), unconsumed state. Uniqueness of one grant per active review challenge/quote/scope lineage; never reissue a used or retired challenge; duplicate grant request returns existing record; granting a new consent for a consumed/revoked/expired quote is denied (new quote/review required). Revoke outstanding consent on relevant account/authority generation change; no automatic new grant on recovery.
- At consumption require exact current consent.id/hash and scope equality, correct account/action/recipient(s)/payer/route/project/mode/genesis/operation, active unconsumed recorded state, current authorization generation and fully reviewed semantic limits. Times are server/qualified clock with half-open validity: issue ≤ grant ≤ now < consent expiry ≤ quote expiry ≤ operation expiry (also bound freshness/fee/evidence limits). Reject future or malformed time, untrusted clock, expiry overflow and unknown freshness. For a bound recent blockhash require known current height ≤ lastValidBlockHeight (existing `@bark/orderentry` semantics); no fallback to local elapsed seconds. Reject if either time or height gate fails; expiry of any applicable evidence/policy is also a refusal. Check again before signer/handoff and dispatch; if expiry wins after durable reservation before any possible send, fence off attempt, retain consumed record and finalize no-dispatch only with authoritative evidence. Once handed outside atomic store, unclear outcome must remain reserved and reconcile.
- On repricing or changes in rates/bases/fee amount/max/debit/minimum/expected receipt/spread estimate used for review, asset/mint/decimals, stage, route/config, fee recipient, treasury, referral, authority, payer/sponsor, reserve/recovery conditions, signed quantity/limits, policy/approval generation or quote expiry: supersede immutable quote, force new quote ID/hash and explicit review even if better price or unchanged total. An economic/recipient change is not just a change in grand total. A refreshed evidence record bound into the review hash is also a new review; separate fresh observations may *verify* unchanged bound terms and preconditions without rewriting the hashed quote. Runtime state drift that changes reviewed economics or authority must refuse; routine comparison evidence cannot expand limits. Re-check provider current config and qualified state before handoff; ETag/version alone not enough. Where execution could race after check, require native or reviewed enforceable transaction limits for all authorized effects; deny a route where such race can't be bounded. No quote-only check can guarantee a downstream program will enforce caps.
- For initial qualification, bind the exact compiled unsigned message digest, recent blockhash and lifetime, resolved accounts, qualified semantic plan and required simulation evidence before review/grant (OPEN F3-O5/O6). Message changes require fresh review; no relaxed lifetime or semantic-plan-only authorization without separate qualification. A provider must not silently refresh blockhash, increase priority fee, change account creation or append tips/instructions using prior consent. A new signature or distinct debit-capable message is a new attempt. Local time expiry cannot cancel a message already sent; retry restrictions remain until authoritative reconciliation. No durable-nonce submission path initially; its lifetime/revocation semantics need separate Q01/F9 qualification.
- Recheck every gate independently (authentication, current capability, scope, economic completeness, quote/consent expiry, canonical hash, balance, per-payer caps, aggregate budget, reconciliation, simulation, native limits). Unknown gate fact is deny, not empty rejection list. Balance sufficiency requires gross debit including native fee and reserve and any simultaneous reservation, not just swap size. A passing `isConsentValid` is advisory, never a permit.

### 4.6 Atomic single-use consumption and retry bound

Recommendation pending F3-O5/O8: **one consent, one new economic attempt**, no automatic new effects. A retry is a distinct attempt of the same intended economic operation; it needs a fresh quote, affirmative review and consent, and all budgets/guards must still pass. An operation identity is allocated once, server-owned, and bound to the origin account, project, mode/cluster and intended action/step. Quote IDs, idempotency request IDs, attempts and consent IDs are not operation IDs. Refreshing quotes, changing a recipient, cancel/reopen, changing API request keys, reconnecting a wallet, restarting worker or recovering account does not create a new retry line or reset spent budget. A genuinely distinct intended user action requires explicit new operation approval and cannot overlap an unresolved effect on the same protected financial step. F4 determines allowed next step, not the client declaring a different operation. Aggregate limits initial review established are immutable; no silent expansion on re-review; lower prospective cap may deny future attempt but cannot erase spent amounts. Any request to enlarge/revise original operation budget needs explicit owner policy and reviewed new authorization lifecycle (OPEN F3-O5), not a bypass.

For each operation let `N_max` = maxAttempts, positive bigint including initial attempt; `B(p,a)` = original cumulative gross outgoing cap per payer/asset. Let k = count of durable attempt reservations (never decrement; repeated HTTP handling does not increment). Let `C(p,a)` = sum of reconciled actual gross outgoing debits on terminal attempts; include charged gas/tips on failed attempts and actual outgoing refundable reserve even if recovered later, not net delta after credit. Let `H(p,a)` = sum of held worst-case outgoing reservations for every unresolved attempt. Pending holds are disjoint from C; no double count, no optimistic release. For next candidate with maximum outgoing `A(p,a)` as in 4.4, require, for every bound payer/asset:

- `k + 1 ≤ N_max`
- `C(p,a) + H(p,a) + A(p,a) ≤ B(p,a)` and all terms known, nonnegative, correctly denominated, under same initial bound.
- Independently require **no prior unresolved economic attempt/step** or conflicting lifecycle effect. Arithmetic headroom alone is insufficient. At most one in-flight permit for the protected operation/step. A successfully filled (including partially filled) operation cannot be retried as if never executed. A remaining continuation needs F4 decision, distinct reviewed effect and tracked originally allowed budget, not a duplicate of principal spent.
- Every candidate debit denomination and payer must have explicit cap; unlisted debit denies (not zero, not a wild card); C/H may be known zero only from a verified complete history establishing the respective sum is zero (e.g. initialized empty operation, reconciled no-debit outcomes, or no unresolved holds). Sponsor amounts count against sponsor budget/authorization separately. Reserve/receipt/refund cannot loosen a cap. Breach on actual terminal debit greater than held A is an incident, freeze relevant operation/route, record truth and reconcile rather than clipping amount.

Atomic store design: reference contract in `packages/quote/src/consent-store.ts` plus `src/consent.ts` (proposed), no production driver until Q08. One serializable transaction or equivalent durable linearizable compare-and-set over all relevant keys with fencing. Unit of change: read locked operation and current auth generation, quote/status, consent, idempotency mapping, authoritative counters/holds, F4 lifecycle/reconciliation barrier for the entire launch (initial F4 scope), applicable shared custody and payer/account/asset balance holds across launches, sponsor programme budget, and policy version; validate and re-check authoritative evidence references/freshness; conditionally mark consent consumed, reserve A, increment k, append unique attempt and idempotency result/intent record. Include shared payer/budget reservations in that same conflict set and enforce available funds against all active holds, not just this operation; deny concurrent distinct operations if the store cannot fence their shared budgets. Commit all or none before any consumer can receive a permit. External I/O/simulation must precede the transaction and provide immutable version/freshness facts; a policy/scope/operation change while validating must conflict or deny. Never perform external financial effects inside a retryable database transaction. After commit expose a nonbroadcastable scoped attempt record to F6/F9 via internal interface (not a bearer token); use a durable outbox/work intent and fenced handler, or equivalent verified handoff. Before allowing the next effect verify F4 and route execution constraints again; conditional updates and resource-side idempotence enforce single dispatch identity, not an untrusted caller's "consumed" flag.

Records and constraints (names proposed):

| Record | Required content and ownership |
| --- | --- |
| Operation | Immutable OperationKey, original action/step identity, retry limits, authorizing initial review ref and allowed resource/payer identities, active version, status, attempts used and cumulative C/H projection with evidence. Unique operation identity; protected resource/step active barrier prevents alias operation. Counts rebuild from append-only attempt journal. |
| Reviewed quote | Unique schema-tagged quote ID/hash, canonical bytes, scope, immutable sheet/rule/authority/plan/evidence hashes, evidence time/freshness, issue/expiry and review status active/superseded/cancelled. Supersede flag append/update separate from hashed terms. |
| Consent and review | Unique consent ID, quote ID/hash, scope, principal and authority generation, grant/expiry, reviewed display version/challenge, review evidence, revocation/consumed state, attempt ID/consumed time. Conditional `unconsumed→consumed` once and unique attempt per consent. No deletion or reset of spent consent. |
| Attempt and reservation | Unique attempt ID, operation ID + ordinal (unique), consent ID + authorized hash, maximum gross debit vector, state/version/fence, plan/effect commitment, network/cluster, actor/payer identities, time, submission intent, transaction/signature identifier if available (public reference only), reconciliation and final actual outgoing evidence refs. Commit count/hold atomically with consumption. |
| Idempotency result | Authenticated principal/account/mode/genesis, operation, command/scope and Idempotency-Key namespace with canonical request digest (including quote hash/consent id). Unique request key in namespace; record result attempt/receipt reference or reconciliation-required, never grant second permit. A key reused with a different payload/scope is conflict. Where separate actions have separate keys, operation-wide uniqueness of attempts/consents still applies. |
| Audit and reconciliation | Append-only grant, deny, consume, reserve, revoke, supersede, dispatch, observation, reconciliation, hold-to-actual and terminal records, actor/clock/stable reason/evidence. Record exact amounts without exposing another user's wallet association. Redact requests/logs, do not store secret keys, raw signed transactions or authorization credentials. Monetary actuals come from F4 evidence, not replayed in-memory counters. |

Proposed signatures at the trusted boundary (all names not in prompt 03 are design additions; concrete storage transaction mechanism Q08):

```ts
type ConsentDenial = "unauthorized" | "scope-mismatch" | "hash-mismatch" |
  "frontier-pending" | "incomplete-disclosure" | "unknown-evidence" |
  "stale-evidence" | "expired" | "consumed-or-revoked" | "review-required" |
  "fee-policy-unapproved" | "budget-exceeded" | "idempotency-conflict" |
  "reconciliation-required" | "simulation-refused" | "store-unavailable" |
  "mode-mismatch" | "native-limit-unproven";
interface TrustedReviewContext {
  readonly operation: OperationKey;
  readonly identityGeneration: string;
  readonly expectedScope: BoundConsentScope;
  readonly now: bigint;
  readonly currentBlockHeight: EvidenceValue<bigint>;
  readonly gateEvidenceRefs: readonly string[];
}
interface ReviewDecision {
  readonly consentId: string;
  readonly quoteId: string;
  readonly reviewedHash: string;
  readonly expectedOperationVersion: string;
  readonly idempotencyKey: string;
}
interface ReservedAttempt {
  readonly attemptId: string;
  readonly operation: OperationKey;
  readonly ordinal: bigint;
  readonly consentId: string;
  readonly quoteHash: string;
  readonly effectDigest: string;
  readonly reservedDebit: PayerVector;
  readonly fence: bigint;
  readonly expiresAt: bigint;
}
type ConsumptionResult =
  | { readonly status: "reserved"; readonly attempt: ReservedAttempt }
  | { readonly status: "duplicate"; readonly receiptRef: string }
  | { readonly status: "denied"; readonly reason: ConsentDenial };
interface ConsentStore {
  readonly reserveOnce: (decision: ReviewDecision, ctx: TrustedReviewContext)
    => Promise<ConsumptionResult>;
  readonly readAttempt: (id: string) => Promise<EvidenceValue<ReservedAttempt>>;
  readonly recordReconciliation: (attemptId: string, evidenceRef: string)
    => Promise<"applied" | "duplicate" | "denied">;
}
declare function isConsentValid(ctx: TrustedReviewContext, consent: ConsentRecord,
  quote: ReviewedQuote): boolean;
declare function consumeConsent(store: ConsentStore, decision: ReviewDecision,
  ctx: TrustedReviewContext): Promise<ConsumptionResult>;
```

`reserveOnce` owns the atomic validation, not just storage of precomputed "valid". A failed conditional transaction must not return a newly reserved permit; lost-response duplicate returns existing status/receipt, not a permit. The real server passes context from its trusted identity, registry and evidence adapters; public API accepts only identifiers, required Idempotency-Key, reviewed hash and confirmation material, not the context or store contents. A current valid grant is not evidence of a sufficient wallet signature; F9 remains independently mandatory. A `ReservedAttempt` is a durable scoped row, never itself a secret or signing credential; its expiry is the minimum of reviewed quote, consent, operation, policy, authority and applicable evidence expiry. An immutable durable dispatch record and actual execution lifecycle are separate from the returned projection. Restrict writing authoritative records to the service role; no client mutation. No production use if any state/clock/store integrity unknown.

State progression of an attempt (authorization state vs chain settlement; names proposed):

| State | Permitted transition and budget behavior |
| --- | --- |
| No attempt | Grant observed quote-specific consent, no financial effect. Atomically reserve+consume into reserved. Failed check => no attempt and no debit; log denial. |
| Reserved | Count k and hold A immediately. Recheck fence/version/authority/freshness, simulation and effect/message commitment before handoff. If refused/cancelled before any possibility of effect and authoritative no-dispatch fence established, terminal no-effect (C increases by proven zero, H released, k unchanged). Consent stays consumed; no resurrection. |
| Handoff / submission intended | Durable intent before letting downstream signer/dispatcher act. Reservation stays; one attempt identity and fence. Crash/timeout after boundary or possible external handoff => outcome unknown; reconciliation-required, not a new attempt. A wallet rejection is no-effect only if verified no submission/transfer possible; a user timeout alone is not proof. Once an externally held signable message may have escaped, neither a lost callback, local revocation nor local expiry proves no-send; the downstream lifetime/fence and authoritative chain evidence must resolve the possibility of its effect. |
| Submitted / progress | Record public transaction/operation identity, observation and commitment, never mark settled solely from RPC acceptance, provider success response or confirmed. No release or second effect. Byte-identical retransmission, if owner/F6 explicitly allows and qualified as same still-valid identity, is transport-only, constrained by a persisted send quota and expiry, not another use of consent; no rebuilding, new signature, fee alteration or new attempt while unresolved. Default deny retransmission without that policy. |
| Awaiting reconciliation | Maintain hold A even across restart, cancellation, timeout, status null, expiry, chain fork or missing evidence. F4 determines actual stage and whether any further effect is allowed. Surface status with reason/receipt reference; allow reads and observation, no automatic economic retry. |
| Terminal reconciled | F4 authoritative evidence binds exact attempt and finality, actual gross outgoing by payer/asset including failed gas; atomically record C += actual, remove H=A and set terminal; exactly once. If actually no effect, require terminal proof including any possible fee. Known partial/shortfall or over-cap freezes/needs reconciliation; do not present success or automatically complete another trade. Return unused/residual facts only from evidence; gross budget not credited by refunds. New attempt requires explicitly permitted step and fresh consent within original limits. |

If attempt data, idempotency record or reconciliation projection missing/corrupt, do **not** recreate an empty budget. Recover from durable authoritative history or deny and alert. Crash points to test include before atomic commit, lost reply after commit, after handoff intent but before external call, after external call before receipt, after terminal receipt before budget projection and after projection before reply. Replaying terminal receipt must not release H again or add C twice. Do not assume exactly-once across database and network; resource-side effect verification, a persisted identity, no second effect while unknown and recovery are mandatory. F4 is required before real dispatch, F6/F9 before any signature. Boundaries use a shared transaction/barrier or equivalent formally reviewed fencing across authorization, operation/lifecycle and dispatch; independent check-then-act stores are unsafe.

### 4.7 End-to-end sequence and outputs

1. Thin API resolves authenticated account/mode/project, initializes or retrieves existing logical operation, checks distinct read/draft/consent/claim capabilities. Server-issued operation id and initial review define retry policy; user can't initialize another budget for the same pending effect. Prompt 07 still returns 501 until F3 plus requisite guards are ready. Read-only quote requests cannot move money or set consumption.
2. Resolve approved fee sheet, provider route/config/mint state, F1 math/F2 native prediction, chain identity and evidence; classify any missing/stale fields. Bind exact-in/out/final-fill basis and normalized effect branches. F2 supplies qualified gross/net and all fees; don't recompute them with Bark percentages. F6 estimates message fee/rent and verifies plan commitment in non-mainnet environment; use actual relevant transfer/program evidence, not defaults. Payer caps and funding/authority requirements from immutable version. If source returns synthetic, stay synthetic.
3. Compute waterfall deterministically, project all nine categories and exact costs/limits/receipts, validate conservation, stage and applicable evidence. Build a candidate review and immutable economics/intent digest; retain a reason-coded preview/refusal for unknown or unavailable routes. This is not yet the final authorized quote. F6 freezes the plan/message and semantic manifest against the intent digest (not a not-yet-created quote hash).
4. Before serving the final review or granting consent, simulate the exact intended unsigned message in its bound context (LiteSVM/localnet first; devnet only controlled tests; no blockhash replacement for the exact simulation). Record message and plan digests, state/commitment, expected vs simulated payer/recipient/vault deltas and fees, failure path, logs/evidence with privacy limits; no broadcast. Missing/mismatched/incomplete deltas => review not ready; successful simulation never grants authority or proves future success. Freeze and persist the final canonical quote over immutable plan/effect, simulation/evidence and served disclosure content digests; F12/F9 render that exact version with all required content. F9 binds the resulting consent ID and review hash in its separate signing-request digest after the grant. No circular plan↔quote or consent↔quote digest; no display-only calculation of official fee/receipt. Revalidate against qualified fresh facts before consumption/handoff; changed bound terms require new quote/review.
5. Grant explicit review consent on current hash. At consume, atomic gate as in 4.6; deny on any unknown/revocation/expired/partial/unreconciled status. A duplicate returns original result reference or reconciliation-required for unknown; no second permit, even if client submits new key with same consent. Business errors are typed (use prompt 07 envelope; scope failure unauthorized, malformed invalid, stale/changed review-required, budget-exceeded, unsupported frontier-pending, unknown outcome reconciliation-required, store unavailable denied; don't claim failure/no debit when actual outcome unknown).
6. F6/F9 independently verify exact authorized semantics, message and signer; enforce route-level caps and recipients in actual transaction, recheck lifetime and simulated/evidence assumptions. F9 must commit its one-use possible signing/handoff marker inside the shared F3/F4 fenced attempt before any external signer invocation; attach public transaction identity once known, verify identical signed message and perform qualified signed simulation without hash replacement as a separate pre-dispatch check. A signed simulation is already a possible external exposure, so the reservation stays held. No real signing/send in F3. Hand off only fenced nonbroadcastable attempt metadata in initial synthetic harness. Real execution requires approvals in section 7 and evidence that every possible effect conforms, not merely SDK quote result. If change, new quote/consent within same operation budget after no-dispatch proof or reconciliation.
7. F4 reconciles actual source debit, fee legs, destination receipt/spendability, outstanding reserve and staged operations. Store separate confirmation and finality observations, per-payer/asset gross movement (not only balance netting). Unknown blocks release/second effect; confirmed is progress. Compare against committed attempt constraints; discrepancy freeze and support reference. Persist reconciled actual costs separately from quote; F5 consumes actual fee event refs, asset, source/fund class/recipient, sheet and exact basis after verified finality. No revenue from restricted support, gross provider fees, unearned forecast or liquidity principal; F5 separately handles allocations/carry. Support/paper/discovery see allowed read projections only, no authorization elevation.

## 5. Invariants and property tests

Use `node:test` with existing `fast-check` dev dependency. Independent reference oracle takes exact rational stage bases and transfer/effect rows, not outputs produced by `computeWaterfall`. For small integer domains enumerate all admissible output/charge/attempt choices; for large use cross-multiplication and integer ceiling/floor. Generate arbitrary bigint values including >2^53, provider range limits and one-unit edges; use deterministic seeds and shrink failures into regression fixtures (`synthetic: true`, filename `.synthetic.`). No private keys or real public addresses as test identity; test account identifiers only. All examples below are synthetic and defensive checks.

| # / test name | Precise invariant | Generator / scenario | Expected counterexample on violation | Layer |
| --- | --- | --- | --- | --- |
| 1 `waterfall_unique_charge_conserves_per_asset` | Every admitted transfer charge counted exactly once, allocations sum to its parent in same asset, gross=principal+input-withheld, net=gross receipt−output-withheld, separate additional/reserve debits included once. No cross-asset/payer offsets. | Random grouped/flat/native fee rows with explicit parent+shares, input/output side, 1–4 assets and payers, permutations of unordered rows; native allocation included vs added; mixed decimals. | Native total 10 and its 7+3 children charged 20, or output withholding 5 charged again to input; 1 token added to 1 lamport; sponsor gas charged to user. | unit + property |
| 2 `aggregate_rounding_exact_monotone_net` | In common-base stage with b<D, F=ceil(G*b/D), allocation exact per tie policy, every component floor or ceil of its fraction, zero rates zero, G−F monotone and ≥0; nonzero trade must yield positive principal/receipt. Candidate inverse delivers requested N and predecessor doesn't. | Gross 0/1/9999/10000/10001, divisibility/remainders, tied/zero rates, sum near 9999, randomized tiny and enormous integers, min/max and invalid denominator/negative/out-of-range, sequential stage inversion. | Gross 10001 charged 84 instead of 81 at 80 bps; gross 1 silently treated as positive net after rounding; one dust unit to zero-rate recipient; floor on total instead of ceil. | unit + property |
| 3 `illustrative_gross_1000_exact` | Exact fraction 17/2500 and effective 49949/6250000, at six decimals separate fees and net per section 4.4; same-base alternative 80 bps distinct, two-decimal payable rounding distinct. | Fixed gross and planning rates; random permutations of unordered components, explicit sequential vs common stages, alternate decimal resolutions. | $6.80 mislabelled 0.68 of gross; sequential total displayed/charged as $8.00; $7.99184 exact integer paid in two-decimal units without rounding; example represented as approved provider quote. | unit + property |
| 4 `fee_sheet_explicit_evidence_no_unknown_zero` | Versioned approved policy required for every real category; known zero/N/A distinguished from unknown/unavailable. Observed hash and scope match selected action/route/asset/interval. Unknown/unbounded necessary field cannot yield reviewable/permit. | Remove/replace every evidence and applicable field independently, invalid policy interval, version collision, stale slot, provider failure, synthetic vs observed, ambiguous allocation/unsupported mode. | Missing provider line assumed 0 and quote accepted; unknown gas interpreted as [] or invalid fee-sheet version still accepted. | unit + property + API integration |
| 5 `cost_class_and_payer_caps_cover_outcomes` | For every feasible branch and payer/asset D_s≤A; nonrecoverable potential bound covers expense but not additive duplicate of committed cost; reserves segregated from principal, no netting receipts/refunds, output-side deduction not added to input debit. Creation curve backing never demanded upfront. | Generate success/failure/partial branches, sponsor, previously existing vs created account, reserve recovery conditions, direct pool vs curve creation, branch overlap and unknown close authority. | Missing 30 reserve from A or charging it both as fee and reserve; cap 1000 while gross input 1000 plus fee 8; creator asked for 25,000 quote-equivalent curve backing. | unit + property + model-based |
| 6 `service_referral_not_extra_and_fund_classes` | Referral allocations ≤ service share and combined integer distribution exact; creator-share and programme amounts distinct; no unsupported reward charge or allocation from protected principal. Quotes do not create ledger entry/earnings. Marketplace read type has no Bark-native creator/restrictedSupport fields. | Approved synthetic shares 0, exact remainder/ties, referral+creator splits and malformed external policy, paper/live, venue-only market previews. | 60 bps service plus added referral user take; payout from restricted support to operating bucket; quote creates entitlement; market quote with native support fee. | unit + property + type tests + harness |
| 7 `quote_hash_domain_canonical_sensitive` | Equal semantically typed normalized inputs produce identical canonical bytes/hash; every distinct binding/economic term changes hash or rejects malformed input; no unknown omitted, no v1/v2/domain or mode conflation. | Recursively permute keys, reorder unordered canonical vectors vs ordered stages, mutate every leaf and content behind refs, huge bigint wire, duplicate JSON keys, invalid Unicode/encoding cases, missing optional/required, string/number mismatches, unknown extra. | Changed fee basis, project, genesis, payer/fee recipient, min receipt, provider program, authority or retry cap retains accepted hash; malformed decimal parsed as same safe amount while another component interprets differently. | unit + property (schema, digest and cross-language test vectors) |
| 8 `no_detached_mutation_or_cross_quote_consent` | Store-held canonical quote bytes, scope and consent immutable; consume only matching active reviewed ID/hash and exact independent scope. Mutating original client/adapter objects or replacing a referenced record cannot modify permitted effects. Fresh review for all change, including economic improvement. | Persist review then clone/mutate each amount, recipient, nested authority, policy/generation, expiry and operation; switch 2 valid quote ids on same terms or hash from different quote; reissue same id with changed terms. | Original hash approved after fee recipient changes while total equal; distinct quote with equal price reuses consent; alias object mutation changes allowed limit without new hash. | unit + property + API |
| 9 `consent_time_height_and_revocation` | issue≤grant≤now<min expiry; valid known chain height≤last valid; active policy, quote and authority generation at grant, atomic reservation, pre-handoff and dispatch. Consumed/revoked/expired consent never becomes unconsumed. | Boundary now−1/now/now+1, exact last height vs +1, unknown clock/height, generation/policy revoke between steps, rollback/untrusted clock, stale proof after simulation. | now==expiresAt accepted; later height accepted due wall clock; account recovery resurrects prior consent; reverted client timestamp bypasses expiry. | unit + property + model-based (fake clock) |
| 10 `no_authority_by_association` | Only trusted principal with eligible mode, scoped action/account, independent reviewed grant and signer authorization can reach corresponding permitted step; paper/synthetic permits never dispatch real effects. F3 cannot grant signer authority. | Distinct account/role/scope/action/project/mode, absent auth, read/draft/support/subscription/wallet-only context, unknown payer association, claim consent used for swap, simulated output. | API key with read/trade but no affirmative quote-review or paper consent yields live attempt; wallet connection grants payment from sponsor. | property + API integration + type tests |
| 11 `single_consumption_linearizable` | Regardless of concurrent reservations, at most one attempt and k increment/hold per consent and exactly one allowed in-flight protected step; consumed record never reused. | Barrier-start 2/10/100 concurrent workers, identical/different request keys, different consents for same operation, separate processes for selected store, two distinct operations sharing payer funds/sponsor budget, event ordering, restart, injected failures near commit. Compare complete history to serialized reference. | Two successful attempt rows for one consent, or two different consents reserve same step before first reconciled; CAS loser gets permit; duplicate grants for same review; two otherwise valid operations reserve a shared balance beyond available funds. | model-based + real store concurrency/integration |
| 12 `idempotency_key_payload_binding` | Same scoped key+digest replays original durable result/status without new permit; same key+different payload conflict; new key doesn't bypass consumption; no cross-account information leak. | Key and payload repetitions with reordered wire fields, missing key, different principal/mode/command payload, lost response/restart, pending attempt; adversarial ordering. | Duplicate HTTP call consumes again or exposes other account receipt; retry with changed amount but same key starts another attempt. | unit + integration + model-based |
| 13 `aggregate_retry_budget_monotone` | For every admitted reservation and expected bounded effect C+H≤B per operation/payer/asset, k≤N; actual observed over-cap evidence is recorded without clamping and must freeze the operation, no new permit; every next A checked with both counters; immutable original bounds and lineage across fresh quotes/consents, no refund credit. Holds converted to actual once; k never decreases. | Event sequences with caps equality/+1, separate gas asset, sponsor, failed charged gas, finalized recoverable reserve/refund, partial fill, cancel/reopen, new keys, fresh quotes, repeated receipt. Include section 4.4 retry vector. | 2nd attempt G:41 allowed when B=50 and first spent 10; refund of 30 resets spent; third attempt with maxAttempts=2, new quote resets k. | property + model-based + store integration |
| 14 `unknown_prevents_second_effect` | Any unresolved possible dispatch or conflicting step denies further economic effect; expiry, null status, confirmed or cancelled display cannot release holds; release only terminal verified evidence/no-dispatch fence, no double-release. | Arbitrary event prefixes and permutations (submit, timeout, null status, confirmation, fork, reconciliation mismatches, finalized receipt, interrupted storage, duplicates), process death at all state transitions. | Timeout then new transaction signed while initial outcome unknown; confirmed receipt releases H; crash restores empty operation; terminal receipt replay adds/credits twice. | model-based + fault injection + harness; LiteSVM/localnet for actual transaction outcome |
| 15 `native_limits_match_gross_and_net` | Qualified actual effects cannot exceed any payer/asset bound or violate successful minimum net receipt, destination/authority or program commitment. Failed/partial outcomes reconcile exact gas/debit/locks; any unsupported limit => deny before effect, on discrepancy stop/record truth. | F2 native vectors both directions exact-in/out, fee-side variants, threshold partial and unused cap, mint transfer-fee/epoch change, priority fee/creation account change, fee/recipient config drift, expired blockhash, simulation failures. Compare every integer and recipient to actual test evidence. | Provider net input ≤ cap while gross wallet debit cap+1; min at intermediate hop but recipient receives less; new tip or reserve not in hash; fee recipient swap accepted; failed transaction recorded zero gas. | unit adapter + LiteSVM/localnet/devnet + independent reconciliation |
| 16 `plan_and_identity_remain_fenced` | No attempt handoff or permitted dispatch after bound policy/authority/plan version changed or lost fence, no extra instruction/unapproved account authority, no replacement effect from same consent; before possible send a stale worker must refuse. | Controlled test plans, compare qualified message vs committed semantic effect, mutate approved role/amount/extra transfer/fee payer, concurrent cancellation/revoke/lease takeover, signer rejects or times out; test externally handed-off message with lost callback remains unresolved rather than assumed cancelled. No real transaction or keys in F3 tests. | Worker resumes invalid old fence after successor reserves; altered plan accepted because quote still valid; second signature using same consumed consent. | model-based + F6/F9 interface integration + non-mainnet qualification |
| 17 `finalized_actuals_only_and_replay` | Ledger-facing facts strictly actual reconciled eligible fees, event/effect idempotency, exact asset/payer/recipient, fund class and sheet/rule reference; no projection/simulation/confirmed accrual. Quote history never overwritten by settlement. | Reordered observations and duplicate receipts, synthetic/confirmed/finalized, contradictory deltas and missing actual gas/fee, partial migration, withheld transfer and reserve return. | Duplicate ledger event produces paid twice; predicted creator fee treated as earned; failed transaction's fee absent from actual budget; observed source debit treated as destination spendability. | property + F4/F5 contract + harness/localnet |

Every named rule in prompt 03's `test/stubs.test.ts` maps to these tests; don't delete old denial behavior for unsupported branches while replacing todos. Extend existing structural/hash/schema test suites, not just type casts. Add scenario fixtures for contradictions/unknowns and `not-covered` outputs. Gate G3 test proposal: ≥10,000 generated arithmetic cases per seed across ≥5 recorded seeds, ≥1,000 model histories per seed with up to 100 steps, and ≥100 barrier/fault-replay runs per concurrency configuration (including separate workers for selected persistence). These are proposed review minima, not statistical proof or actual completed tests. Also exhaust small fee and retry domains, run independently authored oracle and model, save minimized counterexamples with exact reproducer seed, record covered provider cases and no-effect cases separately. F2/F6 own provider qualification corpus and actual native test evidence; no corpus yet means not-covered. Any unexpected discrepancy, false accept or budget/authority counterexample blocks G3. Test counts and exact qualification budget subject to reviewer and owner gate (OPEN F3-O12/O15).

## 6. Failure modes and security risks

Likelihood is an initial qualitative design triage (high means routine exposure, medium plausible, low uncommon but possible); empirical frequencies are **OPEN F3-O15**. All tests here are defensive, use synthetic identities and isolated systems. Any authorization/budget violation is a release blocker regardless of triage.

| Threat or failure | Impact | Likelihood (design estimate) | Mitigation | Detection |
| --- | --- | --- | --- | --- |
| Rounding drift, large integer overflow, fees applied on wrong base or independent ceil | Overcharge, insolvency, wrong final fill | High | Exact rationals, bigint and adapter width checks; fee stage witness, approved rounding and independent oracle | Invariants 1–3, native integer parity, min/max boundary corpus |
| Double native fee collection or authoritatively unknown fee silently zero | Hidden all-in expense; insufficient balance/net reserves | High | Explicit native parent allocations and effect IDs, N/A distinct; fail closed on missing cost | Invariants 1,4,5; cost conservation and unknown injection |
| Same total but changed fee split/recipient, treasury or sponsor | Redirected funds, loss to claimant or restricted fund | Medium | All recipient/authority/payer and sheet bytes immutable and hashed, re-read authoritative destination before effect | Leaf mutation review tests, reconcile per-recipient deltas |
| Consent replay or cross-quote/account/mode reuse | Unauthorized duplicate/cross-user effect | High | Trusted scoped grant, domain/operation hash, single-use unique CAS, idempotency conflict and deny unknown | Invariants 7–12, audit duplicate IDs and scope mismatches |
| Race across duplicate requests, separate consents, stale workers or API retries | Duplicate debit or over-budget effects | High | Atomic reservation+consumption+intent, per-step barrier, fencing/outbox and resource-side verification; no replacement effect while unresolved | Barrier and process-restart suite, model histories, attempt/hold uniqueness |
| Mutation of reviewed object after validation or stale quote | Changed terms, invalid consent, misbound message | High | Typed canonical bytes, deep snapshot, content-addressed children, recheck hash/version and plan before handoff | Invariants 7–9,16, mismatched plan/evidence audit |
| Partial failure, failed gas, provider success without receipt, chain progress lost | User retries while first debited; budget understated | High | Distinct progress/finality and gross outgoing holds, reconcile exact attempt, don't release on timeout, failed gas counted; freeze on discrepancy | F4 evidence gaps, cap violation alarms, invariants 13–17 |
| Unenforceable downstream limit, changed pool/mint/config between quote and execution | Slippage, debit cap or net receipt violated even with valid prior review | High | Qualified enforceable limits, verify mint extensions/authority/version, re-simulate if needed, deny route where actual cap/recipient constraint can't be enforced | Native parity and drift tests, observed deltas, mismatch incident |
| Upstream SDK/program/IDL, runtime or fee schedule upgrade | Wrong semantics/decoding or rounding; new charges/authority | Medium | Pin artifacts and runtime account/executable identity, invalidate affected route/consent, quarantine and requalify instead of auto-updating | Deployment/config digest drift monitor, parity suite before re-enable |
| Key/authority loss, wallet session or support impersonation, revocation/recovery | Unauthorized financial effect, compromised account | Medium | No credentials in quote, F9 independent authority and generation, re-review after recovery, explicit scoped signer gate, support no trading rights | Auth/role contract tests, redacted audit revocation events, F13/security review |
| Payer balance or sponsor budget races across operations | Rejection/expense, sponsor overspend | Medium | Verify payer entitlement and gross funds inclusive of other active holds; sponsor budget fence, no implicit reimbursement | Simultaneous operation tests, balance/reservation reconciliation |
| Missing/corrupt persistence, restart or store replica inconsistency | Lost single-use bit/aggregate history | Medium | Durable transaction and authoritative replay; missing/corrupt never empty budget, deny until integrity proven, tested backups/fencing (Q08) | Crash/restart test, recompute projection from immutable events; liveness and discrepancy monitoring |
| Forged/stale provider observations, wrong source/cluster or mismatched snapshot | False assurance, incorrect cap/receipt | High | Independent qualified evidence, cluster/genesis and freshness match, attested content, conflicting evidence deny, no trust in client payload | Source/version/slot mismatch, adapter parity, synthetic environment refusal |
| In-flight quote cancellation, blockhash expiry or signature status cache miss mistaken for definite failure | Unsafe second effect or lost recovery | High | Local review expiry only blocks new permission; preserve hold until F4 actual/no-effect evidence | Invariants 9,13–14, null status and delayed receipt simulation |
| Unbounded precision/schema DoS, ambiguous wire types or unknown field | Latency/inability to deny safely; hash ambiguity | Medium | Strict limits/typed canonical codec, reject duplicate/unknown keys/unsafe metadata, rate-limit (Q03/prompt 07) before expensive computation, no partial approval on timeout | Large malformed input rejection, bounded-resource tests, canonical vectors |
| Confusing nonrecoverable fees, recoverable reserve, pool principal or spread | Misleading disclosure/operating revenue or unauthorized funds use | Medium | Cost split phase and presentation, segregated classes, explicit recovery rights, minimum net receipt and separate aggregate cap; no principal-as-fee, no impact-as-transfer | Disclosure completeness and F12 review, fund class/type tests, F5 audit |
| Idempotency/audit privacy leak | Reveals another user's wallet association or authorization info | Medium | Scoped lookup, minimal reference payloads; redact logs, reject secret/signed tx fields; retention Q05/Q09 | API cross-account tests, log scanning with synthetic sentinels, privacy review |

## 7. Build plan for the Opus implementer

The following estimates are engineering size, not commitments or release dates; review after branch inspection (OPEN F3-O15). Do not begin real implementation by selecting a production fee sheet; synthetic work is allowed while Q03 hard-blocks completion. Keep F1/F2, F4 and F5 interfaces distinct; no new runtime dependencies or broad package rewrite.

1. **Contract diff and gate baseline (~0.5–1 day).** Inspect prompt 03 handoff and actual branch state, all call sites and F1/F2 doc; record limitations and actual hashes. Keep current 501/fail-closed defaults. Agree with F4/F5/F6/F9 on operation IDs, authoritative reconciliation, gross/net meanings, per-payer limits, signer plan and fee lineage. Define scope of old-schema read-only compatibility. DOD: map every prompt and F3 rule to a contract/test; no new authority from existing packages.
2. **Fee policy and exact arithmetic (~2–3 days).** Add versioned sheet schema/repository with explicit synthetic policy and denied unapproved path. Pure normalized calculation, input/oracle validation, aggregate ceil, deterministic allocation, sequential fixture, provider facts including included/native fee line IDs, multi-asset/payer outcome caps and cost classifications. Wire F1 synthetic arithmetic once (not an extra fee); keep real provider mode denied until F2 evidence. DOD: invariants 1–6, illustrative numeric vectors exact, reject explicit unknown and impossible bounds; reviewer independently computes example and integer edges, no float and no duplicate charge. Owner must resolve Q03-A–D before production policy.
3. **Versioned quote review and consent schema (~1–2 days).** Strict typed wire codec/schema, complete immutable reviewed payload, canonical digest, effect and authority bindings, versioned projection/render contract, store grant and supersession/revocation. Separate synthetic/live namespaces. Define and review clock/expiry, authenticated scope derivation, API request/response contracts. DOD: invariants 7–10/12, malformed/changed/expired/mixed scope never grants new attempt. All prompt 03 fields still represented; no new route can bypass disclosure. Review by F12/F13 on completeness/authority, owner Q02/F3-O7 before real permission.
4. **Atomic store and retry model (~3–5 days reference implementation and tests, additional production persistence work OPEN F3-O8/O15).** Implement reference transactional contract with deterministic journal/replay, unique idempotency/consent/attempt identities, reservation and F4 barrier, effect intent, fence/read-projection; inject clock and fault boundaries. Use only reference test store while Q08 unresolved; actual selected durable store must pass same suite including separate worker processes, crash recovery, contention, stale worker and failover. DOD: invariants 11–14/16, exact cap including failed gas/reserve, no reuse and no second possible effect while unknown; no detached in-memory "consumed" return as authority.
5. **Adapter/runtime and API/harness integration (~2–4 days for synthetic interfaces; real route qualification depends on F2/F4/F6/F9).** Keep server handlers thin; scopes/idempotency/unknown outcome and no secret input. Wire prompt 13 synthetic scenarios (changed recipient, expired consent, double-submit, unknown and interruption, abandoned/direct/curve), F4 reconciled cost projection and F5 handoff. Ensure market/paper/support/read modes don't get money movement or invented fee fields. Add adapter contracts and nonbroadcastable plan/effect verification integration; qualify F6 actual runtime constraints on local/test cluster only to cover invariants 15–17. DOD: no mixed-mode authorization; successful simulated quote produces expected immutable receipt/permit metadata only; mock not-covered clearly printed; no signed transaction or mainnet send in F3.
6. **Independent review and G3 (~1–2 days plus fixes; do not self-certify).** Reviewer model distinct from author implements independent rational and authorization state model with no reuse of money-critical helpers; compare generated vectors, inspect entire accounting/authorization paths. Security reviewer evaluates concurrency/atomicity and resource/recipient/authority binding, crash ambiguity, provider/SDK drift and abuse of all interfaces. Re-run repository gates `npm run build && npm test && npm run test:system && node scripts/e2e.mjs && npm run typecheck` on implementation branch, record counts, seeds and failing vectors. Actual runtime test coverage separately reported, no fixture treated as observed settlement. No commits/push or implementation in this design pass.

Handoff to reviewer: versioned contract/schema diff and migration/expiry plan; all resolved policy decisions and fee-sheet byte digest/approval; mapping of native fee/effect stages and recipient authority proof; oracle spec and minimized exact-rational vectors including illustrative 0.68%/0.799184%; generated property/model seeds/counts and counterexamples; atomic transaction/isolation protocol and store contract results (actual persistence, multi-process plus injected crashes); lease/fence/reconciliation proofs; consent and idempotency history for each race outcome; serialized sample disclosure and canonical digest vectors; actual runtime/program/IDL/SDK qualification manifests (or not-covered); dependency licence inventory, unresolved question register, no-mainnet audit and tests. F13 reviews secret handling and scope, F4/F5 review actual-gross/finality and ledger handoff, F6/F9 independently verify actual execution authority; do not hand a reviewer only passing unit tests.

Acceptance bar from FRONTIER-WORK G3: precise illustrative arithmetic, no consent reuse/no cross-quote use, retry bound and concurrent behavior proven by property tests plus race/crash tests and independently reviewed reasoning; exact all-in totals by denomination; no changes of economic terms or recipients without review; all unsupported conditions closed. G3 requires owner-approved Q03 and independent review findings resolved (or explicitly recorded owner disposition that never waives the safety invariants). Distinguish code written, tests passing, independent review and production-ready. Offline/synthetic G3 precheck can pass while full G3 blocked; it is not release. No enablement without applicable Q01/Q02/Q03/Q08/Q09 decisions, F4/F6/F9 and relevant F5/F7/F8/F10 downstream guards, F12 disclosure, F13/security and F14/legal gates and owner explicit approval. Any actual deployment evidence gap, unresolved economic/authority question or unqualified dependency leaves that route non-executable. Mainnet signing and funds are separately prohibited pending explicit owner approval.

## 8. OPEN items and sources

This design's decision IDs are local to F3; do not conflate with F1/F2 doc's O-numbers. All [PREFERRED] values and proposed mechanisms remain synthetic or recommendations until the listed decision is closed.

| ID | Question/evidence needed to resolve | Resolver and gate |
| --- | --- | --- |
| F3-O1 / Q03-A | Actual approved sheet per action/route (curve vs graduated pool vs direct pool vs venues/claim), common/sequential/native layers, rate/basis/order/asset/cap/minimum/activation and any bounded variable cost policy? Which categories demonstrably N/A? | Owner with F1/F2/F3/F5, hard G3 |
| F3-O2 / Q03-B | Confirm aggregate/components vs provider rounding, allocations, tie order and dust/minimum trade, capped/tier rules/inversion, entitlement carry precision and rounding responsibility; approve exact integer semantics. | Owner, F1/F2/F3/F5; G3 |
| F3-O3 / Q03-C | Payer/beneficiary addresses/authority and fee routes, creation and gas/sponsor funding, reserve recovery and close/refund recipient, LP retained fee vs principal, migration deductions from gross/net liquidity, fund segregations? How approved and revoked? | Owner, F2/F5/F7/F10/F9; G3 and route gate |
| F3-O4 / Q03-D | Actual rewards/referral/subsidy budget, charge and conversion permissions, claim and beneficiary policies, asset valuation; any financing/bridge extension requires its own approved scope/limits, Q10 later. | Owner with F5/F14; G3 where applicable; otherwise disabled |
| F3-O5 / Q03-E | Max attempts/debit and operation lifetime by action, consent per attempt vs separately scoped authorizations, whether any same-message retransmission allowed and quota; handling of expiry/cancellation, explicit distinct follow-up/changed budget and continuation. No automatic replacements proposed. | Owner, F4/F6/F9; G3 |
| F3-O6 / Q01 | Select real route, mint/decimals/token program and native fee collection, exact input/output/partial fill and migration net treatment, runtime limits, provider timeout/beneficiary/settlement choices; verify current authority and enforce all payer/recipient constraints after transfer effects. Unsupported transfer-fee/hooks/durable nonce and v1 transaction messages excluded pending qualification. Qualify action enum expansion and exact message/simulation/consent binding for migration, protection and settlement jointly with F4/F6/F8/F10/F9. | Owner and F1/F2/F4/F6/F7/F8/F9/F10; route gate |
| F3-O7 / Q02 | Trusted account/identity/session/authority generation, wallet binding and revocation/recovery, scope/affirmative review proof and independently enforced signer policy; which parties can act as sponsor/payer? | Owner, F9/F13; no funded path before reviewed |
| F3-O8 / Q08 | Canonical stack/repository, durable transactional store, CAS/serializable and process-failure semantics, operation/lifecycle/dispatch fence, backup/recovery and isolation; chosen schema migration/production host. | Owner and storage/security reviewer; no merge into Bark Core or multi-worker authority before approval |
| F3-O9 / Q09 | Provider observations, freshness/source/coverage for quotes, effective config and balances, gas/rent and conversions/reference benchmark, clock and evidence trust, retention; permissible informational unknown vs complete execution evidence. | Owner and evidence/F2/F6/F13 reviewers; deny until applicable evidence complete |
| F3-O10 / Q04 | Conduct/anti-snipe taxes or timed charges and their approved applicable rule/bounds; if pump.fun retained, verify Block 0 rule from official IDL/provider and F6, not assumed from old repo decoder. | Owner and F11/F6; route disabled unless qualified |
| F3-O11 / Q05 | Counsel-approved eligibility/terms, privacy/retention, required disclosures and release conditions; no legal claims or public commitment yet. | Owner/counsel, F14; release gate |
| F3-O12 / Q01/03 | Deployment and executable/IDL/SDK digest compatibility, provider-specific integer rounding, included allocation and effective charge semantics; actual net receipt and max outgoing constraints in all qualified scenarios, partial failure/cancellation/fee updates; test corpus parity not yet observed. | F2/F6 and independent reviewer; G3 real-route gate |
| F3-O13 | Per-artifact licence and notices, transitive licence review, approval for any SDK imports, Raydium IDL redistribution or licence decision; no eligible MIT Raydium SDK established. | Owner/licence reviewer; F2/F6 dependency gate |
| F3-O14 | Full source vision `BARK-VISION-2026-12-03.md` is referenced by supplied prompts but not found in supplied inputs/repo or searched code tree. Resolve any omitted vision tags/fee decisions against owner-approved vision; no invented values. | Owner/vision custodian; before final policy approval |
| F3-O15 | Confirm reviewer/owner acceptance of proposed corpus sizes, test environments and budgets (including failed-effects test costs); size estimates and risk likelihoods are provisional, require measured store/provider results, release risk review. | Owner/G3 independent reviewer, F13 |

### Sources checked on 2026-12-03

Local specifications (read 2026-12-03; no external URL): `/home/bark/code/recon-prompts/{FRONTIER-WORK,BLOCKING-QUESTIONS,README}.md`, prompts 00–13 (especially 01,02,03,04,06,07,09,10,11,12,13); `docs/frontier/curve-engine-and-final-fill.md`; current `docs/{fee-routes,order-entry,execution-gates,execution,write-path,launch-write-path}.md` and the package files named in §4.1. Read recon-loop commits `6406744` (prompt 03), `bed2b9996e9350d1b31d2cb1726fbccac4d9e5f8` (prompt 04) and handoff/lockfile/actual stubs at latter commit. Local files establish intended program behavior and constraints, not current on-chain facts.

Primary sources below were checked using official documentation, registry and published SDK/IDL artifacts; no on-chain deployment or test transaction was performed. IDL versions and program addresses are published interface facts only. SDK tarballs inspected for MIT terms and version; SDK qualification still OPEN. All refs below checked **2026-12-03**, not version-latest instructions to auto-update.

| Ref | Source URL | Checked | What verified |
| --- | --- | --- | --- |
| M1 | <https://registry.npmjs.org/@meteora-ag%2Fdynamic-bonding-curve-sdk/2.0.1>; <https://registry.npmjs.org/@meteora-ag/dynamic-bonding-curve-sdk/-/dynamic-bonding-curve-sdk-2.0.1.tgz> | 2026-12-03 | DBC SDK 2.0.1 MIT metadata, packaged licence and IDL. |
| M2 | <https://raw.githubusercontent.com/MeteoraAg/dynamic-bonding-curve-sdk/a13081cb03131fc12a36eb6c4ebd04235ca5824b/packages/dynamic-bonding-curve/src/idl/dynamic-bonding-curve/idl.json>; <https://github.com/MeteoraAg/dynamic-bonding-curve-sdk/blob/main/packages/dynamic-bonding-curve/README.md> | 2026-12-03 | Published DBC IDL v0.2.2, address/instructions/accounts/events, SDK deployment list. |
| M3 | <https://github.com/MeteoraAg/docs/blob/main/developer-guides/dbc/program/accounts.mdx>; <https://github.com/MeteoraAg/docs/blob/main/developer-guides/dbc/program/instructions.mdx> | 2026-12-03 | DBC pool/config, fee and transfer-fee modes/recipient authority caveats. |
| M4 | <https://registry.npmjs.org/@meteora-ag%2Fcp-amm-sdk/1.5.1>; <https://registry.npmjs.org/@meteora-ag/cp-amm-sdk/-/cp-amm-sdk-1.5.1.tgz>; <https://github.com/MeteoraAg/damm-v2-sdk> | 2026-12-03 | DAMM v2 SDK 1.5.1 MIT metadata/packaged licence; SDK deployments and licence distinction. |
| M5 | <https://raw.githubusercontent.com/MeteoraAg/damm-v2-sdk/10e8ca3171e467265438bad0de234f5e487c962d/src/idl/cp_amm.json> | 2026-12-03 | DAMM v2 IDL v0.2.5 address, swap and position claim, accounts/event. |
| M6 | <https://github.com/MeteoraAg/docs/blob/main/developer-guides/damm-v2/program/accounts.mdx>; <https://github.com/MeteoraAg/docs/blob/main/user-guides/how-to-use-damm-v2/damm-v2-pool-detail.mdx> | 2026-12-03 | Pool fee/config modes, dynamic/base fee, fee allocation and collection/compounding. |
| R1 | <https://github.com/raydium-io/raydium-docs-v1/blob/main/reference/program-addresses.mdx>; <https://docs.raydium.io/reference/program-addresses> | 2026-12-03 | LaunchLab and CPMM program address lists. |
| R2 | <https://raw.githubusercontent.com/raydium-io/raydium-idl/e7e0c96fe77bcf6a020b84a44c47a722aac8e359/raydium_launchpad/raydium_launchpad.json> | 2026-12-03 | LaunchLab v0.2.0 public IDL and trade/claim/migrate interfaces. |
| R3 | <https://github.com/raydium-io/raydium-docs-v1/blob/main/products/launchlab/platform-config.mdx>; <https://docs.raydium.io/products/launchlab/instructions> | 2026-12-03 | LaunchLab platform/creator/protocol fee configuration and published instructions. |
| R4 | <https://raw.githubusercontent.com/raydium-io/raydium-idl/e7e0c96fe77bcf6a020b84a44c47a722aac8e359/raydium_cpmm/raydium_cp_swap.json> | 2026-12-03 | CPMM v0.2.0 public IDL accounts, exact-in/out instructions and event. |
| R5 | <https://github.com/raydium-io/raydium-docs-v1/blob/main/products/cpmm/fees.mdx> | 2026-12-03 | CPMM trade fee allocation, creator fee and collection-time splits. |
| R6 | <https://registry.npmjs.org/@raydium-io%2Fraydium-sdk-v2/0.2.87-alpha> | 2026-12-03 | GPL-3.0 SDK v0.2.87-alpha, excluded. |
| S1 | <https://solana.com/developers/docs/core/fees/fee-structure> | 2026-12-03 | Network charge, priority rounding and executed-failure fee. |
| S2 | <https://solana.com/developers/docs/rpc/http/getfeeformessage> | 2026-12-03 | Exact message fee lamports or null. |
| S3 | <https://solana.com/developers/docs/core/transactions> | 2026-12-03 | Transaction fee payer/signature/message, atomic instructions and failure charge. |
| S4 | <https://solana.com/developers/docs/rpc/http/getminimumbalanceforrentexemption> | 2026-12-03 | Size-dependent lamports, no implied refund authority. |
| S5 | <https://solana.com/developers/docs/tokens/extensions/transfer-fees> | 2026-12-03 | Token-2022 mint/account extensions, withheld fee, updates and authority. |
| S6 | <https://solana.com/developers/docs/rpc/http/getlatestblockhash> | 2026-12-03 | Recent blockhash and last valid height. |
| S7 | <https://solana.com/developers/docs/rpc/http/simulatetransaction> | 2026-12-03 | Simulation without broadcast, context, unsigned simulation not signature. |
| S8 | <https://solana.com/developers/docs/rpc/http/getsignaturestatuses> | 2026-12-03 | Signature cache/history and commitment evidence; absent alone insufficient. |
| S9 | <https://solana.com/developers/docs/rpc/http/gettransaction> | 2026-12-03 | Transaction response and metadata/delta evidence. |
| S10 | <https://solana.com/developers/docs/defi/finality> | 2026-12-03 | Finalized evidence for systems of record; Bark requires explicit finality. |
| T1 | <https://registry.npmjs.org/fast-check/4.11.0> | 2026-12-03 | MIT, locked version/integrity; dev property test dependency. |
| T2 | <https://registry.npmjs.org/pure-rand/8.4.2> | 2026-12-03 | MIT, locked version/integrity; transitive dev dependency. |

Immutable evidence checks (SHA-256 of fetched IDL bytes, 2026-12-03): DBC `63035b9a4a04b6a7f8fb9f81778275049c129a70d6f8bf6e08866516cf3da4cc`; DAMM v2 `7f5e5f5e9cab57cd208575dc53359676550e41ee0c19fc822560fe1062fd3ac5`; LaunchLab `963189409945069409f32e345d4adf2892e0b3ca1be504372577fe34a23c6cdb`; CPMM `1202f6dc8e1c3216598f2ad5c620b9aa8c64ac584563fafed68125c27fb6df81`. These identify public artifacts, not deployed executable bytes. Before any integration, pin exact SDK tarball, commit and IDL hashes and match qualification manifest to execution environment (F3-O12/O13).
