# Wave 2 prompt 22 — audit analytics and chronology

**Starting point:** `build/wave2-2026-12`, `b114359`.
**Disposition: STOP F16 (protected CLI integrations); partial implementation.**
Runner owns the single commit; no git-writing command was attempted.
Code and passing local tests are not independent review or production approval.

## STOP note

The full task requires edits to `packages/cli/src/main.ts`, listed in
[findings.json](../audit/findings.json) AUD-048 as moneyMoving. The
runner prohibits editing the entire file. Its read-only functions include:
the raw unscoped liquidity fetch and venue diagnostics (AUD-010/130);
same-file label-export aliases (AUD-030); label-export diagnostics (AUD-134);
holder fixture/live precision, full-mode scope and coverage (AUD-132/133);
and canonical occurrence handling and ambiguous within-slot/event-time dry-run
replay (AUD-066/153). These were not modified or bypassed. The existing
event-time throttle fix is retained. `packages/stream/src/events.ts`,
`packages/venues/src/http.ts`, `packages/cli/src/providers.ts` and
`packages/venues/test/providers.test.ts` are also protected; no edits.
No money-moving computation, signing, instruction building, UI or keeper
adapter change. The prior [F17 KEEP decision](wave2-14-integrate-wave1-and-audit.md)
and [prompt 21 denomination deferrals](wave2-21-audit-denomination-read-paths.md)
remain in force.

The [frontier registry](../frontier-todos.md) records the new F16 markers:
[CLI liquidity](../../packages/cli/test/liquidity-alert.test.ts),
[label export](../../packages/cli/test/label-export.test.ts),
[CLI holder coverage](../../packages/cli/test/holder-conservation.synthetic.test.ts),
[historical alert chronology](../../packages/cli/test/chronology.synthetic.test.ts),
[legacy holder adapter](../../packages/cli/src/holders-data.ts) and
[dataset import readiness](../../packages/eval/src/dataset.ts).
The latter refuses to certify readiness when upstream import diagnostics
were discarded. A stub inside the protected entry point itself is forbidden;
its existing behavior is not represented as corrected.

## Steps and audit dispositions

Before changing any finding, checked [FIX-STATUS](../audit/FIX-STATUS.md),
the original fix commit logs and the r2/r3 [fix review](../audit/2026-12-FIX-REVIEW.md).
All named narrow fixes were previously marked fixed. Original commits:
AUD-010 `4930ab3`, 013 `42c5678`, 024 `9f29647`, 030 `85c9734`,
034 `98f95b5`, 038 `d321547`, 053 `01859f3`, 064 `306f77e`,
065 `4fffd00`, 066 `6b9951e`, 130 `86bdff3`, 131 `a2424de`,
132 `34e95f5`, 133 `6b22292`, 134 `8298537`, 153 `9395c20`.
Retained the r2 corrections including `91c9bf8`.

1. **Venue identity (AUD-130, partial STOP F16):** a single normalized
   checker validates chain, venue, pair address, base and quote identities,
   and exact requested chain/token/pair scope. DexScreener wire parsing,
   direct summary, single-market adapter, watchlist and label observations
   use it. Quote-side match permits pair-level liquidity/volume, not
   base-token price. Blank or invalid price is unavailable. Wrong-only
   nonempty single-market responses reject, mixed exploratory reports
   filter invalid rows and parser exposes rejected count. Legacy provider
   adapter retains documented `pairs:null` empty compatibility; label
   decisions require explicit empty array. CLI `liqalert` and surfacing
   pair diagnostics remain open.
2. **Uncertain versus empty (AUD-010, read-script residual addressed):**
   shared discriminated `Observation<T>` distinguishes observed, empty,
   unavailable (provider failure, timeout, malformed response, mismatch).
   Capture, decay and four samplers skip unavailable rather than fabricate
   zeros, with bounded request/body deadline and reason. Discovery and
   liquidity-watch scripts use the same strict scoped pair measurement.
   Missing/invalid rows in a mixed measurement invalidate the maximum.
   No historical label data altered, no claim that existing labels are sound.
3. **Chronology (AUD-053/064, read-path residual addressed):** PnL flags
   contradictory known slot, transaction position or source-local
   occurrence subsequences even across intervening legacy rows, and
   validates finite timestamps. No FIFO arithmetic changed. Metrics use
   chain order when all usable rows have slots; mixed histories use
   deterministic timestamp fallback with `orderUnknown` for contradictions
   or unresolved ties. Timestamp extrema remain observational time extrema.
   AUD-065 residual: reject negative/nonfinite prices and invalid amounts;
   price-only observations count as amount-incomplete rather than fully
   attributed; concentration unavailable for missing attributed base.
   Explicit zero observations retained. Quote partition and prior F16
   denomination limitations retained.
