# Wave 4 — 107: Read API performance budgets

Date: 2026-12-06 (Stockholm). Base `920e369`; clean entry worktree.
The runner owns the single commit and push. No Git writes.

Disposition: pass — offline event-backed read benchmarks, measured calibration, advisory and opt-in enforcing gate, profiled read-store improvements and deterministic regressions implemented.

## Steps and regression evidence

| Step | Implementation and evidence |
| --- | --- |
| 1. In-process load | `scripts/bench-api.mjs`: all 11 legacy event-backed GETs through the real compiled server request listener and actual `FileEventStore`, isolated 1k/100k/1M synthetic journals. Uses `node:perf_hooks` and process RSS high-water, validates successful synthetic responses, never listens or contacts a provider. Fixed 3 warmups; 100/100/20 samples per route, nearest-rank percentiles. Four tests in `scripts/bench-api.synthetic.test.mjs`: `read API benchmark: complete size inventory and sample counts`; `read API benchmark uses nearest-rank noninterpolated percentiles`; `read API benchmark seed rows are deterministic, named synthetic and distinct`; `read API benchmark traverses every measured handler with synthetic records and no socket`. Failing-first test import failed because benchmark did not exist; all four pass. |
| 2. Calibration | `docs/perf-budgets.json` contains all three measured runs and exact machine context, with 30% headroom over the maximum of each measured metric (upward rounded); RSS per isolated size. `scripts/perf-budgets.synthetic.test.mjs`: `perf budgets: exactly three consistent runs, max with 30% rounded-up headroom per metric`; `perf budgets: unmeasured, unlabeled, partial and malformed evidence cannot pass validation`. Actual calibration execution and validation, not a timing assertion in the deterministic suite. |
| 3. Gate | `scripts/perf-budgets.mjs`, `scripts/check-all.mjs`, `.github/workflows/ci.yml`: static budget validation by default; exact `BARK_PERF_RUN=1` runs the measured report only, exact `BARK_PERF_ENFORCE=1` fails on actual breaches. Eager correctness failures remain fatal. CI explicitly measures and uploads only the per-Node synthetic report, never enforces timing. Same test file: `perf budgets: comparison reports every breach (including memory), equality passes`; `perf budgets: default opt-out validates without timing; explicit non-enforcing run reports only; enforce implies run`; `perf budgets: correctness and structural errors fail even in report-only mode`. Failing-first import failed before gate existed; all five pass. `scripts/selftest.mjs` adds three gate mutations: CI advisory performance measurement missing; CI enforces timing noise; CI synthetic report upload path broadened. `scripts/verify-index.mjs` preserves the original CI history, Node matrix and commit-scope requirements while checking this new wiring. |
| 4. Profile and fix | `packages/runner/src/store.ts`, `packages/server/src/server.ts`: per-view lazy discovery summary and existing mint index scoped snapshots. Original million-event p95 ranked metrics (9,325 ms), launches (9,257 ms), search (9,187 ms). Matched 100k inspector profiles identified the full-journal clone and GC, then confirmed the improvements below. `packages/server/test/read-store-performance.synthetic.test.ts` adds five regressions (listed below). |
| 5. Documentation | `docs/performance.md`, `docs/env.md`, README link: workload boundaries, percentile/memory definitions, exact commands, calibration method, profiling before/after and remaining interpretation limits. Documentation-only prose has no failing-first runtime assertion; the executable inventory/verification and generated counts are checked by their gates. |

## Profile and fix detail

| 100k profiled route (10 samples, 3 warmups) | Before p95 (ms) | After p95 (ms) |
| --- | ---: | ---: |
| `/tokens/:mint/metrics` | 787.94 | 17.44 |
| `/launches` | 890.91 | 2.29 |
| `/tokens/search` | 803.17 | 1.92 |

CPU samples attributed 94.0%, 92.2%, 93.0% respectively to the full-journal
clone and GC before change. Clone self time fell from roughly 5 s each to
63.30 ms, 2.20 ms and 4.40 ms respectively in matched profiles. Full
raw profiles are local temporary diagnostics, not committed evidence.
Warm discovery scans once per accepted view. It retains the original
creator append order, query sorting,
cursor, explicit missing data and stale behavior. Metrics clone only
mint-local observed trades and call the original derivation unchanged.
A compatible enrichment/correction of a malformed typed row updates its
mint bucket without losing prior diagnostics. No wallet or money maths
changes; the wallet route remains a measured global read.

The five server regression tests (all in `packages/server/test/read-store-performance.synthetic.test.ts`):

