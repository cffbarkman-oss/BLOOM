# Pass 03 — Input validation and network/CLI surface

Document-only defensive review of the current checkout. `npm run build` succeeded before inspection. The existing compiled API/CLI (96), embed/chart/tokenpage (63), telemetry (7), and server metrics (4) tests passed. Reproductions use ordinary inputs, synthetic local files, injected fetch implementations or in-process response stubs; no live provider, signing, real credentials, exploit payloads, or stress tests were used. No source fixes or persistent tests were made in this pass. Severity reflects the current read-only/local-oriented deployment, not a hypothetical live transaction service.

For the minimal JS tests below, use `node --input-type=module` from the checkout, importing the named export from the indicated package's `dist/src` module. For script/file tests use fresh disposable paths in the checkout (never existing production files). The in-process HTTP fixture used for the server checks is `createServer({store, ...options})` with `store = {size:()=>0,lastEvent:()=>null,snapshot:()=>[],tradesFor:()=>[{timestamp:60,price:2,baseSize:1n,quoteSize:2n}]}`. A response `EventEmitter` has `writeHead=(status,headers)=>{res.status=status;res.headers=headers}` and `end=body=>{res.body=JSON.parse(body);res.emit('finish');res.emit('close')}`; emit a request on the server with `{method:'GET',url,headers:{}}` and that response. This tests the handler without opening a listening socket or creating credentials.

### INP-001 [medium] Public and authenticated request budgets are not isolated
- Location: packages/server/src/server.ts:148-153,192-221,539,607; packages/api/src/routes.ts:36-42,96-100,116-135
- Money-moving area: no
- Repro: In the in-process HTTP fixture, GET `/health` once. Observed `RateLimit-Limit` is 120 despite the declared limit of 600. Source inspection confirms the shared window is consumed before authentication, per-key windows are indexed only by key (not by route), and successful gated JSON responses carry the shared limit headers. The HTML/SVG success responses do not carry those headers.
- Impact: Ordinary clients and health probes interfere with one another, including callers which should have their own quota. The documented route limits and observed headers mislead clients about capacity. This is a read API availability issue; no sustained traffic test was performed.
- Fix proposal: Define an explicit bounded global safety cap and enforce the advertised client/route policy independently; use the selected window's headers consistently for all response types. Add fake-clock tests for health's documented limit, independent client/route quotas, and rollover.

### INP-002 [medium] Candle interval and input validation can produce invalid series
- Location: packages/server/src/server.ts:332-337,522-536; packages/chart/src/candles.ts:12-19,42-46,54-84,120-137
- Money-moving area: no
- Repro: GET `/tokens/example/candles?interval=7m` with the one-trade HTTP fixture. Observed 200 with `candles[0].time === null`. Separately, `const c=buildCandles([{timestamp:NaN,price:1,baseSize:-1n,quoteSize:1n}],'1m'); assertCandles(c); console.log(c[0].time,c[0].volumeBase)` prints `NaN -1n`. The SVG route has a different membership check, not a shared validated enum.
- Impact: An ordinary interval typo, bad upstream timestamp, or corrupt volume can yield invalid or misleading chart data instead of a client/validation error.
- Fix proposal: Validate a supported own interval value at both routes and public candle functions; require finite nonnegative timestamps, nonnegative bigint sizes and finite positive OHLC in the library. Pin unsupported interval to a 400 and invalid trade inputs to controlled rejection; preserve valid intervals and chart contracts.

### INP-003 [medium] Route telemetry retains a distinct bucket for each unmatched path
- Location: packages/server/src/server.ts:124-128,176-186,222-224; packages/server/src/metrics.ts:53-79
- Money-moving area: no
- Repro: With the HTTP fixture and `metrics:createMetrics()`, GET two ordinary mistyped routes, `/heath` and `/trade`. Observed `Object.keys(metrics.snapshot().byRoute)` is `['/heath','/trade']`, rather than one unmatched-route bucket. The map has no route-count cap or eviction; only samples per bucket are bounded.
- Impact: A long-running read service accumulates unnecessary labels as clients make distinct mistakes. Growing memory and metrics serialization/sort work are inferred from that unbounded state, not from a load experiment; literal unmatched paths also become log labels.
- Fix proposal: Use a fixed unmatched route label, restrict metrics keys to the route registry or a small bounded set, and keep diagnostic paths separately with suitable sanitization. Add tests covering multiple normal unknown paths and bounded cardinality.