4. **Threshold search (AUD-013, addressed):** test the r2 `.501/.505`
   fixture; exhaustive observed score boundaries plus historical hundredth
   grid/endpoints. Descending grouped sweep (O(n log n)), equal-score
   grouping, deterministic tie policy, invalid scores/classes/precision
   floors rejected. No weight changes. Regenerated synthetic calibration
   golden/report using existing generators: Rule B selected displayed
   threshold 0.630 -> 0.603; Rule A threshold and every reported held-out
   count/metric unchanged. This is synthetic harness behavior, not accuracy.
5. **Dataset and labels:** AUD-024 trade-only lightweight schema, positive
   representable observation times (absent unknown), nonempty exact mint
   identity, optional ordinal/identity validation, exact nonnegative
   supplied amounts. Canonical replay retains first accepted occurrence,
   rejects contradictions with counts (also malformed so existing CLI export
   fails closed), no-ID/no-full-identity rows cannot dedupe. AUD-034
   one unambiguous unit per mint; duplicate units and invalid timestamps
   block readiness and don't inflate classes. AUD-038 audit sampling
   refuses duplicates, invalid IDs, labels, measurements or capture times;
   agreement still refuses incomplete/mismatched sheets. Shared exact
   case-sensitive mint key; human JSONL intake retains its minimum-length
   requirement. AUD-134 malformed imported label evidence diagnosed;
   FileLabelStore retains first claim, reports conflict/rejection/duplicate
   counts and partial coverage in wallet resolution; import join accepts
   the full LabelFile with rejected counts, joined audit refuses readiness
   on partial or unavailable import diagnostics. The synthetic benchmark
   uses this joined audit before scoring. AUD-030 alias safety and
   AUD-134 CLI joined import-count integration remain open (F16).
6. **Holders (AUD-131/132/133, partial STOP F16):** shared exact
   conservation before filtering or merging, including excluded owners;
   no substitute denominator for unknown or known zero supply. Canonical
   nonnegative decimal parsing, safe legacy numbers, validated precision,
   duplicate token-account rejection. Owner vs token-account identities
   explicitly scoped, observed vs supplied totals distinct, largest
   accounts a subset and independently refreshed account observations
   not claimed same-slot complete. Evidence adapters retain diagnostics.
   Protected CLI adapter still needs propagation/full-mode provenance
   and parsing changes; helper results aren't a claim about every CLI
   output. No authoritative money computation.
7. **Historical dry run (AUD-153 and AUD-066, original named fixes retained;
   STOP F16):** already event-time sorts distinct trades before throttle,
   with existing regression; nontrade filtering still tested. Protected
   CLI projection/dedupe must resolve canonical occurrences and
   contradictions before sorting and expose equal-time uncertainty.
   New F16 TODOs, no false claim of closure.
8. **Status:** [WAVE2-STATUS](../audit/WAVE2-STATUS.md) gives individual
   dispositions. Generated FIX-STATUS unchanged.

## Regression evidence and changes to existing expectations

- Initial root-only red run: 60 registered, 51 pass, 9 fail (new AUD-013,
  024, 034, 038, 134 regressions). Green focused eval/labels run:
  112 registered, 112 pass, 0 TODO/fail, including additional coverage.
- Venue/observation: five new regressions observed red before correction;
  targeted green 207 registered / 205 pass / 2 TODO / 0 fail (one new
  boundary TODO, one existing). Positive fixture rows now name synthetic
  pair identities rather than passing identity-less measurements; wrong-only
  venue adapter expectation changed from null to rejection because a
  nonempty mismatched response is unavailable rather than empty.
- Chronology: nine new tests observed red then green, final focused run
  147 registered / 147 pass / 0 TODO/fail. Existing source-less PnL
  chronology fixture now names the source namespace, preserving ordering
  assertions. Metrics full-object and evidence assertions extended to
  cover amount/ordering diagnostics.
- Holders: six initial regressions observed red; targeted 139 registered /
  136 pass / 3 TODO / 0 fail (two existing); final focused 19 registered /
  18 pass / 1 TODO / 0 fail. Existing empty zero-supply concentration
  case now expects explicit unavailable error because 0/0 has no ratio;
  positive/share threshold checks unchanged. Full-holder exact result and
  evidence fixtures/assertions extended with identity and observed supply.
- Dataset existing replay assertion now requires one malformed/conflicting
  row instead of zero for a changed block time under the same canonical
  occurrence; original count and first retained time unchanged. Other
  exact-object assertions add the conflict diagnostic. Audit fixture mint
  IDs now deterministic unique counters rather than Math.random.
- No existing test was deleted, skipped or weakened. New TODO tests
  specify prohibited integration work, not passing behavior. All fixtures
  used offline; no real keys, secrets, provider network requests, signing
  or transaction sends. No runtime dependencies added.

## Files changed

