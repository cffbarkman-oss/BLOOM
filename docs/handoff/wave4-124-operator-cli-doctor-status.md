# Wave 4 — 124: Operator CLI doctor and status

Date: 2026-12-07 (Stockholm). Starting HEAD `a79aaea` (S123);
clean at entry. The runner owns the single commit and push.

Disposition: pass — offline local environment diagnostics and recorded repository status summaries implemented and tested; no gate approval or production readiness implied.

## Steps and regression evidence

1. **Doctor.** `packages/cli/src/operator-doctor.ts`: each independent
   check returns an ID, ok/warn/fail state, fixed or bounded detail, and
   fix hint. Compare the installed stable Node against the numeric engine
   range in the root manifest; unsupported/missing range fails. Resolve
   local origin/main to a commit with Git network protocols and lazy fetch
   disabled, no remote freshness assertion. Check bounded root/workspace
   manifest identity, dependencies, registry pin and integrity metadata,
   links and lock consistency; not package-content verification. Inspect
   `data`, `.bark-data`, project-index and optionally configured
   BARK_DATA_DIR directory metadata/access (missing creatable directory
   warns, unavailable/unwritable fails); never create or open data
   contents. Check optional validator executability via BARK_VALIDATOR_BIN
   or PATH, never start it. Unknown or absent required evidence fails.
   Tests in `packages/cli/test/operator-doctor.synthetic.test.ts`:
   - doctor checks Node against repository engines including both boundaries
   - doctor uses only the local origin/main ref including packed refs and never treats an absent ref as ok
   - doctor detects root, workspace and dependency lockfile inconsistency without contacting npm
   - doctor reports absent, read-only, and aliased data directories without creating or opening contents
   - doctor checks optional validator executability without running it; secret-like path and contents stay absent
   - doctor refuses aliased manifests rather than reading unknown file contents

   Failing-first: the new test project failed to compile (TS2307, absent
   doctor module); all six regressions pass after implementation.

2. **Status.** `packages/cli/src/operator-status.ts`: counts from
   `docs/frontier/gates.json`, `docs/frontier/STATUS.md`,
   `docs/audit/OPEN.md`, `docs/audit/R3-FINDINGS.json`; skips counted
   independently from latest dispositions and corroborated across both
   registers and skip filenames. Latest handoff per prompt from the
   generated INDEX, with bounded IDs, dates, commit references, pending
   marker and recorded workspace totals. Model-review closures are
   distinguished from unresolved findings; no release closure inferred.
   Absent, malformed, aliased or inconsistent inputs yield null for that
   section and a static unavailable path. No arbitrary register prose
   forwarded. Counts summarize records, not Git-history verification or
   independent approval; a fresh generator run is required for current
   evidence. Tests in `packages/cli/test/operator-status.synthetic.test.ts`:
   - operator status separates recorded gates, latest attempt results, unresolved findings, historical skips and last handoffs
   - operator status missing records are unknown, not fabricated empty inventories
   - operator status refuses malformed or duplicate inventory rows and inconsistent counts
   - operator status never follows symlinked sources or source directories
   - operator status cross-checks skip records and omits arbitrary disposition and finding prose
   - operator status preserves explicit zero skip rows but not silent truncation
   - operator status --json reports complete synthetic tree through the bark entrypoint
   - operator status does not read hardlink aliases of allowed register paths
   - operator status does not count an index with missing handoff rows as complete
   - operator status propagates synthetic source markers without a caller flag
   - operator status rejects ambiguous duplicate JSON members even with escaped names

   Failing-first: the initial core test failed with ERR_MODULE_NOT_FOUND;
   11 regressions subsequently pass. Read-only current tree smoke reported
   11 open gates, 63 latest frontier prompt results (12 pass, 29
   pass-with-limitations, 19 stop, 3 skipped), 23 unresolved legacy audit
   findings, 50 unresolved of 60 R3 findings, three inferred historical
   skip records and 188 indexed handoffs before S124's handoff.

