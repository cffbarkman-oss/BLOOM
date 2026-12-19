# Wave 2 low-severity audit status

Prompt 17 — decoder/parser findings, starting from `0f27ee0` on
`build/wave2-2026-12`. Local engineering status, not independent review or
production approval. The runner committed the implementation and table together.
The generated [FIX-STATUS.md](FIX-STATUS.md) remains unchanged (medium and
above); there is no fix-status generator in this checkout. Commit cells
identify recorded local work or follow-up disposition, not independent review.
An em dash means no fix commit is recorded.

| ID | Status | Commit | Regression / remaining work (package test file) |
| --- | --- | --- | --- |
| AUD-067 | Fixed | 8536837 | pumpfun and pumpswap `parse.test.ts`: partial log/CPI coverage and equal-payload occurrence reconciliation |
| AUD-068 | Open — STOP F16 | — | pumpfun `watch.test.ts`: verified program provenance (TODO; protected watcher) |
| AUD-069 | Open — STOP F16 | — | cli `holders.test.ts`: program/type checks at live account boundaries (TODO; protected CLI main) |
| AUD-070 | Open — document only, F16 | — | pumpfun `v3.test.ts`: unsigned fee-config/V3 length contract (TODO; fee/instruction boundary) |
| AUD-071 | Open — STOP F16 | — | solana `ws.test.ts`: unsubscribe acknowledgement (TODO; protected socket file) |
| AUD-072 | Fixed | 8536837 | pumpfun `reasons.test.ts`, indexer `indexer.test.ts`: missing metadata distinct from empty success/reverted transactions |
| AUD-073 | Open — document only, F16 | — | solana `units.test.ts`: exact decimal string compatibility and numeric input semantics TODO |
| AUD-074 | Fixed | 8536837 | solana `units.test.ts`: zero-decimal display round trip |
| AUD-075 | Fixed | 8536837 | stream `backfill.test.ts`, `backfill-progress.test.ts`, `backfill-run.test.ts`: unique pending slots, normalized gaps |
| AUD-076 | Fixed | 8536837 | rpc `fetcher.test.ts`, integration `finalized-history.test.ts`: raw/expanded lookup-account normalization, unavailable metadata, diagnostic count |
| AUD-077 | Fixed | 8536837 | cli `lag.test.ts`: valid count round trip and legacy absence |
| AUD-078 | Fixed | 8536837 | series `sampler.test.ts`: sink failure not counted as acknowledged point |
| AUD-079 | Fixed | 8536837 | series `series.test.ts`: explicit-zone ISO dates, invalid date rejection and equivalent offsets |
| AUD-080 | Fixed | 8536837 | labels `store.test.ts`: same-process handle refresh/dedupe and persisted replay |
| AUD-081 | Fixed | 8536837 | labels `store.test.ts`: ingestion and query snapshots |
| AUD-082 | Fixed | 8536837 | eval `labelling.test.ts`: valid zoned decision time only |
| AUD-135 | Fixed | 8536837 | venues `decoder-validation.synthetic.test.ts`: complete and representable Pyth observation |
| AUD-136 | Fixed | 8536837 | venues `decoder-validation.synthetic.test.ts`, cli `venues-cmd.test.ts`: measured zero spread distinct from unavailable spread |
| AUD-137 | Fixed | 8536837 | venues `decoder-validation.synthetic.test.ts`: reject inconsistent read-only inventory observation (math unchanged) |
| AUD-138 | Fixed | 8536837 | solana `bytes.test.ts`: independent Buffer/Uint8Array snapshots |
| AUD-139 | Fixed | 8536837 | solana `bytes.test.ts`: complete hex byte validation |
| AUD-140 | Fixed | 8536837 | stream `backfill-progress.test.ts`, `backfill.test.ts`: safe integer range/checkpoint and bounded planning |
| AUD-142 | Fixed | 8536837 | venues `decoder-validation.synthetic.test.ts`: both market identities match requested symbols |
| AUD-143 | Fixed | 8536837 | venues `decoder-validation.synthetic.test.ts`: blank contracts not resolved |
| AUD-144 | Fixed | 8536837 | venues `decoder-validation.synthetic.test.ts`: known zero vs unknown/invalid holder count |
| AUD-145 | Fixed | 8536837 | series `series.test.ts`: finite extreme measurements and exact integer summaries |
| AUD-148 | Fixed | 8536837 | eval `dataset.test.ts`: unclear decisions excluded from fresh backlog |

F16 deferrals are indexed in the [frontier TODO registry](../frontier-todos.md).
See the [prompt 17 handoff](../handoff/wave2-17-audit-lows-decoders.md) for
verification counts, audit history and scope limitations.

## Prompt 18 — API, CLI, server and supporting surface

Starting from `8536837` on `build/wave2-2026-12`. Status below describes local
engineering and test coverage, not independent review or production approval.
The runner owns the commit. The entire money-moving file inventory was checked,
not only the flags on these individual findings.

