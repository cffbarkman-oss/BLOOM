# Area 4 — Cross-cutting dependencies, secrets, errors, numeric precision and edge cases

Defensive review of the current checkout. Findings below are additional to the earlier parts (DEC/PLN/INP); no application code, tests, credentials or dependency configuration were changed. Examples use offline synthetic data and compiled modules after a successful `npm run build`.

### XCT-001 [medium] FIFO PnL drops sale proceeds when one fill consumes multiple lots
- Location: packages/pnl/src/pnl.ts:73-93
- Money-moving area: no
- Repro: From the root, `node --input-type=module -e "import {computePosition} from './packages/pnl/dist/src/pnl.js'; const f={wallet:'w',mint:'m',side:'buy',baseSize:1n,quoteSize:1n}; console.log(computePosition([{...f,id:'a',at:1},{...f,id:'b',at:2},{...f,id:'c',side:'sell',baseSize:2n,quoteSize:3n,at:3}],'w','m'))"`. Observed `realizedPnl: 0n, baseHeld: 0n, oversold: false`; the two lots cost 2 units and were sold for 3, so realized PnL must be 1. The sell-side remainder variable is never decremented, and the final take is still rounded against the total fill size.
- Impact: Users' realized PnL, portfolio totals and leaderboards understate proceeds by the rounding remainder on multi-lot sales; small errors accumulate. This is read-only accounting, not a demonstrated loss of on-chain funds.
- Fix proposal: Conserve both quote proceeds and base size over the matched portions, allocating remaining proceeds to the final fully matched slice (for oversold fills, do not assign all unmatched proceeds to matched lots). Add the two one-unit lots/three-unit sale and a partially matched oversold sale to `packages/pnl/test/pnl.test.ts`; assert that accounted proceeds plus explicitly unmatched proceeds equal the sale.

### XCT-002 [medium] FIFO order uses signature text rather than actual fill order for equal block times
- Location: packages/pnl/src/pnl.ts:21-22,49-58; packages/pnl/src/fills.ts:13-19,67-75; packages/stream/src/events.ts:22-35; packages/server/src/server.ts:365-372
- Money-moving area: no
- Repro: `node --input-type=module -e "import {computePosition} from './packages/pnl/dist/src/pnl.js'; const f={wallet:'w',mint:'m',side:'buy',baseSize:1n,quoteSize:1n,at:1}; console.log(computePosition([{...f,id:'z'},{...f,id:'a',side:'sell',quoteSize:2n}],'w','m'))"`. For a known buy followed by a sell in the same second the result instead has `oversold:true, baseHeld:1n, realizedPnl:0n`; ordering identifiers alphabetically reverses the two fills. The event adapter discards the slot and index.
- Impact: Same-second trades are ordinary on a busy chain. Read-only wallet accounting can report a phantom position and incomplete history even with complete fills; leaderboard/portfolio comparisons are affected. DEC-006 already discusses the upstream transaction-position issue; this is the separate downstream loss of ordering metadata.
- Fix proposal: Preserve authoritative slot, transaction and event ordinals on fills and sort chronologically on that tuple, with an explicit unknown-order state if missing; do not claim alphabetical signature order is chronological. Test same-second buys and sells in both array orders, different slots, and ambiguous legacy fills. Coordinate with the DEC-006 proposal.

### XCT-003 [medium] Fill extraction invents a zero quote cost for missing trade amounts
- Location: packages/pnl/src/fills.ts:44-75; packages/pnl/src/pnl.ts:64-69; packages/server/src/server.ts:369-386
- Money-moving area: no
- Repro: `node --input-type=module -e "import {fillsFromEvents} from './packages/pnl/dist/src/fills.js'; console.log(fillsFromEvents([{id:'t',kind:'trade',blockTime:1,mint:'m',payload:{price:1,baseSize:1n,trader:'w',side:'buy'}}]))"`. Observed: one valid-looking fill with `quoteSize:0n` and `malformed:0`. With a missing base size, extraction similarly returns zero which the position calculator refuses.
- Impact: A trade reconstructed without one balance delta can inflate a subsequent realized-profit figure or fail the wallet report. The server reports missing trader/side but not malformed fill count. The frequency of incomplete upstream records is unknown.
- Fix proposal: Validate the unknown payload's shape, including positive bigint base size and present nonnegative bigint quote size, and count incomplete data instead of assuming zero. Expose malformed/coverage information in the report. Test missing quote, missing base, non-bigint amounts and null records, alongside legitimate zero-quote policy if such fills are supported.

### XCT-004 [medium] Bundle detector counts transactions from one wallet as several distinct wallets
- Location: packages/market-intel/src/bundles.ts:67-95,116-158,161-199; packages/market-intel/src/risk.ts:78-89
- Money-moving area: no
- Repro: `node --input-type=module -e "import {detectBundles} from './packages/market-intel/dist/src/bundles.js'; const b={wallet:'w',slot:10,txIndex:1,tokens:10n,sol:1n}; console.log(detectBundles([b,{...b,txIndex:2}]))"`. Observed a same-slot medium-confidence bundle, `bundledWallets:1, largestBundle:2, score:76` even though the default minimum is two wallets. The run length and wallet-list length count records, not distinct wallets; funder runs have the same problem.
- Impact: Legitimate repeated purchases by one wallet can create false coordination evidence and elevate the risk score. The effect is on analysis and decisions, not direct transaction execution.
- Fix proposal: Separate distinct-wallet cardinality from trade totals, apply minWallets to a set of owners at each run flush, and consistently avoid duplicate membership across reported bundles. Test two buys from one wallet (with/without a funder) and two distinct wallets with repeated buys; assert distinct counts and conservation of attributed tokens.

