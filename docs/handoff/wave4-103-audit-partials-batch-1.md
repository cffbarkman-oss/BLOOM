# Wave 4 — 103: Non-money audit partials, batch 1

Date: 2026-12-06 (Stockholm). Starting HEAD `9869a26`, clean at entry.
The runner owns the single commit and push. No Git writes.

Disposition: pass-with-limitations — all five named local reporting regressions are addressed; protected quote migration, legacy denomination provenance and reviewed wallet/chart contracts remain open.

## Steps and evidence

1. **AUD-021 — quote indexing.** `packages/pumpfun/src/index-trades.ts`
   now labels the proven legacy native layout and explicit v2 native sentinel
   with the canonical SOL mint. Token-mint v2 trades retain their own quote
   mint and raw quote amount. A missing/invalid v2 mint is explicitly
   `unknown`, with null price, and only an observed raw quote amount if
   available; it does not borrow the SOL field. `packages/indexer/src/indexer.ts`
   carries the distinction into indexed records; `packages/runner/src/{store,history-read}.ts`
   refuse to construct chart prices for such records. The metrics reader
   counts explicitly unpriced unknown-quote activity, preserves separate known
   series, and withholds compatibility totals. Offline regressions:
   - `packages/pumpfun/test/index-trades.synthetic.test.ts`:
     “AUD-021: explicit native quote provenance survives legacy and zero-sentinel v2 indexing”;
     “AUD-021: an unknown v2 quote mint cannot fall back to a native SOL amount or price”;
     “AUD-021: an explicit wrapped-native v2 quote also uses its own raw quote amount”.
     Initial 1/3 passed, 2 failed (missing native label and SOL fallback); final 3/3.
   - `packages/integration/test/unknown-quote-indexing.synthetic.test.ts`:
     “AUD-021: unknown-quote activity and observed raw amount survive index/store replay without a chart price”.
     Initially failed (SOL price and amount, missing mint), now passes including reopened journal
     and chart refusals.
   - `packages/market-intel/test/denomination.synthetic.test.ts`:
     “AUD-021: unpriced explicit unknown quote is counted and withholds single-quote totals”.
     Initially failed (unknown count 0 instead of 1), now passes with and without raw quote amount.
   - Existing non-SOL decoder and project indexing/replay tests retained.
     Historical absent-mint rows are not retroactively relabelled.

2. **AUD-033 — JSON output.** All unprotected JSON stdout commands now use
   `serializeJson` in `packages/cli/src/commands/shared.ts`. It preserves
   exact signed bigint decimal strings, null, nesting and compact watch JSONL.
   The command modules and project/read/replay emitters use the shared
   serializer; curve, pool, launchlab, moonshot and basis observations add
   denomination context without recomputing their amounts. Missing observed
   mint or precision remains unknown. Shared CLI schema and schema guidance
   in `docs/cli-schemas/`, command registry and generated command docs updated.
   `packages/cli/test/json-output.test.ts` adds “AUD-033: every unprotected
   CLI JSON output path uses the shared serializer” and “AUD-033: chain basis
   JSON discloses amount asset evidence and never infers an absent response
   mint”. Initial 5 registered / 3 pass / 2 fail; final 5/5. Existing protected
   `runQuote` remains unchanged, uses its legacy exact strings, and retains
   its reviewed-contract TODO. The adjacent comment documents the boundary.

3. **AUD-053 — reporting FIFO order.** `packages/pnl/src/pnl.ts` orders
   complete histories by numeric slot, then transaction and occurrence
   positions. Signatures may establish identity but neither signature nor ID
   spelling chooses a lot. Unresolved chronology is explicitly ambiguous
   (`orderUnknown: true`); the pre-existing provisional-display behavior
   remains deterministic, using explicit simulated reporting sequence or
   side/size keys only as a fallback, never proof of actual chronology.
   Distinct-time legacy rows retain timestamp ordering, not chain position
   evidence; known-order contradictions in mixed histories remain flagged.
   `packages/paper/src/performance.ts` supplies a numeric reporting-only
   append sequence for the fictional report adapter, rather than relying on
   padded ID spelling, and retains the uncertainty flag.
   `packages/pnl/test/chronology.synthetic.test.ts` adds “AUD-053: same-slot
   ambiguous estimates do not depend on signature or id text” and “AUD-053:
   a shared numeric transaction position and event source establish instruction
   order”; both failed first, then passed. No FIFO cost or proceeds formula
   changed.