### INP-004 [medium] Request-target parsing is outside the request exception boundary
- Location: packages/server/src/server.ts:159-190,266-275; packages/api/src/routes.ts:154-175
- Money-moving area: no
- Repro: Source-level check: `nl -ba packages/server/src/server.ts | sed -n '159,190p;266,275p'; nl -ba packages/api/src/routes.ts | sed -n '154,175p'`. Observed URL parsing and parameter decoding happen before the dispatch try/catch, and the finish listener decodes the route again. These parsers can throw for invalid input; no malformed wire request or process-crash reproduction was attempted.
- Impact: A parsing failure is not converted into a normal bad-request response. An uncaught exception may affect the availability of the process, depending on its surrounding error handling.
- Fix proposal: Put request-target parsing and route matching into a single guarded validation step; return a generic 400 for invalid input and retain the validated route label for completion metrics. Add unit tests for rejected malformed request targets/parameters and a subsequent normal request.

### INP-005 [medium] Internal error text returned to clients and public health probes
- Location: packages/server/src/server.ts:266-274,287-315; packages/runner/src/scheduler.ts:131-146; packages/server/test/server.test.ts:79-120
- Money-moving area: no
- Repro: In the HTTP fixture replace `store.size` with a function throwing `new Error('fixture internal storage failure')`, then GET `/health`. Observed 500 with the exact synthetic error message. Source/test inspection also confirms the public health payload serializes the indexer's last error string verbatim.
- Impact: Provider, filesystem or implementation diagnostics can become visible to ordinary clients. Whether an actual provider error contains sensitive data is unknown; no real credentials or live error responses were inspected.
- Fix proposal: Return a stable generic public error code and request ID; expose sanitized health reason codes rather than arbitrary upstream text, with detailed diagnostics confined to restricted operator logging. Add a sentinel-error regression for 500 and degraded health, preserving the documented health field shape.

### INP-006 [medium] Wallet binding state mutates before persistence succeeds
- Location: packages/auth/src/binding-store-file.ts:17-25,28-47,54-57
- Money-moving area: yes
- Repro: Construct `FileTelegramBindingStore` with a fresh path in a nonexistent subdirectory, injected clock and a fixed synthetic challenge fixture (`{now:()=>1,nonce:()=> 'fixture'}`). Catch the error from `issue('example-chat','1'.repeat(32))`. Observed ENOENT yet `toJSON().pending.length === 1`. Confirm/unbind use the same publish-then-persist ordering; startup catches every read error and loads empty state.
- Impact: An ordinary I/O failure can leave current and durable binding state inconsistent; restart may restore older associations or lose pending state. This matters to any future consumer that uses wallet associations; no signing or actual financial operation was performed.
- Fix proposal: Stage the candidate state, atomically persist it before publishing, and distinguish missing/corrupt file recovery from other I/O failures. Pin a failed write to an unchanged in-memory snapshot and test successful reload and existing corrupt-file recovery.

### INP-007 [medium] Label export silently overwrites output when sources are missing
- Location: packages/cli/src/main.ts:424-441
- Money-moving area: no
- Repro: In a fresh scratch directory `$d`, create `data.jsonl` containing `existing dataset\n`. Run `node packages/cli/dist/src/main.js label export --store "$d/missing-store.jsonl" --labels "$d/missing-labels.jsonl" --out "$d/data.jsonl"`. Observed zero rows, no malformed-line warning, exit 0, and the output becomes an empty file.
- Impact: A mistyped path in a scheduled or manual export discards a previously generated dataset and falsely indicates success.
- Fix proposal: Validate that required input files exist and are readable, and treat invalid parsed input as failure before writing. Commit output atomically only after validation. Test each missing input separately with a preexisting fixture output preserved.

### INP-008 [medium] Wrong-type alert threshold silently disables filtering in dry-run
- Location: packages/cli/src/main.ts:325-341,349-365; packages/alerts/src/alerts.ts:85-86
- Money-moving area: no
- Repro: Create a rules file containing `[{"id":"min","source":{"kind":"token","mint":"11111111111111111111111111111111"},"minQuote":100}]` and a store with one line `{"id":"trade-1","mint":"11111111111111111111111111111111","blockTime":1,"payload":{"quoteSize":"1"}}`. Run `node packages/cli/dist/src/main.js alerts --rules "$d/rules.json" --store "$d/events.jsonl" --json`. Observed exit 0, wouldDeliver 1 and fired 1 despite the operator-supplied threshold of 100 and size 1. Only the local counting channel is used.
- Impact: An operator may trust a misleading rule calibration; other explicitly supplied wrong-type options are also coerced or omitted rather than rejected. No actual alert delivery was exercised.
- Fix proposal: Validate source kind/address, nonempty rule ID, optional decimal-string minQuote, boolean flags and finite nonnegative throttle. Distinguish omitted optional values from invalid ones. Test that numeric 100 is rejected and string "100" suppresses the same event.