### XCT-005 [medium] Invalid sample timestamp silently disappears from train/test split
- Location: packages/eval/src/split.ts:17-38; packages/eval/src/metrics.ts:13-20
- Money-moving area: no
- Repro: `node --input-type=module -e "import {temporalSplit} from './packages/eval/dist/src/split.js'; const samples=[{id:'a',label:0,score:.2,at:1},{id:'b',label:1,score:.8,at:2},{id:'c',label:1,score:.5,at:NaN}]; console.log(temporalSplit(samples,2))"`. Observed two returned rows from three inputs, with no rejection or accounting for the missing row; the presence check passes but both numeric comparisons with NaN are false.
- Impact: Nonfinite dates from imported or derived observations can silently change the evaluated population. The benchmark's test statistics may be misleading; current fixture data is not evidence that this has happened in production.
- Fix proposal: Require finite timestamps and a finite split point in the expected unit before splitting; verify train/test partition conservation. Validate timestamp presence and both nonempty sides in the independent leakage check too. Test nonfinite timestamps, a boundary equality, and count conservation.

### XCT-006 [medium] Threshold selection's “flag nothing” fallback actually flags maximum scores
- Location: packages/eval/src/split.ts:42-49,64-96; packages/eval/src/metrics.ts:17,41-62; packages/eval/test/threshold.test.ts:38-52
- Money-moving area: no
- Repro: `node --input-type=module -e "import {thresholdForF1} from './packages/eval/dist/src/split.js'; import {confusionMatrix} from './packages/eval/dist/src/metrics.js'; const train=[{id:'b',label:0,score:1}]; const t=thresholdForF1(train,.5); console.log(t,confusionMatrix(train,t))"`. Observed threshold 1, one false positive and a false-positive rate of 1 despite the documented no-flags fallback. The score range includes 1 and comparison is inclusive; the search also excludes the endpoints. In a second offline example, thresholdForF1([{id:"a",score:.995,label:0},{id:"b",score:1,label:1}],.8) returned .99 (precision .5), even though threshold 1 gives precision and recall of 1.
- Impact: An unattainable precision floor can still yield flags; consumers evaluating a detector can misinterpret the fallback and confidence in the threshold. There is no measured effect on live orders.
- Fix proposal: Distinguish a disabled/unsatisfied threshold from a selected threshold in the returned contract; explicitly include valid endpoint scores when searching. Update dependent evaluators and add tests with exact scores 0 and 1, no positives, and a floor achievable only at 1.

### XCT-007 [medium] Missing GoPlus authority evidence is reported as revoked authority
- Location: packages/venues/src/goplus.ts:79-105,109-114,126-147; packages/cli/src/main.ts:933-944
- Money-moving area: no
- Repro: Offline provider-contract check: import `GoPlusVenue` and `securityFactors` from `packages/venues/dist/src/goplus.js`; supply a fake fetch returning an incomplete token-security response (empty authority fields) and evaluate the resulting factors. Observed all four authority factors say “is revoked” with severity 0 even though no status was returned. The normalization fills absence with status "0", and the factor branches also conflate active authority with unknown addresses. No live provider requests made.
- Impact: Incomplete provider data can falsely reassure a user reviewing token risks. Actual frequency of incomplete provider responses is unknown.
- Fix proposal: Distinguish explicit revoked, active (address known or unknown), and unknown status in the adapter's type and output; never assert revocation unless an explicit valid provider status establishes it. Add offline provider-shape tests for missing status, active status without an address, and explicitly revoked status.

### XCT-008 [medium] GoPlus total supply passes through an inexact Number conversion
- Location: packages/venues/src/goplus.ts:62-63,93-95; packages/cli/src/main.ts:1162-1163
- Money-moving area: no
- Repro: `node --input-type=module -e "import {GoPlusVenue} from './packages/venues/dist/src/goplus.js'; const r=await new GoPlusVenue({fetch:async()=>Response.json({result:{sample:{total_supply:'9007199254740993'}}})}).tokenSecurity('sample'); console.log(r.totalSupply)"`. Observed 9007199254740992n rather than 9007199254740993n; bigint is reconstructed only after conversion to binary64 and truncation.
- Impact: The exact amount can be off in holder/risk views. Precision is already lost before the caller has a chance to handle it; provider total-supply unit semantics (including fractional human units) require explicit verification.
- Fix proposal: Use a strict decimal-string parser with documented provider units and retain exact integers/rationals; accept JS numbers only within the appropriate safe domain, and preserve unknown/invalid values explicitly. Add tests for the 2^53 boundary, malformed and fractional values, and missing data. Also use the shared bigint JSON-output approach proposed in INP-010 for the GoPlus CLI risk output, which currently directly stringifies this bigint at `packages/cli/src/main.ts:940-944`.

### XCT-009 [medium] Zero or negative USD price participates in venue spread calculation
- Location: packages/venues/src/dexscreener-pairs.ts:37-44,67-73,94-101; packages/cli/src/venues-cmd.ts:32-40
- Money-moving area: no
- Repro: `node --input-type=module -e "import {parseDexScreenerPairs,summariseDexVenues} from './packages/venues/dist/src/dexscreener-pairs.js'; console.log(summariseDexVenues(parseDexScreenerPairs([{dexId:'a',pairAddress:'x',priceUsd:'0'},{dexId:'b',pairAddress:'y',priceUsd:'10'}]).pairs).spread)"`. Observed ratio Infinity; a JSON export encodes it as null, and formatted percentage can say Infinity.
- Impact: A zero-price placeholder from a provider can create a spurious spread instead of an unavailable observation, misleading venue comparisons.
- Fix proposal: Accept only finite positive prices for spread calculations; keep unavailable price as null, and require finite nonnegative liquidity and volume. Guard the spread calculation and validate aggregate finiteness. Test zero/negative prices paired with one valid quote (no spread), and two valid positive quotes.