| ID | Status | Commit | Regression / remaining work (package test file) |
| --- | --- | --- | --- |
| AUD-083 | Fixed | 7498586 | server `surface-contract.synthetic.test.ts`: guarded request acquisition and reuse of route template |
| AUD-084 | Fixed | 7498586 | server `surface-contract.synthetic.test.ts`, `server.test.ts`, `health-contract.test.ts`, `launchpad-read.test.ts`, `market.test.ts`: shared stable error envelope and public health marker |
| AUD-085 | Fixed | 7498586 | eval `signal-cache.test.ts`: both scoring scripts share complete-observation validation; unavailable rows unscored |
| AUD-088 | Fixed | 7498586 | cli `asset-cache.test.ts`: root, clock and precise TTL validation |
| AUD-089 | Open — STOP F16 | — | cli `label-export.test.ts` TODO: writer/reader contract needs protected CLI main |
| AUD-090 | Fixed | 7498586 | cli `lag.test.ts`: nonnegative finite lag and safe integer counters |
| AUD-091 | Fixed | 7498586 | cli `series-cli.test.ts`: explicit invalid watch durations reject |
| AUD-092 | Fixed | 7498586 | api `pagination-contract.test.ts`, server `surface-contract.synthetic.test.ts`, existing launchpad paging tests: bounded canonical scope-aware cursors and typed 400s |
| AUD-093 | Fixed | 7498586 | chart `svg.test.ts`, tokenpage `html.test.ts`: bounded SVG geometry, paints and static inline markup allow-list |
| AUD-094 | Fixed | 7498586 | tokenpage `demo.test.ts`: structured base parsing and segment encoding |
| AUD-095 | Fixed | 7498586 | tokenpage `demo.test.ts`: exact bigint decimal strings, stable serialization errors |
| AUD-096 | Open — STOP F16 | — | cli `alerts.test.ts` TODO: webhook preview redaction needs protected CLI main |
| AUD-097 | Partial — STOP F16 | 7498586 | runner `scheduler.test.ts`: valid timer domains before fetch; startup flag validation TODO needs protected serve script |
| AUD-098 | Fixed | 7498586 | tokenpage `believe-record.test.ts`, `believe-page.test.ts`: unavailable invalid supply/market/count values |
| AUD-124 | Fixed | 7498586 | server `surface-contract.synthetic.test.ts`: independent synchronous/asynchronous observer failure isolation |
| AUD-127 | Fixed | 7498586 | integration `source-probe.test.ts`: reviewed HTTPS origins, bounded same-origin redirects, no body buffering, redacted diagnostics |
| AUD-141 | Partial — STOP F16 | 7498586 | market-intel `full-holders.test.ts`: observed, decoded and skipped counts; CLI coverage output TODO in `holders.test.ts` |
| AUD-146 | Partial — STOP F16 | 7498586 | cli `chain-basis.test.ts`, `basis-series.test.ts`: unavailable legs no longer yield measured zero; watch reporting/association TODO needs protected CLI main |
| AUD-147 | Open — STOP F16 | — | cli `label-audit.test.ts` TODO: malformed label file handling needs protected CLI main |
| AUD-165 | Open — STOP F16 | — | cli `lag.test.ts` TODO: current unknown count must not inherit a previous measurement; protected CLI main |
| AUD-086 | Open — STOP F16 | — | Out of scope (money-moving; F16). |
| AUD-087 | Open — STOP F16 | — | Out of scope (money-moving; F16). |
| AUD-126 | Open — STOP F16 | — | Out of scope (money-moving; F16). |

AUD-086, AUD-087 and AUD-126 remain out of scope (money-moving; F16).
The RPC diagnostic redaction portion of step 3 also has a local regression in
solana `rpc.test.ts`; this does not claim cross-cutting AUD-113 fully fixed.
See [prompt 18 handoff](../handoff/wave2-18-audit-lows-surface.md) and the
[frontier TODO registry](../frontier-todos.md).

## Prompt 19 — cross-cutting read-only operations

Starting from `7498586` on `build/wave2-2026-12`. This is local implementation
and regression-test status, not independent review or production approval.
The runner owns the single commit. The complete money-moving path inventory,
not just the flags on these individual findings, was checked. In particular,
`venues/src/http.ts` and `cli/src/main.ts` are protected.

| ID | Status | Commit | Regression / remaining work (package test file) |
| --- | --- | --- | --- |
| AUD-107 | Fixed | de8cb41 | runner `scheduler.test.ts`: sync/async diagnostic faults do not stop bounded recovery |
| AUD-108 | Fixed | de8cb41 | alerts `liquidity-watch.test.ts`, CLI `liquidity-alert.test.ts`: persisted cooldown, legacy baseline compatibility |
| AUD-109 | Fixed | de8cb41 | alerts `engine.test.ts`: missing requested channel is an explicit failure |
| AUD-113 | Partial — STOP F16 | de8cb41 | RPC and venue `read-contract.synthetic.test.ts`, Solana `rpc.test.ts`: sanitized shared read diagnostics; TODO for protected shared HTTP client and CLI error reporting |
| AUD-115 | Fixed | de8cb41 | market-intel `lookalike.test.ts`: normalized-symbol evidence requires adequate nonempty symbols |
| AUD-116 | Fixed | de8cb41 | eval `labelling.test.ts`: wrong-shape records counted without dropping valid neighbors |
| AUD-117 | Fixed | de8cb41 | market-intel `holders.test.ts`: exact rational threshold, inclusive bigint ceiling and u64-scale boundary |
| AUD-118 | Fixed | de8cb41 | alerts `network-channels.test.ts`: intact Unicode graphemes and encoded tokens |
| AUD-119 | Fixed | de8cb41 | alerts `engine.test.ts`, `from-context.test.ts`: unique rule IDs, full identity proposals |
| AUD-120 | Fixed | de8cb41 | venues `read-contract.synthetic.test.ts`: repeated identical contract identity is not ambiguity |
| AUD-121 | Fixed | de8cb41 | RPC `read-contract.synthetic.test.ts`: typed result/transport error contracts |
| AUD-122 | Fixed | de8cb41 | venues `read-contract.synthetic.test.ts`: explicit empty result distinguished from malformed envelope |
| AUD-123 | Fixed | de8cb41 | telemetry existing regression; eval, CLI data summary, market-intel bundles and venue chain-price long-history regressions; no UI rendering changes |
| AUD-125 | Fixed | de8cb41 | venues `read-contract.synthetic.test.ts`: DAS HTTP/protocol failures versus measured empty assets |
| AUD-155 | Fixed | de8cb41 | RPC `read-contract.synthetic.test.ts`: serialized rounds and bounded signature bookkeeping |
| AUD-156 | Fixed | de8cb41 | runner `store-index.test.ts`: independent nested records, consistent index and reopened history |
| AUD-161 | Fixed | de8cb41 | alerts `liquidity-watch.test.ts`: serialized polling and nondecreasing observation times |
| AUD-162 | Fixed | de8cb41 | alerts `alerts.test.ts`, `engine.test.ts`: bounded first-touch retention independent of event dedupe |
| AUD-163 | Fixed | de8cb41 | alerts `liquidity-watch-script.test.ts`: partial/unavailable rounds exclude stale values and retain last-good baselines |
| AUD-164 | Partial — STOP F16 | de8cb41 | series `sampler.test.ts`: monotonic read-start budget, exact end, oversleep and slow reads; TODO protected CLI provider cancellation wiring |
| AUD-166 | Fixed | de8cb41 | market-intel `clusters.test.ts`: lookup returns unknown without creating nodes |
| AUD-167 | Fixed | de8cb41 | market-intel `clusters.test.ts`: property-tested replay idempotence, explicit occurrence IDs and conflicting evidence rejection |
| AUD-112 | Open — STOP F16 | — | Out of scope (fee/reward unit naming; F16). |

