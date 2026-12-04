# Wave 3 — 56: Verify observability, read CLI and supply-chain gates

Date: 2026-12-04

Starting HEAD `14feaa6`, `build/wave3-2026-12`, clean at entry. Read the
handoff index and wave2-32, wave2-33 and wave2-36 handoffs. Parallel work
was coordinated within this prompt with separate file ownership. The
runner owns the single commit/push (`Prompt: wave3-56`); no Git write
commands were used. All new inputs are inert synthetic fixtures. No
financial path, protected region, real secret, external runtime dependency,
network test or production qualification is added.

## Claim-by-claim verdicts

The verdict records the evidence on entry, with any additional correction
and resulting local evidence in the same row. Passing shape and contract
checks do not establish independent review or production readiness.

### 32 — Observability ([original handoff](wave2-32-observability-logging-metrics.md))

| Claim | Evidence | Verdict |
| --- | --- | --- |
| 32.1 Structured redacted JSON | Existing closed logger vocabulary, wallet pseudonym and sink-isolation tests; new deterministic corpus across every event, level and component category, injected writer and real stderr sink, error/URL/token/seed-like fields, unknown envelope fields and legacy formatter. | holds for tested interfaces |
| 32.2 Wiring and failure isolation | Existing server, projection, runner, scheduler and file-store regressions remain. Scheduler's own status previously retained raw exception text even though its public health and callback were bounded; status now uses its existing bounded code. New generated failure property checks callback, status, HTTP health and public error envelope. | holds; additional status gap closed |
| 32.3 Metrics | Existing admin/opt-in scrape and histogram/count tests; new 10,000 distinct generated path property asserts exact template bucket set for both collectors and finite Prometheus series. Generated secret-like inputs for route, stage, venue, store and event collapse to bounded labels. | holds |
| 32.4 Health | Independent observed/unknown component probes, checkpoint and tip evidence, reader-only mode and current freshness contract (wave3-42). New failure redaction property; no missing observation becomes zero or current. | holds for local health |
| 32.5 Tracing | Existing asynchronous request context and durable retry/scheduler trace tests; generated inbound trace-like values are not reproduced as trace IDs. | holds |
| 32.6 Documentation | Existing observability inventory, health, environment and metrics docs; scheduler status contract clarified. | holds |
| 32.7 Tests | Existing named suites retained; four new seeded property/count registrations, no external provider or socket needed for new tests. | holds |

The property boundary is the structured and legacy logging/metrics interfaces
and public/observer diagnostics, not arbitrary host code or every error
object that must propagate to a local caller. The protected legacy demo
startup output and protected monetary stores are outside the wave2-32
instrumentation contract. No change to those paths.

Four new regressions use fixed fast-check seeds: 48 generated corpora
across the logger, formatter and both metric collectors; 16 through
the actual default stderr sink; 32 through in-process HTTP failures,
health and scheduler diagnostics; plus 10,000 distinct paths followed
by every registered template. Existing assertions for scheduler raw
provider messages now expect `internal` or the bounded `EIO` class;
the observer-fault test uses distinct upstream and observer categories
so it still detects replacement of the original failure. Recovery,
bounded backoff, failure counts, reset and successful persistence
assertions remain, with an additional filesystem errno assertion.
The focused build and 33 observability/scheduler tests passed, and the
strengthened 15-test scheduler suite passed on rerun.

### 33 — Read CLI ([original handoff](wave2-33-cli-read-tools.md))

| Claim | Evidence | Verdict |
| --- | --- | --- |
| 33.1 Ten synthetic read tools | Original isolated dispatch and exact JSON cases retained. Read command families do not activate the legacy CLI entry point. | holds |
| 33.2 Output | Original exact decimal base-unit, coverage, finality, unknown/absent and requested-versus-observed facts pinned; missing schema files added under `docs/cli-schemas/`. | partially → holds after schemas |
| 33.3 Inputs | Original strict positional/flag, duplicate-option, limit and scenario regressions. | holds |
| 33.4 Read-only/synthetic boundary | Seed v1/v2, named synthetic ledger journal, tamper/link and marker refusal tests retained. Harness fixture incidental temporary-directory write removed; all ten read tools have no output-file option. | holds after incidental-write correction |
| 33.5 Exits | Documented 0 completed read, 2 usage, 3 unavailable data, 4 integrity or marker refusal. Existing CLI and read-command cases pin these; failures do not print unadmitted input. | holds |
| 33.6 Docs/gates | Existing strict command reference and real binary checks retained; schema checks enforce the ten-tool JSON contracts. | holds after schema addition |
| 33.7 Tests | Original read-command, seed and harness tests; new read-only and schema assertions. | holds |

