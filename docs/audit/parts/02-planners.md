# Pass 02 — Planners, order lifecycle, execution and wallet safety

Document-only review of the current checkout. `npm run build` succeeded before review. The reproductions below are offline arithmetic, lifecycle, adapter and data-validation checks with synthetic fixtures; they do not sign or send transactions or exercise an attack path. The compiled tests in the ten named packages passed (248/248); the additional launch and selected venue tests passed (81/81). `node scripts/index.mjs --check` passed. For inline JavaScript reproductions, run `node --input-type=module` from the repository root, importing the indicated exports from the corresponding `packages/<package>/dist/src/<module>.js` unless otherwise noted. Findings distinguish observed behavior from inferred consequences; a real integration/signer/sender is not assumed. No critical or high severity realized loss was demonstrated.

### PLN-001 [medium] Processed transaction is incorrectly expired and cannot reconcile
- Location: packages/execution/src/order-state.ts:194-196,230-253; docs/execution-gates.md:43
- Money-moving area: yes
- Repro: In a local state-machine test, `const r=new OrderReconciler(); r.register({requestId:'fixture',lastValidBlockHeight:20n,now:1}); r.markSigned('fixture','synthetic-signature',2); r.markSubmitted('fixture',3); r.applyChainStatus('fixture',{slot:100,err:null,confirmationStatus:'processed'},20n,4); r.expireStale(21n,5); r.applyChainStatus('fixture',{slot:100,err:null,confirmationStatus:'finalized'},21n,6).state`. Observed `expired`, even after the synthetic finalized observation; `inFlight()` no longer lists the order.
- Impact: Blockhash expiry bounds new inclusion, not confirmation of a transaction already observed processed. A user could be told to rebuild an order that actually landed, or lose track of a fill. Repeat execution/fund loss is an inference conditional on a sender using this state machine, not an observed on-chain event.
- Fix proposal: Separate unsubmitted quote expiry from submitted-order reconciliation; continue tracking observed processed transactions until authoritative resolution. Treat uncertain submissions as unknown rather than safe to repeat. Test processed before expiry followed by finalized after expiry, and separately test reliable confirmation of absence.

### PLN-002 [medium] Reconciler does not restore outstanding orders on restart
- Location: packages/execution/src/order-state.ts:82-110,256-260; packages/execution/src/order-store.ts:40-62,78-88
- Money-moving area: yes
- Repro: With a temporary fixture path, instantiate a `FileOrderStore`, pass it as `persister` to `OrderReconciler`, register a local synthetic order and advance its model state to submitted. Open a second `FileOrderStore` at that path and construct a new `OrderReconciler({persister:reopenedStore})`. Observed store size 1, but new reconciler `get('fixture')` is null and `inFlight().length` is 0.
- Impact: Persistence exists for display, but outstanding orders and duplicate-request protection disappear from the active model after a deployment/restart. This is an unknown-state risk for any future orchestration using this class.
- Fix proposal: Require a validated recovery snapshot from the persister, preserve request identity/history and resume reconciliation of every uncertain order. Test restart with several terminal and nonterminal records and verify pending orders are retained and not duplicated.

### PLN-003 [medium] Failed order persistence still advances in-memory state
- Location: packages/execution/src/order-state.ts:108-110,137-146; packages/execution/src/order-store.ts:64-75
- Money-moving area: yes
- Repro: `const r=new OrderReconciler({persister:{save(){throw Error('fixture I/O failure')}}});` Attempt `r.register({requestId:'fixture',lastValidBlockHeight:20n,now:1})` and catch the error. Observed `r.get('fixture').state` is `quoted`, and repeating the registration throws `Order already registered: fixture`. The same publish-before-save ordering exists in transitions and the file-store map.
- Impact: An ordinary disk failure can leave the live state ahead of durable state; caller sees a failed operation although its in-memory state changed. This complicates retry and reconstructing what happened after a restart.
- Fix proposal: Stage the transition, publish in-memory state only after acknowledged persistence, and reconcile uncertain durable writes explicitly; stop new actions if the authoritative state cannot be established. Inject a first-write failure in register and transition tests and verify consistent state before and after recovery.