AUD-112 remains out of scope (fee/reward unit naming; F16). See the
[prompt 19 handoff](../handoff/wave2-19-audit-lows-crosscutting.md) and
[frontier TODO registry](../frontier-todos.md).

## Prompt 20 — durability, replay and incomplete read history

Starting from `de8cb41` on `build/wave2-2026-12`. Status here concerns the
named residuals and local offline regression coverage, not independent
review, production qualification or economic reconciliation. Reviewed
`FIX-STATUS.md` and the original AUD fix commit logs before extending
the existing fixes.

| ID | Status | Commit | Regression / remaining work |
| --- | --- | --- | --- |
| AUD-001 | Residual addressed | d008e1b | Bounded read retries preserve outstanding signatures across window advancement; scheduler retains pending batches and persists their identity/gap evidence before writes, with explicit non-success on unpersisted shutdown. RPC, runner durability and integration fetch-history synthetic tests. |
| AUD-005 | Residual addressed | d008e1b | Separate bounded unresolved queue, expiry/eviction diagnostics, retry of null records even after leaving the current signature window. RPC replay-durability tests and integration gap journal. |
| AUD-015 | Residual addressed | d008e1b | Failed append during scheduler backoff cannot report a successful stop; combined shutdown test and restart with advanced signature window. Late deliveries cannot write past deadline. |
| AUD-016 | Read-path residual addressed; F17 KEEP unchanged | d008e1b | Compatible backfill/store enrichment and conflict evidence, bounded optional metadata, chart and health ordering-uncertainty reports; stream property tests, RPC timeout and store reopen tests. No keeper adapter changes. |
| AUD-017 | Residual addressed | d008e1b | Canonical occurrence keys, compatible legacy aliasing, distinct same-raw-ID occurrences reachable through newest-first cursor pagination; documented legacy/decoder migration. |
| AUD-018 | Residual addressed | d008e1b | Finalized-only bundled read policy retained; conflicting legacy slot stays first accepted with unknown intervals and unverified finality. Rebuild rather than retroactively certify provisional data. |
| AUD-063 | Residual addressed | d008e1b | Validated restored envelopes before dedupe; malformed-row counts and unknown extent/slot diagnostics, valid neighbors preserved, canonical pagination. |
| AUD-129 | Residual addressed | d008e1b | Checked persisted identity/ordinal and exact stored amount representation; regression for fractional ordinal, missing and malformed identity. |
| AUD-150 | Residual addressed | d008e1b | Configurable bounded decoder attempts with quarantine; written gap evidence survives later healthy poll and reopened store, visible in health. |
| AUD-154 | Named fix retained; script lifecycle residual addressed | d008e1b | Existing shared exclusive-state lock retained; new overlapping script writers, stalled body, unreadable state and orderly SIGTERM/retry regressions. Abrupt exit may require documented manual lock recovery. |

All histories remain explicitly unknown as to completeness; persisted
observation envelopes do not establish finality. Recent-window reads
cannot discover every missed interval, and ordinary single-writer file
I/O does not prove power-loss durability. Gap evidence is conservative,
not auto-cleared by a later success; replay/rebuild and independent
review are required before adopting history. See
[replay contract](../replay-contract.md),
[runner](../runner.md), [RPC client](../rpc-client.md), and
[prompt 20 handoff](../handoff/wave2-20-audit-durability-replay.md).
The protected keeper-facing market adapter remains unchanged under the
[prompt 14 F17 decision](../handoff/wave2-14-integrate-wave1-and-audit.md)
and is not certified by these read-path tests.

## Prompt 21 — quote denomination (partial; STOP F16)

Starting from `d008e1b`. Original fixes in FIX-STATUS and their commit
logs were checked. See [denomination inventory](../denomination.md) and
[prompt 21 handoff](../handoff/wave2-21-audit-denomination-read-paths.md).

| ID | Status | Commit | Regression / remaining work |
| --- | --- | --- | --- |
| AUD-021 | Partial — STOP F16 | b114359 | Exact mint/precision key and per-denomination token metrics, unknown rows excluded from monetary statistics; market preserves supplied chart mint. PnL, alert, legacy chart and CLI contract remain open; protected CLI main drops quote provenance. Existing indexed amounts unchanged. |
| AUD-033 | Original serialization fix retained; residual open — STOP F16 | b114359 | Metrics API emits decimal string with denomination, but protected CLI capture/quote/leaderboard JSON adapters require review. |
| AUD-053 | Original chronology fix retained; denomination residual open | b114359 | PnL grouping/import/valuation cannot be migrated end to end with protected CLI parser; no FIFO computation changed. |
| AUD-054 | Original amount extraction fix retained; denomination residual open | b114359 | Missing quote mint is not evidence of SOL; legacy imports still lack proven denomination. |
| AUD-064 | Read-only metrics denomination residual addressed | b114359 | Time/replay-order price range separately per known quote key; property regression rejects single raw range for mixed quotes. Legacy chart/report contracts remain open. |
| AUD-065 | Read-only metrics denomination residual addressed | b114359 | Unknown denomination and missing quote size cannot produce monetary totals; malformed and attribution counts preserved. |
| AUD-066 | Original non-trade skip fix retained; threshold residual open — STOP F16 | b114359 | Protected CLI dry-run adapter parses minima/events without quote mint; TODO for named compatible threshold contract. |

No money-moving paths edited; F17 KEEP unchanged. Tests and code changes
do not constitute independent review or production qualification.

## Prompt 22 — analytics evidence, labels and chronology (partial; STOP F16)

