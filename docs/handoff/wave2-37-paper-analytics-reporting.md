# Wave 2 — 37: Paper analytics reporting

Branch: `build/wave2-2026-12`, starting commit `586bab7`.
The worktree was clean on entry. The runner owns the commit and push;
no Git writes were attempted.

## Steps completed

1. **Weighted average cost and FIFO round trips.**
   Added separate reporting-only reference exports in `@bark/pnl`.
   Explicit quote mint/precision and append sequence accompany each
   reporting fill; per-denomination positions are separate, and
   missing identity, conflicting precision, ambiguous history and
   oversells fail closed. The weighted-average model retains reduced
   bigint rational basis, released cost, average and realized PnL.
   FIFO matching retains rational costs/proceeds per matched buy/sell
   pair and open buy remainder. Display rounding is explicit and
   separate. Synthetic hand cases and seeded fast-check properties
   cover quantities, costs, proceeds and input-order independence.
2. **Money-weighted return.** Added deterministic bounded XIRR over
   signed investor cashflows, Actual/365, with exact netting of equal
   timestamps and safeguarded Newton/bisection in log-rate space. Up
   to 160 iterations require a narrow sign-changing bracket; nominal
   totals are exact bigint and discounted terms use scaled numbers.
   Single sign transitions and cumulative prefix/suffix dominance
   provide uniqueness certificates. Otherwise the report fails closed
   instead of selecting a potentially ambiguous root by guess.
   Unavailable results carry reasons; no nonfinite return is published.
3. **Paper reporting.** The injected PnL port now includes the three
   reporting exports. Complete paper history is explicitly denominated
   in whole fictional cents, with validated append order. The lifetime
   WAC and matched-pair count are separate from period return.
   Starting/ending equity and external deposit/withdrawal/allocation
   changes supply XIRR, with the investor sign convention. Missing
   intra-period valuations can make TWR unknown without invalidating
   observed XIRR inputs; contradictory known boundaries invalidate
   both. TWR remains primary, unchanged and non-annualized. All paper
   results still carry the simulated-results disclosure. Legacy FIFO
   arithmetic, ordering caveats and mark handling are unchanged.
4. **Isolation.** New result types and paper observations explicitly
   carry `purpose: "reporting-only"`. A compiled test scans ledger,
   quote and execution implementation imports and direct dependency
   declarations for either reporting package, including re-exports,
   type imports and literal dynamic imports. A synthetic positive
   control verifies the guard recognizes these forms. No authority
   packages were edited.
5. **Documentation.** Updated [paper performance](../paper.md#performance-reporting)
   and [PnL reports](../pnl.md#paper-account-reporting-only-analytics)
   and regenerated the test counts and frontier TODO inventory.

## Changed expectations

- The original complete-empty-history paper fixture expected WAC and
  round trips to be unavailable solely because the upstream functions
  did not exist; it now asserts the observed empty positions and zero
  matches. Its XIRR remains unavailable because annualizing that
  two-second growth cannot produce a representable finite rate.
- The existing F15 upstream-API-absence TODO test is activated with
  exact WAC, matched-pair and annualized return assertions. The injected
  FIFO test mock now supplies the additional reader functions; all
  previous FIFO assertions remain. No existing passing test was
  deleted, skipped or weakened.

## Audit and frontier disposition

No audit ID was assigned for closure. Checked
[FIX-STATUS](../audit/FIX-STATUS.md), [WAVE2-STATUS](../audit/WAVE2-STATUS.md)
and the corresponding Git history. AUD-012's original FIFO proceeds
fix remains intact. AUD-053/AUD-054's original chronology and
missing-amount fixes remain intact. The new reference exports require
explicit denominations and chronology, but they do not migrate live
read paths. AUD-021/033/053/054 denomination residuals remain open
per [prompt 21](wave2-21-audit-denomination-read-paths.md); the protected
CLI/stream adapters are unchanged. AUD-173's legacy CLI import issue
is outside this paper-only change and is not closed here.

F17 remains kept per prompt 14; no keeper adapter change. F12/F5
live PnL presentation and claims remain separate frontier work.
[F15 calibration and qualification](../frontier/README.md#f15-small-boundary-items)
remain open: the reference results are neither qualified/calibrated
nor live or verified performance. The existing
[calibrated-simulator stub and TODO test](../frontier-todos.md)
remain fail-closed; rank/public competition rules and F13 independent
review remain outstanding. No new frontier authorization was inferred.

No STOP condition encountered. No money-moving path, dependency
manifests, lockfile, real keys, network calls in tests, signing,
transaction construction or settlement logic changed. Code written,
local tests passing, independent review and production readiness are
distinct states.

## Files changed

- `packages/pnl/src/{index,reporting-cost,xirr}.ts`,
  `packages/pnl/test/{reporting-boundary,reporting-cost.synthetic,xirr.synthetic}.test.ts`.
- `packages/paper/src/{performance,types}.ts`,
  `packages/paper/test/{performance,disclosure}.test.ts`,
  `packages/paper/test/fixtures/performance.synthetic.ts`.
- `docs/{paper,pnl,frontier-todos}.md`, generated count/index/claims
  documents (`README.md`, `docs/{architecture,claims,package-index,state-of-the-project}.md`,
  `docs/research/bark-map.md`), and this handoff.

## Verification

Baseline from [prompt 36](wave2-36-supply-chain-ci-security.md):
2,554 workspace tests registered / 2,467 pass / 87 TODO / 0 fail;
44 system tests (included in workspace), 19 offline E2E steps,
36 aggregate gates. Node v22.23.5 / npm 10.9.9.

Targeted build and PnL/paper compiled tests: 96 registered / 93 pass /
3 existing TODO / 0 fail. Initial iteration encountered the in-progress
XIRR export before its source was saved and a TypeScript generic
inference error for missing observations; both resolved. Fourteen
new cost/pairing tests (including three seeded properties), ten XIRR
tests, two import-boundary tests and two new paper tests were added.
One former TODO became a passing paper integration test.

Final runner command:

```sh
npm ci && npm run build && npm run typecheck && npm test && npm run test:system && node scripts/e2e.mjs && npm run check
```

**Exit 0.** Locked install, build, typecheck, all workspace and system
tests, all 19 offline E2E steps and all 36 aggregate gates passed.
The aggregate reran the workspace/system tests and E2E check; the
generated index records 2,570 source test declarations across 50
packages, distinct from the runtime registration count.

| Suite | Before registered / pass / TODO / fail | After registered / pass / TODO / fail |
| --- | --- | --- |
| Workspace runtime | 2,554 / 2,467 / 87 / 0 | 2,582 / 2,496 / 86 / 0 |
| System (included in workspace) | 44 / 44 / 0 / 0 | 44 / 44 / 0 / 0 |
| Offline E2E | 19/19 steps | 19/19 steps |
| Aggregate gates | 36/36 | 36/36 |

The 28 additive tests and activation of one existing TODO account
for all changes in registered, passing and TODO counts. No skips or
cancellations. The frontier registry decreased from 182 to 177
markers, removing only the obsolete unavailable analytics markers.
The final changed-path check against the money-moving audit list and
runner exclusions found zero violations; `git diff --check` passed.
No STOP condition encountered.
