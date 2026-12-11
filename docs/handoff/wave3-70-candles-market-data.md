# Wave 3 — 70: Observed candles and market data

Date: 2026-12-05 (Stockholm). Starting HEAD `46723c4` on
`build/wave3-2026-12`, clean at entry. Runner owns commit and push
(`Prompt: wave3-70`). All cooperating agents worked within this prompt;
no Git writes.

## Steps completed

See [observed market data](../candles-market-data.md) and the
[marketplace read model](../market.md#observed-candles-and-market-statistics).

1. Explicit UTC intervals 1s, 1m, 5m, 15m, 1h, 4h and 1d. The read
   model reuses the chart candle contract without changing the legacy
   numerical chart wire representation. Price comparisons use exact
   observed amount ratios, with reporting-only decimal serialization and
   explicit rounding status for nonterminating fractions. Missing and
   mixed quote denominations are not silently combined. Empty buckets
   contain no price or fabricated volume.
2. Incremental occurrence-aware batches and bounded event-time reordering;
   recomputation of affected candles, explicit commitment and ordering
   uncertainty. Projection trade facts retain supplied quote identity and
   chronology evidence. The new marketplace read selects an independent
   commitment track; no fallback, promotion or economic finality inferred.
3. Trailing 24-hour counts and volume in base units bound to chain and asset
   identity. USD is unavailable; no oracle, quote or price model selected.
4. Read-only `GET /v1/market/:asset/candles`, bounded aligned time windows,
   snapshot- and query-scoped cursors, current listing visibility,
   generated OpenAPI and standalone client. Offline property and
   contract tests.
5. The reports explicitly carry
   `display-only: not an executable price`. Nothing is an execution input.

## Audit dispositions and boundaries

No original audit ID was assigned for closure in this feature prompt.
The existing [audit inventory](../audit/findings.json) and
[status](../audit/WAVE2-STATUS.md) are unchanged at `46723c4`.
Relevant previously fixed legacy findings AUD-014 (`a6bb2e0`),
AUD-027 (`a9ee5ff`), AUD-177 (`4b7deaf`) and AUD-016
(`571d010`, F17 KEEP) are not reopened or claimed fixed again. The
new display path does not resolve the remaining historical denominator
and chronology residuals in the legacy paths (including AUD-021,
AUD-033, AUD-053, AUD-054 and AUD-064; see prompt 47). No change to
the protected keeper-facing market adapter, or to any protected
path/region. No signing, transaction creation, oracle calls, real keys,
UI or new third-party runtime dependencies.

Q09 provider identity/completeness/freshness and USD source qualification,
Q08 production integration, F14 public-data policy and F4 reconciliation
remain open; see the [frontier registry](../frontier-todos.md) and the
existing fail-closed [F4 finality field](../../packages/projection/src/pipeline.ts)
and [TODO test](../../packages/projection/test/pipeline.synthetic.test.ts).
No new frontier operation was requested or implemented.
The read model reports only observed synthetic data. Independent review
(F13) and production readiness are not claimed.

## Files changed

- `packages/market/src/{candles,candle-projection,service,index}.ts`
  and synthetic aggregation/adapter tests; market TypeScript references and
  workspace development edges to existing reporting/units helpers.
- `packages/projection/src/{accounts,indexer-adapter,projection,source}.ts`
  and `test/market-trades.synthetic.test.ts`.
- `packages/api/src/{wire-candles,wire,routes,index}.ts` and expanded
  market route tests; `packages/server/src/routes/market/http.ts` and
  synthetic candle/policy tests.
- `packages/integration/test/openapi-contract.synthetic.test.ts` and
  market contract fixture, generated `packages/api-client/src/generated.ts`
  and standalone client tests.
- `scripts/{counts,openapi,routes-doc}.mjs`, contract, route and surface
  docs; lockfile, architecture, claims, package index, frontier registry
  and generated counts. This handoff, feature documentation and index.

No existing test was weakened. Exhaustive route inventories now include
the additive route; expected counts reflect that addition. Fixture trade
metadata now supplies an explicit quote identity for the new read path.
Legacy price and route expectations remain unchanged.

## STOP notes

No STOP condition for this synthetic display work. USD stays
`unavailable` (no qualified source). No oracle is implemented.
The requested statistics use observed base units; no protected work is needed.

## Verification

The first two asynchronous intermediate builds saw incomplete coordinated
types. The next integrated build and the generated-client build passed.
Core synthetic tests: 11/11 passing, including 100 seeded chunking cases.
Projection and adapter tests: 128 registered / 127 pass / 1 existing TODO /
0 fail; complete market suite: 128 / 126 / 2 / 0.
Focused API/server slice: 110 / 93 / 17 / 0; focused system/client
before the last standalone schema test: 62 / 59 / 3 / 0.
The added client test and actual projection-to-client route passed in the
final workspace suite.
The lockfile adds only two local workspace development edges.

Baseline from [prompt 69](wave3-69-listing-workflow.md).

| Suite | Before registered / pass / TODO / fail | After registered / pass / TODO / fail |
| --- | --- | --- |
| Workspace runtime | 3,485 / 3,361 / 124 / 0 | 3,509 / 3,385 / 124 / 0 |
| System (included in workspace) | 71 / 71 / 0 / 0 | 72 / 72 / 0 / 0 |
| Offline E2E | 19/19 | 19/19 |
| Aggregate gates | 49/49 | 49/49 |

Exact runner command (fetch omitted per override):

```sh
npm ci && npm run build && npm run typecheck && npm test && npm run test:system && node scripts/e2e.mjs && npm run check
```

**Final full verification: exit 0.** Install, build and typecheck passed.
The workspace registered 24 additional tests, all passing. There were
zero failures, skips or cancellations. System tests passed (72/72);
offline E2E passed (19/19). All 49 aggregate gates passed, including the
protected-region check (89 regions, 12 whole-path protections),
frontier-boundary and TODO registry (265 markers), audit regression map,
secret scan, and OpenAPI compatibility (154 routes). The new contract is
additive; semantic comparison against HEAD found no changed existing
OpenAPI paths or schemas.

During iteration, a prose line and a new test title matched the
mnemonic-shape scanner; wording was adjusted without changing the scanner
or test assertion. The runner independently verifies and commits.
Code written and tests passing do not establish independent review
or production readiness.