### INP-009 [medium] Unsafe JSON numbers silently round holder balances before bigint conversion
- Location: packages/cli/src/main.ts:267; packages/cli/src/chart-page.ts:232-244,265-277
- Money-moving area: no
- Repro: `const p=parseHolderConfig(JSON.parse('{"supply":9007199254740993,"holders":[{"owner":"11111111111111111111111111111111","amount":"1"}]}')); console.log(p.config.supply,p.problems)` produces `9007199254740992n []`, not the supplied integer.
- Impact: Regaining bigint after JSON numeric coercion does not recover the lost bits. Holder/concentration reporting can be inaccurate and validation falsely claims the snapshot is usable.
- Fix proposal: Require canonical digit strings for base-unit values, or accept numeric values only if explicitly checked as safe integers. Reuse a shared precise parser throughout CLI read-only snapshot configs. Test that the unsafe numeric example is rejected and its quoted equivalent yields the exact bigint.

### INP-010 [medium] JSON CLI output cannot serialize normal captured/quote amounts
- Location: packages/cli/src/main.ts:592-594,610-620; packages/pumpfun/src/parse.ts:34; packages/venues/src/jupiter-swap.ts:29-33
- Money-moving area: no
- Repro: Local serialization check `JSON.stringify({parsed:{trades:[{solAmount:1n}]},settlements:[]})` throws `TypeError: Do not know how to serialize a BigInt`. Source inspection confirms capture and chain-basis JSON output use direct stringify on the respective typed results with bigint base amounts. No live CLI request was made.
- Impact: A successful read-only capture or pricing operation can fail when producing its documented machine-readable output; downstream scripts get no usable result despite successful data retrieval.
- Fix proposal: Use a consistent bigint-safe JSON serializer that emits exact decimal strings; test the actual formatting path with recorded/mock trade and quote results and assert exact values for amounts above the safe numeric range.

### INP-011 [medium] Dataset audit counts an unsupported label as a survivor
- Location: packages/cli/src/main.ts:458-469; packages/eval/src/dataset.ts:132-145
- Money-moving area: no
- Repro: Create a scratch JSONL file with `{"mint":"11111111111111111111111111111111","label":"unclear","trades":1,"lastTradeAt":100}`. Run `node packages/cli/dist/src/main.js label audit --dataset "$d/dataset.jsonl"`. Observed rows 1, rug 0, survivor 1; the command exits 1 for the too-small dataset, not for the invalid class.
- Impact: Invalid or incomplete dataset labels silently distort class balance. In a larger mixed file this can misstate readiness or skew evaluation; that larger case was not exercised.
- Fix proposal: Validate each dataset row against the allowed verdicts and required field schema before auditing, report invalid rows as blockers, and test unsupported labels, missing required fields and non-object JSON alongside legitimate classes.

### INP-012 [medium] Unsorted trades produce reversed open and close prices
- Location: packages/chart/src/candles.ts:49-54,68-87
- Money-moving area: no
- Repro: `const t=(timestamp,price)=>({timestamp,price,baseSize:1n,quoteSize:1n}); const [c]=buildCandles([t(110,2),t(100,1)],'1m'); console.log(c.open,c.close)` prints `2 1` instead of chronological `1 2`, even though the builder documents unsorted input support.
- Impact: Late/out-of-order trade ingestion can reverse candle direction and misstate displayed opening/closing price.
- Fix proposal: Sort a copy of the trades by timestamp before aggregating, defining stable tie behavior. Test reversed trades within one bucket, equal timestamps and multiple buckets without mutating the caller's array.

### INP-013 [medium] Token page accepts negative cost components and invalid fee bps
- Location: packages/tokenpage/src/page.ts:50-55,110-119,131; packages/server/src/server.ts:591
- Money-moving area: no
- Repro: With the valid `input(overrides)` fixture from `packages/tokenpage/test/page.test.ts`, invoke `composeTokenPage(input({cost:{platformFeeBps:NaN,priorityLamports:-1n,rentLamports:3n,totalLamports:1n}}))`. Observed all fields unchanged, including NaN fee, negative component and total less than the known positive component. This is display/view-model validation, not a transaction builder.
- Impact: Users may see an incorrect cost-to-trade figure and invalid fee information when provided erroneous page inputs.
- Fix proposal: Require each component to be nonnegative, fee bps to be integral within 0..10000, and total to be at least the sum of known nonnegative components (not necessarily equal, as there may be other costs). Test each bad field independently and a valid total greater than the sum.