### PLN-004 [medium] Delayed quote response is mistaken for a newer request
- Location: packages/orderentry/src/entry.ts:74-90,122-125
- Money-moving area: yes
- Repro: `const e=new OrderEntry(); e.requestQuote(); e.cancel(); e.requestQuote(); const q=requestId=>({requestId,expectedOut:20000n,minOut:19999n,totalLamports:1n,lastValidBlockHeight:20n,quotedAt:1}); e.receiveQuote(q('first'));` Model a canceled request whose response reaches the caller late. Observed `e.getQuote().requestId` is `first`; the subsequent `e.receiveQuote(q('second'))` throws `received a quote without requesting one`.
- Impact: Ordinary out-of-order HTTP completion can populate the order preview with a canceled quote and discard the current quote. A user may see incorrect order details if integrated into a UI. No actual signing tested.
- Fix proposal: Correlate responses with a request generation/identity and discard all completions from canceled or superseded requests. Test cancel/re-request with delayed old completion, plus the inverse delivery order.

### PLN-005 [medium] Settlement labels unexpected input expenditure as a successful fill
- Location: packages/execution/src/settlement.ts:65-68,101-118
- Money-moving area: yes
- Repro: `reconcileSwap({inputMint:'A',outputMint:'B',inAmount:100n,minOut:90n},{inputDelta:-110n,outputDelta:91n}).status` returns `filled` in a synthetic reconciliation test. The intended input amount is 100, actual is 110.
- Impact: The user may see an ordinary fill rather than an anomalous debit, impairing accounting and investigation. There is no evidence that this reporting model itself causes the debit.
- Fix proposal: Record unexpected additional input expenditure as a distinct reconciliation anomaly; check input and output bounds independently and distinguish authorized fees from trade input. Test exact, partial and excess input, including combined excess input and short output.

### PLN-006 [medium] Copy-trade affordability check omits fees
- Location: packages/execution/src/copy-trade.ts:53-70
- Money-moving area: yes
- Repro: `planCopyTrade(1,1,{chain:'solana',wallets:['fixture'],premium:false,frontrun:false,sizing:{mode:'fixed',sol:1},maxPriorityFeeSol:0.01},0.001).follow` returns true. The principal consumes the entire synthetic balance while a positive priority fee is already known.
- Impact: The planner marks a purchase affordable even when the wallet cannot cover it plus fees. An integrated caller could generate an unfundable order; repeated failures and wasted fees are possible, not observed.
- Fix proposal: Represent budget and fees in exact base units; compute the complete required balance including rent/network costs and reserve it before declaring affordability. Regression tests: principal-only balance with positive costs should not pass the affordability check; exact all-in balance is the boundary.

### PLN-007 [medium] Multi-wallet split has fractional base-unit allocations
- Location: packages/execution/src/sniper.ts:73-88
- Money-moving area: yes
- Repro: `const p=planMultiBuy({distribution:'split',wallets:['a','b','c'],totalSol:0.000000002}); p.buys.map(x=>Math.round(x.amountSol*1e9))` returns `[1,1,1]` from a total of two lamports. Observed planner warnings acknowledge fractional lamports but do not produce a precise allocation; flooring instead would result in three zeros.
- Impact: Rounding delegated to different callers can disagree with the declared size and produce zero/over-budget per-wallet intents. No real orders constructed or submitted.
- Fix proposal: Require exact base-unit amounts at the planning boundary, refuse allocations that cannot satisfy the positive-amount/total-size invariants, and use a deterministic remainder policy. Test the small-total fixture, divisible totals and non-divisible totals, verifying exact sum and strictly positive permitted allocations.

### PLN-008 [medium] Incomplete simulation response is reported as sellable
- Location: packages/simulate/src/honeypot.ts:48-54,87-95,127-129
- Money-moving area: yes
- Repro: Pure adapter response classification: `classifySimulation({value:{logs:[]}}).verdict` returns `sellable`. The synthetic response has no explicit execution result.
- Impact: A partial/invalid upstream response may be displayed as successful risk verification. Passing an actual sell or losing funds has not been demonstrated.
- Fix proposal: Validate the response shape before classification; insist on an explicit successful execution result and maintain an unknown result for incomplete/malformed responses. Test absent `err`, null `err`, and explicit error results separately. The official RPC response contract documents `err` at https://solana.com/developers/docs/rpc/http/simulatetransaction.