Starting from `b114359` on `build/wave2-2026-12`. All named medium
findings were marked fixed in FIX-STATUS; the following addresses the
review residuals, not a reopening of the already-tested narrow fixes.
These are local offline implementation/test results, not independent
review or production qualification. The runner owns the commit.

| ID | Status | Commit | Regression / remaining work |
| --- | --- | --- | --- |
| AUD-010 | Read-only capture/sampler/decay residual addressed | bbcc18f | Shared observed/empty/unavailable result, complete scoped pair evidence with distinct timeout, provider failure, malformed and mismatch outcomes. Eval capture/sampler and venue identity tests. Legacy CLI liquidity adapter open (F16). |
| AUD-013 | Residual addressed | bbcc18f | Full observed score boundaries plus historic grid/endpoints, grouped descending sweep, precision/score validation; r2 between-grid fixture and exhaustive small candidate comparison. Synthetic calibration regenerated; detector weights unchanged. |
| AUD-024 | Residual addressed in evaluation reader | bbcc18f | Exact mint units, trade-only count, valid optional occurrence/time fields, exact supplied amounts, canonical replay/conflict counts. Missing timestamps remain null; unidentified lightweight occurrences cannot deduplicate. |
| AUD-030 | Original fix retained; STOP F16 | bbcc18f | Protected CLI export must reject output aliases of either source (path and file identity); existing preservation tests retained and new TODO. |
| AUD-034 | Residual addressed | bbcc18f | One unambiguous mint per dataset unit, duplicates and invalid timestamps block readiness and never inflate class balance. Joined readiness includes rejected source evidence. |
| AUD-038 | Sampling residual addressed | bbcc18f | Shared exact mint identity across dataset, label intake, audit sampling and agreement; duplicate/invalid units and invalid measurements rejected before sampling. Existing partial sheet regressions retained. |
| AUD-053 | Chronology residual addressed; prior denomination STOP remains | bbcc18f | Known-slot/transaction/occurrence subsequence contradictions through legacy rows mark orderUnknown. No FIFO calculation change or claim of economic reconciliation. |
| AUD-064 | Read-only chronology residual addressed | bbcc18f | Chain-ordered price endpoints when slot metadata exists throughout, deterministic provisional timestamp fallback otherwise; explicit uncertainty and observation time extrema. |
| AUD-065 | Read-only payload residual addressed | bbcc18f | Negative/nonfinite price or invalid exact amount rejected, price-only observations lack amount attribution, missing attributed base makes concentration unavailable. |
| AUD-066 | Original non-trade fix retained; STOP F16 | bbcc18f | CLI canonical occurrence validation/dedupe and earlier denomination contract remain open; TODO for protected replay adapter. |
| AUD-130 | Partial — STOP F16 | bbcc18f | Shared pair chain/venue/address/base/quote identity validator in DexScreener reports and label/liquidity/watchlist observations; mismatch cannot become label evidence. Protected CLI liquidity and diagnostics integration remains open. |
| AUD-131 | Read-only conservation residual addressed | bbcc18f | Shared exact pre-filter/merge guard including excluded owners; known zero and unknown supply do not authorize concentration ratios. Snapshot identity and observed supply explicit. |
| AUD-132 | Partial — STOP F16 | bbcc18f | Owner/account identities and largest-account coverage, separate observation contexts and exact listed/refreshed conservation in read helper; protected CLI coverage/full-mode propagation remains open. |
| AUD-133 | Read helper residual addressed; STOP F16 for protected CLI | bbcc18f | Canonical exact nonnegative decimal amounts and valid precision at fixture/read helper boundaries. Protected live/fixture adapter parsing cannot fully migrate. |
| AUD-134 | Partial — STOP F16 | bbcc18f | FileLabelStore diagnoses conflicting duplicate claims and exposes accepted/rejected/duplicate counts in wallet resolution; label join and readiness carry import rejections; CLI export discards parsed diagnostics (existing line warnings retained, upstream count not asserted). TODO to pass full LabelFile. |
| AUD-153 | Original event-time fix retained; STOP F16 | bbcc18f | Existing distinct-event dry-run throttle regression green. Canonical dedupe/conflict selection before sort and equal-time fallback uncertainty require protected CLI entry point; TODO tests. |

See the [prompt 22 handoff](../handoff/wave2-22-audit-analytics-chronology.md)
and [frontier TODO registry](../frontier-todos.md). No protected paths
changed; F17 KEEP remains unchanged. Historical labels, detector weights,
money-moving code and UI were not modified.

## Prompt 40 — function-scoped protection (scope change, not remediation)

The [protected-region registry](protected-regions.json) replaces the
legacy all-or-nothing file rule for the audited regions. Whole protected
packages and the entire keeper and market files remain protected; the
F17 decision is unchanged. The runner applies this change under the
prompt 40 exception only. The audit findings' historical file/line
citations and earlier status rows remain evidence, not current code
locations or new fix claims.

The following CLI residuals are **unblocked from the old file-level
restriction**, subject to the normal scope rule, in the extracted
`packages/cli/src/commands/` modules:

- AUD-069 (account validation: curve, pool and holders), AUD-141
  (holders coverage);
- AUD-089 and AUD-147 (label validation), AUD-096 (alerts preview),
  AUD-146 (basis observation coverage), AUD-165 (lag observation);
- AUD-172 (page input/observation validation), AUD-173 (pnlcard and
  leaderboard input validation), AUD-174 (liqalert state handling),
  AUD-180 (page output), AUD-181 (liqalert exit status).

Only read-path adapters/validation/diagnostics are eligible. None of
these IDs is fixed by the move. Earlier residual integrations can also
be reviewed in the now-isolated CLI code: AUD-010, AUD-021, AUD-030,
AUD-033, AUD-053, AUD-064, AUD-066, AUD-113, AUD-130, AUD-132, AUD-133,
AUD-134, AUD-153 and AUD-164. This does not authorize changes to
protected quote rendering/order paths (AUD-048/102/103), shared protected
HTTP transport, money calculation, settlement, or other protected regions.

