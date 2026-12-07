# S129 — split CI and gate reports

Date: 2026-12-07 (Stockholm). Parent `03c13f53`, clean on entry.
Runner owns commit, postcommit check and push.

Disposition: pass — parallel CI jobs, report artifacts, dispatch-only lanes, required-review policy and offline workflow checks implemented; live hosting and qualification are not attested.

## Steps and tests

1. **Parallel CI.** `.github/workflows/ci.yml` replaces the serial verify
   job with four independent jobs: build/typecheck, unit, system/e2e and
   the aggregate. All four keep the Node 22/24 matrix and fail-fast off.
   Every leg explicitly obtains full main history, checks out the event SHA
   without retaining checkout credentials, verifies the base ref, uses the
   npm download cache, runs the lockfile gate before install, installs and
   builds. No gate is removed, including deliberate aggregate suite repeats.
   The event base SHA is still supplied to the scope gate.
   In `scripts/ci-workflow-schema.synthetic.test.mjs`:
   - "automatic CI has four independent jobs and both Node versions"
   - "workflow comments cannot stand in for executable commands"
   - "workflow rejects dependencies, bypasses and missing runtime coverage"
   - "workflow rejects history, cache and lockfile-preflight drift"

2. **Artifacts.** The gate job has five separate, per-Node, narrowly
   scoped uploads with seven-day retention: STATUS, OPEN, advisory synthetic
   performance, SBOM and gate summary. Uploads are attempted on failure;
   absent files are missing evidence. The drift report is a separate
   dispatch-only devnet artifact (step 3), never an automatic RPC probe.
   `scripts/check-all.mjs` writes the ignored report
   `dist/gate-summary.json` as atomic snapshots with the complete manifest,
   elapsed times, explicit pass/fail/not-run, full/partial/invalid mode and
   a qualification-not-evaluated marker. It removes any prior report before
   execution; no subprocess output, configuration or payload enters it.
   Invalid CLI arguments now refuse rather than silently starting gates.
   Tests:
   - "five exact per-Node gate artifacts"
   - "workflow rejects broad artifacts, changed retention and removed reports"
   - `scripts/ci-gate-summary.synthetic.test.mjs`:
     "gate summary records the full successful manifest and omits subprocess output";
     "gate summary replaces old success before executing and marks later gates not run";
     "gate summary distinguishes partial success from a full pass";
     "gate summary invalidates prior success even for malformed or unknown arguments".

3. **Opt-in only.** `.github/workflows/ci-optional.yml` has one explicit
   dispatch choice for localnet, capture or drift. No deploy, secret input,
   persisted credential, mainnet use or funds. Only dispatch can enable
   the public devnet probes. The capture helper validates public address
   and signature values, passes them as arguments (not shell source), and
   delegates storage and response checks to the existing recorder, with a
   fixed devnet directory and no provider fallback. The drift job explicitly
   disables both mainnet permissions. `scripts/ci-optional.mjs localnet`
   uses the existing test-profile harness solely for a synthetic loopback
   health check, with cleanup; no signing or airdrop. Toolchain is not
   downloaded in CI. The keyless local probe passed on cached Agave 2.3.13
   with the runner's validator path; no hosted dispatch or live devnet
   probe was requested or executed. Script controls:
   - "workflow rejects unexpected permissions and extra network commands"
   - "manual workflow selects exactly one explicitly dispatched lane"
   - "manual workflow rejects automatic triggers, input interpolation and unsafe opt-ins"
   - `scripts/ci-optional.synthetic.test.mjs`: "optional capture requires explicit opt-in and pinned public input";
     "optional capture writes only to the derived devnet location";
     "optional localnet only probes synthetic loopback health and stops";
     "optional localnet refuses unlabelled evidence and still stops".

4. **Required reviews.** [CI guide](../ci.md) lists the eight current
   required review contexts and historical draft PR contexts from retained
   workflow definitions, distinguishing unknown live PR settings. It
   documents paths, retention, missing evidence, dispatch requirements,
   default-branch availability and exact offline verification.
   The guide is descriptive, so there is no meaningful failing-first
   runtime test of the prose; steps 1–3's schema tests pin the required
   check and artifact contracts. No PR, branch protection or main change.
   Updated the previously serial statements in
   [local verification](../verification-local.md) and
   [performance](../performance.md).