### PLN-009 [medium] Unattributed program error is classified as token rejection
- Location: packages/simulate/src/honeypot.ts:66-77,111-115
- Money-moving area: yes
- Repro: `classifySimulation({value:{err:{InstructionError:[0,{Custom:1}]},logs:['unrelated program failed']}})` produces a honeypot verdict and the explanation `token program rejected...` without evidence of the failing program's identity.
- Impact: A generic simulation error can falsely accuse a token of blocking sales; users could avoid a legitimate trade or be misled about why a simulation failed.
- Fix proposal: Require program attribution and instruction context before assigning token-specific explanations; otherwise show unknown/other simulation failure. Add regression fixtures with the same numeric error in unrelated and token-program contexts and ensure classifications are distinguished. Existing test expectations remain unchanged in this pass.

### PLN-010 [medium] Trailing orders ignore their expiry in the keeper
- Location: packages/orders/src/keeper.ts:47-58,73-76; packages/orders/src/orders.ts:86-92; packages/orders/test/keeper.test.ts
- Money-moving area: yes
- Repro: Use the existing keeper test fixture: `tick([order('t',{side:'sell',trailing:{distanceBps:1000},expiresAt:1050})],{now:1100},emptyState())`. Observed `expired.length === 0` and one waiting order, despite its expiration and no available price.
- Impact: An expired protective intent remains outstanding when the user expects it to lapse. This is a model inconsistency; no sender or live protective-order behavior established.
- Fix proposal: Apply the shared lifecycle and expiration checks before choosing the ordinary or trailing trigger path. Add tests for expired trailing orders both with and without an observation and ensure no executable intent is returned.

### PLN-011 [medium] Invalid market reading permanently corrupts trailing high-water
- Location: packages/orders/src/orders.ts:140-143; packages/orders/src/keeper.ts:53-59
- Money-moving area: yes
- Repro: `const bad=evaluateTrailing({highWater:12,distanceBps:1000},NaN); evaluateTrailing(bad.updated,9).updated.highWater` yields `NaN`; the initially finite high-water does not recover when a valid price returns.
- Impact: A transient malformed local market value can leave a stop ineffective even after recovery. The runner adapter normally filters invalid prices; other callers have no such guarantee. Actual exposure depends on integration.
- Fix proposal: Fail closed on unavailable or nonfinite/nonpositive prices without changing previous valid state; validate recovered high-water values. Regression: valid observation, invalid observation, valid recovery, with unchanged prior high-water during invalid observation.

### PLN-012 [medium] Market adapter loses the age of the price it provides
- Location: packages/runner/src/market.ts:16-20,30-43; packages/orders/src/orders.ts:45-50,98-104
- Money-moving area: yes
- Repro: Using an existing valid runner trade fixture with `blockTime=100` and price 1, append to a temporary `FileEventStore`, then evaluate `marketFromStore(store,mint,86500)`. Observed `{now:86500,price:1}` with no price timestamp; this has the same form as a fresh observation.
- Impact: After a data outage the consumer cannot distinguish current pricing from a day-old trade. A future keeper using these data may act on outdated evidence or fail to react to actual conditions.
- Fix proposal: Include price observation time and slot separately from evaluation time and require explicit freshness policy for order decisions. Test old, fresh, missing and future-dated data, including an outage/recovery sequence.

### PLN-013 [medium] Jupiter V2 total required lamports omits SOL principal
- Location: packages/venues/src/jupiter-swap-v2.ts:54-55,196-220; packages/venues/test/providers.test.ts:32; packages/cli/src/providers.ts:14-19; packages/cli/src/main.ts:918-925
- Money-moving area: yes
- Repro: `const o=parseOrder({inputMint:'So11111111111111111111111111111111111111112',inAmount:'1000000000',outAmount:'1234',signatureFeeLamports:5000,prioritizationFeeLamports:1000,rentFeeLamports:2000,lastValidBlockHeight:'100'});` Observed `o.totalLamportCost === 8000n`; documented swap-plus-cost balance is 1000008000n for this SOL-funded ExactIn fixture. Existing provider test explicitly pins the fees-only sum.
- Impact: A client reading the advertised total as complete balance requirement will considerably understate funding requirements for SOL input. Actual balances/fee payer arrangements depend on the venue and transaction; no live order submitted.
- Fix proposal: Preserve the tested fee subtotal explicitly as such; add a separate unambiguous all-in wallet requirement, accounting for input asset, swap mode, actual fee payer and threshold semantics. Label the fields accordingly in CLI/API. Add synthetic SOL-input and token-input tests, preserving existing arithmetic tests.