4. **AUD-054 — unknown cost.** `packages/pnl/src/fills.ts` diagnoses and
   excludes missing/invalid amounts and explicit unknown quote identity,
   with an `unknownCost` count (subset of malformed). Missing amount is
   not zero; observed zero quote amount remains valid. Direct incomplete fill
   input is refused rather than allowed into FIFO arithmetic. In
   `packages/server/src/server.ts` the wallet response adds
   `unknownCostTrades` and an exact-PnL missing-evidence entry; conservative
   coverage counts span indexed skipped trades, not proof of wallet-specific
   complete history. CLI import continues to reject invalid amounts with
   line diagnostics and no fabricated report. `packages/api/src/wire-legacy.ts`,
   OpenAPI and generated client updated with the new required field,
   changelog and read-route docs updated.
   `packages/pnl/test/unknown-cost.synthetic.test.ts` adds “AUD-054: unknown
   trade amounts have a distinct excluded-cost count, not an invented zero”;
   “AUD-054: invalid outer trade envelopes are counted without reaching totals”;
   “AUD-054: direct callers cannot bypass extraction with an absent quote amount”.
   All three failed before the change and pass after it. The server test
   “wallet PnL skips malformed trade amounts and reports incomplete coverage”
   additionally asserts the count and missing-evidence item.

5. **AUD-064 — metric price chronology.** `packages/market-intel/src/metrics.ts`
   sorts by event time throughout, with stable replay keys for equal times.
   Each compatible quote range gets its own time endpoints; chain/time
   contradictions and ambiguous ties remain visible as `orderUnknown`.
   `packages/market-intel/test/chronology.synthetic.test.ts` adds
   “AUD-064: event time precedes slot order within each quote series”,
   first failed (orderUnknown was false in the contradictory clock/slot
   history), then passed across three append permutations. The existing
   same-time ties, zero-open, invalid time and server-candle agreement
   controls continue to pass. `docs/derived-metrics.md` explains event-time
   observation vs authoritative chain chronology.

## Status, boundaries and scope

Each numbered step's specific behavior has a regression-backed local fix.
The audit source rows intentionally retain partial status where the prior
residual is not resolved, rather than claiming end-to-end closure.
`docs/audit/WAVE2-STATUS.md` records all five updates with commit reference
`self`; the regression map adds the exact test references. Generated
audit findings and OPEN reflect these rows. AUD-021, AUD-033, AUD-053,
AUD-054 and AUD-064 all remain partial; no audit ID is closed by this run.

blocked: AUD-021 legacy denomination provenance — independently established source/layout and amount evidence for historical rows is required before any historical replay migration or relabelling. Unproved rows remain unknown; the existing F16 TODO applies.
blocked: AUD-033 protected quote output — an independently authorized runner scope grant for the exact protected runQuote symbol, a reviewed denomination contract and passing quote serializer regression are needed; no protection hash or quote-dispatch behavior changed.
blocked: AUD-053/AUD-054 per-denomination wallet grouping and reporting valuation — the reviewed F16 read-model contract must define compatible quote grouping, scope of incomplete evidence and valuation; add corresponding mixed/unknown-unit wallet and portfolio regressions before claiming closure. The CLI single-unit refusal remains and the legacy wallet report is not proof of comparable economic totals.
blocked: AUD-021/AUD-064 scoped multi-quote chart selection and coverage — a reviewed chart route/series contract and historical quote-provenance evidence plus tests for mixed and unknown series selection are required. Existing chart guards refuse unsupported histories rather than present a fabricated common price.

Existing F16 TODO tests remain registered; no owner decision was assumed.
No new runtime dependency, UI, protected region, frontier implementation,
transaction building, signing, funded use or authoritative calculation
was changed. New fixtures are synthetic, tests offline, journal artifacts
temporary. This is local code/test evidence, not independent review or
qualification evidence.

### Files