### XCT-010 [medium] Nonfinite risk evidence propagates to an invalid score
- Location: packages/market-intel/src/risk.ts:42-57,105-135,141-149
- Money-moving area: no
- Repro: `node --input-type=module -e "import {assessRisk} from './packages/market-intel/dist/src/risk.js'; console.log(assessRisk({liquidityUsd:NaN}))"`. Observed NaN score/severity and level critical, contrary to the documented 0..100 score; JSON encodes nonfinite values as null.
- Impact: Invalid numeric data can produce inconsistent risk displays and unusable machine-readable reports. This is distinct from a genuinely missing evidence field.
- Fix proposal: Validate domains of all supplied numeric factors before constructing a risk assessment; distinguish absent/unknown from bad evidence and ensure finite scores. Test NaN and Infinity for each scalar and nested numerical metric, as well as valid endpoint values.

### XCT-011 [medium] Precise cashback rate name and denominator disagree by a factor of ten
- Location: packages/rewards/src/cashback-precise.ts:2-18,62-66; packages/rewards/test/cashback-precise.test.ts:22-36; docs/recon/axiom-cashback-referral.md:38-42,53-62
- Money-moving area: no
- Repro: `node --input-type=module -e "import {MBPS_PER_WHOLE,cashbackLamportsPrecise} from './packages/rewards/dist/src/cashback-precise.js'; console.log(MBPS_PER_WHOLE,10000*1000,cashbackLamportsPrecise(10000000n,{name:'demo',minVolumeLamports:0n,cashbackMbps:12500}))"`. Observed 1000000, 10000000, 125000n. The comment defines a milli-basis point as 1/1000 bps, implying 10,000,000 per whole and 12,500 units of rebate in this example; the implementation/tests consistently use 1/100 bps (centi-bps).
- Impact: Existing fixtures are internally consistent for the legacy convention, but new consumers following the exported unit name or source definition can estimate ten times the intended rebate (up to the cap). This is a model discrepancy, not evidence of any actual payout.
- Fix proposal: Do not silently change the existing denominator. Name and document the legacy centi-bps units precisely, and if actual milli-bps support is needed introduce a distinct typed representation with explicit conversion; preserve existing tests and add dimensional/whole-fee and fractional-bps equivalence tests.

### XCT-012 [medium] Reward configuration validators accept rates that later cannot be represented as bigint
- Location: packages/rewards/src/cashback.ts:40-65,79-85; packages/rewards/src/referral.ts:36-64,80-85; packages/rewards/src/milestones.ts:45-81
- Money-moving area: no
- Repro: Minimal compiled-module test: `validateCashbackProgram({tiers:[{name:'basic',minVolumeLamports:0n,cashbackBps:1.5}],maxCashbackBps:100})`, `validateReferralProgram({levelShareBps:[1.5],maxTotalBps:100})`, and `validateCreatorFeeSchedule({milestones:[{minVolumeLamports:0n,creatorFeeBps:1.5}],maxCreatorFeeBps:100})` each returned an empty error list. `validateReferralProgram({levelShareBps:[100],maxTotalBps:NaN})` also returned no errors. Inspection shows the model's amount functions later convert rates with BigInt, which rejects fractional rates.
- Impact: Invalid settings appear valid at configuration time and can cause crashes or invalid values at reward-estimation time. No actual payout is implemented by these models.
- Fix proposal: Enforce finite integer bps and bounded nonnegative ceilings in every validator and enforce the accepted domain at calculation boundaries. Test fractions, NaN, Infinity, negative rates and permitted boundary rates with the existing reward tests.

### XCT-013 [medium] Decay model gives a definitive label despite an unknown elapsed time
- Location: packages/eval/src/decay.ts:36-47,64-72
- Money-moving area: no
- Repro: `node --input-type=module -e "import {decayLabel} from './packages/eval/dist/src/decay.js'; console.log(decayLabel({liquidityUsd:100,at:NaN},{liquidityUsd:10,at:0}))"`. Observed verdict rug, decayed true, elapsedHours NaN, even though it is not possible to establish the elapsed horizon.
- Impact: An invalid observation timestamp can lead to unsupported labels and contaminate detector evaluation. Distinct from INP-014's provider failure path.
- Fix proposal: Check that timestamps and horizons are finite, nonnegative, consistently unit-labelled and ordered before evaluating decay; mark insufficient/invalid observations unknown with diagnostics. Test a nonfinite timestamp and observations just before, at and after the horizon.

### XCT-014 [medium] First-touch alert state is evaluated in different event orders across rules
- Location: packages/alerts/src/engine.ts:62-90; packages/alerts/src/alerts.ts:94-101
- Money-moving area: no
- Repro: Offline engine test with two firstTouchOnly rules r1 and r2 for the same mint, using a fake app channel whose r1 delivery awaits a manually released promise. Call handle for an event at time 10; before releasing r1, call handle for the next at 11 with a different event key. Observed later event fires r2; after releasing r1 the first event fires r1 but says r2 was already alerted. Awaiting delivery between rule decisions lets normal concurrent processing interleave rule state updates.
- Impact: Slow delivery and overlapping event handling produce order-dependent notifications and incorrect first-touch semantics. Invocation ordering by a particular production caller is not established.
- Fix proposal: Serialize the evaluation stage, or evaluate all rule decisions and commit states synchronously before awaiting any channel delivery. Add a deferred-channel regression test asserting the first event wins both rules and the second is consistently suppressed.