### INP-014 [medium] Failed liquidity requests fabricate rug labels, including on decay
- Location: scripts/label-decay.mjs:29-52; scripts/label-capture.mjs:54-66; scripts/sample-launchlab.mjs:55-65; scripts/sample-launchpads.mjs:63-73; scripts/sample-pools.mjs:66-81; scripts/sample-pump-launches.mjs:60-68; packages/eval/src/capture.ts:30-39; packages/eval/src/decay.ts:36-47
- Money-moving area: no
- Repro: Create a scratch JSONL containing `{"mint":"sample","capturedAt":100,"liquidityUsd":1000,"verdict":"survivor","notes":"prior observation"}`. With `node --input-type=module - "$d/labels.jsonl"` run `globalThis.fetch=async()=>{throw Error('simulated upstream outage')}; process.argv=[process.execPath,'scripts/label-decay.mjs','--file',process.argv[2]]; await import('./scripts/label-decay.mjs')`. Observed relabelled by decay: 1; the fixture was rewritten as rug with 0% retained liquidity. Independently mocked label-capture discovery with one synthetic Solana token, followed by a rejected liquidity request: one label was written as rug with both USD measurements zero. The other samplers have the same catch-to-empty pattern by inspection.
- Impact: An ordinary timeout, rate limit, failed JSON parse or wrong response shape can be mistaken for measured absence of liquidity. The label evidence and subsequent benchmark ground truth can be corrupted by provider downtime.
- Fix proposal: Separate transport/status/schema failures from a successful explicit empty-pairs response; skip/defer failed observations and report incomplete coverage. Use one validated, bounded-time helper for capture and decay. Test rejected fetch, non-2xx, malformed response and actual successful empty pairs separately, and ensure failed decay does not modify the input file.

### INP-015 [medium] Telemetry accepts negative intervals and invalid lifecycle traces
- Location: packages/telemetry/src/spans.ts:39-78,81-91
- Money-moving area: no
- Repro: `measureOrder([{phase:'quoted',at:10},{phase:'requested',at:20}]).quoteMs` returns -10 despite the out-of-order trace rejection contract. `phasesInOrder([{phase:'requested',at:10},{phase:'confirmed',at:20}])` also returns true although this is not a prefix of the declared lifecycle. A timestamp of NaN in a quoted moment produces NaN quote/total times.
- Impact: Broken instrumentation can appear faster than reality or report misleading lifecycle completion, undermining operator latency monitoring.
- Fix proposal: Define and enforce the permitted phase transitions (including explicit handling for failure and retry semantics), finite timestamps, and nonnegative computed intervals. Pin backwards phases with increasing wall time, missing intermediate phases, nonfinite times and normal incomplete traces.

### INP-016 [medium] Nonfinite telemetry silently passes latency budgets
- Location: packages/telemetry/src/percentiles.ts:19-35,51-64
- Money-moving area: no
- Repro: `percentile([10,20],NaN)` returns undefined despite its numeric return type. `const s=summarize([NaN]); console.log(s,breaches(s,{p99Ms:100}))` yields all-NaN summary values and an empty breach list; the empty list is documented as budget holds.
- Impact: A malformed timing or budget sample can yield a false green performance check instead of surfacing invalid instrumentation.
- Fix proposal: Validate finite percentile rank, finite samples and finite nonnegative budget thresholds; reject invalid/empty summaries explicitly. Compute extrema and ranks from a single sorted copy instead of spreading unbounded arrays into Math.min/max. Test NaN, Infinity, sparse input, invalid budget and valid boundary ranks.

### INP-017 [medium] Audit agreement silently accepts a partially completed sheet
- Location: scripts/audit-agree.mjs:19-30; packages/eval/src/audit.ts:73-101
- Money-moving area: no
- Repro: In a scratch sheet put two lines `{"mint":"sample1","humanVerdict":"rug"}` and `{"mint":"sample2","humanVerdict":""}`; in the corresponding separate fixture answer file put `{"mint":"sample1","rule":"rug"}` and `{"mint":"sample2","rule":"survivor"}`. Run `node scripts/audit-agree.mjs --sheet "$d/sheet.jsonl" --key "$d/key.jsonl"`. Observed `audited 1 rows, agreed on 1 (100.0%)` with no incomplete-sheet warning. Unmatched IDs are independently skipped by auditAgreement.
- Impact: A partially finished or mistyped audit can be presented as agreement from the intended sample; absence of observations is hidden.
- Fix proposal: Validate every verdict and one-to-one ID correspondence; refuse incomplete sheets by default (or label explicitly requested partial results and denominators). Test blank verdicts, mismatched IDs and duplicates, plus a complete sheet.