Outside the CLI, AUD-097 and AUD-185 are no longer blocked by the entire
serve script: startup validation and read-only snapshot integration lie
outside the named AUD-126 credential issuance/display ranges. AUD-071
is only partially unblocked: subscription/unsubscription methods outside
the protected regions can be reviewed, but acknowledgement handling in
`LogsSubscriber.handleMessage` overlaps AUD-149. That method and
`LogsSubscriber.open` remain protected. AUD-068 remains protected in the
watcher. Existing F16 TODOs and all open/partial dispositions remain
until actual regression-tested fixes are recorded. See the
[prompt 40 handoff](../handoff/wave3-40-protected-regions.md) and
[frontier TODO registry](../frontier-todos.md).

## Prompt 42 — read-store freshness and health

Recorded local fixes for round-4 health findings, not independent review
or production qualification. The runner commits the implementation and
these rows together. The exact `Prompt: wave3-42` Git trailer identifies
that commit without requiring its not-yet-known self-hash.

| ID | Status | Commit | Regression / remaining work |
| --- | --- | --- | --- |
| AUD-169 | Fixed | Prompt: wave3-42 | Detect separate-writer event appends and refresh the read view with bounded work or report stale-unknown; distinct handles and restart, preserve single writer. |
| AUD-170 | Fixed | Prompt: wave3-42 | Distinguish starting, stopped, failed and unknown indexer observations; healthy only after a successful cycle within the configured freshness window. |
| AUD-175 | Fixed | Prompt: wave3-42 | Separate append-order time from monotonic newest event time; backfill and reopen regressions. |

See the [prompt 42 handoff](../handoff/wave3-42-health-store-freshness.md)
and [health contract](../health.md).

## Prompt 43 — read server and legacy token page

Recorded local fixes for round-4 surface findings. The runner commits these
rows with the implementation; `Prompt: wave3-43` identifies that commit.
These dispositions do not establish independent review or production readiness.

| ID | Status | Commit | Regression / remaining work |
| --- | --- | --- | --- |
| AUD-171 | Fixed | Prompt: wave3-43 | Bind legacy Solana page composition to the exact trade, registration and venue-snapshot subject; both page routes return a typed 409 on mismatch. |
| AUD-176 | Fixed | Prompt: wave3-43 | Bounded, list-scoped cursor traversal of first-trade observations; unsupported status filtering is explicitly rejected and removed from the advertised contract. |
| AUD-179 | Fixed | Prompt: wave3-43 | Static HTML facts render all supplied authenticity cautions with escaping, or explicitly identify unavailable evidence. |
| AUD-185 | Fixed | Prompt: wave3-43 | Standalone startup rejects venue configuration without page registrations; no protected credential-region changes. Programmatic snapshots remain supported. |
| AUD-186 | Fixed | Prompt: wave3-43 | Shared HTTP JSON writer supplies the Bearer challenge on 401 for all legacy and specialized key-gated routes. |

See the [prompt 43 handoff](../handoff/wave3-43-server-surface-tokenpage.md).

## Prompt 44 — exact CLI imports and baseline preservation

Recorded local fixes for the three round-4 medium CLI input findings. The
runner commits these rows with the implementation; `Prompt: wave3-44`
identifies that commit. These dispositions do not establish independent
review or production readiness.

| ID | Status | Commit | Regression / remaining work |
| --- | --- | --- | --- |
| AUD-172 | Fixed | Prompt: wave3-44 | Validate exact base-unit launch config amounts and optional reserve evidence; missing raised amount reports unavailable and retains missing phase. Validate complete legacy tokenpage input before the existing phase comparison. |
| AUD-173 | Fixed | Prompt: wave3-44 | Shared runtime fill import for both CLI reports rejects invalid directions, identities, amounts and supplied ordering metadata with line/field diagnostics; calculator entry validates direction before unchanged PnL arithmetic. |
| AUD-174 | Fixed | Prompt: wave3-44 | Both locked state writers distinguish missing, valid, unreadable and partially invalid baselines; refuse invalid state by default, preserve original bytes before explicit recovery replacement, and never save without an accepted observation. |

See the [prompt 44 handoff](../handoff/wave3-44-cli-exact-inputs.md).

## Prompt 45 — deferred CLI low findings

Local read-only contract fixes and offline regression evidence. The
assigned holder portion of AUD-069 is addressed; its other cited
callers are outside this prompt's holder scope. No independent review
or production qualification is implied.

| ID | Status | Commit | Regression / remaining work |
| --- | --- | --- | --- |
| AUD-069 | Partial | Prompt: wave3-45 | Full-holder scan checks program ownership, nonexecutable state, supported token-account type, initialized/frozen state and requested mint before aggregation. Non-holder curve, pool and venue-price caller validation remains open outside the assigned holder scope. |
| AUD-089 | Fixed | Prompt: wave3-45 | Validate the serialized candidate with the reader schema, reject malformed existing sources and duplicates before append, preserve JSONL row framing. |
| AUD-096 | Fixed | Prompt: wave3-45 | Discord and generic webhook dry-run previews expose destination origin only in text and JSON; malformed destinations receive stable diagnostics. |
| AUD-097 | Fixed | Prompt: wave3-45 | Pure startup flag parser validates arity, uniqueness, port and timer bounds before data directory creation, scheduler startup or credential issuance; exit 2 on bad flags. Earlier scheduler guards retained. |
| AUD-141 | Fixed | Prompt: wave3-45 | Requested full scan separate from achieved coverage; fixture and largest-account reports partial; completed validated and supply-matched scan reports account and owner counts, with observation context unknown. |
| AUD-146 | Fixed | Prompt: wave3-45 | Each chain-basis sample records its own observed legs; unavailable legs do not produce samples and unmeasured reads are reported separately from failures. Earlier null-basis guard retained. |
| AUD-147 | Fixed | Prompt: wave3-45 | Malformed label rows produce diagnostics and exit 1 before estimating costs. |
| AUD-165 | Fixed | Prompt: wave3-45 | Each lag sample uses its own event count; missing count prints unknown and persists the documented unavailable sentinel, not an earlier count. |
| AUD-180 | Fixed | Prompt: wave3-45 | Single JSON result after optional inputs and document writes succeed; progress on stderr in JSON mode; no success JSON on failure. |
| AUD-181 | Fixed | Prompt: wave3-45 | No pair exits 1 in either output format; valid measurements (including zero) exit 0, invalid observation exits 2. |