### XCT-015 [medium] Event-store reload counts duplicate persisted events twice
- Location: packages/runner/src/store.ts:72-79,92-107,110-127
- Money-moving area: no
- Repro: Offline temporary-file test: open two FileEventStore instances before the absent temp file is created. Append the same ordinary trade event to each, then construct a fresh store from the file. Minimal event: `{id:'s:0',signature:'s',kind:'trade',source:'pumpfun',slot:1,index:0,blockTime:1,mint:'m',payload:{price:1,baseSize:1n,quoteSize:1n}}`. Observed `tradeCountFor('m')` returns 2 after reload. Restore indexes do not filter duplicate durable IDs even though append checks a process-local set.
- Impact: An accidentally repeated line (including overlapping writers or imported data) inflates trade counts, candle volume and PnL. The documented single-process premise reduces overlapping-writer reachability; duplicate input remains possible.
- Fix proposal: Enforce or explicitly document exclusive writer ownership and deduplicate valid restored IDs, preserving first and reporting conflicting duplicates. Test a duplicate valid JSONL line and two overlapping store instances. Related to but distinct from DEC-005 persistence failure and DEC-030 label-store concurrency.

### XCT-016 [medium] Token metrics' open and last prices follow append order rather than time
- Location: packages/market-intel/src/metrics.ts:46-47,60-75,111-113; packages/runner/src/store.ts:124-125,142-144; packages/server/src/server.ts:495-497
- Money-moving area: no
- Repro: `node --input-type=module -e "import {deriveTokenMetrics} from './packages/market-intel/dist/src/metrics.js'; const tr=(time,p)=>({id:String(time),kind:'trade',mint:'m',blockTime:time,payload:{price:p,baseSize:1n,quoteSize:1n,trader:'a',side:'buy'}}); console.log(deriveTokenMetrics([tr(20,2),tr(10,1)],'m'))"`. Observed firstTradeAt=10, lastTradeAt=20, but open=2 and last=1; chronological prices are reversed. The store snapshot preserves insertion order.
- Impact: Late backfill or unordered data can reverse the apparent price movement on the metrics endpoint. This is a separate consumer from the candle issue INP-012.
- Fix proposal: Choose open/last by chronological event order (including canonical slot, transaction and event ordinals for ties); do not use price=0 as a first-row sentinel. Add reversed-insertion and same-time deterministic-order fixtures, and compare the results to the candle view.

### XCT-017 [medium] Malformed trade is counted as attributed while price remains nonfinite
- Location: packages/market-intel/src/metrics.ts:46-47,53-75,88-92,101-113; packages/server/src/server.ts:495-497
- Money-moving area: no
- Repro: `node --input-type=module -e "import {deriveTokenMetrics} from './packages/market-intel/dist/src/metrics.js'; console.log(deriveTokenMetrics([{id:'a',kind:'trade',mint:'m',blockTime:1,payload:{}}],'m'))"`. Observed trades=1, attributed=1, uniqueTraders=0, no first/last trade time, price {open:0,last:0,high:-Infinity,low:Infinity}. The early skip never increments unattributed, and the return tests the number of original rows rather than usable rows.
- Impact: Partial imported records can give misleading coverage and malformed price statistics; JSON representation of the extrema silently becomes null.
- Fix proposal: Validate the payload before computing metrics, count malformed separately, distinguish accepted from observed rows, and return price:null when no valid price exists. Test missing/null payload, nonfinite price and a mix of valid/invalid trades with count conservation.

### XCT-018 [medium] Alert dry run treats non-trade events as trade notifications
- Location: packages/cli/src/main.ts:352-369; packages/alerts/src/alerts.ts:65-87; packages/alerts/src/dry-run.ts:50-90
- Money-moving area: no
- Repro: In temporary files, put rules JSON `[{"id":"r","source":{"kind":"token","mint":"sample"}}]` and one ordinary graduation event JSONL `{"id":"s:0","kind":"graduation","source":"pumpfun","slot":1,"index":0,"blockTime":1700000000,"signature":"s","mint":"sample","payload":{"label":"graduation"}}`. Run `env -i PATH="$PATH" node packages/cli/dist/src/main.js alerts --rules <rules-file> --store <events-file> --json` substituting the two paths. Observed events=1, wouldDeliver=1, malformedStoreLines=0. The CLI does not check event kind and substitutes zero for a missing quote amount/time. With an empty store, the summary also omits all configured rule IDs.
- Impact: Operators cannot trust dry-run notification counts; first-touch markers may be consumed by unrelated event types, resulting in an inaccurate preview rather than evidence about real trade alerts.
- Fix proposal: Require trade events and valid typed trade metadata for the trade-alert adapter, distinguish skipped nontrade rows from malformed trades, and seed the dry-run summary with configured rule IDs. Test graduation followed by a real trade, missing quote/time, and a configured rule with an empty store.