Scope is the ten commands delivered by wave2-33: project list/show,
discovery list, token/creator evidence, ledger status, support case,
harness run, seed inspect and frontier todos. Older explicit write,
financial, provider and artifact-generation commands have different
contracts and are not silently reclassified as read tools.

New Draft 2020-12 schema documents define the closed success shapes,
decimal-string amounts, observed/unknown variants and the exit-3 JSON
variants. Shared definitions resolve locally. A small test-only validator
checks actual JSON in the original tests; additional negatives reject
field renames, extra properties, wrong amounts, contradictory seed-version
counts or invalid harness observations. The three new tests cover these
schema controls, all ten network-free read paths under Node filesystem
write denial (and `--out` refusal), and a marked read-only ledger journal
with exact units. The full harness still exercises its pre-existing
synthetic loopback service assertions, using no temporary event store.
No original test expectation changed in the CLI/harness suites. Focused
CLI/harness verification: 114 registered / 103 pass / 11 TODO / 0 fail.
The command-reference gate now checks schema inventory and metadata,
with one additional negative selftest for schema-draft drift.

### 36 — Supply chain ([original handoff](wave2-36-supply-chain-ci-security.md))

| Claim | Evidence | Verdict |
| --- | --- | --- |
| 36.1 Licence and notices | Real licence CLI in disposable synthetic npm hierarchy: matching manifest and lockfile GPL declaration rejected with exact licence-policy diagnostic; separate inert noncommercial NOTICE rejected. Valid controls pass. Existing notice/provenance metadata checks retained. | holds for declarations |
| 36.2 Dependency closure | Existing dependency tests and aggregate gate inspect manifests/installed closure. No dependency changes. | holds for declared closure |
| 36.3 Lockfile | Existing lock consistency, registry-source, hash-shape checks and install; GPL fixture passes lock check before licence rejection. | holds for checked metadata |
| 36.4 SBOM | Existing generation/graph/metadata/determinism tests and ignored local output. | holds for locked metadata |
| 36.5 Secret shapes | Real secret CLI rejects a prospective prohibited environment file and an inert shape removed before HEAD but present in intermediate history. Clean controls pass, diagnostics contain location and rule but no matching value. | holds within scan scope |
| 36.6 Excluded sources | Existing marker gate and negative controls retained. | holds for marker checks |
| 36.7 CI/tests | CI invokes the entire local aggregate unchanged. Full-depth checkout with nonpersisted credentials fetches remote branches; new preflight explicitly verifies non-shallow history and the main remote ref. Verification-index guard and three negative selftests pin these settings. Four new real CLI supply-chain selftests. | holds; explicit preflight added |

Actual command failures: GPL dependency and noncommercial NOTICE each exit
1 from `licence-check.mjs --check`; prohibited prospective `.env` and removed
history marker each exit 1 from `secret-scan.mjs --check`. Positive controls
exit 0. The synthetic Git fixture materializes temporary loose fixture
objects and refs via filesystem operations so the gate uses real read-only
Git commands; no write command or worktree Git metadata modification.
[Verification limits](../verification-local.md) distinguish declarations,
source markers, shape checks, branch history and actual proof of provenance
or absence. No allowlists or existing security gate logic changed.

CI uses the depth-zero checkout to fetch remote refs and immediately
verifies `refs/remotes/origin/main` as a commit and the non-shallow state.
It then checks the lockfile before install, builds, typechecks and runs
`npm run check` exactly once (47 gates; 52 effective commands with the
five CI prerequisites). A second authenticated fetch is unnecessary;
checkout credentials are still not persisted. Local preflight passes on the
runner's already-fetched base. No hosted CI execution is claimed.

## Audit dispositions

No original audit finding status changed or new closure claimed. Current
[audit catalog](../audit/2026-12-AUDIT.md), [FIX-STATUS](../audit/FIX-STATUS.md),
[WAVE2-STATUS](../audit/WAVE2-STATUS.md) and read-only finding history were
consulted. Prior fix references below are existing commits/prompt trailers.

