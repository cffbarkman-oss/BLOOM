# Wave 2 prompt 18 — audit lows, API / CLI / server surface

- Starting point: `8536837`, `build/wave2-2026-12`.
- The runner owns the single commit and push; no git-writing command was run.
- This is local code and offline test evidence, not independent review,
  production hardening sign-off or permission to cross a frontier.
- Scope: read-only surface validation, diagnostics and evidence reporting;
  no transaction building, signing, live provider tests, wallet/key operations,
  or changes to financial math or UI design.

## Steps and audit disposition

1. Read `docs/audit/FIX-STATUS.md`, the consolidated audit and the complete
   `findings.json` inventory. Read-only `git log --oneline --grep AUD-<id>`
   checks for all twenty requested IDs returned no matching subject; the
   generated FIX-STATUS omits lows/info. The working tree was initially clean.
   Work was split across cooperating local workers on disjoint files. Added
   ordinary synthetic boundary/validation regressions, not exploit or disclosure
   reproductions. All existing tests remain registered.
2. Moved server request target acquisition/route parsing within the request
   error boundary; telemetry reuses its route match and observers cannot break
   responses or each other. A shared stable error mapper covers legacy,
   launchpad and market failures. Public health retains the degraded status
   and a stable error marker without provider diagnostic text.
3. Redacted read-only Solana RPC diagnostic endpoints to scheme/host/ellipsis,
   omitted provider/transport error messages from public diagnostic messages,
   retained typed retry status/code. Server public error mappings omit raw
   provider data altogether. The bibliography checker likewise emits only
   origin-level diagnostics. The webhook-preview output and general CLI
   catch/log boundary require edits to protected CLI main and remain open
   (F16). No claim of complete repo-wide secret detection or AUD-113 closure.
4. Versioned canonical cursor encodings with a wire-length bound, list/route
   scope and typed HTTP 400 responses for malformed, oversized or foreign-route
   cursors. Fast-check properties round-trip positions and enforce scope.
   Well-formed evicted IDs still restart on the first page. Old unversioned
   wire cursors must be refreshed; the earlier UI frontier document describes
   legacy snapshot behavior, not a fixed future wire schema.
5. SVG dimensions and paint options are bounded/allow-listed, text escaped;
   token-page inline chart markup accepts a narrow static SVG grammar, not
   arbitrary markup. Existing normal chart/page design and default styling
   were retained. Demo URLs use structured HTTP(S) base and segment encoding;
   alert preview serializes bigint exactly. Believe numeric invalidities stay
   unknown. No active UI features or new UI designs added.
6. Updated [WAVE2-STATUS.md](../audit/WAVE2-STATUS.md) for every assigned ID and
   regenerated package index, claim ledger counts, document counts and the
   frontier TODO registry with their scripts.

| ID | Disposition | Regression / remaining limitation |
| --- | --- | --- |
| AUD-083 | Fixed | server surface contract: target acquisition and fixed route template, typed boundary error |
| AUD-084 | Fixed | legacy, launchpad and market stable failure envelopes; health failure marker |
| AUD-085 | Fixed | shared eval signal-cache validation in both scoring scripts: complete measured observations only; missing or partial rows unscored |
| AUD-088 | Fixed | CLI cache root, clock, future timestamp and exact TTL threshold |
| AUD-089 | Open — STOP F16 | label writer needs protected CLI main; TODO test |
| AUD-090 | Fixed | CLI health parser rejects negative/nonfinite lag and impossible counters; preserves measured zero |
| AUD-091 | Fixed | CLI duration helper rejects explicit invalid watch values; bare/absent defaults retained |
| AUD-092 | Fixed | API property and bounded cursor contracts; HTTP scope rejection and stale cursor behavior |
| AUD-093 | Fixed | chart paint and geometry validation; narrow static chart HTML inline boundary |
| AUD-094 | Fixed | demo origin/path and encoded identifier validation with ordinary apostrophe |
| AUD-095 | Fixed | exact decimal-string bigint alert preview; non-serializable data rejected |
| AUD-096 | Open — STOP F16 | webhook previews in protected CLI main; TODO test |
| AUD-097 | Partial — STOP F16 | scheduler validates delays before fetching, caps backoff at valid timer delays; startup flag handling in protected serve script remains |
| AUD-098 | Fixed | Believe invalid supply, counts and other nonnegative observations stay unknown; signed percentage change retained |
| AUD-124 | Fixed | independent metric/sink isolation, including rejected asynchronous observer |
| AUD-127 | Fixed | manual source probe restricts reviewed HTTPS hosts, follows at most three same-origin redirects, cancels bodies (zero body-byte read budget), static diagnostics; injected response tests only |
| AUD-141 | Partial — STOP F16 | holder scan distinguishes attempted, decoded and excluded rows. CLI fixture/full coverage claim still in protected main |
| AUD-146 | Partial — STOP F16 | unavailable legs yield null basis, no fabricated flat sample; writer/reader enforce usable leg values. CLI watch summary still reuses last-leg metadata and omits unmeasured count |
| AUD-147 | Open — STOP F16 | CLI label cost malformed-source handling in protected main; TODO test |
| AUD-165 | Open — STOP F16 | CLI watch current event count can retain earlier known count; TODO test in lag suite |