### INP-018 [medium] Non-numeric polling interval is accepted as a near-zero delay
- Location: scripts/liquidity-watch.mjs:19-30,77-80
- Money-moving area: no
- Repro: In an inline module use `globalThis.fetch=async()=>({ok:true,json:async()=>({pairs:[{liquidity:{usd:123}}]})})` and set `process.argv=[process.execPath,'scripts/liquidity-watch.mjs','sample','--iterations','2','--interval','oops','--state',scratchStatePath]`; import the script. Observed two mocked observations with no interval error or 60-second wait. No external requests occurred.
- Impact: An ordinary typo makes an operator's script violate its stated minimum polling cadence. Repeated misconfigured scheduler runs would waste provider quota and produce misleading cadence data.
- Fix proposal: Parse a present interval as a finite positive value within a safe timer range, enforce minimum cadence before starting any fetch, and reject missing/unknown flags. Test the bad value using a mocked fetch and assert no call; use an injected sleep to test correct cadence.

### INP-019 [low] Incomplete cache rows are treated as scored evidence
- Location: scripts/matrix-offline.mjs:27-45,55-63; scripts/score-signals.mjs:56-61,103-106
- Money-moving area: no
- Repro: Write `{"mint":"sample1","verdict":"survivor"}` to a scratch label file and `{"mint":"sample1","owners":100}` to the cache. Run `node scripts/matrix-offline.mjs --file "$d/labels.jsonl" --cache "$d/cache.jsonl"`. Observed labels 1, decidable 1, scored 1 for all rules although the required share field is absent.
- Impact: Truncated-but-valid JSON or older cache schemas may be interpreted as complete evidence and counted as negative signals. Benchmark results can silently shift.
- Fix proposal: Validate cached row shape, finite nonnegative share, nonnegative safe integer owners and identity, and report/queue invalid records as unscored. Test a partial row, a valid row and explicit missing entries.

### INP-020 [low] Loaded key metadata is not validated at runtime
- Location: packages/auth/src/keys.ts:51-69,90-99,110-125
- Money-moving area: yes
- Repro: `new KeyStore([{id:'fixture',prefix:'fixture',hash:'not a digest',scopes:['typo'],label:'fixture',createdAt:1,expiresAt:'unknown'}]).size()` returns 1. This is malformed mock configuration only, not a usable credential. No verification or acceptance of an unauthorized request was attempted.
- Impact: Invalid persisted metadata may make expiry/scope handling inconsistent or throw during verification. Actual deployment ingestion and whether it validates first are unknown.
- Fix proposal: Validate records at issue/load/add (digest shape, identity, allowed nonempty scopes, finite safe integer timestamps and expiry relationship); copy/freeze stored data so callers cannot inadvertently mutate authorization metadata. Add malformed-config tests with noncredential fixtures, preserving the existing hash comparison behavior.

### INP-021 [low] Expired pending bindings are retained in storage
- Location: packages/auth/src/telegram-binding.ts:25-29,37-56,68-73,89-101; packages/auth/test/telegram-binding.test.ts:49,90
- Money-moving area: yes
- Repro: With a `TelegramBindingStore` using injected `now=1`, ttlSeconds 1 and a fixed noncredential test marker, issue a challenge for a synthetic wallet/chat. Advance time to 10, restore via `TelegramBindingStore.fromJSON(JSON.parse(JSON.stringify(store.toJSON())),{now:()=>10})`. Observed `toJSON().pending.length === 1`, although challenge expiry is long past.
- Impact: Idle expired entries remain in memory and serialized files; cost is proportional to accumulated distinct chats. No live caller or volume was established.
- Fix proposal: Bound retained state and prune expired records on an explicit schedule or lifecycle operations; preserve existing expired-challenge diagnostic behavior with short bounded tombstone retention. Test clock-driven cleanup before/after retention and maintain existing expiry tests.

### INP-022 [low] Shutdown deadline does not bound indexer stop
- Location: packages/server/src/shutdown.ts:42-82
- Money-moving area: no
- Repro: `await closeGracefully({close:cb=>cb(),closeIdleConnections(){},closeAllConnections(){}},{timeoutMs:10,indexer:{stop:()=>new Promise(resolve=>setTimeout(resolve,50))}})` produced `drained:true, waitedMs:51, stoppedIndexer:true`. Source also gives the final close race a fresh full timeout after the drain.
- Impact: A slow or stuck fetcher delays shutdown beyond the configured deadline, making rolling restarts unreliable.
- Fix proposal: Apply one absolute deadline to stop/drain/close, separately report indexer-stop timeout/failure, and validate duration options. Test via controlled promises and a fake clock, including indexer delay and hung socket cleanup.