### PLN-014 [medium] Transport automatically retries writes after ambiguous outcomes
- Location: packages/venues/src/http.ts:43-47,57-63,74-80,91-138; packages/venues/src/jupiter-swap-v2.ts:164-179
- Money-moving area: yes
- Repro: Stub transport only: `let calls=0; const c=new JsonHttpClient({baseUrl:'https://example.invalid',retryBaseMs:1,fetch:async()=>{calls++;return new Response(calls===1?'unavailable':'{}',{status:calls===1?503:200})}}); await c.post('/local-test-only',{tag:'fixture'});` Observed two POST invocations. No transaction, signature or network request involved.
- Impact: The generic client retries writes despite documentation describing read retries; a server can perform a write before returning a transient failure or losing its response. Jupiter execute uses this transport. Repeated requests, uncertainty about execution outcome and excess load are realistic; duplicate on-chain settlement is not established (same signed transaction and provider behavior may make retries idempotent).
- Fix proposal: Default writes to no automatic retry absent a verified idempotency contract. Treat ambiguous results as requiring reconciliation instead of blind resubmission; assert with stub transport that a write failure causes a single attempt and a read can retry within bounded policy.

### PLN-015 [medium] Migration plan describes the same base units twice
- Location: packages/launch/src/migration.ts:79-86,116-125,139-157; packages/launch/test/migration.test.ts:61-69
- Money-moving area: yes
- Repro: `const i={quoteReserveLamports:100n,thresholdLamports:100n,leftoverBase:20n}; const c={venue:'cpmm',surplusCreatorBps:5000,surplusProtocolBps:5000,leftoverReceiver:'treasury',lockBps:10000,feeKeyOwner:'creator'}; const p=planMigration(i,c);` Observed `p.poolBaseAmount===20n`, `p.leftover.amount===20n`, `planBalances(p,i)===true`. Input has only 20 base units; the plan names both pool seeding and treasury receipt of that amount.
- Impact: If the two fields represent independent allocations, the plan allocates 40 from 20 and its conservation check misses it. If they are intentionally two views of one amount, the representation still lacks an explicit distinction between inventory and payout. An integrated migration executor could fail or misallocate assets; no such execution observed.
- Fix proposal: Specify separate inventories and exclusive allocation destinations, without double-counting an informational field as a payable amount. Verify the sum of every actual base outflow against available inventory. Add a conservation test with nonzero leftover and independent pool requirement, retaining existing receiver/lock checks.