AUD-086, AUD-087 and AUD-126 are explicitly out of scope (F16). F17 KEEP
from prompt 14 is unchanged. The source checker policy relies on the reviewed
origin allow-list and normal HTTPS/DNS trust; it is a manual documentation
tool, not a general-purpose arbitrary URL fetcher or a qualification of any
provider. Cross-origin redirects require review instead of being followed.

## STOP notes and frontier links

The individual IDs **AUD-089, AUD-096, AUD-097, AUD-141, AUD-146, AUD-147,
AUD-165** are STOP F16 (some permitted helper-level work is complete). The
runner forbids modifying *any* path in a money-moving finding, even when a
different finding flags the same path non-money. Specifically:

- `packages/cli/src/main.ts` is listed under the money-moving AUD-048.
- `scripts/serve.mjs` is listed under the money-moving AUD-126.

No stub is inserted into forbidden code. Additive TODO tests record the
required future contract, not a runtime safety claim. No unauthorized
worktree edits, unresolved three-time command failure, or frontier
implementation was required for the permitted work.

New TODOs (F16; see [generated registry](../frontier-todos.md)):

- [AUD-089](../../packages/cli/test/label-export.test.ts#L134)
- [AUD-096](../../packages/cli/test/alerts.test.ts#L265)
- [AUD-097](../../packages/runner/test/scheduler.test.ts#L63)
- [AUD-141](../../packages/cli/test/holders.test.ts#L74)
- [AUD-146](../../packages/cli/test/basis-series.test.ts#L69)
- [AUD-147](../../packages/cli/test/label-audit.test.ts#L57)
- [AUD-165](../../packages/cli/test/lag.test.ts#L102)

## Existing expectation changes

- `packages/server/test/server.test.ts`: public health `lastError` now expects
  `"internal"` instead of the literal provider message, because health exposes
  status rather than internal diagnostics.
- `packages/cli/test/chain-basis.test.ts`: invalid leg expects `null` basis,
  unavailable direction and unavailable invalid prices instead of measured zero,
  because missing observations must not be scored as flat.
- Strengthened existing health, launchpad and market assertions without
  removing any coverage.

## Changed files

- `README.md`
- `docs/architecture.md`
- `docs/audit/WAVE2-STATUS.md`
- `docs/claims.md`
- `docs/frontier-todos.md`
- `docs/package-index.md`
- `docs/handoff/wave2-18-audit-lows-surface.md`
- `docs/research/bark-map.md`
- `docs/scheduler.md`
- `docs/state-of-the-project.md`
- `packages/api/src/http.ts`
- `packages/api/src/pagination.ts`
- `packages/api/src/routes.ts`
- `packages/api/test/pagination-contract.test.ts`
- `packages/chart/src/svg.ts`
- `packages/chart/test/svg.test.ts`
- `packages/cli/src/asset-cache.ts`
- `packages/cli/src/basis.ts`
- `packages/cli/src/lag.ts`
- `packages/cli/src/series-cli.ts`
- `packages/cli/test/alerts.test.ts`
- `packages/cli/test/asset-cache.test.ts`
- `packages/cli/test/basis-series.test.ts`
- `packages/cli/test/chain-basis.test.ts`
- `packages/cli/test/holders.test.ts`
- `packages/cli/test/label-audit.test.ts`
- `packages/cli/test/label-export.test.ts`
- `packages/cli/test/lag.test.ts`
- `packages/cli/test/series-cli.test.ts`
- `packages/eval/src/signal-cache.ts`
- `packages/eval/test/signal-cache.test.ts`
- `packages/integration/test/source-probe.test.ts`
- `packages/market-intel/src/full-holders.ts`
- `packages/market-intel/test/full-holders.test.ts`
- `packages/runner/src/scheduler.ts`
- `packages/runner/test/scheduler.test.ts`
- `packages/server/src/routes/launchpad/http.ts`
- `packages/server/src/routes/launchpad/read.ts`
- `packages/server/src/routes/launchpad/view.ts`
- `packages/server/src/routes/market/http.ts`
- `packages/server/src/server.ts`
- `packages/server/test/health-contract.test.ts`
- `packages/server/test/launchpad-read.test.ts`
- `packages/server/test/market.test.ts`
- `packages/server/test/server.test.ts`
- `packages/server/test/surface-contract.synthetic.test.ts`
- `packages/solana/src/rpc.ts`
- `packages/solana/test/rpc.test.ts`
- `packages/tokenpage/src/believe-page.ts`
- `packages/tokenpage/src/believe-record.ts`
- `packages/tokenpage/src/demo.ts`
- `packages/tokenpage/src/html.ts`
- `packages/tokenpage/test/believe-page.test.ts`
- `packages/tokenpage/test/believe-record.test.ts`
- `packages/tokenpage/test/demo.test.ts`
- `packages/tokenpage/test/html.test.ts`
- `scripts/matrix-offline.mjs`
- `scripts/score-signals.mjs`
- `scripts/source-probe.mjs`
- `scripts/sources-check.mjs`

## Verification

Baseline from clean prompt 17 handoff: **2,014 registered / 1,961 pass /
53 TODO / 0 fail** (24 system tests), 18 offline E2E steps and 26 aggregate
gates.

Targeted executed evidence:

- Eval/runner assignment: 146 registered / 145 pass / 1 TODO / 0 fail.
- CLI/helper worker isolated ordinary data validation checks: pre-fix 39
  registered / 29 pass / 8 fail / 2 TODO; post-fix 39 / 37 / 0 / 2 respectively.
  No vulnerable-path probes were needed for security boundary tests.
- Chart, tokenpage, CLI, market-intel, Solana, eval, runner and source-probe
  targeted run: 490 registered / 480 pass / 10 TODO / 0 fail.
- API/server targeted run: 129 registered / 125 pass / 4 TODO / 0 fail.
- Source bookkeeping gate passed, 42 cited rows; no live source probe.
- Generated frontier registry: 140 markers (133 at baseline).
- Protected-path comparison against the full audit JSON and runner exclusion
  list found no changed protected path.

The first aggregate attempt stopped at the generated package-index pretest
check (new source/test files changed the index). Regenerated with
`node scripts/index.mjs`, checked the index and counts, and reran the full
command. Full final verification follows.

```sh
npm ci && npm run build && npm run typecheck && npm test && npm run test:system && node scripts/e2e.mjs && npm run check
```

**Exit 0** (Node v22.23.5, npm 10.9.9). All 26 aggregate gates passed,
including the 140-marker frontier TODO registry, generated documentation,
and offline source and matrix checks. No hosted CI or independent review
is claimed.

| Suite | Before (recorded prompt 17) | After (executed) |
| --- | --- | --- |
| Workspace tests | 2,014 registered / 1,961 pass / 53 TODO / 0 fail | 2,052 registered / 1,992 pass / 60 TODO / 0 fail |
| System tests (included in workspace) | 24 registered / 24 pass / 0 TODO / 0 fail | 27 registered / 27 pass / 0 TODO / 0 fail |
| Offline E2E | 18/18 | 18/18 |
| Aggregate gates | 26/26 | 26/26 |

No cancelled or skipped tests. The increment is 38 test declarations,
31 passing and seven additive F16 TODOs. Existing TODOs were not converted
to passing claims. Final status is STOP for the protected-file deferrals,
despite green aggregate verification.
