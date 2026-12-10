# Wave 4 — 132: Tree hygiene preflight

Date: 2026-12-06 (Stockholm). Entry `3766d76`, branch
`frontier/round4-sol-2026-12`, clean porcelain status. Changes introduced by
`self` (pending runner commit). The runner owns the single commit and push.

Disposition: pass-with-limitations — read-only classification, lane-A temporary fixture cleanup, isolated offline cleanliness regressions and runner runbook are implemented; historic attribution, out-of-lane producers and external runner deployment need T3.

## Steps and regression evidence

| Step | Files and evidence |
| --- | --- |
| 1. Inventory | `docs/tree-hygiene.md` enumerates tracked script/test writers, indirect stores, intentional generated documents, paths, ignore and cleanup behavior, and out-of-lane fixes. Lexical scan (279 initial candidates) followed by review of paths, cleanup and S107/S108 handoffs. Documentation/static investigation has no failing-first runtime assertion; the exact S109 list is unavailable. S107 already uses temporary journals with finally and the opt-in report is ignored `dist/`; S108 harness already cleans temporary journals. Existing in-place `scripts/selftest.mjs` mutations and `scripts/claims.mjs --check` tracked write are stronger candidates, not proven causes. |
| 2. Lane A cleanup | `packages/labels/test/store.test.ts`: register `t.after` immediately for each new temp directory, including five previously leaking tests. Failing-first `offline tool tree hygiene` / `labels store and recovery` found five residual `bark-labels-*` dirs (5 pass / 1 fail overall). Other lane-A working tests already use external temp and cleanup. Caller-owned durable label/lifecycle/projection stores still persist exactly where requested. No existing assertion changed. Pre-existing root scripts, including listed manual reports/captures/round-3 tests and `.gitignore`, are outside the current grant; retain source unchanged and route the fixes to T3 below. |
| 3. Read-only preflight | `scripts/runner-preflight.mjs` and `packages/indexer/test/runner-preflight.synthetic.test.ts`: grouped `synthetic runner preflight` tests: `classifies every file, including staged and untracked entries, without broad directory guesses`; `preserves NUL-delimited path spelling and finds unknown rename or copy sources`; `does not treat non-UTF-8 paths as exact known output names`; `rejects malformed or truncated porcelain rather than reporting false clean`; `agrees with the real read-only Git status and CLI exit code in the current checkout`. Failing-first compiled suite failed with ERR_MODULE_NOT_FOUND before script existed; final 5/5 pass. All dirty statuses exit 1 even for known outputs; inspection/usage failure exit 2; only clean exits 0. No optional lock/index refresh, no deletion. Exact/path-layout matching and names are hints, not proof of provenance. |
| 4. Offline clean checkout | `packages/eval/test/tree-hygiene.synthetic.test.ts`: `offline tool tree hygiene` cases `preflight reports clean and dirty copies without changing either`; `labels store and recovery`; `lifecycle store, policy and generated-doc check`; `projection store, replay, and recorder`; `stream backfill`; `eval capture, decay, samplers and frozen reports`. Runs 17 existing writer/check harness files as child tests in a disposable materialized Git HEAD with copied ignored compiled outputs, internal workspace links and separate external scratch per mode. Checks clean porcelain before/after and no temp residuals. Reads source index and HEAD, does not clone/write Git because of runner override. Failing-first 5/6 pass, labels residue failed, then 6/6 pass in 7.37s focused run. The index must match HEAD; it does at runner admission and after the commit. No active provider flags inherited. |
| 5. Procedure | `docs/runbooks/runner-preflight.md`: JSON schema/exit status, T3 records all dirt, named stash for unknown changes subject to secret boundary, no discard or automatic application; preserve known output and generated changes, review then re-run preflight; dispatch only on exit 0. No failing-first prose test possible: the operational predicate is covered by the clean/dirty copy test and CLI malformed/status error tests. T3 owns runner installation and actual stash; this session made no Git writes. |

## T3 follow-up and scope limitations

blocked: S109 exact attribution — the dirty-file list is not in the branch (no completed S109 handoff). Obtain the runner's pre-S109 porcelain output and associated command/exit/interruption log; correlate with inventory and rerun the responsible producer in disposable checkout. Do not guess attribution from a filename.

blocked: outside lane A — `scripts/selftest.mjs` deliberately mutates tracked source, config and docs, restoring in finally only; `scripts/claims.mjs --check` unconditionally rewrites a tracked register. T3/round-3 gate owner must run all destructive mutation selftests on an isolated copy (including interrupted process regression), make claims check compare-only/fail stale, and prove pre/post tree status clean. Do not change the gate manifest or broaden ignore rules.