### INP-023 [low] Asset cache reader crashes on JSON null and accepts future timestamps
- Location: packages/cli/src/asset-cache.ts:34-51; packages/cli/src/main.ts:199-210
- Money-moving area: no
- Repro: Write `null\n` into a fresh scratch cache; `readAssetCache(file,3600)` throws TypeError instead of returning corrupt. Write `{"fetchedAt":"2026-12-04T12:00:00Z","assets":[]}` and read with now fixed to `new Date('2026-12-03T12:00:00Z')`: observed fresh, ageSeconds 0.
- Impact: A corrupt cache can stop resolver operation rather than triggering recovery, and an accidentally future-dated cache misrepresents freshness.
- Fix proposal: Validate a nonnull object and its fields before access, reject future timestamps beyond documented clock-skew tolerance; test null, future, valid fresh and stale cases.

### INP-024 [low] Label writer accepts a record the label reader rejects
- Location: packages/cli/src/main.ts:407-421; packages/eval/src/labelling.ts:59-62
- Money-moving area: no
- Repro: `USER=Reviewer node packages/cli/dist/src/main.js label add typo --verdict rug --notes 'Looked at data' --file "$d/labels.jsonl"` exits 0 and appends; `node packages/cli/dist/src/main.js label status --file "$d/labels.jsonl"` exits 1 with line 1 mint missing or too short.
- Impact: Accidental mistyped mint identifiers become persistent invalid observations and downstream scoring excludes the operator's judgment.
- Fix proposal: Reuse the reader's validation before appending, including mint and verifier; do not silently append to a corrupt source. Test invalid mint/verifier and assert no bytes are appended.

### INP-025 [low] Health parser accepts impossible negative lag and counters
- Location: packages/cli/src/lag.ts:44-61,75-85; packages/cli/src/main.ts:505-522
- Money-moving area: no
- Repro: `parseHealth({status:'ok',events:-1,indexer:{running:true,lagSeconds:-10,runs:-1}})` returns those negative measurements. Persisted lag parsing filters negative values out rather than reporting a valid sample.
- Impact: Live versus persisted lag reports disagree and an operator may see impossible values for service freshness/uptime.
- Fix proposal: Require finite nonnegative lag and nonnegative safe integral counters; preserve documented null/unknown instead of inventing measurements. Test malformed health fixture is not recorded as a good sample.

### INP-026 [low] Explicit invalid series watch duration falls back silently
- Location: packages/cli/src/series-cli.ts:19-30; packages/cli/src/main.ts:1196-1198,1258-1259
- Money-moving area: no
- Repro: `readSeriesFlags(['lag','--watch','ten'],{watchSeconds:30,server:'fixture'})` returns watch duration 30 rather than rejecting the explicitly invalid argument.
- Impact: A mistyped automation command can measure a different period than intended yet look successful.
- Fix proposal: Distinguish omission and the intentionally supported bare flag from an explicit invalid value; require finite positive duration within the supported bound. Test 'ten', a negative duration and the existing bare-flag default behavior.

### INP-027 [low] Cursor decoder does not enforce its malformed-input contract
- Location: packages/api/src/pagination.ts:19-30,48-57
- Money-moving area: no
- Repro: `decodeCursor(encodeCursor('item-1')+' ')` returns `item-1`, although malformed cursor encodings are documented to return null.
- Impact: Ambiguous/noncanonical cursor representation complicates validation; no authentication or pagination-ownership bypass was established. Unknown cursors intentionally restart from page one.
- Fix proposal: Check canonical base64url alphabet and round-trip encoding, plus valid UTF-8. Pin a trailing space and invalid encoding to null while maintaining the documented stale/unknown cursor first-page behavior.

### INP-028 [low] SVG rendering trusts arbitrary style attributes and unchecked dimensions
- Location: packages/chart/src/svg.ts:52-70,104-105,118-140; packages/tokenpage/src/html.ts:63-65
- Money-moving area: no
- Repro: `renderCandlesSvg([],{background:'A&B'}).includes('fill="A&B"')` returns true: the raw ampersand is emitted in an XML attribute. Source review also shows unchecked caller dimensions and a raw SVG string accepted by the HTML view. Current CLI/server calls use internal generated charts/defaults; no external markup execution was tested.
- Impact: Library callers can unintentionally generate malformed SVG/HTML, and these APIs do not enforce the trust boundary for future callers.
- Fix proposal: Validate finite viable plot dimensions, constrain supported color formats and escape XML attributes; explicitly type or validate trusted SVG rather than treating every arbitrary string as safe markup. Test ordinary unsupported color text, invalid dimensions and valid internal rendering.