### XCT-019 [medium] Transport exceptions retain unsanitized endpoint and provider response details
- Location: packages/venues/src/http.ts:14-20,88,107-113,136-138; packages/solana/src/rpc.ts:172-177; packages/venues/src/helius.ts:49-58; packages/cli/src/main.ts:100,1418-1424
- Money-moving area: no
- Repro: Offline diagnostic unit check with no credentials: `node --input-type=module -e "import {SolanaRpc} from './packages/solana/dist/src/rpc.js'; const m='INERT_DIAGNOSTIC_MARKER'; const c=new SolanaRpc({endpoint:'https://example.invalid/'+m,maxRetries:0,fetch:async()=>new Response('',{status:401})}); try{await c.getSlot()}catch(e){console.log(e.name,e.status,e.message.includes(m))}"`. Observed RpcTransportError 401 true. Similarly a mocked JsonHttpClient HTTP 400 using an inert marker in the request path and response text retained both in HttpError. Source inspection shows that the Helius adapter constructs an endpoint with caller auth in its query and the CLI prints exception messages. No real secret was supplied, read or disclosed.
- Impact: With credential-bearing RPC URLs or sensitive provider error text, diagnostics can conditionally expose confidential information to terminal logs and subsequent log consumers. This is a demonstrated lack of redaction with an inert marker, not evidence of a live credential leak.
- Fix proposal: Render only a sanitized provider identifier/origin and route template, preserve typed status and retry information, and do not retain raw body text by default. Centralize safe error serialization for CLI and server boundaries. Test that an inert sensitive-field marker does not appear in message/body/logged representation while typed status remains available. This extends INP-005 to the upstream exception construction.

### XCT-020 [medium] Write-path evidence may persist confidential endpoint diagnostics in a tracked file
- Location: scripts/verify-chain.mjs:19,35-39,56-58,67-84
- Money-moving area: yes
- Repro: Source-only inspection `nl -ba scripts/verify-chain.mjs | sed -n '17,39p;56,84p'`: the configurable endpoint is concatenated into error output and stored verbatim as evidence.endpoint; combined child stdout/stderr is printed and persisted under docs/evidence/write-path-latest.json. The default is loopback; no sanitization is applied for nondefault values. Did not execute this script, inspect payer material, contact a chain or supply any credentials.
- Impact: If an operator supplies a confidential RPC endpoint or the subprocess emits sensitive diagnostics, the generated evidence may contain private data that subsequently enters version control. No current committed secret or production leak was established by this inspection.
- Fix proposal: Document only: make evidence serialization and diagnostic redaction explicit; keep endpoint identity nonsecret and record only allowlisted assertion outcomes rather than arbitrary subprocess output. Pin with a synthetic offline serializer test for an inert private-field marker, without invoking any validator, wallet or sending transaction.

### XCT-021 [low] Empty normalized symbol matches every nonempty multi-character symbol
- Location: packages/market-intel/src/lookalike.ts:73-90,143-146,170-177,193-204
- Money-moving area: no
- Repro: `node --input-type=module -e "import {compareFingerprints} from './packages/market-intel/dist/src/lookalike.js'; console.log(compareFingerprints({mint:'a',symbol:'ABC',name:'Apple'},{mint:'b',symbol:'',name:'Orange'}))"`. Observed score 0.75 and reason “symbol is a superstring of the original” above the default match threshold, although there is no symbol evidence. An empty string is a substring of every string; normalization can also produce empty strings from Unicode/decorative text.
- Impact: Missing metadata can generate false impersonation matches, cluttering or misdirecting user review.
- Fix proposal: Require both normalized symbols to be nonempty (and meet a documented minimum length) for containment. Distinguish an unsupported alphabet/missing symbol from a genuine match; test empty and whitespace-only symbols, unrelated Unicode names and ordinary valid superstrings.

### XCT-022 [low] JSONL human-label parser aborts rather than reporting a null record
- Location: packages/eval/src/labelling.ts:34-57
- Money-moving area: no
- Repro: `node --input-type=module -e "import {parseLabels} from './packages/eval/dist/src/labelling.js'; console.log(parseLabels('null'))"` throws TypeError instead of returning an empty records array and one problem. Parsing succeeds but the subsequent field accesses are outside the shape check/exception boundary.
- Impact: A malformed line in a local label export can prevent the rest of a review from being parsed, contrary to the parser's error-collection contract.
- Fix proposal: Parse to unknown, require a non-null plain object and reject wrong shapes with the line number. Test a null line between two valid distinct records so valid records still survive.

### XCT-023 [low] Whale count uses a floored, inexact threshold for an inclusive share
- Location: packages/market-intel/src/holders.ts:124-130,144-149
- Money-moving area: no
- Repro: `node --input-type=module -e "import {analyseConcentration} from './packages/market-intel/dist/src/holders.js'; for(const supply of [101n,99n]){const r=analyseConcentration([{owner:'a',amount:1n}],supply);console.log(r.whaleThreshold,r.whaleCount)}"`. Observed `1n 1` then `0n 0`; at the default >=1% the integer thresholds should be 2 and 1 respectively. At the u64 max supply, threshold rounding via Number also overstates the exact threshold by several units.
- Impact: Counts near the configured whale boundary are inaccurate; the report can contradict actual fractions, especially in very small supplies or at exact large-amount thresholds.
- Fix proposal: Represent the requested share as a bounded rational or integer bps and compute an exact bigint ceiling (with explicit zero-share semantics). Test 99/101 supplies and 18446744073709551615n supply around the exact threshold.