### PLN-016 [medium] Fee split reports almost the entire fee as rounding dust
- Location: packages/launch/src/config.ts:37-42,102-118; packages/launch/src/fees.ts:17-45,48-65; packages/launch/test/launch.test.ts:85-105
- Money-moving area: yes
- Repro: `splitFee(10000n,{protocolFeeBps:95,creatorFeeBps:30,referralFeeBps:10})` (pure calculation with only fields read by the function, matching the ordinary launch test's rates). Observed `{gross:10000n,protocol:9960n,creator:30n,referral:10n,dust:9865n}`. None of the three rate multiplications in this example has a fractional result, so the large `dust` is not rounding. Rates are documented as bps of trade amount, while input is documented as gross fee.
- Impact: A fund-distribution integration may credit the wrong shares; simple sum-conservation tests pass even with this discrepancy. The intended economics of splitting an already-computed gross fee are ambiguous and actual fee transfers were not tested.
- Fix proposal: Clarify whether rates are applied to trade notional or normalized shares of an already collected fee, using separate types/functions as necessary. Assert dust is bounded by the number of rounded components, and test expected individual entitlements against documented rates as well as sum conservation. Preserve existing tests during specification resolution rather than relaxing them.

### PLN-017 [medium] Liquidity watcher corrupts state and cannot evaluate repeated zero liquidity
- Location: packages/alerts/src/liquidity-watch.ts:88-98,115-125; packages/alerts/src/liquidity-drop.ts:31-44,74-81; packages/cli/src/main.ts:1131-1136
- Money-moving area: yes
- Repro: `const w=new LiquidityWatch(); w.observe('MintA',100,1); w.observe('MintA',0,2); await w.poll(['MintA'],async()=>0,3)` returns `{alerts:[],observed:1,failed:['MintA']}`; next poll at 90 also fails. Separately `w.observe('MintB',100,1); await w.poll(['MintB'],async()=>-1,2)` reports failure yet commits the negative baseline to its stored state. Direct `observe` throws; the CLI call is outside its provider-error handling.
- Impact: Monitoring during an actual pool collapse or subsequent recovery becomes unreliable; a malformed price/liquidity observation can poison later decisions. The contradictory observed/failed counters also impair operations.
- Fix proposal: Validate observations before state update, handle zero previous and peak values explicitly without division by zero, preserve the last accepted baseline on invalid readings, and count only accepted observations. Test positive-to-zero-to-zero-to-recovery and invalid provider response followed by recovery.

### PLN-018 [medium] Conditional-order validator accepts invalid numeric domains
- Location: packages/orders/src/orders.ts:63-77
- Money-moving area: yes
- Repro: In the existing `orders.test.ts` fixture, `validateOrder(order({settings:{slippageBps:0,priorityLamports:-1n}}))` returns normally rather than reporting the impossible negative fee. The same validation accepts fractional basis points; range-only comparisons do not establish finite, integer inputs.
- Impact: Inconsistent settings can survive order creation and fail later during base-unit conversion or pricing, making a protective order silently ineffective. Downstream live reachability is unknown.
- Fix proposal: Validate finite positive price, integer basis-point domains, nonnegative fee and consistent timestamps at the boundary, reporting specific reasons. Table-driven invalid-domain tests should include fractional basis points and negative fees; do not rely on TypeScript alone for provider or persisted input.

### PLN-019 [medium] Indexer shutdown deadline excludes a stalled fetch
- Location: packages/runner/src/scheduler.ts:104-109,139-155; packages/server/src/shutdown.ts:42-57,61-75; scripts/serve.mjs:153-164
- Money-moving area: yes
- Repro: Stub-only test: start a scheduler with `fetchBatch` returning a deferred promise, then call `closeGracefully(mockServer,{indexer:scheduler,timeoutMs:5})` with a fake server recording when `close` is called. After 20 ms shutdown is still pending and server close has not been called. Resolve the fetch with `[]`; observed return `{drained:true,waitedMs:22,stoppedIndexer:true}` (timing approximate).
- Impact: Graceful shutdown cannot honor its configured deadline when a provider stalls. A process may keep accepting requests during the wait and be force-killed while index state is incomplete. The scheduler in this checkout indexes data, not trades.
- Fix proposal: Coordinate a single bounded deadline across stopping fetch/sleep and draining HTTP; pass cancellation through to bounded provider calls and interrupt idle waits. Preserve completed batches. Test a never-yet-resolved fetch and an idle backoff via deferred fixtures, verifying bounded shutdown and diagnostic status.

### PLN-020 [low] DCA plan contains zero-amount tranches
- Location: packages/execution/src/dca.ts:31-45
- Money-moving area: yes
- Repro: `planDca({totalQuote:2n,tranches:3,intervalSeconds:60,startedAt:0}).tranches.map(x=>String(x.quote))` returns `['0','0','2']`.
- Impact: A syntactically valid plan includes two non-trades and is inconsistent with the requested uniform distribution; a later orchestrator may fail or misreport its progress.
- Fix proposal: Reject tranche counts exceeding the available positive base-unit allocations or explicitly revise the count with user-visible accounting. Regression: small total cannot produce zero tranches; preserve exact totals across uneven divisions.

### PLN-021 [low] Confirmation preview rounds allowed slippage down
- Location: packages/orderentry/src/entry.ts:46-59
- Money-moving area: yes
- Repro: `preview({requestId:'fixture',expectedOut:20000n,minOut:19999n,totalLamports:1n,lastValidBlockHeight:20n,quotedAt:1},20000n).slippageBps` returns 0, and the sentence says `up to 0 bps`, although the specified gap is 0.5 bps.
- Impact: The displayed loss bound is understated. Users consenting to quoted terms may misunderstand the limit; this repro does not change the actual minimum output.
- Fix proposal: Round a displayed upper bound upwards or present exact fractional basis points, with explicit semantics. Test sub-basis-point losses, exact basis points and zero.

### PLN-022 [low] Jupiter CLI and order helper disagree about the expiry boundary
- Location: packages/venues/src/jupiter-swap-v2.ts:59-60,228-231; packages/cli/src/providers.ts:21-25
- Money-moving area: yes
- Repro: `const o=parseOrder({lastValidBlockHeight:'100'}); isExpired(o,100n)` returns false while `renderOrder(o,100n)` (from `packages/cli/dist/src/providers.js`) contains `EXPIRED`.
- Impact: A still-valid quote is labeled expired by one presentation path, causing unnecessary re-quoting or confusing UI state. The normal CLI call currently renders without current block height.
- Fix proposal: Use one shared definition of the last valid block everywhere, with explicit unknown expiry handling. Test one block before, at and one block after the validity boundary in both helper and renderer.

### PLN-023 [low] ExactOut quote is rendered with an ExactIn minimum-output label
- Location: packages/venues/src/jupiter-swap-v2.ts:39-42,70,208-210; packages/cli/src/providers.ts:9-12
- Money-moving area: yes
- Repro: `const o=parseOrder({swapMode:'ExactOut',inAmount:'100',outAmount:'50',otherAmountThreshold:'101'}); renderOrder(o,null)` displays `min out    101 (slippage 0 bps)`, despite expected output being 50 and the threshold representing the input side for ExactOut. The CLI's own quote request defaults to ExactIn; this is a renderer/API contract issue.
- Impact: A library UI consumer using the supported ExactOut mode may misstate the user's spending bound.
- Fix proposal: Model threshold semantics by swap mode and label the bound as maximum input or minimum output accordingly, with units and mint. Add ExactOut and ExactIn renderer fixtures.

### PLN-024 [low] Public-key length validation is inconsistent across wallet and builder
- Location: packages/txbuilder/src/instructions.ts:46-63; packages/txbuilder/src/message.ts:106-108; packages/wallet/src/standard.ts:37,47-63
- Money-moving area: yes
- Repro: Offline input-validation check: `pubkeyBytes('').length` returns 32 and the result is all zeros instead of rejecting an empty address. Separately, a synthetic devnet wallet capability declaration using a base58-shaped string of insufficient decoded width (`'2'.repeat(32)`) passes `validateWallet` while `@bark/alerts.isSolanaAddress` reports false. No wallet connection or transaction constructed.
- Impact: Invalid address declarations are accepted or coerced rather than diagnosed before transaction construction; a later integration could address the wrong account or incur an execution failure.
- Fix proposal: Share strict canonical base58 validation that preserves leading zero bytes and requires exactly 32 decoded bytes. Reject empty and wrong-width addresses, with regressions plus a valid public-address fixture.

### PLN-025 [low] Fractional schedule period count validates but table never reaches floor
- Location: packages/launch/src/config.ts:120-141; packages/launch/src/fee-schedule.ts:19-23,31-43,52-69
- Money-moving area: yes
- Repro: `const config={totalSupply:100000n,onCurveBps:5000,targetLamports:85000000000n,protocolFeeBps:95,creatorFeeBps:30,referralFeeBps:10,feeSchedule:{mode:'linear',cliffBps:500,floorBps:100,periods:2.5},migration:'cpmm'}; validateLaunchConfig(config)` returns `[]` and `scheduleTable(config.feeSchedule)` ends at `{period:2,feeBps:180}`, not the documented floor of 100.
- Impact: Previewed launch economics do not match the schedule's promised ending; the configured period count is not a usable count of discrete steps.
- Fix proposal: Require finite safe integral bounded period counts and integral bps; check final table/monotonicity against the floor. Test fractional counts and normal integral schedules, including endpoints.

### PLN-026 [low] Migration-trigger order cannot be satisfied by the supplied event adapter
- Location: packages/orders/src/orders.ts:18,107-119; packages/runner/src/market.ts:46-49,54-66; packages/stream/src/events.ts:18,51-58
- Money-moving area: yes
- Repro: Use the existing synthetic runner graduation event fixture with a later timestamp than a migration-order creation time; `marketFromStore` followed by `evaluate` returns wait/no migration event. Source event vocabulary exposes `graduation`, not a verified `migration` event.
- Impact: Migration intents cannot become ready via the supplied bridge. A different caller could provide verified migration information; graduation eligibility by itself is not proof of migration.
- Fix proposal: Explicitly model verified migration independently of graduation eligibility, or advertise unsupported trigger type at this adapter boundary. Test that graduation alone is not accepted as migration and that an independently verified event is handled distinctly.

### PLN-027 [low] Scheduler accepts an invalid zero interval
- Location: packages/runner/src/scheduler.ts:74-87,127,136,140; scripts/serve.mjs:57,81-87
- Money-moving area: yes
- Repro: `startScheduler({store,fetchBatch:async()=>{throw Error('fixture offline')},decode:()=>[],source:'pumpfun',intervalMs:0,sleep:ms=>{firstDelay=ms;return deferredSleep}})` with a temporary empty store and controlled deferred sleep. Capture the first sleep argument, then stop/release the scheduler. Observed delay `0` on the first failure; no actual fast loop executed.
- Impact: An ordinary operator configuration mistake may cause repeated immediate retries, provider load or stale data. This is an indexer reliability issue, not observed transaction submission.
- Fix proposal: Validate finite bounded positive integer intervals/backoff ceilings before starting, including CLI parsing. Use fake sleep to test rejection of invalid intervals and bounds of valid retry schedules.

### PLN-028 [low] Diagnostic callback failure stops the scheduler
- Location: packages/runner/src/scheduler.ts:131-148
- Money-moving area: yes
- Repro: Start scheduler with a fake fetch that throws and an `onError` callback that throws `Error('fixture callback error')`; use yielding injected sleep. Observed after one tick `running=false`, `consecutiveFailures=1`, and `lastError='fixture callback error'` instead of continuing to attempt recovery.
- Impact: A routine logging/diagnostic failure terminates indexing and masks the upstream failure; downstream price or event snapshots become stale.
- Fix proposal: Isolate observer failures, preserve original fetch failure metrics, and continue bounded recovery unless explicitly stopped. Test a failed fetch followed by success with a throwing diagnostic observer.

### PLN-029 [low] Liquidity-alert cooldown disappears across persistence
- Location: packages/alerts/src/liquidity-watch.ts:32,52-77,100-103; packages/cli/src/main.ts:1115-1123,1135-1136
- Money-moving area: yes
- Repro: `const w=new LiquidityWatch(); w.observe('M',100,1); w.observe('M',50,2); w.observe('M',50,3)` returns null due to cooldown. `LiquidityWatch.fromJSON(w.toJSON()).watch.observe('M',50,3)` returns a 5000-bps alert at the same time instead.
- Impact: The CLI loads/saves on every invocation, so re-running it below peak can repeat alerts notwithstanding the intended cooldown. Excess alerts can cause users to mute important warnings.
- Fix proposal: Persist and validate the last alert time with backward-compatible loading. Add a round-trip test for suppression before cooldown end and a permitted new alert after it.

### PLN-030 [low] Unconfigured requested alert channel is silently omitted
- Location: packages/alerts/src/delivery.ts:82-99; packages/alerts/src/engine.ts:74-87
- Money-moving area: yes
- Repro: `const e=createEngine({rules:[{id:'r',source:{kind:'token',mint:'M'},channels:['app','telegram'],firstTouchOnly:true}],channels:[stdoutChannel('app',()=>{})]}); await e.handle({mint:'M',quoteSize:1n,at:1},'e1')` with no external channels. Observed rule fires, sent 1, failed 0, just the local app result. Subsequent matching event suppressed by first-touch behavior.
- Impact: A user believing an alert was delivered to all configured destinations can miss a time-sensitive warning; delivery diagnostics omit a requested destination, not just report remote service unavailability.
- Fix proposal: Validate channel references at configuration time or report absent destinations as explicit failed deliveries. Test mixed available/unavailable destinations and define first-touch behavior when delivery is incomplete.

### PLN-031 [low] Authenticity verification optional clock defaults to epoch
- Location: packages/authenticity/src/claims.ts:74-77,109-114; packages/authenticity/test/claims.test.ts:37-40
- Money-moving area: yes
- Repro: In the existing happy-path test using its existing signed fixture, also assert `assert.deepEqual(verifyClaim(signed),{valid:true})`. In an ephemeral test-only evaluation this returns `{valid:false,reason:'future-dated'}`, while the existing explicit `{now:NOW}` baseline passes. No new signing or transaction logic involved.
- Impact: A caller relying on the advertised optional options parameter rejects an otherwise valid present-day claim. Known integration call sites pass a clock explicitly, so current badge impact is unconfirmed.
- Fix proposal: Require a clock explicitly, or default to current Unix seconds consistently, with injectable clock in deterministic tests. Retain the explicit clock happy-path test and add the omitted-options regression.

### PLN-032 [low] Embedded wallet cost estimate treats negative observation duration as free usage
- Location: packages/embedded/src/cost.ts:63-81
- Money-moving area: yes
- Repro: `estimateMonthlyCost('turnkeyPayg',{maus:100,signaturesPerUserPerDay:10,days:-30})` returns negative signatures (-30000), zero dollar cost and `withinFreeTier: true`.
- Impact: Invalid configuration creates a misleading provider budget estimate; affects vendor selection, not actual wallet operations.
- Fix proposal: Validate finite positive duration and finite nonnegative usage input before arithmetic; test negative duration, nonfinite values and ordinary valid usage.

## Coverage

- **Fully read (source):** All files in `packages/execution/src/` (`confirmation`, `copy-trade`, `dca`, `gates`, `index`, `jito`, `order-state`, `order-store`, `policy`, `rate-limit`, `settlement`, `sniper`, `telegram-flow`); `packages/txbuilder/src/` (`index`, `instructions`, `launch-plan`, `message`, `signer`); `packages/orderentry/src/` (`entry`, `index`); `packages/simulate/src/` (`honeypot`, `index`); `packages/orders/src/` (`index`, `orders`, `keeper`); `packages/runner/src/` (`index`, `market`, `runner`, `scheduler`, `store`); all sources of `packages/wallet`, `packages/embedded`, `packages/authenticity`, `packages/alerts`. Also fully read `packages/launch/src/{claims,config,fee-schedule,fees,migration,reserved,risk,routes}.ts`, `packages/venues/src/{http,jupiter-swap,jupiter-swap-v2,launch-graduation,spread-alert}.ts`, `packages/cli/src/providers.ts`, `packages/integration/src/scenario.ts`, `packages/server/src/shutdown.ts`, and the docs for execution gates, keeper, conditional orders and scheduler.
- **Tests:** All compiled `node:test` files in execution, txbuilder, orderentry, simulate, orders, runner, wallet, embedded, authenticity and alerts executed successfully (248 tests). Also ran all launch tests and selected offline venue tests (`providers`, `http`, `jupiter-swap`, `spread-alert`, `launch-graduation`; 81 tests combined with launch). Read relevant lifecycle/store/entry/keeper/runner tests fully; other relevant fixtures/tests inspected selectively. No tests changed, weakened or skipped in checked-in code. Reproduction checks ran in process or in throwaway local fixtures only; no new test file to register. Index check succeeded without needing refresh.
- **Skimmed / searched for integration boundaries:** `packages/server/src/server.ts` (order read route, dispatch and unsupported route handling), `packages/api/src/routes.ts`, relevant `packages/cli/src/main.ts` quote and monitoring code, `scripts/serve.mjs` scheduler and shutdown wiring, `packages/stream/src/events.ts` event vocabulary; searched package sources for sender/bundle, signing, order entry and keeper references. Jito module records public tip-account identifiers and summarizes samples; it is not a bundle sender. No actual bundle dispatch/retry implementation found there. Existing pass 01 covers runner store torn tails, premature duplicate tracking and event-order/collision concerns (DEC-004 through DEC-007), so those are not duplicated here.
- **Limits / unverified:** The source inspection does not establish an enforceable end-to-end owner-approval, gate/quote freshness, simulation, or exactly-once submission contract. The reviewed planner and keeper functions produce model intents or states, and the Jupiter venue exposes a transport adapter for already-signed input. The server's order-write route is specified but not implemented. No live caller binding a precise approved intent to simulation, signing, submission and settlement was verified; these are requirements to establish before integrating any sender, not evidence of successful unauthorized execution. The review did not exercise gate bypasses, attempts to evade approvals, real keys, signing/broadcast, remote provider failure or live blockchain behavior. External wallet/embedded vendor implementations, deployed services, program-level execution semantics and the rest of venue/market-intelligence analytics were not exhaustively reviewed. No real-money action, exploitable attack reproduction, or changes to runtime code were performed.
