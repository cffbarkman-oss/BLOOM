# Pass 01 — Decoders, parsers and the indexer

Reviewed the existing code and compiled output, without modifying production code. The findings below distinguish observed offline behavior from consequences inferred from the implementation. No live provider, mainnet operation, credential, or attack-path testing was involved. Severities reflect the currently documented read-only/analytics deployment rather than assuming an attacker or live trading integration.

### DEC-001 [medium] RPC poll loses transactions fetched before a transient failure
- Location: packages/rpc/src/fetcher.ts:194-232; scripts/fetcher-rpc.mjs:20-30
- Money-moving area: no
- Repro: Offline test with the existing fetcher mock pattern: return signatures newest first `[B,A]`; `getTransaction(A)` succeeds, then `getTransaction(B)` throws a temporary connection error. Restore B and retry the same signature window. Observed: first fetchBatch rejects after remembering A (seen count 1); retry emits only B. A was never delivered.
- Impact: An ordinary provider outage can silently drop indexed history even while the signature remains in the polling window; incomplete charts, volume and other analytics. The documented serve fetcher uses this library.
- Fix proposal: Stage the seen entries until a batch has been successfully returned/acknowledged, or return the successful portion with explicit failure metadata. Define acknowledgement after durable storage, not just after fetching. Test the two-transaction failure/recovery sequence and ensure both appear exactly once in the persisted history.