## Prompt 46 — decoder, WebSocket and transport lows

Local read-path corrections outside the protected regions. The runner's
`Prompt: wave3-46` trailer identifies the implementation and these status
rows together. Passing tests do not establish independent review or
production readiness.

| ID | Status | Commit | Regression / remaining work |
| --- | --- | --- | --- |
| AUD-068 | Partial — STOP F16 | Prompt: wave3-46 | Pumpfun/PumpSwap log parsers, detailed decoders and migration markers require expected-program invocation context; the protected PumpLaunchWatcher remains open. |
| AUD-070 | Fixed | Prompt: wave3-46 | Unsigned length reads with byte-view bounds, existing decoder caps and IDL-based synthetic fixtures; no fee selection or transaction behavior changes. |
| AUD-071 | Partial — STOP F16 | Prompt: wave3-46 | Local cancellation cannot become subscribed again on a late acknowledgement; protected message/open methods still require pending-request correlation and socket isolation. |
| AUD-113 | Partial — STOP F16 | Prompt: wave3-46 | Shared sanitized read errors for venue market-data adapters; raw protected HTTP client and transaction-adjacent quote/reporting paths remain open. |
| AUD-164 | Fixed | Prompt: wave3-46 | Recheck monotonic deadline immediately before read; count late completions separately from successes, failures and unavailable results; watch notes report late reads without abandoning in-flight work. |

AUD-073 remains document-only F16 (shared numeric conversion). The sampler
still leaves provider timeout/cancellation policy to the read adapter, as
required by the revised read-start/late-completion contract. See the
[prompt 46 handoff](../handoff/wave3-46-decoder-ws-transport-lows.md).

## Prompt 47 — remaining non-money lows and information findings

Recorded read-path and schema verification fixes; the exact runner commit
trailer is `Prompt: wave3-47`. These are local dispositions, not independent
review or production approval.

| ID | Status | Commit | Regression / remaining work |
| --- | --- | --- | --- |
| AUD-010 | Fixed | Prompt: wave3-47 | CLI liquidity preview now uses the shared complete scoped pair measurement, distinguishes explicit empty from unavailable and failed HTTP reads, and preserves prior state. Original capture/sampler/decay fixes retained. |
| AUD-030 | Fixed | Prompt: wave3-47 | Export rejects either source as output by path or file identity before staging; both inputs and existing atomic output safeguards preserved. |
| AUD-033 | Partial — STOP F16 | Prompt: wave3-47 | Existing exact-decimal serializer retained; decoded capture reports token and quote identity/precision evidence without inferring missing metadata. Protected quote adapter remains open. |
| AUD-112 | Open — STOP F16 | — | Protected rewards unit terminology and representation require frontier review; no fee/rate arithmetic or unit reinterpretation. |
| AUD-130 | Fixed | Prompt: wave3-47 | CLI liquidity reader validates chain, venue, pair and scoped base/quote identities through the shared measurement helper; no filtered or failed result becomes observed absence. Exploratory basis/page reports disclose rejected pair counts. |
| AUD-134 | Fixed | Prompt: wave3-47 | CLI passes full parsed label diagnostics into dataset join, reports rejected source counts and refuses incomplete export. |
| AUD-178 | Fixed | Prompt: wave3-47 | Flat series uses one explicit midpoint tick, exact flat-price label and finite geometry; existing static SVG parser and finite positive-price property coverage. |
| AUD-182 | Fixed | Prompt: wave3-47 | Decoded runtime schema validates request and policy, clocks and exclusive expiry; failures map to one fixed unavailable presentation state without exposing details. No HTTP route or UI. |
| AUD-187 | Fixed | Prompt: wave3-47 | Document server-only verifier, scoped read-only browser bearer URL, trusted clock and separately browser-enforced framing policy; guidance only, no endpoint or production attestation. |
| AUD-021 | Partial — STOP F16 | Prompt: wave3-47 | CLI imports, reports, alert thresholds and chart copies preserve quote evidence; reject unknown or mixed quote units before legacy single-unit reporting. Per-denomination wallet grouping, legacy provenance and scoped multi-quote chart views remain F16. |
| AUD-053 | Partial — STOP F16 | Prompt: wave3-47 | Retain original chronology fix and reject incompatible quote inputs at CLI report boundary; denomination-aware FIFO grouping and valuation remain F16. |
| AUD-054 | Partial — STOP F16 | Prompt: wave3-47 | Fill extraction validates and preserves supplied quote mint/precision, CLI report rejects unknown or incompatible denomination. No invented legacy mint; wallet-side grouping remains F16. |
| AUD-064 | Partial — STOP F16 | Prompt: wave3-47 | CLI chart summary requires a named compatible series, carries precision evidence, and page last follows observation time. Server/legacy mixed-quote selection and coverage require reviewed contract. |
| AUD-066 | Fixed | Prompt: wave3-47 | Dry-run validates and canonicalizes occurrence identities before evaluating events, preserves non-trade/malformed diagnostics, and checks known matching quote mint/precision before threshold comparison. |
| AUD-132 | Fixed | Prompt: wave3-47 | RPC owner proposal output carries explicit identity, largest-account coverage, unknown observation context, precision and observed/listed supply counts; existing full-scan coverage behavior retained. |
| AUD-133 | Fixed | Prompt: wave3-47 | Shared exact supply/largest-row parser validates runtime fixture and RPC values before report computation; precision and raw decimal amounts disclosed without lossy coercion. |
| AUD-153 | Fixed | Prompt: wave3-47 | Validate/canonicalize before event-time sort, merge compatible occurrences, retain first observation for conflicts and disclose malformed, incomplete identity and uncertain equal-time order. |
| AUD-177 | Fixed | Prompt: wave3-47 | Ordered indexed trade/marker positions and preaggregated whole candle windows under explicit cap; partial/cursor and stale last-known disclosure for JSON and SVG/HTML. Existing bounded refresh policy retained; only dirty buckets are recomputed. Local work bound, not a throughput claim. |