### XCT-024 [low] Alert truncation splits Unicode surrogate pairs
- Location: packages/alerts/src/network-channels.ts:23-26,34-37,45-47
- Money-moving area: no
- Repro: Import `clampMessage` from the compiled channel module and evaluate `clampMessage('aaa😀more',5)`. Observed JSON representation `"aaa\ud83d…"`; UTF-8 conversion produces `aaa�…` rather than a complete character.
- Impact: Alerts containing a character near a channel limit lose text integrity; Markdown escaping may also be cut at an escape boundary.
- Fix proposal: Truncate at a full code-point (preferably grapheme) boundary within the channel's actual counting unit; preserve complete escaped tokens. Test a surrogate pair next to the limit and escaped punctuation near the Telegram limit.

### XCT-025 [low] Duplicate alert identifiers silently share first-touch state
- Location: packages/alerts/src/engine.ts:53-57,74-87; packages/alerts/src/alerts.ts:89-101; packages/alerts/src/from-context.ts:50,63-80,83-97
- Money-moving area: no
- Repro: Engine unit test with two definitions having id 'same', source `{kind:'token',mint:'m'}`, firstTouchOnly true and channels ['app']; dummy successful channel. A handle call for `{mint:'m',quoteSize:1n,at:1}` with key 'event' returned fired ['same'] and suppressed [{ruleId:'same',reason:'already alerted on this token'}]. Distinct rule definitions sharing that identifier reuse the same state. The proposal generator can create duplicate IDs itself: proposeRules({mint:"m",holders:[{address:"wallet1",shareBps:500},{address:"wallet1",shareBps:200},{address:"wallet2",shareBps:300}],maxWalletRules:3}).proposals.map(x=>x.rule.id) returns token-m, holder-wallet1, holder-wallet2, holder-wallet1.
- Impact: Duplicate identifiers in operator configuration can silently disable an intended alert and make diagnostics ambiguous.
- Fix proposal: Reject duplicate or empty identifiers at engine initialization and configuration validation; deduplicate holder identities before the proposal cap and use full stable identities rather than short prefixes. Test duplicate IDs with different criteria/channels, repeated holder records, and valid distinct IDs.

### XCT-026 [low] Repeated registry records turn a unique token identity into an ambiguous lookup
- Location: packages/venues/src/backpack.ts:311-334,378-402,453-465
- Money-moving area: no
- Repro: Offline resolver test: `const a={symbol:'EX',displayName:'Example',coingeckoId:null,tokens:[{blockchain:'solana',contractAddress:'sample'}]}; resolveToken([a,a],'EX','solana'); resolvePreferred([a,a],'EX')`. Both results were ambiguous with candidates ['sample','sample'], not two distinct identities.
- Impact: Duplicate registry rows from ordinary data refreshes prevent uniquely identifiable assets from resolving. Genuine conflicting contracts should still remain ambiguous.
- Fix proposal: Deduplicate by canonical chain and contract identity before testing ambiguity in all resolvers; define how conflicting metadata for the same identity is reported. Test repeated identical rows, conflicting metadata, and two truly distinct contracts.

### XCT-027 [low] RPC response shape errors escape the typed RpcError contract
- Location: packages/rpc/src/fetcher.ts:51-74,91-101
- Money-moving area: no
- Repro: Offline response test: `await getSignaturesForAddress({url:'http://example.invalid',address:'m',fetchImpl:async()=>Response.json(null)})` (injected fetch, no network) rejected with TypeError accessing 'error', instead of RpcError as for non-JSON. A nonarray signatures result is also not shape-checked before mapping.
- Impact: Provider schema changes or partial/malformed responses escape error-classification and recovery paths, reducing useful diagnostics.
- Fix proposal: Parse to unknown and validate the JSON-RPC envelope, method-specific result, error shape and correlation id if supplied; return a typed protocol error for unexpected shapes. Add tests for valid JSON null, missing result, null error, wrong array type, and valid responses.

### XCT-028 [low] DexScreener missing response field is indistinguishable from a missing token
- Location: packages/venues/src/dexscreener.ts:82-92,106-123; packages/venues/src/dexscreener-pairs.ts:46-58
- Money-moving area: no
- Repro: `new DexScreenerVenue({fetch:async()=>Response.json({schemaVersion:'1'})})` in an offline test yielded getPairs('sample')=[] and getToken('sample')=null. Passing the same object to parseDexScreenerPairs instead throws the expected-array/pairs error.
- Impact: A malformed provider response can be misreported as absence of market data, and two consumers of the same provider disagree.
- Fix proposal: Share the strict outer-envelope validator; allow only explicitly documented no-data values such as pairs:null, and classify a missing or wrong-shape property as a provider protocol error. Add fixtures for missing property, null, empty list, and valid pair.

### XCT-029 [low] Large offline measurement batches exceed JavaScript's spread-argument limit
- Location: packages/telemetry/src/percentiles.ts:27-36; analogous sites packages/eval/src/split.ts:32-33, packages/cli/src/chart-page.ts:28-29,97-98, packages/market-intel/src/bundles.ts:90-91, packages/venues/src/chain-prices.ts:31-32,63
- Money-moving area: no
- Repro: Local legitimate batch summary: `node --input-type=module -e "import {summarize} from './packages/telemetry/dist/src/percentiles.js'; console.log(summarize(Array(200000).fill(123)))"`. Observed RangeError "Maximum call stack size exceeded" on Node 22.23.5 instead of five statistics all equal to 123. Spread into min/max uses one argument per value; the limit is engine-dependent. The other locations are static analogous findings, not individually exercised.
- Impact: A user summarizing a sufficiently long local history may be unable to process it, even though the collection fits easily in memory. Some consumers already cap individual windows, reducing reachability there.
- Fix proposal: Compute extrema with a loop/reduction (or from an already sorted array); reuse the sorted copy for multiple percentiles to reduce cost. Test a large ordinary collection for correctness, alongside empty input policies across these consumers.