- `README.md`
- `docs/architecture.md`
- `docs/audit/WAVE2-STATUS.md`
- `docs/calibration-golden.json`
- `docs/calibration-synthetic.md`
- `docs/claims.md`
- `docs/frontier-todos.md`
- `docs/handoff/wave2-22-audit-analytics-chronology.md`
- `docs/package-index.md`
- `docs/research/bark-map.md`
- `docs/state-of-the-project.md`
- `packages/alerts/test/liquidity-watch-recovery.synthetic.test.ts`
- `packages/alerts/test/liquidity-watch-script.test.ts`
- `packages/cli/src/chart-page.ts`
- `packages/cli/src/holders-data.ts`
- `packages/cli/test/chronology.synthetic.test.ts`
- `packages/cli/test/holder-conservation.synthetic.test.ts`
- `packages/cli/test/holders-data.test.ts`
- `packages/cli/test/label-export.test.ts`
- `packages/cli/test/liquidity-alert.test.ts`
- `packages/eval/src/audit.ts`
- `packages/eval/src/dataset.ts`
- `packages/eval/src/labelling.ts`
- `packages/eval/src/split.ts`
- `packages/eval/src/units.ts`
- `packages/eval/test/audit.test.ts`
- `packages/eval/test/capture-provider.test.ts`
- `packages/eval/test/dataset-audit.test.ts`
- `packages/eval/test/dataset.test.ts`
- `packages/eval/test/labelling.test.ts`
- `packages/eval/test/sampler-provider.test.ts`
- `packages/eval/test/threshold.test.ts`
- `packages/evidence/src/adapters/market-intel.ts`
- `packages/evidence/test/fixtures/market-intel.synthetic.ts`
- `packages/evidence/test/market-intel.test.ts`
- `packages/labels/src/labels.ts`
- `packages/labels/src/store.ts`
- `packages/labels/test/store.test.ts`
- `packages/market-intel/src/full-holders.ts`
- `packages/market-intel/src/holders.ts`
- `packages/market-intel/src/metrics.ts`
- `packages/market-intel/src/snapshot.ts`
- `packages/market-intel/test/chronology.synthetic.test.ts`
- `packages/market-intel/test/full-holders.test.ts`
- `packages/market-intel/test/holder-conservation.synthetic.test.ts`
- `packages/market-intel/test/holders.test.ts`
- `packages/market-intel/test/metrics.test.ts`
- `packages/pnl/src/fills.ts`
- `packages/pnl/src/pnl.ts`
- `packages/pnl/test/chronology.synthetic.test.ts`
- `packages/pnl/test/fills.test.ts`
- `packages/server/src/server.ts`
- `packages/venues/src/dexscreener-pairs.ts`
- `packages/venues/src/dexscreener.ts`
- `packages/venues/src/index.ts`
- `packages/venues/src/observation.ts`
- `packages/venues/src/pair-identity.ts`
- `packages/venues/test/identity-observation.synthetic.test.ts`
- `packages/venues/test/venues.test.ts`
- `packages/venues/test/watchlist-identity.synthetic.test.ts`
- `scripts/benchmark-dryrun.mjs`
- `scripts/calibration.mjs`
- `scripts/label-capture.mjs`
- `scripts/label-decay.mjs`
- `scripts/label-observation.mjs`
- `scripts/liquidity-watch.mjs`
- `scripts/sample-launchlab.mjs`
- `scripts/sample-launchpads.mjs`
- `scripts/sample-pools.mjs`
- `scripts/sample-pump-launches.mjs`
- `scripts/watchlist.mjs`

## Verification

Baseline (prompt 21 verified handoff): 2,139 registered / 2,073 pass /
66 TODO / 0 fail; 29 system tests included, 18 E2E steps, 26 aggregate
gates. Generated index and counts refreshed via repository scripts (48
workspaces), plus the claims and frontier TODO registry generators.
Final command and measured results below.

```sh
npm ci && npm run build && npm run typecheck && npm test && npm run test:system && node scripts/e2e.mjs && npm run check
```

**Exit 0**, Node v22.23.5 / npm 10.9.9. All 26 offline aggregate
gates passed, including calibration, generated counts/index, claims,
157-marker frontier registry, system/unit/E2E, CLI, source/reference
checks and validator.

| Suite | Before (prompt 21 handoff) | After |
| --- | --- | --- |
| Workspace tests | 2,139 registered / 2,073 pass / 66 TODO / 0 fail | 2,185 registered / 2,112 pass / 73 TODO / 0 fail |
| System tests (included in workspace) | 29 registered / 29 pass / 0 TODO / 0 fail | 29 registered / 29 pass / 0 TODO / 0 fail |
| Offline E2E | 18/18 | 18/18 |
| Aggregate gates | 26/26 | 26/26 |

46 additive test declarations: 39 passing, 7 F16 TODO. Zero skipped
or cancelled tests in the final run. All named existing regression tests
remain enabled. The synthetic benchmark and regenerated synthetic
calibration also ran locally. Final protected-path inventory checked
against every moneyMoving finding, all runner exclusions and the
starting commit.

**Final disposition: STOP F16 despite green verification.** Required
protected CLI integrations remain open. Independent review and production
qualification are not established by local code and passing tests.
