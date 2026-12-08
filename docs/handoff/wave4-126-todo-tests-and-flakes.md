# Wave 4 — 126: Test TODO register and flaky-test detector

Date: 2026-12-07 (Stockholm). Starting HEAD `9d00f77` (S125), clean
at entry. Runner owns the commit and push.

Disposition: pass-with-limitations — TODO inventory and repeat detector implemented; the known recon timing flake is fixed; protected reward-unit migration and remaining qualification/decision work stay open.

## Steps and test evidence

1. **Inventory.** `scripts/test-todos.mjs --write|--check` generates
   [test-todos.md](../test-todos.md). The historical 135 in the prompt is
   not the current checkout: the actual baseline unit run reports 147
   TODOs. Source inventory: 152 declarations (147 unit; five separate
   script-gate tests)
   (`capture-tx`, `discover-tx`, `program-drift`). Ten harness TODO
   options resolve their reasons from the labelled scenario files.
   The source scan uses the existing TypeScript parser rather than
   matching commented declarations or inert fixture source text.
   It checks references against the frontier item catalog, owner
   decision register and audit registers. Five legacy untagged titles
   have exact path/title assignments to existing reference IDs and
   documented rationale; newly unreferenced titles are rejected.
   No production or test code needed changing for these assignments.
   Each entry has a source link, name, reason, registered reference
   and primary engineering owner: 140 Astra / 7 Sol unit declarations,
   five further Astra gate declarations. Charlie owns policy decisions,
   not engineering assertions. The source audit is not dynamic
   execution or qualification of the TODO bodies.

   `scripts/frontier-todos.mjs` exports its existing item catalog
   without executing the CLI when imported; its preexisting registry
   still checks all 322 markers. The new registry gate and deterministic
   selftests are part of `npm run check` (not an extra unit suite).
   The missing/stale registry negative controls exit nonzero before
   generation, then write/check succeeds. Source-level controls reject
   unknown IDs, missing reasons and stale assignments.

   Tests in `scripts/test-todos.synthetic.test.mjs`:
   - TODO inventory finds literal method, option, alias, context and boolean declarations
   - inventory ignores source strings, comments and non-test fixture TODO properties
   - TODO options require resolvable names and reasons
   - harness-style dynamic TODO records the exact fixture witness
   - reference validation rejects absent, invalid and duplicate declarations, not just malformed markers
   - registered owner and status are explicit, while stale legacy assignments are errors
   - unit membership follows compiled workspace globs, never assumes script gate tests run in npm test
   - render is stable, count-labelled, and markdown-escapes test text
   - CLI rejects missing and stale inventory, then restores deterministic exact output

2. **Conversion review.** Reviewed the TODO reasons against audit
   statuses, existing test-only frontier implementations, owner
   decisions and protected paths. No non-money blocker had disappeared
   sufficiently to justify replacing its TODO with an ordinary test.
   The only cited fixed original audit is AUD-112: its old unit naming
   and denominator defect is fixed, but the TODO in
   `packages/frontier/test/frontier.test.ts` still requires a separate
   reviewed explicit reward-unit representation/migration (F16).
   R3-G11-008 remains open. Other cited original findings
   AUD-016/021/033/053/054/064/068/071/113 remain partial or frontier
   in the audit register. Q08 repository TODOs concern absent storage
   or durable contracts, not the already passing memory-only checks.
   Synthetic implementations and refusal tests do not replace native
   qualification or owner decisions. F14-18 public competition rules
   remain unassigned for owner/counsel review. All remaining exact
   names and blockers are listed individually in the generated register.
   This is an inventory/eligibility assessment rather than a behavioral
   change: a failing-first conversion is inapplicable without inventing
   authority or evidence. No TODO was deleted, skipped or weakened.

blocked: AUD-112 residual F16 reward-unit migration and R3-G11-008 — require authorized protected rewards work and independent review of the explicit units, preserved arithmetic and legacy descriptions before the corresponding TODO can be replaced.

3. **Repeat detector.** `scripts/flaky.mjs` expands the literal root
   unit command; ambiguous arguments, missing compiled tests and
   duplicate files are refused. It uses `node:test` structured events
   in a fresh process per repetition: the CLI's sorting of file
   arguments would otherwise defeat caller-supplied shuffling.
   Seeded Fisher-Yates order is replayable; actual scheduling events
   are checked against the requested order. Default three runs, with
   bounded explicit `--runs` and `--seed`. Outcomes use entry file,
   declaration file/line/column, full ancestor path and duplicate
   ordinal; the global count is reconciled. Changes in pass, fail,
   cancel, skip, TODO-pass/TODO-fail and missing outcomes are visible.
   Stable TODOs retain their semantics. A file-level crash, incomplete
   stream, ordinary failure or changed outcome produces nonzero exit.
   Reports carry recon or frontier/Astra attribution; no assertion
   payloads or stdout from child tests are persisted. The slow repeat
   command requires `BARK_FLAKY=1`; other live/localnet/long-run options
   must be unset. The final guard rejects even empty opt-in variables
   by name, without inspecting dynamically named environment values.
   See [verification-local.md](../verification-local.md).
   The runner has a devnet RPC variable; it was unset for the offline
   detector. No RPC calls or signing/sending were required.

   Tests in `scripts/flaky.synthetic.test.mjs`:
   - flaky opt-in is explicit and argument failures do not run tests
   - flaky selection expands exactly npm test arguments and refuses ambiguous commands
   - flaky shuffle is reproducible, preserves file membership and changes scheduling order
   - flaky comparison preserves duplicate names, ancestry, todo directives and missing results
   - flaky worker fails closed when tests disappear or the structured stream is incomplete
   - flaky repeat detector reports a synthetic pass-to-fail test by name and source file
   - flaky stable TODO is not an ordinary failure; isolated import failure is never a pass

   Failing-first behavior is exhibited by an isolated synthetic test
   which passes the first run and fails the second; its stable control
   is not reported. An import crash, inconsistent schedule/count and
   incomplete events fail closed. These test fixtures are synthetic,
   not qualification evidence. The combined 16 deterministic script
   tests pass on Node 22; the respective suites also pass on Node 24.