blocked: outside lane A — retained tracked output defaults/overrides in `scripts/audit-sample.mjs`, `label-capture.mjs`, `label-decay.mjs`, sampling tools, `capture-tx.mjs`, `discover-tx.mjs`, `record-rpc.mjs`, `eval-holdout.mjs`, `verify-chain.mjs`, `serve.mjs`, CLI basis/lag/demo/label/state and lane-B capture/localnet fixture writers. T3 and owning lanes should use explicit external staging or ignored output for scratch, preserve deliberate reviewed data, keep default checks pure, and validate each ordinary offline mode in an isolated checkout. `verify-chain.mjs` also has open AUD-114; evidence capture must remain fail-closed. Do not change persistent user-path semantics. The per-producer paths and proposed fixes are in the inventory.

blocked: outside lane A — external temporary cleanup leaks in `scripts/benchmark-dryrun.mjs`, `scripts/cli-check.mjs`, `scripts/e2e.mjs` (first three dirs; S147 owns that file), integration scenario helpers and outside-A tests listed in the inventory. Obtain owning-lane cleanup changes with external empty-temp/clean-tree regressions; explicit snapshot/backup/report destinations are intentionally retained. S107 bench and S108 soak default cleanup already works; T3 must constrain explicit report/profile overrides to an external/ignored location.

blocked: outside lane A — optional `.bark-out/` ignore addition in `.gitignore` not authorized by the runner's exact path grant. No new output uses it; use external `os.tmpdir()` or current `dist/` ignore instead. T3 may approve and document a narrow ignore for scratch after review.

blocked: external runner deployment — T3 must actually run absolute-path preflight before each lane dispatch and verify clean status after checks and commit; T3 holds sole Git-write authorization for named stashes. A read-only script cannot enforce runner call order or resolve dirty work automatically. Remove this limitation with runner logs showing dirty input prevented dispatch, preservation/remediation and clean admission. No agent should bypass the existing STOP rule.

## Scope, registers and gates to register after rebase

- New files: `scripts/runner-preflight.mjs`, two grouped lane-A test files,
  `docs/tree-hygiene.md`, `docs/runbooks/runner-preflight.md`, this handoff.
  Modified existing file: `packages/labels/test/store.test.ts` (teardown only).
  No new runtime dependency, persistent store behavior, protected region or
  non-test profile enabled. Synthetic dirty probe and all test data are
  non-qualification evidence. No chain/network calls, signing or sending.
- Privacy data-map candidate generator reviewed the preflight static maps as
  `nonstore`: file paths are transient status metadata only; the script does
  not persist data. Review surface and environment notes updated; regenerate
  affected handoff/registers with their scripts. No authored gate or audit ID
  closed or promoted; all previously unresolved findings/decisions open,
  independent gates remain pending external reviewer.
- The two grouped `describe` suites are already part of `npm test` through
  indexer/eval globs; the source declaration counts count standalone `test`
  declarations, not runtime grouped cases. No existing test removed, skipped,
  changed in expectation or weakened. No gate added to `scripts/check-all.mjs`.
  After rebase: T3 registers `node scripts/runner-preflight.mjs --json` in
  **runner dispatch** (not a clean-tree gate in the uncommitted test phase);
  retain offline regression tests in `npm test`, and re-run register generators.

## Verification

Baseline runtime counts from S117 on the exact entry commit (recorded green
there), plus targeted failing-first runs above.

| Suite | Before registered / pass / TODO / fail | After registered / pass / TODO / fail |
| --- | --- | --- |
| Workspace runtime | 4220 / 4081 / 139 / 0 | 4231 / 4092 / 139 / 0 |
| System (included in workspace) | 82 / 82 / 0 / 0 | 82 / 82 / 0 / 0 |
| New preflight cases | 0 / 0 / 0 / 0 | 5 / 5 / 0 / 0 |
| New isolated hygiene cases | 0 / 0 / 0 / 0 | 6 / 6 / 0 / 0 |
| Offline E2E | 19/19 | 19/19 |
| Aggregate gates | 73/73 | 73/73 |

Exact runner verification (fetch omitted per override):

```sh
npm ci && npm run build && npm run typecheck && npm test && npm run test:system && node scripts/e2e.mjs && npm run check
```

First full attempt passed build/typecheck, workspace (4,231 / 4,092 /
139 / 0), system (82/82), and E2E (19/19), then failed the existing
`test-reporter-pinned` gate on the new child test invocation. Pinned
`--test-reporter=tap`; the reporter gate and both focused suites (11/11)
then passed. Secret scan, forbidden-source, protection and commit scope
passed individually.

**Final exact full verification: exit 0.** Node v22.23.5, npm 10.9.9.
Locked install, build, typecheck, workspace 4,231 registrations (4,092
passed, 139 TODO, zero failed/skipped/cancelled), system 82/82, offline
E2E 19/19, and all 73 aggregate gates passed. The aggregate also reran
unit/system suites and mutation selftests. Post-verification porcelain
contained only the intended S132 paths (preflight exit 1 until the runner
commits); no additional tool-generated or unknown dirt. No opt-in live
commands required. Runner owns the subsequent commit and independent
recheck; no qualification or independent gate approval is implied.
