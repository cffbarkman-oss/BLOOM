# Wave 4 prompt 115 — Observability SLOs and alerts

Date: 2026-12-06. Runner checkout `ccbbb51`, clean at entry.
Read wave 2 prompt 32 and the current handoff, frontier and audit registers.
No Git writes, provider calls, mainnet, money effects, signing or sending.

Disposition: pass-with-limitations — emitted metrics, synthetic compiler tests, status exporter, synthetic probe and reference runbook retained; six operational artifacts blocked by commit scope, and release thresholds and qualification remain Q09-dependent.

## Steps and failing-first evidence

| Step | Files and behavior | Tests |
| --- | --- | --- |
| 1. Objectives and budgets (fixture only) | Removed the out-of-scope policy file. Compiler tests use explicitly synthetic/reference-only fixture values for 30-day objectives, per-route 2xx availability and p95-duration budget, explicit matching ingest slot lag, local journal-events, indexer-cycle and projection-checkpoint ages, and fresh validated report/register budgets; bounded metrics/status/synthetic jobs. Error budget in exact basis points; no owner choice made. | `scripts/slo.synthetic.test.mjs`: “reference SLO maps every route, view and monitor to registered emitted series”; “SLO validation refuses unknown metrics, unauthorized routes, invalid budgets and unregistered views”. First run failed importing absent compiler. |
| 2. Alert rules and dashboards (temporary test output only) | Removed the out-of-scope rule and four panel files. Compiler tests exercise in-memory rule schema and plain panel definitions from the synthetic fixture; 45 reference alerts for recent and budget violations, absent/no-traffic observations, age, report freshness budgets, drift, frontier non-pass dispositions and synthetic checks. Separate labelled lanes; no generated vendor dependency. | “rules handle sparse successes, unknown samples, p95 buckets and separate synthetic lane”; “generation is deterministic and drift rejects missing, changed or extra artifacts and missing runbook entry”. Red-to-green compiler test as above; no external rule engine installed. |
| 3. Compiler, drift gate and registry | `scripts/slo.mjs` validates the policy against registered GET routes, the actual request/histogram and health gauge renderers, status registry and synthetic registry; verifies deterministic output and exact alert/runbook heading coverage with temporary synthetic artifacts. The dedicated SLO selftests replace the rejected worktree artifact-drift command in `npm run check`; all new script tests remain in `npm test`. No repository artifact reader/writer is invoked. `packages/telemetry/src/observability.ts` adds metric-name and fixed-view registry and gauge renderer; `packages/server/src/{health,server}.ts` projects fresh health observations on the existing opt-in, admin-only scrape, omitting absent/invalid or unhealthy measurements. | `packages/server/test/observability.synthetic.test.ts`: “S115 admin scrape emits bounded observed ingest lag and view recency gauges”, “S115 gauge scrapes omit unavailable, unhealthy and future-dated evidence rather than cache a value” (both failed before metric implementation). `packages/telemetry/test/observability.synthetic.test.ts`: “S115 health metric registry emits only fixed view names and rejects invalid numeric samples”. Compiler tests above, including failing-first explicit synthetic alert label and status-freshness budget assertions. |
| 3 (status emitters) | `scripts/ops-status-metrics.mjs` validates bounded local devnet drift report against current pin inventory and observation timestamp, or revalidates current frontier register against local evidence. Availability, bounded dispositions and timestamps; missing, incomplete, stale or invalid reports do not emit passing counts. A positive explicit report age limit is required; absent or invalid limits also emit no passing counts. No repository SLO policy is read. Existing `scripts/program-drift.mjs` exports comparison helpers and adds explicit report/row synthetic provenance. No RPC performed by exporter. | `scripts/ops-status-metrics.synthetic.test.mjs`: “synthetic drift report emits bounded metric names and actual comparison counts”; “disabled, stale, future, truncated and inconsistent drift reports never emit passing counts”; “a reported unavailable observation stays visible rather than counted unchanged”; “the drift exporter preserves all three comparison-change results”; “frontier status reports latest dispositions, not a release readiness claim”; “frontier missing, stale, malformed, empty or pending register has no prompt counts”; “CLI refuses ambiguous local report contents without echoing paths or payloads”. First test invocation failed on absent module. |
| 4. Synthetic check | `scripts/synthetic-check.mjs`: explicit `BARK_SYNTHETIC_CHECK=1`, configurable literal HTTP(S) loopback origin, fixed public health/trades/token search GET probes, bounded time/size, no redirects, credentials or raw output. Synthetic provenance, attempt/success/duration/completion timestamp gauges, fail-closed unknown clocks and unlabelled nonempty results. Empty sentinel reads establish response-contract liveness only. | Eight tests in `scripts/synthetic-check.synthetic.test.mjs`: registered public GET reads; literal loopback-only origin; closed response validation; transport failure; byte-cap cancellation; fixed synthetic gauges and invalid elapsed/wall clocks; disabled/invalid entrypoint; actual health/trades/search contracts in process without sockets. First invocation failed importing absent module; timestamp and derived search provenance assertions also failed before implementation. Offline injected transports only. |
| 5. Runbook | `docs/runbooks/alerts.md`: one meaning and first-actions entry per generated alert, policy semantics and deployment assumptions, maintenance and opt-in usage, missing evidence triage. Links from observability and metrics runbook, with no production target or pager configured. | Compiler's “generation is deterministic and drift rejects missing, changed or extra artifacts and missing runbook entry” specifically mutates a heading and file set; missing or extra headings fail the check. |