4. **Recon flake.** The existing `packages/projection/test/rpc-source.synthetic.test.ts`
   case “RPC retry backoff is bounded and the rate limit applies to every
   request, including retries” had failed its wall-clock assertion in
   [wave3-80](wave3-80-public-devnet-corpus.md) and again in A27/A38.
   Original focused reruns happened to pass 12/12 here: the previous
   failing-first evidence is the recorded intermittent failure, not a
   claimed new wall-clock reproduction. The old assertion allowed each
   observed elapsed interval `>= delay - 1`. The replacement couples
   mock timers/Date and monotonic `performance.now`; at each of the
   8/12/12/4 ms intervals it checks no earlier dispatch at deadline−1,
   dispatch exactly at deadline, and exact interval equality. It still
   checks the original request order, head slot, empty gaps, four
   attempts and two explicit gaps for permanent unavailability. Both
   refresh promises must settle at the final virtual deadline. No
   production timing or behavior changed. The focused projection suite
   registered 132 cases (131 pass, 1 TODO); repeated timing case 12/12;
   the final 14-case file passed on Node 22.23.5 and Node 24.22.1.
   Existing server test listeners use loopback OS-assigned ports;
   no additional concrete ordering/port flake was documented.

5. **Counts.** The before/after runtime counts and repeat sample are
   recorded below. Counts are measured, not inferred from source lines.
   This verification-only step has no behavioral regression to fail first.

## Files and registers

- New generator, repeat detector and their two script selftest files;
  small import-safe catalog export from `scripts/frontier-todos.mjs`.
- `docs/test-todos.md`, generated; `docs/verification-local.md`, usage;
  `scripts/check-all.mjs`, `docs/verification.json` and generated
  verification index. Both tooling sources are nonstores in the privacy
  inventory (only local test metadata, no personal data). Updated
  `docs/env.md` and regenerated the review-surface inventory.
- The single projection test file; no source implementation, runtime
  dependency, app, program, protected region or monetary calculation
  changed. Handoff and frontier status registers regenerated.
- No audit, frontier or gate ID was closed or reopened. Existing Q/N
  decisions stay as recorded by the runner; no candidate selected.

## Verification

| Suite | Before registered / pass / TODO / fail | After registered / pass / TODO / fail |
| --- | --- | --- |
| Workspace runtime | 4407 / 4260 / 147 / 0 | 4407 / 4260 / 147 / 0 |
| System (included in workspace) | 90 / 90 / 0 / 0 | 90 / 90 / 0 / 0 |
| New script selftests (separate) | 0 / 0 / 0 / 0 | 16 / 16 / 0 / 0 |
| Source TODO declarations (unit + other) | 147 + 5 | 147 + 5 |
| Offline E2E | 19/19 | 19/19 |
| Aggregate gates | 78/78 | 80/80 |

Baseline workspace run exited 0 with zero skips or cancellations.
The opt-in detector ran offline with `env -u BARK_DEVNET_RPC BARK_FLAKY=1
node scripts/flaky.mjs --seed 126` (default three repetitions).

| Run | Order digest | Scheduled files | Registered / pass / TODO / fail |
| --- | --- | --- | --- |
| 1 | `d688123479fb` | 662/662 | 4407 / 4260 / 147 / 0 |
| 2 | `352c939415b0` | 662/662 | 4407 / 4260 / 147 / 0 |
| 3 | `1d506a2a9f3d` | 662/662 | 4407 / 4260 / 147 / 0 |

Detector exit 0; zero differing test identities and zero skips or
cancellations. No new recon or frontier flake was observed. This sample
does not prove that other schedules are free of intermittent outcomes.
The subsequent stricter presence-only environment guard leaves the
tested scheduling/comparison code unchanged; its seven synthetic
selftests pass on both Node versions.

Exact runner command (fetch omitted per runner override):

```sh
npm ci && npm run build && npm run typecheck && npm test && npm run test:system && node scripts/e2e.mjs && npm run check
```

**Final full verification: exit 0.** Node 22.23.5 / npm 10.9.9.
The locked install, build, typecheck, unit and system suites, all 19
offline E2E steps and all 80 aggregate gates passed. The direct suites
reported the counts above, with zero skips or cancellations. Both new
gates passed; existing protected-region, commit-scope, frontier,
secret-scan and OpenAPI checks remain green. The runner owns independent
post-commit verification.