### DEC-002 [medium] Null RPC transaction is remembered as processed
- Location: packages/rpc/src/fetcher.ts:194-198,223-232
- Money-moving area: no
- Repro: Mock the same signature window `[B,A]`; first poll returns null for A and a normal transaction for B, then both become available. Observed first result contains B; next result is empty, not A.
- Impact: A temporarily unavailable transaction disappears from the stream until the seen cache evicts it (and then only if it remains in the provider's window).
- Fix proposal: Track unresolved entries separately, with bounded retry and explicit diagnostics; only mark accepted transactions delivered after acknowledgement. Test null on the first poll and a successful retrieval of the same signature on the second.

### DEC-003 [medium] Backfill checkpoint can survive without the events it covers
- Location: packages/stream/src/backfill-run.ts:29-43; packages/stream/src/backfill-progress.ts:20-35,42-55
- Money-moving area: no
- Repro: Offline minimal test: `const p=new BackfillProgress(); const gaps=[{from:1,to:1}]; const provider=async b=>[{id:'e',slot:b.from,payload:'ok'}]; const a=await runBackfill(gaps,p,provider,()=>{throw Error('save failed')}); const b=await runBackfill(gaps,p,provider,()=>{});`. Observed a.completed=0 and a.failed.error='save failed', yet p.toJSON() contains the completed range and b.planned=0. Source additionally shows the successful checkpoint being saved before the result containing events is returned.
- Impact: A temporary checkpoint write error, or interruption between checkpoint and downstream event persistence, can leave a permanent gap or false completeness indication.
- Fix proposal: Require the event batch to be committed to an idempotent durable sink before marking its range complete, and stage the progress change until checkpoint success. Test checkpoint failure and simulated restart between the two commits.

### DEC-004 [medium] Torn JSONL tail consumes the next valid append
- Location: packages/runner/src/store.ts:92-107,122-126; packages/runner/test/runner.test.ts:65-73; packages/labels/src/store.ts:39-50,75-79
- Money-moving area: no
- Repro: Using a temporary file and existing valid event fixture, append one event, simulate an interrupted final write by appending an incomplete JSON line without a newline, reopen FileEventStore, append another valid event, and reopen again. Observed append reports added=1 and in-memory size=2, but reopened store contains only the first event. Equivalent test using a valid label fixture and FileLabelStore starting from an interrupted empty-store write reports added=1, then reopen size=0.
- Impact: Crash recovery looks successful, but the next event or operator label is silently lost on restart. Existing runner test verifies only the initial load of the interrupted file.
- Fix proposal: Under exclusive writer ownership, preserve a valid unterminated final record or safely quarantine/truncate the interrupted record and restore the line boundary before appending. Count and report corrupt records rather than treating them as observed data. Add append-and-reopen tests for both stores after an interrupted write and after a complete record lacking a terminator.

### DEC-005 [medium] Event and label stores advance duplicate state before write success
- Location: packages/runner/src/store.ts:110-127; packages/runner/src/runner.ts:35-36; packages/runner/src/scheduler.ts:108-137; packages/labels/src/store.ts:66-79
- Money-moving area: no
- Repro: Construct a store using an absent temporary file path. Put an empty directory at that path to simulate a filesystem failure, attempt to append a normal fixture, remove the empty directory, and retry the identical record on the same store object. Observed EISDIR on first call, followed by added=0, duplicates=1, size=0 on retry for both FileEventStore.append and FileLabelStore.add.
- Impact: Ordinary filesystem failure makes a subsequent retry falsely succeed as a duplicate, losing event/label history until state is reconstructed.
- Fix proposal: Use a batch-local set of staged IDs/keys; publish to the in-memory index only after successful persistence. Define recovery for partial/uncertain writes by reconciling durable records before retry; also coordinate the RPC seen acknowledgement in DEC-001. Add a one-time write-failure regression for both stores.

### DEC-006 [medium] Trade ordinal is not transaction position within a slot
- Location: packages/indexer/src/indexer.ts:16-28,142-165; packages/stream/src/events.ts:28-29,121-129; packages/stream/src/backfill.ts:52-55; packages/runner/src/store.ts:156-169; packages/chart/src/candles.ts:57-85
- Money-moving area: no
- Repro: `indexTransactions([tx('first'),tx('second')],{source:'pumpfun',decode:()=>[trade1,trade2]}).events.map(e=>e.id)`, where both local fixture transactions have identical slot/time and each decoder returns two valid trades. Observed order first:0, second:0, first:1, second:1; reverse input and order becomes second:0, first:0, second:1, first:1. Additionally mergeBackfill's same-slot string comparison sorts ordinal 10 before ordinal 2.
- Impact: Same-slot history can take different orders during live ingestion versus backfill, distorting OHLC open/close and latest trade pricing. A deterministic unique ID alone does not establish chain order.
- Fix proposal: Obtain actual transaction position within the block from the source when available; retain a separate event occurrence ordinal for identity. Use one comparator across ingestion, replay, merge and store. Make unavailable ordering explicit. Test multiple transactions with multiple trades in one slot, permutations of delivery, and double-digit event ordinals.

### DEC-007 [medium] Independent venue decodes can collide on event ID
- Location: packages/indexer/src/indexer.ts:13,58-59,142-146; packages/stream/src/events.ts:22-29,60-63; packages/runner/src/store.ts:111-121
- Money-moving area: no
- Repro: Offline temporary FileEventStore, same local cross-venue transaction signature 'two-venues', two different valid trade fixtures/mints: `runOnce(store,[tx],'pumpfun',()=>[tradeA]); runOnce(store,[tx],'pumpswap',()=>[tradeB]);`. Observed second run stored=0, duplicates=1; only two-venues:0 from pumpfun remains.
- Impact: A combined multi-venue store can omit legitimate distinct events from a routed transaction. Actual production multi-source deployment was not verified.
- Fix proposal: Define identity using a globally stable instruction/log occurrence, or namespace source and event kind plus ordinal when occurrence cannot be recovered. Plan migration for stored IDs. Add a cross-venue same-signature regression and an exact replay regression.

### DEC-008 [medium] Non-final history cannot be corrected when a slot changes
- Location: packages/rpc/src/fetcher.ts:120-123,194-226; packages/indexer/src/indexer.ts:16-28,142-165; packages/runner/src/store.ts:110-127; scripts/fetcher-rpc.mjs:20-30; scripts/serve.mjs:81-88
- Money-moving area: no
- Repro: With a temporary store and one valid local transaction/trade fixture, runOnce at slot 100, then replay the same signature and trade with slot 101 (modeling a corrected source history). Observed second run stored=0, duplicates=1, persisted event still at slot 100. RPC implementation uses confirmed commitment; neither the envelope nor store carries canonical block/finality state. No live fork was tested.
- Impact: Inference: a genuine confirmed fork that is abandoned or replayed could leave obsolete events and incorrect ordering/volume permanently in the store.
- Fix proposal: Either explicitly consume finalized-only history (both signature and transaction reads), or model provisional versus canonical events and reconcile/roll back before finalized promotion. Test a mock history where a confirmed event disappears and another moves slots; verify final history and dedupe after restart.

### DEC-009 [medium] Inner-instruction event fallback uses the wrong encoding
- Location: packages/pumpfun/src/parse.ts:288-324; packages/pumpswap/src/parse.ts:123-138; packages/solana/src/rpc.ts:242-253
- Money-moving area: no
- Repro: Build a normal offline jsonParsed transaction fixture with empty logs, successful metadata and one inner instruction for the respective program. Use existing event bytes from TRADE_CAPTURE.tradeEventHex or AMM_CAPTURE.sellEventHex, prefixed by the existing event-CPI discriminator, serialized with encodeBase58. Observed parsePumpTransaction and parseAmmTransaction respectively return 0 trades/swaps instead of 1; the existing base64 form is decoded.
- Impact: CPI-only events from the ordinary Solana instruction representation are absent from the read-only capture path, especially when logs are truncated.
- Fix proposal: Decode instruction data using its specified base58 wire format, not heuristic alternatives. Add the canonical jsonParsed inner-instruction fixture for both programs and keep log parsing in base64.

### DEC-010 [medium] Event fallback ignores CPI occurrences when any log event is present
- Location: packages/pumpfun/src/parse.ts:261-274; packages/pumpswap/src/parse.ts:113-140
- Money-moving area: no
- Repro: Source inspection, alongside DEC-009's local fixture check: `nl -ba packages/pumpfun/src/parse.ts | sed -n '261,274p'; nl -ba packages/pumpswap/src/parse.ts | sed -n '113,140p'`. Observed the inner-instruction collector is gated on an entirely empty trade/create or swap list; the ordinary one-event fixture confirms the log path. A mixed partially logged transaction has not been tested end-to-end against a live source.
- Impact: Inference: if a transaction has some complete logs but other events only in inner instructions, the parser silently misses the latter.
- Fix proposal: After the wire-format correction, reconcile corresponding log and CPI occurrences instead of making an all-or-nothing choice. Test a transaction with two independently recorded events, only one represented in logs and both in CPI, requiring each occurrence exactly once.

### DEC-011 [medium] Coarse event deduplication collapses distinct trades
- Location: packages/pumpfun/src/parse.ts:225-240; packages/pumpswap/src/parse.ts:92-110
- Money-moving area: no
- Repro: Offline normal event fixture pair derived from TRADE_CAPTURE: same mint/user/SOL amount but a one-unit difference in token amount; analogous AMM_CAPTURE pair with same pool/user/base amount but differing quote output. Pass as two event records in a single fixture transaction. Observed one decoded trade/swap in each parser rather than two.
- Impact: Repeated fixed-size trades or routed fills in the same transaction may be undercounted; their prices and volume are lost despite the distinct events.
- Fix proposal: Dedupe by occurrence/trace identity, aligning duplicate representations across sources rather than collapsing matching amounts. Add regressions for repeated sizes with different outputs and keep existing whole-trace duplicate behavior pinned.

### DEC-012 [medium] Program attribution is not established before decoding log events
- Location: packages/pumpfun/src/parse.ts:261-274; packages/pumpfun/src/decode-transaction.ts:96-128; packages/pumpfun/src/watch.ts:90-100; packages/pumpswap/src/parse.ts:113-121; packages/pumpswap/src/decode-transaction.ts:83-105; packages/pumpswap/src/markers.ts:56-76
- Money-moving area: no
- Repro: Source audit and existing positive fixture tests: `node --test packages/pumpfun/dist/test/parse.test.js packages/pumpfun/dist/test/decode-transaction.test.js packages/pumpswap/dist/test/parse.test.js packages/pumpswap/dist/test/decode-transaction.test.js`. Observed tests pass with event-only log fixtures, and the code does not track the emitting program invocation. These are normal decoding tests, not an authenticity attack reproduction.
- Impact: A decoder's accepted layout is not proof of event provenance. Attribution, charts, and migration signals may be unreliable when logs contain multiple programs; frequency and externally reachable impact are unknown.
- Fix proposal: Track the invocation stack and validate event attribution against the expected program before admitting chain evidence. Distinguish explicit offline unverified fixtures from verified RPC events. Add provenance tests for ordinary nested calls, unrelated log context, and incomplete invocation context.

### DEC-013 [medium] Account data callers omit program/type validation
- Location: packages/cli/src/main.ts:625-646,865-880; packages/solana/src/token-account.ts:29-44; packages/venues/src/onchain-price.ts:49-57,88-96; packages/venues/src/chain-prices.ts:43-56; packages/venues/src/bonkswap.ts:86-94; packages/market-intel/src/full-holders.ts:63-76
- Money-moving area: no
- Repro: Source audit: `nl -ba packages/cli/src/main.ts | sed -n '625,646p;865,880p'; nl -ba packages/venues/src/onchain-price.ts | sed -n '49,57p;88,96p'`. Observed decoding live-account response bytes without requiring the expected RPC account owner; vault mint/type is not established either. Low-level byte decoders by design cannot prove ownership. Existing normal fixture tests pass without asserting boundary provenance. No adversarial account or public-node reproduction run.
- Impact: Read-only curve, pool, holder and price reports can confuse a byte layout with the intended account type. Actual bad account data in a deployment was not observed.
- Fix proposal: Add typed RPC-account validation wrappers enforcing program owner, encoding, expected account type/discriminator and vault mint/state/relationship before deriving analytics; check compatible token account extensions by program. Add mocked RPC boundary tests with ordinary fixtures for each expected owner/type and explicit rejection of mismatches; retain raw fixture decoders for offline analysis.

### DEC-014 [medium] Non-SOL quote trades are indexed with the SOL field
- Location: packages/pumpfun/src/index-trades.ts:30-45; packages/pumpfun/src/events.ts:15-17,73-76,194-197; packages/stream/src/trades.ts:13-19
- Money-moving area: no
- Repro: Decode existing TRADE_CAPTURE event and call toIndexableTrade with a normal v2 non-SOL quote example `{...trade,quoteMint:new PublicKey('EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v'),solAmount:1000n,quoteAmount:200n,tokenAmount:100n}`. Observed quoteSize=1000n and price=10; expected quoteSize=200n and raw quote/base price=2.
- Impact: Charts and volume for a non-SOL curve use the wrong raw amount and lose denomination; even a correctly decoded event can be incorrectly indexed.
- Fix proposal: Use the appropriate v2 quote amount; carry quote asset and units throughout the read-only indexing/chart contract rather than summing unlike assets. Preserve v1 and SOL-quoted semantics. Test divergent SOL/quote pairs and existing legacy fixtures.

### DEC-015 [medium] Buy reconciliation uses the sell cost formula
- Location: packages/pumpfun/src/settlement.ts:59-94; packages/cli/src/main.ts:615-619
- Money-moving area: no
- Repro: Parse the ordinary LAUNCH_CAPTURE.buyEventHex fixture with parsePumpLogs. Reconcile a single-user native-quote buy with synthetic preBalance = Number(trade.solAmount)+1000, postBalance=0, network fee=1000. Observed grossQuote=246404309n, userDelta=-246405309n, totalCosts=492809618n instead of 1000n.
- Impact: Read-only capture/PnL analysis overstates costs of a straightforward buy, roughly doubling the gross trade amount. Transaction-wide balance changes also cannot in general be attributed to each individual trade.
- Fix proposal: Distinguish buy outflow from sell inflow in analytics and explicitly mark non-SOL quote, multiple trades or unrelated flows as not individually reconciled when attribution is absent. Test ordinary single buy and sell, and a multiple-trade fixture. This is a reporting proposal, not transaction or settlement execution logic.

### DEC-016 [medium] Native u64 balances lose precision before conversion to bigint
- Location: packages/solana/src/types.ts:9-15,68-79; packages/solana/src/rpc.ts:180-193; packages/pumpfun/src/settlement.ts:45-54
- Money-moving area: no
- Repro: Run local nativeFlows on a parsed ordinary JSON transaction with one account, preBalances containing decimal integer 9007199254740992 and postBalances containing 9007199254740993, fee=0. Observed no flows (`[]`) rather than a +1n delta: both JSON numbers have already rounded to the same JavaScript Number before BigInt.
- Impact: A read-only accounting report for sufficiently large native balances can lose lamport changes. BigInt conversion after native JSON parsing cannot recover the original integer.
- Fix proposal: Preserve exact integer tokens for native u64 amounts through transport and types, or explicitly reject unsafe values as unknown until a lossless parsing path exists. Test adjacent large balances from raw JSON (not already-rounded JS literals) and ordinary small balances; do not round silently.

### DEC-017 [medium] Fee-config and V3 length readers interpret u32 as signed
- Location: packages/pumpfun/src/v3.ts:71-77,108-120
- Money-moving area: no
- Repro: Source/type-width check: `nl -ba packages/pumpfun/src/v3.ts | sed -n '71,77p;108,120p'`. Observed both declared u32 values are assembled via JS bitwise operators that yield signed 32-bit results; only the upper bound is checked. Valid existing vectors pass; no adversarial byte payload constructed.
- Impact: Inference from the arithmetic: invalid or unsupported lengths/counts can be misclassified instead of consistently rejected. Fee config and instruction fields deserve conservative handling; effect on actual on-chain authorization is unknown.
- Fix proposal: Document only: read lengths/counts as checked unsigned little-endian values (e.g. ByteReader.u32), validate remaining bytes and schema caps before slicing or iterating. Pin valid boundary cases and rejected out-of-range lengths/counts in decoder tests, without changing transaction construction here.

### DEC-018 [medium] Label capture treats a network failure as evidence of a rug
- Location: scripts/label-capture.mjs:55-65; packages/eval/src/capture.ts:30-39,58-69; scripts/label-capture.mjs:23-28
- Money-moving area: no
- Repro: Offline minimal integration test: run script as imported module with `process.argv=['node','scripts/label-capture.mjs','--file',tempPath,'--max','1']`; replace global fetch with a mock returning one ordinary Solana profile and rejecting its per-token pair lookup with Error('temporary connection failure'). Observed one written record, verdict='rug', liquidityUsd=0, volume24hUsd=0. No network performed.
- Impact: Provider failure is recorded as a measured negative label, potentially biasing evaluation metrics and permanently blocking later re-capture because existing mints are skipped. Whether earlier committed evidence contains such failures is unknown.
- Fix proposal: Separate unavailable/invalid pair response from a successfully validated empty pair list; do not label unavailable data, report and retry later. Check HTTP status and schema. Add mocked transient rejection, explicit no-pairs success and normal positive pair tests.

### DEC-019 [medium] Dataset loader counts every mint-bearing event as a trade
- Location: packages/eval/src/dataset.ts:38-66,81-87; packages/stream/src/events.ts:18-35; packages/cli/src/main.ts:424-441
- Money-moving area: no
- Repro: `node --input-type=module -e "import {readStoredMints} from './packages/eval/dist/src/dataset.js'; console.log(readStoredMints(JSON.stringify({id:'fixture:0',kind:'launch',source:'pumpfun',slot:1,index:0,blockTime:1700000000,signature:'fixture',mint:'A',payload:{}})))"`. Observed trades=1, lastTradeAt=1700000000, malformed=0 for a launch with no trades.
- Impact: A labelled but untraded launch can enter the benchmark despite the explicit requirement for observed trades. Other envelope kinds can inflate trade counts and change lastTradeAt.
- Fix proposal: Require trade kind (or a separately validated legacy trade record), classify non-trade events separately, and dedupe by event occurrence when importing replay files. Test mixed launch/liquidity/trade envelopes, a launch-only mint, and the existing valid trade fixtures.

### DEC-020 [medium] Early-buyer labels include sellers
- Location: packages/labels/src/from-trades.ts:15-20,42-72; packages/stream/src/trades.ts:20-23; docs/labels.md:86-88
- Money-moving area: no
- Repro: `labelsFromTrades([{id:'sale',mint:'mintExample',trader:'seller',side:'sell',at:1},{id:'purchase',mint:'mintExample',trader:'buyer',side:'buy',at:2}])` in the compiled JS. Observed seller labelled early buyer rank 1 and actual buyer rank 2; TradeLike omits side.
- Impact: Behavior labels can falsely attribute buys to ordinary sellers and misrank genuine buyers. No live integration of this adapter was established.
- Fix proposal: Specify an explicit side-bearing input or validated buy-only adapter; do not infer buy when side is missing. Add mixed-sale/purchase and unknown-side regressions while retaining prefiltered-input tests through the documented adapter.

### DEC-021 [low] WebSocket unsubscribe acknowledgement restores subscribed state
- Location: packages/solana/src/ws.ts:129-139,157-165,179-192
- Money-moving area: no
- Repro: Normal mock socket lifecycle: construct LogsSubscriber with injected socketFactory and local example.invalid URL; connect and signal open; acknowledge subscription request id 1 with result 42; call unsubscribe and acknowledge request id 2 with result true. Observed isSubscribed becomes true after unsubscribe (expected false).
- Impact: Incorrect lifecycle and status reporting after an ordinary disconnect/unsubscribe, potentially making reconnect management unreliable.
- Fix proposal: Correlate responses with pending request IDs and operation kinds; accept numeric subscription result only for matching subscribe acknowledgement. Add an unsubscribe-acknowledgement regression with the existing fake socket.

### DEC-022 [low] Missing metadata reports a successful empty decode reason
- Location: packages/pumpfun/src/decode-transaction.ts:64-90,130-133
- Money-moving area: no
- Repro: `node --input-type=module -e "import {decodePumpfunTransactionDetailed as d} from './packages/pumpfun/dist/src/decode-transaction.js'; console.log(d({meta:null}))"`. Observed zero trades with reason='none', despite code comment reserving 'none' for a batch producing trades.
- Impact: Missing RPC metadata becomes indistinguishable from success in decoder diagnostics; operators may undercount unavailable data.
- Fix proposal: Return an explicit missing-metadata reason and count it separately, including where failed/unknown outcomes are surfaced. Test null and absent metadata and valid no-trade logs.

### DEC-023 [low] Exact numeric one-lamport input fails decimal conversion
- Location: packages/solana/src/units.ts:21-28,84-85
- Money-moving area: no
- Repro: `node --input-type=module -e "import {solToLamports} from './packages/solana/dist/src/units.js'; console.log(solToLamports(0.000000001))"`. Observed Invalid decimal amount: "1e-9" instead of 1n.
- Impact: The public helper advertises numeric as well as string inputs but rejects ordinary representable small amounts once JS prints exponential notation. It is a shared amount helper potentially relevant to transaction paths.
- Fix proposal: Document only: define exact supported numeric semantics (or require decimal strings consistently); reject ambiguous precision rather than rounding. Pin one-lamport/zero/boundary cases, decimal-string compatibility and excess precision rejection.

### DEC-024 [low] Zero-decimal formatting emits a fractional digit
- Location: packages/solana/src/units.ts:67-81
- Money-moving area: no
- Repro: `node --input-type=module -e "import {formatAmount} from './packages/solana/dist/src/units.js'; console.log(formatAmount(100n,0,{trim:false}))"`. Observed '100.0' instead of '100'; parsing that output with zero decimals rejects it.
- Impact: Integer-denominated tokens fail a non-trimming display/parse round trip.
- Fix proposal: Handle zero decimals explicitly without a fractional component, retaining grouping/sign behavior. Add zero-decimal round-trip tests for both trim settings.

### DEC-025 [low] Overlapping backfill ranges count and fetch duplicate work
- Location: packages/stream/src/backfill.ts:31-48; packages/stream/src/backfill-run.ts:29-34
- Money-moving area: no
- Repro: `missingSlotCount([{from:1,to:3},{from:2,to:4}])` returns 6 rather than 4 unique slots; planBackfill returns overlapping ranges.
- Impact: Redundant provider queries and double-counted progress, with duplicate payloads until eventual merge; avoidable cost to recovery.
- Fix proposal: Normalize ranges into their union before counting and batching, including remaining progress. Test overlapping, touching and out-of-order ranges.

### DEC-026 [low] Lookup-table addresses omitted from mint diagnostics
- Location: packages/rpc/src/fetcher.ts:109-114,122,130-145; packages/solana/src/types.ts:63-72; packages/indexer/src/indexer.ts:75-81,126-132
- Money-moving area: no
- Repro: Mock a normal v0 JSON RPC transaction with message.accountKeys=['static-account'] and meta.loadedAddresses={writable:['pool'],readonly:['mint']}, err:null. Feed getTransaction result into indexTransactions with an ordinary fixture decoder returning a trade for 'mint'. Observed accountKeys=['static-account'] and stats.unverifiedMint=1 even though mint is a loaded address.
- Impact: Incorrect mint-presence diagnostics for lookup-table transactions; current indexer does not discard the trade based on that diagnostic.
- Fix proposal: Normalize static account keys plus loaded writable then readonly keys; distinguish jsonParsed responses already expanded. Add an ordinary lookup-table response fixture and regression on diagnostic count.

### DEC-027 [low] Lag JSONL round-trip drops event count
- Location: packages/cli/src/lag.ts:71-85; packages/series/src/index.ts:42-51
- Money-moving area: no
- Repro: `parseLagSeries(lagLine({status:'ok',events:42,indexerRunning:true,lagSeconds:7,batches:3},'2026-11-19T14:00:00Z'))`. Observed one sample with events=-1 instead of 42.
- Impact: Consumers of the lag parser lose recorded event counts; current CLI report only uses lag, so immediate reporting impact is limited.
- Fix proposal: Parse event count as a separately validated optional field, preserve sentinel for older lines without the field. Add a writer-reader round-trip test for 42 and legacy absence.

### DEC-028 [low] Sampling reports callback failures as both measured and failed
- Location: packages/series/src/index.ts:203-215; packages/cli/src/main.ts:514-516,581-587
- Money-moving area: no
- Repro: Offline fake clock taking samples at 0 and 1000ms; read returns 4, onPoint throws an ordinary write failure. Observed points.length=2, failures=2, unmeasured=0, despite the basis report describing failed samples as not written.
- Impact: In-memory summary and persisted history can disagree; failure counters conflate measurement and storage.
- Fix proposal: Separate measurement result from persistence failures and surface each outcome explicitly; alternatively add points only after acknowledgement if the contract is persisted points. Test a failing sample sink and a measurement failure independently.

### DEC-029 [low] Time series with unspecified zone gives host-dependent gaps
- Location: packages/series/src/index.ts:20,38-40,61,90-98,119-121
- Money-moving area: no
- Repro: Parse two ordinary hand-edited JSONL rows timestamped 2026-03-08T01:59:00 and 2026-03-08T03:01:00 with field value=1,2; check gaps with expected interval 90000ms. Observed under TZ=UTC: malformed=0, span=3720s, gaps=1; under TZ=America/New_York: malformed=0, span=120s, gaps=0.
- Impact: A saved series yields different statistics on different hosts and across DST, contrary to stable historical measurement.
- Fix proposal: Require valid ISO/RFC3339 time with Z or explicit offset and define legacy zone-free data handling. Test missing zone rejection/diagnostic and equivalent explicit offsets under multiple host timezones.

### DEC-030 [low] FileLabelStore instances do not share current duplicate state
- Location: packages/labels/src/store.ts:27-37,66-79
- Money-moving area: no
- Repro: Open handles A and B to the same absent temporary file; A.add([valid fixture]); observe B.size()=0; B.add([same fixture]) reports added=1 and reopen size=2.
- Impact: Two ordinary store handles can disagree and replay identical records twice. Current single-process deployment limits impact, but multi-handle ownership is not enforced.
- Fix proposal: Declare and enforce single-writer ownership and refreshed read contract, or serialize load/dedupe/append across writers. Reopen should dedupe saved records as well. Test two handles and replay under the supported concurrency contract.

### DEC-031 [low] Label store retains mutable aliases to persisted records
- Location: packages/labels/src/store.ts:71-84,91-94; packages/labels/src/labels.ts:119-135
- Money-moving area: no
- Repro: Add an ordinary valid label fixture with label='example'; edit the caller-owned object's label to 'corrected'. Observed store.all()[0].label='corrected' while newly opened store.all()[0].label='example'.
- Impact: Mutable DTOs bypass persistence and label validation; dedupe keys and on-disk/in-memory state diverge.
- Fix proposal: Copy or freeze records at ingestion and return immutable snapshots from queries/resolution. Add tests for caller-side mutation and mutation of returned copies, verifying persistent and in-memory views remain equal.

### DEC-032 [low] Asset cache can extend freshness after a clock change
- Location: packages/cli/src/asset-cache.ts:43-51; packages/cli/src/main.ts:199-206
- Money-moving area: no
- Repro: In a temporary file call writeAssetCache(path,[{symbol:'A'}],new Date(60000)); readAssetCache(path,60,new Date(120400)) reports fresh, ageSeconds=60 when actual age=60.4. readAssetCache(path,60,new Date(0)) reports fresh, ageSeconds=0 despite being future-dated.
- Impact: An ordinary clock rollback can treat an old registry as fresh until the wall clock catches up; the rounding also slightly exceeds the requested age limit.
- Fix proposal: Compare actual elapsed milliseconds to the limit before rounding for display; explicitly invalidate future-dated entries beyond a stated skew allowance. Add precise TTL boundary and clock rollback tests.

### DEC-033 [low] Human label parser accepts ambiguous non-ISO dates
- Location: packages/eval/src/labelling.ts:71-74,153-157
- Money-moving area: no
- Repro: Parse a valid local label fixture with labelledAt='November 20, 2026' (other fields valid, e.g. the existing test fixture). Observed one accepted record and problems=[] rather than the documented ISO-date diagnostic.
- Impact: Timezone and host parser assumptions may alter historical ordering and inferred labelling pace for hand-edited evidence.
- Fix proposal: Require a valid ISO/RFC3339 timestamp with explicit timezone and reject ambiguous date strings, documenting migration of legacy dates. Test explicit offset and UTC forms and non-ISO rejection.

## Coverage

- Build first: `npm run build` passed. Offline existing suites run: solana/pumpfun/pumpswap/bags (141 tests); rpc/series/labels (51); indexer/stream plus runner runner.test and store-index.test (45); eval plus CLI asset-cache, market-intel full-holders, venues onchain-price and chain-prices (80). All 317 selected tests passed. The generated package index check also passed (35 packages); no test count or index refresh was necessary. Additional local checks used compiled dist modules, existing fixtures, fake clocks/sockets, synthetic provider responses and temporary files; no existing test changed. This is not a full monorepo test run.
- Read fully: all source and test files in rpc, series, labels, indexer and stream; solana source except ed25519/pda (skimmed); all pumpfun and pumpswap source files (including their curve/math, programs, and index modules); bags/src/index.ts. Read runner/src/store.ts, runner.ts, scheduler.ts, market.ts and runner tests runner.test.ts, store-index.test.ts, market.test.ts; eval/src/dataset.ts, labelling.ts, capture.ts; CLI asset-cache.ts and holders-data.ts; market-intel/src/full-holders.ts and sentiment-ingest.ts; tokenpage/src/believe-record.ts; api/src/pagination.ts; venues/src/onchain-price.ts, chain-prices.ts, http.ts, bonkswap.ts, raydium-amm.ts, raydium-clmm.ts, raydium-cpmm.ts, raydium-launchlab.ts, meteora-dlmm.ts, orca-whirlpool.ts, boop.ts and moonshot.ts; scripts/fetcher-rpc.mjs, backfill-demo.mjs, label-capture.mjs, matrix-offline.mjs, score-signals.mjs, score-owner-count.mjs, score-holders.mjs; integration/test/evidence.test.ts and matrix-evidence.test.ts.
- Skimmed/targeted reads: solana ed25519/pda, chain decoder test fixtures and test source selectively (suites executed); CLI main.ts and basis.ts, lag.ts parsing and relevant command paths; chart/src/candles.ts; venues/src/backpack.ts registry and cache paths plus relevant fixture tests; scripts/serve.mjs wiring and scripts/index.mjs. Repo-wide tracked-source search inventoried raw JSON/base64/byte parser call sites. Source-level provenance checks above were not tested using adversarial input.
- Not covered: exhaustive review of all peripheral raw-parser call sites outside the named core packages and selected loaders/venue decoders; remaining evidence/capture/scoring scripts, evidence corpus content validation beyond selected tests, external IDL/ABI comparisons, provider-specific response behavior, live chain reorg/finality incidence, load/DoS stress and fuzzing; transaction construction/authorization, signing, wallets, sniping, copy-trade and execution internals (not exercised). No real credentials read or printed. No network access was needed. Findings are documentation only; no implementation, test, index, branch or commit modifications.