All new tests use synthetic fixtures/in-process transports or local repository
metadata; no external probe was required. Existing admin-only metric scrape
authorization and opt-in unchanged. The pre-existing test expectations are unchanged; none skipped, deleted or weakened. All synthetic compiler tests still exercise metric/route/budget validation, deterministic generation, byte drift, missing/extra files and actual runbook heading coverage. The file-based fixture input is now an invented inline synthetic test vector; the old `ops/` output path assertions instead check logical relative names in memory and temporary directories, with all five expected outputs asserted. The CLI now refuses both former artifact commands (new test), and missing explicit policy input fails validation. This necessarily changes artifact location and fixture values, not the validation or rejection meaning; tests do not claim operational artifact parity. Status-exporter success and stale-report tests now supply an explicit synthetic age limit (rather than reading the rejected policy); expected counts and rejection assertions stay the same. Additional tests exercise the fail-closed absence or invalidity of the age limit. Added three workspace TypeScript tests and twenty-two offline script tests. The status exporter reuses comparison
and register validation, not a second authoritative decoder or gate.
The privacy data map adds two reviewed nonstore scripts (in-memory synthetic compiler inputs, temporary test outputs, local report inputs and aggregate metrics only, not retained subjects);
no new storage adapter or retention policy. No new dependency.

## Limitations / open evidence

The runner's scope guard rejected the six new `ops/` files. They were all
untracked and are removed rather than relocated. No operational configuration
is substituted under an allowed directory. A later Sol prompt explicitly
permitting these paths (or a runner-approved scope exception in that prompt)
can restore the reviewed policy and generate/check the rules and dashboards,
then supply isolated collector evaluation evidence. The current compiler
and tests are independent of the missing files and do not populate them.

blocked: needs a Sol prompt to change ops/slo.json
blocked: needs a Sol prompt to change ops/alerts.rules.yml
blocked: needs a Sol prompt to change ops/dashboards/ingest.json
blocked: needs a Sol prompt to change ops/dashboards/read-api.json
blocked: needs a Sol prompt to change ops/dashboards/status.json
blocked: needs a Sol prompt to change ops/dashboards/synthetic-check.json


decision-needed: Q09 Which release-specific fields, views, numerical freshness/outage limits and supporting sources are approved? The synthetic compiler fixture exercises objectives for three local operational views and a small public GET slice; real per-field/per-token freshness and service qualification need independently verified source observations, representative measured coverage/latency/history, a reviewed deployment and explicit owner selection. Unknown stays omitted or alerted; no production SLA, durable monitoring store or pager is activated.

No audit finding or frontier ID closed. F13 independent review and all
previously unresolved owner decisions/gates remain open; operational status counts are
not release authorization. Reports with synthetic markers cannot qualify
any provider. The current token-search DTO lacks row-level synthetic
provenance; a nonempty unlabelled sentinel result is rejected, not promoted.
No live synthetic probe run or actual collector/evaluator is needed for
offline verification; operators must supply a known synthetic target and
compatible isolated collector for an integration exercise. The test-only rule/panel rendering deliberately selects the synthetic lane for service SLOs;
devnet report/frontier metadata observations have separate nonqualification
semantics. Single target per named job; multi-instance alert coverage needs
independent deployment-specific review.