| Audit ID | Current disposition | Reason / previous fix |
| --- | --- | --- |
| AUD-002 | Fixed | `6dcc2fe`; existing acknowledgement and replay tests retained. |
| AUD-003 | Fixed | `f428ee2`; persistence/retry semantics retained. |
| AUD-004 | Fixed | `ab87cfb`; existing recovery/trace tests retained. |
| AUD-016 | Frontier review | `571d010` KEEP, residual `d008e1b`; F17 market adapter untouched. |
| AUD-026 | Fixed | `267080a`; admin scrape and existing caller isolation retained. |
| AUD-028 | Fixed | `d8c5891`; additional cardinality regression in this prompt. |
| AUD-039 | Fixed | `b378b74`; strict read CLI numeric parsing retained. |
| AUD-048 | Document-only | Monetary Jupiter principal; outside wave2-33 read tools; no change or new closure. |
| AUD-084 | Fixed | `7498586`; public error contract retained and new generated regression. |
| AUD-090 | Fixed | `7498586`; existing parser and unknown health contracts retained. |
| AUD-091 | Fixed | `7498586`; original watch validation retained; new read-tool contracts only. |
| AUD-102 | Open | Legacy Jupiter expiry outside read-tool scope; no change. |
| AUD-103 | Open | Legacy ExactOut rendering outside read-tool scope; no change. |
| AUD-107 | Fixed | `de8cb41`; existing recovery/isolation tests retained; scheduler status diagnostic category bounded. |
| AUD-124 | Fixed | `7498586`; existing observer isolation regressions retained. |
| AUD-170 | Fixed | `Prompt: wave3-42`; freshness and stopped/starting contracts retained. |
| AUD-175 | Fixed | `Prompt: wave3-42`; distinct observation/append-order semantics retained. |

Wave2-36's original comprehensive-supply-chain audit exclusion remains;
no separate audit disposition or independent review inferred. All other
finding dispositions unchanged. Fix reference for new local regressions and
repairs: `Prompt: wave3-56` (a commit cannot record its own hash).

## Files changed

- `packages/runner/src/scheduler.ts`, `packages/runner/test/scheduler.test.ts`,
  `packages/server/test/observability.synthetic.test.ts`,
  `docs/{observability,scheduler}.md`.
- `packages/cli/test/{read-cmd.synthetic.test,read-schema}.ts`,
  `packages/harness/src/service-fixtures.synthetic.ts`,
  `docs/cli-schemas/` (ten contract schemas, shared definitions and README),
  `scripts/commands-doc.mjs`, `docs/commands.json`, generated `docs/commands.md`.
- `scripts/{supply-chain.test,security-scan.synthetic.test,selftest,verify-index}.mjs`,
  `.github/workflows/ci.yml`, `docs/{verification-local,verification}.md`,
  `docs/verification.json`.
- This handoff, generated `docs/handoff/INDEX.md`,
  `docs/frontier-todos.md` (line references only) and regenerated counts:
  `README.md`, `docs/{architecture,claims,package-index,state-of-the-project}.md`,
  `docs/research/bark-map.md`.

## STOP notes and open frontiers

None. Existing boundaries stay fail closed; no new F16 deferral required.
[F14 compliance](../frontier/compliance.md) and Q05/Q08/Q09 leave real-data
admission, identity correlation, retention/access and provider qualification
unresolved; existing seed read [boundary](../../packages/harness/src/seed-read.ts)
and [TODO tests](../../packages/cli/test/read-cmd.synthetic.test.ts) retained.
[F4 reconciliation](../frontier/reconciliation.md) and [F5 ledger](../frontier/claims-ledger.md)
remain nonauthoritative; [ledger stubs](../../packages/ledger/src/stubs.ts)
and [frontier TODO registry](../frontier-todos.md) unchanged in substance.
F17 KEEP and independent F13 review remain open. Code written and tests
passing are distinct from independent review and production readiness.

## Verification

Baseline from prompt 55's completed verification at starting HEAD.

| Suite | Before registered / pass / TODO / fail | After registered / pass / TODO / fail |
| --- | --- | --- |
| Workspace runtime | 3,003 / 2,934 / 69 / 0 | 3,010 / 2,941 / 69 / 0 |
| System (included in workspace) | 55 / 55 / 0 / 0 | 55 / 55 / 0 / 0 |
| Supply-chain script selftests | 49 / 49 / 0 / 0 | 53 / 53 / 0 / 0 |
| Offline E2E | 19/19 | 19/19 |
| Aggregate gates | 47/47 | 47/47 |

Exact runner command (fetch omitted per runner override):

```sh
npm ci && npm run build && npm run typecheck && npm test && npm run test:system && node scripts/e2e.mjs && npm run check
```

**Final full verification: exit 0.** Node v22.23.5 / npm 10.9.9.
The observed totals match the table; no cancelled or skipped tests.
All previous registrations and TODOs remain. Seven new workspace
registrations passed (four observability, three CLI), four new
supply-chain script tests passed, and the checker selftest gate passed
with the four additional CI/schema negative controls. The source-count
generator records 2,986 declarations (previously 2,979), distinct from
the runtime registration count. All 19 offline E2E steps and all 47
aggregate gates passed, including protected regions (89 hashes and 12
whole-path protections), frontier boundary and registry (163 unchanged
markers), audit regression map, licence/secret policy, command schemas,
OpenAPI compatibility and verification/handoff indices. No gate was
weakened. No hosted CI or independent security review is claimed.