5. **Offline schema.** `scripts/ci-workflow-schema.mjs` parses a strict
   YAML subset and validates actual nested workflow fields, ordered steps,
   triggers, Node coverage, actions, permissions, environments and exact
   artifact paths for both files. Unsupported syntax, duplicates and
   extra fields reject. No dependency or hosted runner is required.
   `scripts/verify-index.mjs --check` now invokes the schema and expands
   the aggregate from its manifest, listing shared prerequisites once
   while retaining intentional direct/aggregate overlap. Added parser tests
   "YAML schema refuses duplicate keys, indentation drift and alias forms"
   and "YAML schema resolves literal scalars, nested maps and list items".
   The 11 schema tests failed first on the old CI (5 pass, 6 fail),
   then all passed. The four summary tests failed first without the runner
   API, then all passed. Optional helper suite failed first on missing module
   (one file-level failure), then all four passed. All three suites run
   in the existing documentation selftests gate. Existing CI mutation
   controls remain intact: two diagnostic descriptions now refer to the
   exact allowed reports, rather than only one benchmark, and each
   required job per Node version, rather than one serial job. No rejection
   assertion changed.

Refreshed `.env.example` and `docs/env.md` for the public capture inputs,
`scripts/review-surface.mjs` to inventory declarations in both workflows,
and its additional test "surface inventory distinguishes optional workflow
declarations". Updated verification metadata and generated verification,
gate guide, review surface, handoff and status registers. Reviewed privacy
map footprints: aggregate summary, verification generator, inventory
generator and schema tool are nonstore review tooling; the capture helper
delegates to the existing CLI capture cache rather than a new subject store.
No dependencies, packages, programs, UI or protected regions changed.
No prior findings or frontier IDs closed; all owner decisions, reviews,
and evidence qualifications retain their prior status.

## Verification

Prior baseline: S128 measured check at the parent. New controls are in
the separate documentation suite, not the workspace runtime count.

| Suite | Before registered / pass / TODO / fail | After registered / pass / TODO / fail |
| --- | --- | --- |
| Workspace runtime | 4413 / 4266 / 147 / 0 | 4413 / 4266 / 147 / 0 |
| System (included in workspace) | 90 / 90 / 0 / 0 | 90 / 90 / 0 / 0 |
| Added CI and inventory controls | 0 / 0 / 0 / 0 | 20 / 20 / 0 / 0 |
| Offline E2E | 19/19 | 19/19 |
| Aggregate checks | 80/80 | 80/80 |

Check command (base ref fetched by runner):

```sh
npm ci && npm run build && npm run typecheck && npm test && npm run test:system && node scripts/e2e.mjs && npm run check
```

**Full verification: exit 0.** Node 22.23.5 / npm 10.9.9. Locked install,
build, typecheck, workspace and system tests passed; E2E passed 19/19.
All 80 aggregate gates passed, including existing negative controls,
the three new CI suites, privacy, scope, protected regions and secret
scan. Focused run of the new CI suites plus the surface suite: 23/23,
including its three prior controls. The separate keyless localnet health
probe exited zero; a disabled drift run returned 19 devnet-only rows,
all unavailable and none matching pins. No devnet RPC observation was made.
Both YAML files also parsed with an independently available local YAML
parser; that tool is not a repository dependency.

**Artifact checks:** The full gate summary contains all 80 rows marked
pass, full mode, passed status and qualification not evaluated. The SBOM
contains 84 component entries plus the root; STATUS and OPEN are present.
The additional `BARK_PERF_RUN=1 node scripts/perf-budgets.mjs --check`
exited zero and wrote the measured synthetic artifact with status breach:
53 observations exceeded calibrated limits (advisory, machine matches
calibration). No threshold changed and no production performance claim is
made. The artifact is evidence of measured comparisons, not a passed SLO.

Local Node 22 and cached validator exercise the local checks only.
Hosted Node 24, scheduling, cache hits, artifact delivery, and actual
required-status rules are not asserted; inspecting hosted runs and rules
on the tested revision would supply that evidence. Optional jobs remain
manual and any missing toolchain or observation stays unavailable.