The step sections identify the implementation and regression files. CLI
serializer callers changed in `commands/{alerts,basis,believe,capture,curve,holders,
launchlab,leaderboard,liqalert,moonshot,origin,page,pool,prices,resolve,risk,
sentiment,watch}.ts`, `commands/shared.ts`, `{project,read,replay}-cmd.ts` and
the boundary comment in `main.ts` under `packages/cli/src/`.
Additional existing test-fixture changes are in
`packages/pumpfun/test/index-trades.test.ts`,
`packages/pnl/test/fills.test.ts`,
`packages/paper/test/performance-hardening.synthetic.test.ts` and
`packages/server/test/server.test.ts`. Generated OpenAPI/client,
command reference, package index, README/count-bearing docs, audit
inventory, frontier TODOs, handoff INDEX and frontier STATUS accompany
the source changes.

### Existing test expectations

- Pumpfun index-trades fixture helper now expressly supplies v2 null
  quote-mint sentinel and quote amount. Existing assertions are unchanged;
  the previous incomplete typed fixture was not proof of native SOL.
- Three PnL extraction deep object expectations retain their original
  assertions and add the unknownCost count (invalid amount or null payload:
  1; invalid trader with valid amounts: 0). Server missing-cost and paper
  append chronology tests retain old assertions and additionally inspect the
  count/sequence.
- AUD-064 chronology test “complete chain chronology establishes the open
  and last independently of irregular timestamps” had asserted opening 1,
  last 2, and orderUnknown false even though event times were reversed.
  Renamed “AUD-064: conflicting complete chain chronology flags event-time
  endpoints provisional”; now checks opening 2, last 1, orderUnknown true
  in both array orders, as required by S103's event-time endpoints.
  Added equal-time control with the old exact opening 1, last 2,
  orderUnknown false, preserving the proven numeric transaction tie order.
  No regression is skipped or weakened.

## Verification

| Suite | Before registered / pass / TODO / fail | After registered / pass / TODO / fail |
| --- | --- | --- |
| Workspace runtime | 4045 / 3910 / 135 / 0 | 4058 / 3923 / 135 / 0 |
| System | 79 / 79 / 0 / 0 | 80 / 80 / 0 / 0 |
| PnL slice | 65 / 65 / 0 / 0 | 70 / 70 / 0 / 0 |
| CLI slice | 282 / 275 / 7 / 0 | 284 / 277 / 7 / 0 |
| Market-intel slice | 101 / 101 / 0 / 0 | 103 / 103 / 0 / 0 |

Baseline workspace and system counts are from the final A38 handoff.
The pumpfun/indexer/runner slice passed 205 of 207 registered tests with
2 existing TODOs; integration focus passed 3/3. PnL/server/paper focused
verification: 70/70 and 389/409 (20 TODOs). The combined failing-first
PnL slice had 9 registered, 4 pass, 5 fail; all now pass. Slice counts
overlap and are not summed into the workspace count.

Full runner command (runner-owned fetch omitted):

```sh
npm ci && npm run build && npm run typecheck && npm test && npm run test:system && node scripts/e2e.mjs && npm run check
```

Generated package, count, audit, TODO, handoff, review-surface and frontier
registers are regenerated by their scripts. The first full run passed install,
build, typecheck, runtime/system suites and all 19 offline E2E steps, then
stopped at privacy-data-map on the changed alert rule file writer expression.
Reviewed the writer: same explicit output path, same alert rule rows, same
JSON indentation and newline, exact-string serializer; no new store or
retention policy. Refreshed only its existing alerts/cli-cache fingerprint
from the inventory script's candidate output and regenerated the read
surface. No gate, test or privacy policy was weakened. The runner owns
post-commit verification.

**Final clean verification: exit 0.** Node v22.23.5 / npm 10.9.9.
The entire second runner command succeeded, including the locked install,
build, typecheck, workspace runtime (4,058 registered, 3,923 pass, 135
TODO, zero fail/skip/cancel), system suite (80 registered and passed),
all 19 offline E2E steps and all 69 aggregate gates. The aggregate includes
the protected-source, commit-scope, secret-scan, audit-regression, privacy
inventory, OpenAPI/client drift and generated-register gates. The original
privacy fingerprint failure was corrected as described above.