## Wave 3 prompt 48 — regression evidence

The [regression map](regressions.json) records exact compiled test paths and
names for the locally fixed or partial findings. The audit-regressions gate
checks their active results. See [mutation-check disposition](MUTATION-CHECK.md)
for the separate verification limits; no historical fix was reverted, no mutation
result was observed, and no remediation status or fix commit is superseded here.

## Astra A07b per-ID remediation on 213eff7

| ID | Status | Commit | Regression / remaining work |
| --- | --- | --- | --- |
| AUD-029 | frontier | — | File binding mutations publish after rename. The failed-write synthetic regression passes. Independent G8 review and durable multi-writer controls remain open. |
| AUD-043 | frontier | — | Sellability requires an explicit null execution result. Synthetic missing-result regression passes. G8 review pending. |
| AUD-044 | open | — | Hard STOP. The existing unattributed custom-code test requires a high-severity token rejection. See the A07b handoff for the conflicting expectation. |
| AUD-050 | open | — | Q03 decision needed on rate basis and residual owner. Synthetic characterization covers the exactly divisible example. The non-test decision fence remains outstanding. |
| AUD-184 | frontier | — | Read errors other than missing files now propagate. The directory-read regression passes. Legacy corrupt-JSON recovery and G8 review remain open. |

## A06c execution and order remediation

| ID | Status | Commit | Note |
| --- | --- | --- | --- |
| AUD-006 | partial | self | Missing status remains pollable and replacement stays disabled pending N1. |
| AUD-007 | fixed | self | Publish to memory after successful save and rename. |
| AUD-008 | fixed | self | Correlate quote completions to an opaque request generation. |
| AUD-009 | fixed | self | Restore durable orders and recover legacy post-submission expiry. |
| AUD-040 | fixed | self | Report excess input alongside output shortfall. |
| AUD-041 | partial | self | Q14 refuses copy-trade configuration and planning in all profiles. |
| AUD-042 | partial | self | Q14 refuses sniper configuration, multi-buy and migration planning. |
| AUD-045 | fixed | self | Expiry precedes trailing evaluation. |
| AUD-046 | fixed | self | Invalid price leaves trailing history intact. |
| AUD-047 | partial | self | Snapshot carries observation time and slot. Mandatory freshness for existing replay callers awaits Sol caller migration. |
| AUD-052 | fixed | self | Validate integer settings, price, fee and lifetime domains. |
| AUD-100 | fixed | self | Reject schedules with fewer base units than tranches. |
| AUD-101 | fixed | self | Round the maximum slippage up to whole basis points. |
| AUD-106 | fixed | self | Adapter declares verified migration unsupported independently of graduation. |
| AUD-151 | fixed | self | Require confirmed or finalized error before terminal failure. |
| AUD-152 | fixed | self | Detach mutable records across storage and reconciler boundaries. |
| AUD-157 | fixed | self | Repeated pending evidence preserves transition time and avoids writes. |
| AUD-158 | fixed | self | Invalid storage explicitly blocks restore and writes while retaining original bytes. |
| AUD-159 | fixed | self | Require affirmative mint attribution. |
| AUD-160 | fixed | self | Reject invalid clock, age and ledger height evidence. |

## A07c simulation, venue, auth and launch remediation

| ID | Status | Commit | Note |
| --- | --- | --- | --- |
| AUD-044 | partial | self | Unattributed custom errors remain high severity and unsellable. Sol owns the E2E truthiness assertion. |
| AUD-048 | fixed | self | Separate fee subtotal and payer-aware native-funded requirement, including ExactOut maximum input. |
| AUD-049 | partial | self | A single write attempt returns unknown on transport ambiguity. F4 retains exposure. Replacement policy awaits N1. |
| AUD-050 | partial | self | Explicit test profile characterizes the existing split. All other profiles refuse pending Q03. |
| AUD-073 | fixed | self | Decimal strings are required at both the TypeScript and runtime SOL conversion boundaries. |
| AUD-086 | fixed | self | Validated key metadata, detached scopes and fixed-width digest comparison. |
| AUD-087 | fixed | self | Prune expired challenges on issue, confirm, snapshot and recovery. |
| AUD-099 | fixed | self | Assign separate pool and receiver inventories and verify both against input. |
| AUD-102 | fixed | self | Share the inclusive last-valid height and display missing bounds as unknown. |
| AUD-103 | fixed | self | Label slippage in maximum input or minimum output base units with the corresponding mint. |
| AUD-104 | fixed | self | Wallet compatibility and instruction encoders require exact decoded public-key width. |
| AUD-105 | partial | self | Bound discrete schedule previews and validate integral rates and period counts. Production economics await Q03. |
| AUD-110 | fixed | self | An omitted verification clock reads current Unix seconds. |
| AUD-111 | fixed | self | Reject invalid observation duration, nonfinite usage and unsupported signature counts. |
| AUD-112 | fixed | self | Use centi-bps names and preserve the one-million denominator and integer rebates. |
| AUD-114 | open | — | A Sol prompt must change scripts/verify-chain.mjs to persist only allowlisted evidence. |
| AUD-126 | open | — | A Sol prompt must change scripts/serve.mjs to remove credential output. |
| AUD-149 | fixed | self | Report malformed event layout and continue decoding subsequent events. |
| AUD-168 | fixed | self | Only schedule backoff between remaining read attempts. |
| AUD-183 | partial | self | Authenticate domain, chat, unique issuance and bounded time window. Activation awaits Q02 and external review. |

## S103 non-money audit partials (batch 1)

