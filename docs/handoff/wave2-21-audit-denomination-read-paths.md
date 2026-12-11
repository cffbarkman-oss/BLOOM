# Wave 2 prompt 21 — audit denomination read paths

**Starting point:** `build/wave2-2026-12`, `d008e1b`.
**Disposition: STOP F16 (protected CLI adapter); partial read-path
implementation.** No commit or branch writes were attempted; runner
owns the commit. No independent review or production readiness claimed.

## STOP note

The requested end-to-end read-path correction crosses an explicit runner
boundary. [Audit findings](../audit/findings.json) AUD-048
(`moneyMoving: true`) lists `packages/cli/src/main.ts:918`.
The entire file is protected, not just that line. Its read-only code
also constructs rules and replay events without quote mint (roughly
337–409), reconstructs JSONL fills without quote mint (1155–1185),
requests an unpartitioned quote series (239), and owns capture, quote,
basis, pool and leaderboard JSON emission. To fix those interfaces
requires editing the forbidden file. Existing CLI alert/PnL tests also
exercise legacy raw numeric comparison/reporting; supplying a mint in
their fixture does not solve this, because the protected adapter drops it.
No weakening of those tests, source rewriting, or implicit denomination
default was attempted.

The original trade envelope file `packages/stream/src/events.ts` is
also protected (AUD-106/159). No changes to the keeper-facing adapter
`packages/runner/src/market.ts` or its tests; the F17
[KEEP disposition](wave2-14-integrate-wave1-and-audit.md#f17-kept-for-frontier-review)
remains in force. No protected or money-moving path was changed.
The four new `test.todo` cases in
[CLI denomination tests](../../packages/cli/test/denomination.synthetic.test.ts)
identify the F16 boundaries; the [frontier TODO registry](../frontier-todos.md)
includes them and the fail-closed metrics unknown-denomination branch.
A production stub at the protected CLI importer itself cannot be installed
without violating the runner's file exclusion. Existing CLI behavior is
unchanged and must not be represented as denomination-safe.

## Steps and evidence

1. **Inventory done.** [Denomination inventory](../denomination.md) lists
   requested search hits and normalized amount/price names, consuming
   operators, fixed-unit versus generic-quote contracts, and gaps in
   PnL, alerts, charts, read API, evidence, market and projection.
   Reviewed FIX-STATUS and original AUD fix commit logs:
   AUD-021 `5d1b82a`, AUD-033 `a0bd058`, AUD-053 `01859f3`,
   AUD-054 `685a03a`, AUD-064 `306f77e`, AUD-065 `4fffd00`,
   AUD-066 `6b9951e`.
2. **Done for independent shared primitive.** `@bark/solana`
   `Denominated`, `sameDenomination`, `denominationKey` and
   `quoteDenomination`: mint identity and precision as a conservative
   exact key; unknown has no comparable key. Explicit canonical native
   mint establishes 9 decimals, absence never does. No conversion,
   fill, fee or price formula changed. Invalid/disagreeing precision
   does not authorize combining amounts.
3. **STOP F16.** PnL import, per-position and portfolio denomination,
   valuation, cross-wallet ranking and legacy unknown behavior remain
   open. CLI adapter erases mint and v1-layout proof is not retained
   by historical normalized rows. Existing FIFO code and tests retained.
4. **Partial.** Token metrics now group usable trades by quote key,
   preserving separate replay-ordered OHLC (existing `last` means
   close), exact per-group volume with mint/decimals and denomination
   diagnostics. Mixed or unknown inputs produce no global quote volume
   or price; missing amount gives null for quote volume, never an
   assumed zero. Activity counts, attribution and same-base holdings
   remain independent of quote grouping. Market service preserves a
   supplied candle quote mint when copying it. Alert threshold contract
   and legacy charts remain blocked/open; no change to delivery or
   UI. Projection trade-label propagation is inventoried, not changed.
5. **Partial / STOP F16.** Existing metric API bigint serializer
   preserves exact decimal strings alongside mint and precision in
   `byQuote`; existing server test verifies this. CLI JSON adapters are
   in the protected file and cannot be migrated here.
6. **Partial.** New synthetic same-denomination tests, mixed SOL/token
   metric fixtures (including >2^53 token amount and reversed order),
   missing quote identity and amount regressions, seeded 100-case
   property test for no mixed single monetary output. Existing metrics
   chronology, attribution and server contracts retained. Four boundary
   TODO tests; no full consumer property claim.
7. **Done.** [WAVE2-STATUS](../audit/WAVE2-STATUS.md) records each
   residual and partial status; generated audit FIX-STATUS not changed.

### Audit dispositions

- **AUD-021 remains open overall:** named indexer fix retained, metrics
  residual addressed, PnL/alert/chart/CLI/projection gaps and keeper
  boundary not closed.
- **AUD-033 remains open for CLI denomination metadata:** existing
  exact scalar serialization fix retained; metrics API regression
  proves exact string plus denomination.
- **AUD-053 / AUD-054:** original chronology and missing-size fixes
  retained; PnL denomination residual open (F16 adapter).
- **AUD-064 / AUD-065:** read-only token metric denomination residuals
  addressed; prior ordering and malformed-payload checks retained.
  No claim that legacy chart or other read consumers are safe.
- **AUD-066:** original non-trade filtering fixed; threshold
  denomination residual remains open (F16 adapter).

Changed expectation reason: the malformed-only metric test originally
expected a scalar zero quote volume. With no usable trade denomination
there is no monetary evidence, so it now expects null and explicit
`no-trades` quote availability, retaining every attribution/malformed
assertion. Existing positive metric fixtures now name a synthetic
observation's SOL denomination (no arithmetic expectation changed).
No other existing assertion was removed, skipped or weakened.
The evidence fixture adds the required payload fields; market fixture
and test assert preservation of the existing candle mint.

## Files changed

- `packages/solana/src/{denomination,index}.ts`,
  `packages/solana/test/denomination.synthetic.test.ts`
- `packages/market-intel/src/metrics.ts`,
  `packages/market-intel/test/{metrics,denomination.synthetic}.test.ts`
- `packages/server/test/server.test.ts`
- `packages/evidence/src/adapters/market-intel.ts`,
  `packages/evidence/test/fixtures/market-intel.synthetic.ts`
- `packages/market/src/service.ts`,
  `packages/market/test/service.test.ts`,
  `packages/market/test/fixtures/service.synthetic.ts`
- `packages/cli/test/denomination.synthetic.test.ts` (only new TODOs)
- `docs/denomination.md`, `docs/audit/WAVE2-STATUS.md`, this handoff
- Generated `README.md`, `docs/{architecture,claims,frontier-todos,package-index,state-of-the-project}.md`,
  `docs/research/bark-map.md` using repository generators.

## Verification

Before counts from the previous verified handoff: 2,130 registered,
2,068 pass, 62 TODO, 0 fail; 29 system tests (included), 18 E2E steps
and 26 aggregate gates. Targeted Solana/market-intel/server/evidence
run: 279 registered, 273 pass, 6 existing TODO, 0 fail. Initial
targeted run had one failure because an ordering fixture had not been
enriched with the explicit quote metadata; corrected fixture, retained
ordering assertions. Targeted market/CLI boundary tests: 32 registered,
28 pass, 4 new TODO, 0 fail. No new runtime dependency, live provider
calls, real keys, signing, transaction building or money movement.

Final runner command:

```sh
npm ci && npm run build && npm run typecheck && npm test && npm run test:system && node scripts/e2e.mjs && npm run check
```

**Exit 0**, Node v22.23.5 / npm 10.9.9. All 26 aggregate offline
gates passed (including the generated index/counts, 148-marker frontier
TODO registry, claims, selftest, system/unit/E2E, CLI, sources, references
and validation gates).

| Suite | Before (prompt 20 handoff) | After |
| --- | --- | --- |
| Workspace tests | 2,130 registered / 2,068 pass / 62 TODO / 0 fail | 2,139 registered / 2,073 pass / 66 TODO / 0 fail |
| System tests (included in workspace) | 29 registered / 29 pass / 0 TODO / 0 fail | 29 registered / 29 pass / 0 TODO / 0 fail |
| Offline E2E | 18/18 | 18/18 |
| Aggregate gates | 26/26 | 26/26 |

Nine additive test declarations: five passing regressions and four F16
TODOs; existing tests remained enabled. Generated counts reflect 2,139
tests, 48 packages. Final protected-path check against all moneyMoving
findings and the runner exclusions found zero forbidden changes.

**Final disposition: STOP F16 despite green verification.** The required
end-to-end CLI denomination migration is blocked by the protected file.
Code written and local tests passing do not establish independent review
or production qualification.