### XCT-030 [low] Response telemetry observer has no failure isolation
- Location: packages/server/src/server.ts:176-187
- Money-moving area: no
- Repro: Source-only check, `nl -ba packages/server/src/server.ts | sed -n '176,187p'`: the finish listener calls metrics.record and an optional caller-supplied sink without any exception/rejection handling. These calls are separate from the route's request try/catch. Inference: a synchronous sink exception (for example a failed log write) propagates outside the response error boundary; an async sink rejection is not observed. No server crash or external request was attempted.
- Impact: A failing logging/metrics hook can affect an otherwise successful request's process rather than just diagnostics; reachability depends on the supplied sink implementation.
- Fix proposal: Isolate observer failure, define the sink's sync/async contract and report failures without recursive logging. Add a server unit test injecting a throwing sink and, if async is supported, a rejected sink promise; assert the completed request and the observer-error accounting remain separate.

### XCT-031 [low] DAS adapter does not distinguish HTTP failure from an empty result
- Location: packages/venues/src/helius.ts:62-75,79-97
- Money-moving area: no
- Repro: Source-only check `nl -ba packages/venues/src/helius.ts | sed -n '62,97p'`: both adapters parse JSON without inspecting HTTP status and default missing result/items to []. Inspection shows a non-success JSON response lacking the JSON-RPC error member follows the same path as an explicitly empty successful result. Did not instantiate the auth-required adapter or contact Helius.
- Impact: A failed DAS query can be presented to a wallet-data consumer as no assets, losing both failure context and completeness. Inference from code, not an observed live response.
- Fix proposal: Reject non-success HTTP status and malformed/missing result envelopes with a typed, redacted provider error. Mock HTTP failure, protocol failure, valid empty and valid nonempty results in an offline fixture with no real credentials.

## Coverage

### Build, dependencies and supply chain

- Reviewed branch `audit/security-bugs-2026-12`, checkout HEAD `187e9db` (includes earlier review passes). Test environment Node v22.23.5, npm 10.9.9, with the already-installed workspaces. Ran `npm run build` first (exit 0); `npm test` subsequently passed its index check and all **1,071** tests (0 failures, 0 skipped); explicit `node scripts/index.mjs --check` also passed (35 packages). The reported counterexamples are supplemental offline checks, not changes to existing tests; no test list changed, so no index regeneration was needed.
- Ran `npm audit --json`: exit 0, report version 2, zero info/low/moderate/high/critical vulnerabilities and zero total known advisories. Ran `npm audit --omit=dev`: exit 0, found 0 vulnerabilities. No known advisories to rate for reachability from either graph at the time of the scan. npm's first report includes workspace package/link entries (reported prod 71, dev 3, total 73); those entries are not 71 external runtime libraries. Audit databases are incomplete and time-dependent; a clean report is not proof that Node, local implementations or future dependencies have no vulnerabilities.
- Ran `npm ls` and `npm ls --all`: both exit 0, no missing or invalid dependency report. Read the root manifest and all 35 workspace manifests. Runtime dependency entries resolve only to local `@bark/*` workspaces (zero third-party runtime dependencies in the installed npm graph, as claimed). The three external packages are development-only: TypeScript 5.9.3, @types/node 22.20.5, and transitive undici-types 6.21.0. The development packages are reachable during compile/typecheck, not required by shipped runtime modules. Node built-ins and separately invoked tools remain outside that assertion.
- Lockfile v3 (`package-lock.json:4`); external tarball records have registry.npmjs.org origins, versions and SHA-512 SRI (`package-lock.json:162-190`). Cached archive SHA-512 checks matched the lockfile for all three external packages and installed manifest versions matched the lock. Checked root/workspace/external installed manifests for install/preinstall/postinstall/prepare lifecycle hooks and lockfile hasInstallScript entries: none observed. Root pretest is a repository index consistency check, not an install hook. No fresh install or registry re-resolution was performed, so this does not attest that every extracted installed file matches the archive.

### Secret handling and history