3. **Offline boundary and CLI.** `packages/cli/src/operator-cmd.ts` and
   isolated `entry.ts` dispatch, no legacy parser modification. Both
   commands run from the current repository root, accept --json and
   --synthetic (or sole help flag), reject extras/duplicates without echo,
   and emit nonzero exit for required failures or unavailable sections.
   Synthetic labels propagate from fixture markers or explicit flag;
   no environment secrets, application data, external providers, network
   or signing paths are read or invoked. The diagnostics are read-only,
   not an alternate execution profile. Tests in
   `packages/cli/test/operator-cmd.synthetic.test.ts`:
   - operator commands appear in global and command-specific help
   - operator commands reject extra unknown or duplicate flags without echoing inputs
   - operator reports on a missing synthetic repository retain unknowns and are read only

   All three failed against the original built CLI (0/3); added subprocess
   network and secret-file read tripwires with missing-tree and strict
   argument assertions.

4. **Synthetic tree tests.** The files in steps 1–3 construct temporary
   labelled trees, packed and loose synthetic Git refs without any Git
   writes, bounded manifests, synthetic registers and missing/malformed
   cases. Real tree execution is a read-only smoke check, not fixture
   qualification. No new runtime dependencies or production data.

5. **Command documentation.** `docs/commands.json`, generated
   `docs/commands.md`, `scripts/commands-doc.mjs`, `scripts/cli-check.mjs`,
   CLI README and `docs/cli-check.md`: usage, dispatch, strict flags, JSON
   keys, exit contracts, offline behavior and synthetic labels. Existing
   legacy guard stays scoped and intact; the operator parser has its own
   guard. New harness cases exercise JSON and nonzero exits on an empty
   synthetic tree. The pre-change documentation generator rejected the
   two new command definitions/flags (exit 1); the extended generator
   describes 38 commands (exit 0).

## Necessary verification maintenance

The preflight secret scan hit its existing 256 MiB Git child-output
limit: 6,372 distinct historical blob payloads total 268,854,299 bytes
before batch headers. Origin/main is present; the shared history reader
failed during the single cat-file batch, not due to a detected secret.
`scripts/security-scan-io.mjs` now processes ordered 32-object
batches within the same child-output bound; every unique object is
still checked and malformed, missing or oversized batches fail.
No scan rule, allowlist, coverage or existing assertion changed.
`scripts/security-scan.synthetic.test.mjs` new test “history blob reader
bounds individual Git batches without losing later objects” failed
against the former one-call reader and passes now, including a malformed
last batch. The 18 security-scan selftests pass. No Git writes.

## Files and register maintenance

New doctor/status/dispatch modules and three synthetic test files in CLI.
Updated command metadata, generated CLI reference and review surface,
CLI usage/test harness and docs. Necessary bounded history reader and
regression above; reviewed privacy inventory fingerprints for these
read-only diagnostics and test tools (nonstores). Regenerated package
index/counts, handoff and frontier status registers with their scripts.
No apps, frontier implementation, protected region or money path changed.
No existing test removed, skipped or weakened; no prior assertion changed.
No new audit or frontier IDs closed; all earlier owner decisions, gates
and qualification requirements remain unchanged. No item-specific
networked or slow opt-in run applies.

## Verification

Baseline from S123. Runner override omits Git fetch:

```sh
npm ci && npm run build && npm run typecheck && npm test && npm run test:system && node scripts/e2e.mjs && npm run check
```

| Suite | Before registered / pass / TODO / fail | After registered / pass / TODO / fail |
| --- | --- | --- |
| Workspace runtime | 4387 / 4240 / 147 / 0 | 4407 / 4260 / 147 / 0 |
| System (included in workspace) | 90 / 90 / 0 / 0 | 90 / 90 / 0 / 0 |
| Offline E2E | 19/19 | 19/19 |
| Aggregate gates | 75/75 | 75/75 |

**Final full verification: exit 0.** Node v22.23.5. All 20 new CLI
regressions and 18 security-scan selftests pass. The exact runner chain
completed the locked install, build, typecheck, workspace suite (4,407
registered, 4,260 passed, 147 existing TODOs, no failures, skips or
cancellations), 90/90 system tests, 19/19 offline E2E steps and all 75
aggregate gates. Secret-scan, commit-scope, protected-region, command
reference and CLI gates passed. Current-tree doctor reports every
required check ok, with a warning for the absent creatable default
project-index directory; the validator was detected but not launched.
The current status report includes this handoff as a pending runner
commit (189 indexed handoffs), with no unavailable sections.
No gate approval or deployment evidence inferred. Post-commit
verification belongs to the runner.