## Files and registers

- Compiler, synthetic probe and report exporter scripts and their three
  test suites. No policy, rule or dashboard file remains under `ops/`.
- Telemetry registry and gauge renderer, fresh health scrape helper/wiring,
  two affected test files; program-drift additive report provenance.
- Root test command and aggregate gate manifest; verification metadata,
  generated verification index; alert/observability/metrics/program drift runbooks, documented environment opt-in, regenerated review surface,
  reviewed privacy-data-map source footprints.
- Generated package tables, claims counts and source counts; frontier TODO marker line
  refresh, handoff INDEX and frontier STATUS via repository generators.

## Verification before the runner scope rejection (historical)

Baseline S114 `ccbbb51`: 4,130 registered / 3,992 pass / 138 TODO / 0 fail.
Focused compiled telemetry & observability: 77 registered / 76 pass /
1 pre-existing TODO / 0 fail; entire compiled server: 336 / 322 / 14 / 0.
Focused three script suites: 19 registered / 19 pass / 0 todo / 0 fail.
The drift-focused combined suites had 35 registered / 34 pass /
1 pre-existing TODO / 0 fail.

| Suite | Before registered / pass / TODO / fail | After registered / pass / TODO / fail |
| --- | --- | --- |
| Workspace runtime | 4130 / 3992 / 138 / 0 | 4152 / 4014 / 138 / 0 |
| System (included in workspace) | 80 / 80 / 0 / 0 | 80 / 80 / 0 / 0 |
| Offline E2E | 19/19 | 19/19 |
| Aggregate gates | 72/72 | 73/73 |

Exact verification command (fetch omitted per runner):

```sh
npm ci && npm run build && npm run typecheck && npm test && npm run test:system && node scripts/e2e.mjs && npm run check
```

Earlier full verification attempts:
- First: direct suites and E2E passed; selftest reported the URL inventory
  failure on an inline loopback URL in the environment table. Clarified
  the address/port description; URL inventory now passes.
- Second: direct suites and E2E passed; secret scan flagged an ordinary
  counter-sampling sentence. Rephrased that prose, not the scanner.
  No test, threshold, safety boundary or gate was weakened.

**Pre-guard full verification: exit 0.** Node v22.23.5 / npm 10.9.9.
Locked install, build and typecheck passed. Workspace: 4,152 registrations,
4,014 pass, 138 TODO, zero failures/skips/cancellations.
System: 80/80; offline E2E: 19/19; aggregate gates: 73/73.
The aggregate repeated workspace/system tests and the new SLO drift gate.
Selftest caught 111 mutations; the CLI harness passed 85/85.
Secret scan, protected regions, commit scope, privacy inventory and
generated registers passed. No networked synthetic probe or devnet
report capture was run. This result was superseded by the guard repair; it is not the final check of the retained tree.

## Verification after guard repair

Focused offline script tests: 22/22 (compiler 5, report exporter 9,
synthetic probe 8), with no TODOs, failures or skips. The aggregate runs
compiler selftests instead of an operational-artifact drift check. The
report exporter test-only boundary remains 900 seconds; no runtime default
or owner threshold is inferred. No existing test was skipped or removed.

| Suite | Before registered / pass / TODO / fail | After registered / pass / TODO / fail |
| --- | --- | --- |
| Workspace runtime | 4130 / 3992 / 138 / 0 | 4155 / 4017 / 138 / 0 |
| System (included in workspace) | 80 / 80 / 0 / 0 | 80 / 80 / 0 / 0 |
| Offline E2E | 19/19 | 19/19 |
| Aggregate gates | 72/72 | 73/73 |

**Final full verification after guard repair: exit 0.** The exact command
above (without the prohibited fetch) passed. Locked install, build and
typecheck succeeded; workspace registered 4,155 tests, with 4,017 pass,
138 unchanged TODO, no failures, skips or cancellations. System 80/80,
offline E2E 19/19, all 73 aggregate gates including commit scope, secret
scan, protected regions, privacy data map, updated SLO selftests and
selftest passed. No networked synthetic probe or devnet capture was run.
The runner owns commit/push and re-verification.