| ID | Status | Commit | Note |
| --- | --- | --- | --- |
| AUD-021 | partial | self | Named index-reader fix: proven native mint and token quote units preserved; an unknown quote retains unpriced activity and no fabricated SOL amount. Legacy history provenance and multi-quote chart/wallet contracts remain F16. |
| AUD-033 | partial | self | Shared exact base-unit JSON serializer for unprotected CLI commands with explicit unit evidence; protected runQuote serializer migration requires independent scope authorization. |
| AUD-053 | partial | self | Numeric chain positions precede provisional order; signature and ID spelling cannot choose a FIFO lot; ambiguous estimates are flagged. Denomination-aware wallet grouping and valuation remain F16. |
| AUD-054 | partial | self | Unknown amounts excluded with an explicit unknownCostTrades count and exact PnL unavailable note; direct incomplete fills refused. Legacy quote denomination grouping remains F16. |
| AUD-064 | partial | self | Event-time endpoints independent of append and slot order; stable replay ties and explicit contradiction flag, separate quote ranges. Legacy scoped multi-quote chart selection and coverage contract remains F16. |

## S104 non-money audit partials (batch 2)

| ID | Status | Commit | Note |
| --- | --- | --- | --- |
| AUD-016 | frontier | self | Recon read path retains valid explicit transaction metadata when the block lookup is unavailable and clears contradictory metadata; unknown-position remains distinct from the local ordinal and reports carry ordering uncertainty. F17 protected keeper adapter retained without qualification. |
| AUD-068 | partial | Prompt: wave3-46 | S104 reverified existing invocation-attributed parser, decoder and marker contracts. PumpLaunchWatcher.handle remains protected and its F16 attribution test is still TODO. |
| AUD-069 | fixed | self | RPC account envelope owner, executable state, supported discriminator/size and token-vault mint/type/state checks on CLI and cited venue readers; raw offline fixture paths remain layout-only diagnostics, not qualified owner evidence. |
| AUD-071 | partial | self | Reconnect timers are active-intent-only and canceled on unsubscribe or explicit reconnect; prior cancellation and acknowledgement regression remains green. Protected message/open request correlation and retired-socket isolation remain F16. |
| AUD-113 | partial | self | Shared public transport errors retain host/status/code and a bounded fully redacted body summary; HttpError message/body sanitized at construction. Protected raw client non-HTTP exceptions, WebSocket error callbacks and transaction-adjacent reporting remain F16; explicit private debug contract is not public evidence. |

## S148 partials re-checked on main (reg-r3-s148-close, 2026-12-19)

Source: the read-only re-check `res-r3-recheck-compliance-display` (bark-queue
report, 2026-12-15, section 4), verified again on the trunk head of 19 Dec 2026.
The S103 and S104 notes above were written by wave4-103 (`7f0a2bea`) and
wave4-104 (`920e369d`); later merged pull requests closed most of their
residuals without updating this table. Owner decision G8 (8 Dec 2026) lets a
new row cite a merged pull request as provenance. Each Commit cell names the
fix commit of that pull request, which is in the history of `main`; the note
names the pull request. Earlier rows stay as they are. This is a same-model
re-check of recorded work, not an independent audit.

| ID | Status | Commit | Note |
| --- | --- | --- | --- |
| AUD-021 | fixed | df6a75f9 | Merged-PR provenance: runner-01 (bark-recon#31, this commit) makes chart reads refuse mixed quote denominations (`mixed-denominations`), and pnl-01 (`5091e036`, bark-recon#28) refuses wallet PnL across quote denominations. The index reader already takes the quote mint and amount from the event, and an unknown quote keeps `price: null` (S103). A chart per quote asset is a later feature, not a defect. The two stale todos in cli `denomination.synthetic.test.ts` are removed. |
| AUD-053 | fixed | 5091e036 | Merged-PR provenance: pnl-01 (bark-recon#28, this commit) refuses a position or a wallet total that spans quote denominations, and the server names that gap. FIFO already follows chain position, and an ambiguous same-slot order is flagged, never chosen by signature or id text (S103). The stale todo in cli `denomination.synthetic.test.ts` is removed. |
| AUD-054 | fixed | 5091e036 | Merged-PR provenance: pnl-01 (bark-recon#28, this commit) refuses mixed quote denominations instead of netting them. `computePosition` already throws on an unknown base amount, quote amount or quote denomination, and the server reports `unknownCostTrades` and names the excluded costs (S103). The stale todo in cli `denomination.synthetic.test.ts` is removed. |
| AUD-064 | fixed | df6a75f9 | Merged-PR provenance: runner-01 (bark-recon#31, this commit) makes chart reads refuse mixed quote denominations and fail closed. Token metrics already take open and last prices by event time within each quote series and report `quoteUnavailable` for mixed or unknown quotes (S103). A chart per quote asset is a later feature, not a defect. The stale todo in cli `denomination.synthetic.test.ts` is removed. |
| AUD-068 | fixed | a56ed4a7 | Merged-PR provenance: rf-venue-quotes (bark-recon#18, this commit, rebase-merged) makes `PumpLaunchWatcher` skip every event line whose invoking program is not the pump program. Subtests in pumpfun `watch.test.ts` cover a foreign program, a missing invocation context, a router caller and a forged event ahead of a real one; review test CLAUDE-decoders-001 pins the same rule. The stale `test.todo` in `watch.test.ts` is removed. |
| AUD-071 | partial | 3fb6f6a9 | Narrowed. prot-08 (BLOOM#163, this commit) detaches and closes a retired socket before any reconnect, so it can deliver no frame, and a late acknowledgement still cannot undo a local cancel. Residual: `LogsSubscriber` takes any safe-integer `id` with a non-negative integer `result` as the subscribe acknowledgement, without matching the pending request id. The `isSubscribed` comment in `ws.ts` and the TODO in solana `ws.test.ts` still describe the wider residual. File only (frequency 1 x severity 2); protected socket file, F16. |
| AUD-113 | partial | 248319b6 | Narrowed. secrets-03 (BLOOM#172, this commit) rethrows every non-HTTP `JsonHttpClient` failure (fetch refusal, timeout, non-JSON body) as a host-only error with no cause, and `LogsSubscriber` open and error reports name only the host (secrets-03, prot-08). `HttpError` keeps only status, host and a redacted body summary (S104). Residual: the transaction-path diagnostics (Jupiter swap and order adapters, CLI error output) are not yet reviewed against the shared sanitized error; TODOs in `ReadJsonHttpClient.get` and venues `read-contract.synthetic.test.ts`. File only (frequency 2 x severity 2); protected client, F16. |