### INP-029 [low] Demo page link construction mishandles apostrophes and base URL components
- Location: packages/tokenpage/src/demo.ts:30-45,65; packages/cli/src/main.ts:1361-1368,1383
- Money-moving area: no
- Repro: In a local library test set `apiBase = ['https:', '', 'example.invalid'].join('/')`, then `renderDemoPage({apiBase,mint:"O'Brien"}).includes("O'Brien/page'")` returns true: the literal apostrophe appears in a single-quoted HTML attribute. Using `apiBase+'?view=compact'` constructs the launches href by appending `/launches` to the query, not a route path.
- Impact: Ordinary unexpected display/CLI input can make generated local HTML invalid or links unusable. No remote-input/browser attack route was established.
- Fix proposal: Validate HTTP(S) base URLs (no query, fragment or userinfo when accepting a base origin/path), use URL-aware route construction, validate identifiers and apply context-appropriate attribute escaping. Test an ordinary apostrophe and a base with query, plus valid links.

### INP-030 [low] Demo alert delivery JSON fails for bigint data
- Location: packages/tokenpage/src/demo.ts:14-18,55-63
- Money-moving area: no
- Repro: `renderDemoPage({apiBase:['https:', '', 'example.invalid'].join('/'),alerts:[{title:'sample',delivery:{lamports:1n}}]})` throws TypeError (bigint not serializable). Current CLI demonstration uses serializable samples only.
- Impact: A library client including exact base-unit values in its alert preview cannot render the page.
- Fix proposal: Use consistent bigint-to-decimal-string serialization; handle unsupported delivery shapes with a controlled error. Test exact bigint display above safe numeric range.

### INP-031 [low] Alert previews echo complete configured webhook destinations
- Location: packages/cli/src/main.ts:380-385,391-396
- Money-moving area: no
- Repro: Source-level review: `nl -ba packages/cli/src/main.ts | sed -n '380,396p'`. Observed both preview constructors propagate the configured `request.url` into the output object, and JSON/text modes serialize it unchanged. No actual webhook destination or credential was read or printed.
- Impact: Preview output is commonly captured in CI logs, pasted into issue trackers or shared with operators. URLs can contain confidential path/query information; whether the actual configured destination does is unknown.
- Fix proposal: Emit only a redacted channel/normalized destination origin in default previews, never a complete confidential destination. Test with a noncredential placeholder URL and assert path/query/userinfo are absent in both output modes.

### INP-032 [info] Development server credential is intentionally printed to stdout
- Location: scripts/serve.mjs:63-66,137-149
- Money-moving area: yes
- Repro: Source-level check `nl -ba scripts/serve.mjs | sed -n '63,66p;137,149p'` shows the generated all-scope development credential is printed on regular startup. Did not run this path or read/print any issued value. The script deliberately binds loopback and warns that this is not for deployment.
- Impact: Local-only development use is intended; exposure becomes possible if stdout is retained/shared or the script is repurposed behind a proxy. No actual exposure or live write route was established.
- Fix proposal: Keep dev-only behavior explicit and opt-in; avoid secrets in ordinary logs, and require operator-provided secure configuration for non-development deployments. Pin the default logging contract using a fake credential provider and output capture with a noncredential marker.

### INP-033 [info] Documentation URL checker has no redirect destination or response-size policy
- Location: scripts/sources-check.mjs:30-35,79-99,103-113,120-129
- Money-moving area: no
- Repro: Source-level check `nl -ba scripts/sources-check.mjs | sed -n '30,35p;79,113p'`. Observed input URLs from the repository appendix are fetched with automatic redirects and the entire response is buffered before classification. Timeout and worker count are bounded; no URL destination validation or byte limit is applied in this routine. No live network probe was performed.
- Impact: This is an operator-invoked bibliography tool, not an HTTP endpoint. A mistaken or newly changed source/redirect can retrieve unexpected content or consume excess memory; a provenance or redirect change from an untrusted contribution needs review. No remote trigger was established.
- Fix proposal: Define a public-document destination policy, validate initial and redirected destinations and bound response bytes; do not log URL userinfo or sensitive query values. Test accepted public-document fixtures, policy rejection and bounded response handling via stub fetch, without contacting an external service.