- Checked working-tree tracked files and nonignored untracked-file listing before creating this report (813 tracked files, no nonignored untracked files then). Used case-insensitive, binary-skipping, **filename-only** pattern searches, not raw matching-line output. Historical search covered all 511 reachable revisions across refs (`git rev-list --all`; 505 reachable from HEAD). For each targeted pattern, ran `git grep -liI -E -e "$pattern" -- .` on the working tree, `git grep -liI -E -e "$pattern" <batch-of-60-revisions> -- .` across the reachable revisions, and `git log --all -p -i -G "$pattern" --format='commit %H' -- .` with patch text consumed without displaying it and only matching commit counts retained.
- Zero matches in those scans for common provider token shapes (AWS/GitHub/Slack/Google/Stripe/OpenAI), PEM private-key headers, application bearer-key shape, long literal credential assignments, credential-bearing URL userinfo/query/provider-path shapes, labelled long mnemonic phrases, sensitive env assignments, nonloopback private-network host URLs, literal Telegram/Discord credential shapes, and labelled raw private-key arrays/hex. This is a heuristic negative result, not proof of absence or validation of any credentials.
- Explicit URL-assignment patterns (RPC_URL/WEBHOOK_URL/PRIVATE_URL/DATABASE_URL) produced five current file paths: README.md, docs/e2e.md, docs/rpc-client.md, scripts/e2e.mjs and scripts/fetcher-rpc.mjs. There were 2,065 revision-path matches across the same five paths and three patch-match commits. Classified values automatically without showing them: current matches consist of placeholders and a public Solana endpoint; the entire history deduplicates to one placeholder and one public endpoint, neither with userinfo/query/private path. No candidate actual credential disclosed or detected.
- Checked historical filenames using `git log --all --format= --name-only` with .env, .env.*, .npmrc, *.pem, *.key (root and nested) pathspecs. Only .env.example in a different reachable ref at commit 09f06b71 was found; its four assignments were blank. No such tracked private file in this checkout. Current `.gitignore:5-6` ignores .env and .env.* (including an example template by default), but is not a comprehensive credential guard; ordinary JSON/text files and other operational paths need separate controls. An ignore rule is not a history scrubber.
- Read `docs/api-keys.md` with sensitive-looking values masked: it describes one-time issuance, hashed key storage, bearer authentication, scope/expiry, and rotation/revocation limitations. There is no `docs/env.md` in this checkout; it exists on the other reachable ref mentioned above and its masked text recommends explicitly injecting configuration and never logging/committing credential-bearing RPC URLs. Do not assume those historical-only instructions are present here. The diagnostic/evidence risks are documented above; no real secret exposure was verified. Consider a maintained environment guide, explicit safe example, and automated pre-commit/CI secret checks with redacted reporting.
- Did **not** open ignored local credential/config directories or files, real environment values, host credentials, key material, binary blobs, unreachable git objects or external account/provider records. No real credential was tested for validity, and no value matching a potentially secret field was printed. Network was used only for npm audit.

### Source-review scope

Fully read (production implementation files, excluding trivial barrel exports unless noted):

- Dependency manifests, lockfile dependency metadata, .gitignore, masked docs/API-key practices above.
- `packages/{rpc,api,auth,runner,indexer,stream,telemetry,alerts,integration}/src` implementations; server metrics.ts and shutdown.ts.
- `packages/solana/src/units.ts`; `packages/pnl/src/{pnl,fills,leaderboard,card,index}.ts`; `packages/rewards/src/*.ts`; `packages/costs/src/costs.ts`; `packages/launch/src/{config,risk,fee-schedule}.ts`.
- `packages/eval/src/{split,metrics,targets,decay,pacing,scoring,dataset,placebo}.ts`; `packages/market-intel/src/{bundles,clusters,dev,holders,snapshot,full-holders,metrics,risk,lookalike,sentiment,sentiment-ingest,belief-sentiment}.ts`.
- `packages/chart/src/candles.ts`, `packages/series/src/index.ts`; `packages/cli/src/{holders-data,venues-cmd}.ts`.
- `packages/venues/src/{http,goplus,dexscreener,dexscreener-pairs,backpack,helius,jupiter,pumpfun,pyth,axiom,onchain-price,types,attribution,chain-prices,boop,bonkswap,moonshot,launch-graduation,spread-alert,birdeye}.ts`; inspected selected corresponding tests and reward-model documentation.

Skimmed / searched:

- Repository-wide production TypeScript scan for numeric-conversion and rounding sites (Number, parseFloat, parseInt, Math.*, Date.*, bigint serialization via JSON.stringify and BigInt), catch/async handling, and collection ordering/duplicate patterns. Reviewed implicated paths/selected call sites; not every cast or callback was executed. Amount-related approximations used intentionally for display/statistics were not automatically classified as bugs.
- `packages/server/src/server.ts` substantially read (some middle routes skimmed), `packages/cli/src/main.ts` targeted error/argument/alerts/risk/watch/basis/JSON paths, chart-page.ts and other CLI helpers via searches; selected portions of pumpfun/index-trades.ts, pumpswap/decode-transaction.ts, eval/labelling.ts and eval/audit.ts, labels/labels.ts and related JSONL paths, venues/fomo.ts and volatile-tokens.ts. Inspected scripts/index.mjs and verify-chain.mjs for relevant index/evidence behavior.
- Read earlier report headings and implicated findings rather than duplicating them: DEC-001–008, DEC-014/016/023–025/029–033, PLN-014/016–019/021/025/027–030, INP-001–010/012–016/023/025/027/031/035 cover existing cross-cutting persistence/RPC, bigint conversion/serialization, bps, ordering, timezone, telemetry, lifecycle and boundary issues. A few distinct downstream occurrences above cross-reference those parts. No conclusion that previous passes' proposals have been implemented.

Not covered / limitations:

- No exhaustive line-by-line reread of every binary decoder, account layout, SPL/venue instruction or program-specific math; only relevant numerical/error sites and prior-report context. No deep review of all embedded, execution, orderentry, orders, launch, wallet, txbuilder, Jupiter swap/v2 builder paths, nor signing/bundle/sniping/copy-trade transaction logic. These are document-only in any case. No transaction creation/signing/sending, real wallet tests, validator scripts, live market-data/RPC calls, or operational credentials used.
- Did not exhaustively fuzz JSON, Unicode, extreme-size inputs, concurrent actors, every possible error/retry path, or all provider schemas. No dependency install/rebuild from clean machine, SBOM, runtime Node vulnerability assessment, or external source verification of provider unit contracts. Findings state measured offline outputs where available; source-only observations and conditional impacts are marked as such.
- Only this part file was changed; no git writes, no implementation fixes, no weakened tests.