- `launch and search observations avoid full snapshots across refresh, replay enrichment and stale reads`
- `token metrics avoid full snapshots without losing malformed trades, replay enrichment or quote evidence`
- `discovery summaries and mint snapshots: detachment and acknowledged recovery`
- `mint trade index: compatible enrichment of malformed typed rows`
- `mint trade buckets follow a valid correction of a malformed typed row on refresh`

The first two failed on original full-snapshot counts (10 and 4 instead
of zero), after their wire parity assertions passed. The fifth failed
before the invalid-row mint retarget fix. Final targeted runner/server
slice: 32 registered / 31 pass / 1 existing TODO / 0 fail. These are
structural work/behavior checks, not fragile assertions on elapsed time.
No existing runtime test expectation was changed, skipped or weakened.

## Scope and registers

No external dependency, app, program, protected region, owner decision,
production money path or qualification gate changed. Benchmark records
are synthetic, temporary and removed; CI artifacts contain aggregate
synthetic measurements and machine class, not event bodies. The two new
script footprints are registered as nonstore; the existing event-store
and server footprints reflect the derived in-memory read changes (same
retention groups, no policy change). The generated package/count, TODO,
verification, review-surface, handoff and frontier registers are
regenerated by their scripts. No audit or frontier ID is closed or
promoted; every previously unresolved ID/decision remains so.

The event-size workload covers the complete event-backed legacy slice,
not separately injected release views and ancillary repositories.
Latency/peak memory do not establish network, concurrency, database or
production SLOs. The three local full runs and CPU profiles are synthetic
engineering evidence only. No independent review or qualification is
claimed.

## Verification

Baseline from the final S104 handoff at `920e369`; separate script tests
are not counted in workspace runtime registrations.

| Suite | Before registered / pass / TODO / fail | After registered / pass / TODO / fail |
| --- | --- | --- |
| Workspace runtime | 4072 / 3936 / 136 / 0 | 4077 / 3941 / 136 / 0 |
| System (included in workspace) | 80 / 80 / 0 / 0 | 80 / 80 / 0 / 0 |
| New performance selftests | 0 / 0 / 0 / 0 | 9 / 9 / 0 / 0 |

Runner verification command (fetch omitted per override):

```sh
npm ci && npm run build && npm run typecheck && npm test && npm run test:system && node scripts/e2e.mjs && npm run check
```

## Calibration evidence

Three complete serial runs (started at 15:29:56, 15:34:34, 15:39:14 UTC)
finished on Node v22.23.5, Linux x64, QEMU Virtual CPU version 2.5+
(16 logical CPUs, 33,659,371,520 bytes RAM; worker V8 heap limit
4,345,298,944 bytes). All raw measurements and computed budgets are in
`docs/perf-budgets.json`; all 11 routes and three sizes are present.
The 1M peak RSS maxima gave a 5,107,521,536-byte budget. The 1M p95
maximum across final runs was 87.382 ms for mint metrics, 4.128 ms for
launches and 1.346 ms for token search. Both the diagnostic baseline
and matched profile results are documented in `docs/performance.md`.
The unchanged global wallet read remains costly, and this workload's
peak RSS does not demonstrate a memory reduction.

The exact calibration generator and deterministic `--check` exited 0.
Replayed each of the three actual reports through the enforcing
comparison function; all were within their recorded limits. The
separate deterministic gate tests force latencies and RSS over budget,
asserting advisory exit 0 and enforcing exit 1 without relying on noise.
An interrupted, incomplete pre-final-build run was discarded, not
included in calibration. The three complete runs use the final code.

**Final full verification: exit 0.** Locked install, build and typecheck
passed. Workspace: 4,077 registrations / 3,941 pass / 136 TODO / 0 fail
(no skipped or cancelled). System: 80/80; offline E2E: 19/19. All 71
aggregate gates passed, including the new benchmark selftests and static
budget gate, CI configuration mutations, protected regions, scope, secret
scan, privacy inventory, OpenAPI/client drift and generated registers.
The preflight secret-shape scan flagged ordinary prose and three new test
titles; shortened those phrases before verification without changing any
assertion, baseline test or scanner. The runner owns post-commit checks.

**Measured advisory gate: exit 0.** `BARK_PERF_RUN=1 node
scripts/perf-budgets.mjs --check` completed a fresh full workload and
wrote `dist/perf-budgets-report.synthetic.json` with status `breach`,
all three sizes and machine-match true. Seven latency observations
exceeded the calibrated limits (six at 1k, one chart SVG p99 at 1M);
no RSS breach. These are reported observations, not proof of their cause.
The enforcing comparison of that same actual report returned exit code
1 with the identical seven breaches. No threshold was changed to hide
these observations. CI upload wiring and its mutations are verified
locally; the runner owns the remote CI execution.