### INP-034 [low] Server startup accepts malformed scheduler configuration
- Location: scripts/serve.mjs:32-37,54-58,60-88; packages/runner/src/scheduler.ts:74-87,125-140
- Money-moving area: no
- Repro: Source inspection shows an absent value for a present flag defaults silently, and the interval is converted with Number without validation. A local scheduler test with `let seen; const h=startScheduler({store:{},fetchBatch:async()=>[],decode:()=>[],source:'pumpfun',intervalMs:NaN,sleep:async ms=>{seen=ms;throw Error('fixture stop')}}); await new Promise(setImmediate); await h.stop(); console.log(seen)` prints NaN. No server startup/credential issuance or remote fetch was run.
- Impact: A lost --fetcher argument can leave a deployment without its intended indexer; a mistyped interval can cause near-immediate poll delays. The latter follows from the unvalidated value reaching the ordinary timer; no real provider was exercised.
- Fix proposal: Parse flag arity and numeric ranges before creating stores, starting the scheduler or issuing development metadata. Validate safe positive bounded interval independently in the scheduler and allow port zero only if explicitly supported. Test missing flag value, invalid interval and valid defaults using synthetic configuration, asserting no side effects on invalid input.

### INP-035 [low] Believe view accepts impossible negative supply and fractional counts
- Location: packages/tokenpage/src/believe-record.ts:53-72,75-95; packages/tokenpage/src/believe-page.ts:20,32
- Money-moving area: no
- Repro: `parseBelieveCoinRecord({mintAddress:'Mint111',totalSupply:-10,marketSummary:{holder:1.5}}).totalSupply` returns -10. The same finite-number parser accepts fractional holder counts by inspection; the view prints a non-null supply without further validation.
- Impact: Invalid upstream numeric fields may be presented as measured market/supply data, rather than unknown.
- Fix proposal: Apply field-specific domain checks (finite nonnegative supply/price/liquidity/volume, nonnegative safe integral holder counts); keep percentage change signed and preserve unknown/invalid fields explicitly. Test negative supply and fractional count along with valid zero and negative percentage change.

## Coverage

- Build: `npm run build` succeeded before review. Existing compiled tests: `node --test packages/api/dist/test/*.test.js packages/cli/dist/test/*.test.js` (96 passed); embed/chart/tokenpage compiled test glob (63 passed); `node --test packages/telemetry/dist/test/*.test.js` (7 passed); `node --test packages/server/dist/test/metrics.test.js` (4 passed). Server/auth source and all test files were read; server handler checks were in-process; credential generation, wallet proof/signing tests and live serve startup were not executed in this pass. No persistent tests were added. `node scripts/urls-check.mjs` failed on two unallowlisted hosts already named by docs/audit/parts/02-planners.md; it reported no URL issue in this part. No unrelated audit part or allowlist was changed.
- Fully read source: all `src/*.ts` in packages/api (4), server (4), auth (5), cli (15), embed (2), chart (4), tokenpage (7), telemetry (3). All server/auth/embed/chart/tokenpage/telemetry test sources were read; API/CLI tests were selectively reviewed and all compiled tests in those packages run. Health is implemented within server (`server.ts`, `health-contract.test.ts`) and the CLI lag parser; there is no separate packages/health workspace in this checkout.
- Fully read scripts: audit-agree, audit-sample, backfill-demo, check-all, fetcher-demo, fetcher-rpc, label-capture, label-decay, liquidity-watch, matrix-offline, sample-launchlab, sample-launchpads, sample-pools, sample-pump-launches, score-authorities, score-combined, score-holders, score-labels, score-owner-count, score-queue, score-signals, serve, sources-check, urls-check, watchlist (all `.mjs`). Read argument/IO/network callsite summaries for remaining scripts; skimmed benchmark-dryrun, index and verification/documentation gates. The label-decay, label-capture, matrix-offline, audit-agree and liquidity-watch script observations used only scratch fixtures/stub fetch and were cleaned up.
- Supporting code only at interfaces/callsites: runner scheduler/page view-model, RPC fetcher, eval capture/decay/audit/dataset/labelling, alerts rule matching, venues snapshot/quote types, pumpfun parsed amount types. These packages were not subject to a full deep review in this pass. Money-moving paths remain document-only.
- Not covered: exhaustive script gate internals; validator/send and chain verification execution; real deployment proxy/TLS/CORS configuration, multi-tenant policy (not specified by this local library), live RPC/source-checkers and external webhooks, browser execution, filesystem race/symlink tests, large-body/rate stress tests or crafted intrusion cases. Existing POST order route is specified but currently unimplemented (501), so no implemented request-body consumer was established. The observed key comparison uses `timingSafeEqual`; no timing measurements or claim of credential compromise were made. Operator-chosen local files and fetcher modules are intentional configuration, not assumed attacker-controlled. No deployed remote caller of the optional embed-origin validator was established.
- No repository source/test/index changes; findings only in this part. No credential files, real credentials or mainnet signing/network operations were accessed.
