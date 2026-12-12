# bark-recon gate inventory for the BLOOM import

Queue item `import-02-gate-inventory`, written 8 Dec 2026. Planning document only: no gate, script, CI file or ruleset was changed in either repository.

| Fact | Value |
| --- | --- |
| Source read | bark-recon `origin/frontier/round3b-2026-12` at `2cc46219354678694fbad83143844966465af205` (local clone on netcup, not fetched for this item) |
| Gates in `scripts/check-all.mjs` (`GATES` array) | **80** |
| CI commands before the gates | 8 (so `docs/verification.md` says 88 "documented command checks") |
| Parallel-work class: none | 48 gates |
| Parallel-work class: regenerate-only conflict | 24 gates, of which 8 collide on almost any code change |
| Parallel-work class: history-dependent | 8 gates |
| Recommendation: keep | 62 gates |
| Recommendation: change | 14 gates |
| Recommendation: drop (and freeze the document it maintains) | 4 gates |

How this was produced: every script named in `GATES` was read with `git show` / `git archive` against the commit above. **No gate was run.** Where a statement is a consequence I read from the code and did not observe, it says "as read". Same-model AI reading is not an audit, and nothing here clears anything for real funds.

The import plan itself is a separate item: [`IMPORT-PLAN.md`](IMPORT-PLAN.md) (`import-01-recon-import-plan`). This inventory only supplies the gate facts that plan needs.

## 1. What matters most

1. **Eight gates cause almost all cross-PR collisions.** They compare a committed, generated document byte for byte, and that document pins test counts or source line numbers: `index` (26), `counts` (30), `frontier TODO registry` (31), `test TODO registry` (32), `review attack surface` (62), `recon-fence-sites` (7), `compliance-sites` (9), and `unit tests` (57), because `npm test` runs `index --check` again as its `pretest` hook. Adding one test changes five committed files and fails gates 26, 30 and 57. Moving one line above a `TODO(frontier: …)` marker makes `docs/frontier-todos.md` stale.
2. **Eight gates depend on Git history.** Three only need the right base branch: `secret scan` (16), `OpenAPI contract` (64), `api-changelog` (68). Five are bound to bark-recon's own commit graph through hard-coded commit IDs, commit subjects or first-parent provenance: `commit scope` (11), `handoff index` (34), `frontier-status` (35), `protected-regions` (39), `audit-status` (40). Those five pass unchanged only if the import keeps bark-recon's commits reachable. A squash or a plain file copy breaks them.
3. **The money-path protection is already parallel-safe in how it pins code** (by symbol, test title or anchor text, never by line), **but not in how it records approvals**: every protected change appends a row to the end of one file and records a digest of the whole package. Two PRs in the same package cannot both be right, and two PRs in different packages still conflict on the file. That is why the queue runs the `rf-*` items one at a time (owner decision 7 Dec 23:15, Q3).
4. **The commit-scope gate no longer checks current work.** Its lane grammar (`wave4-NN`, `astra-ANN`, `r3-runner`) is not how work arrives now. Queue commits pass through a blanket exemption for subjects starting `fix(review-…): `, `review(…): ` or `ci: `. A BLOOM queue subject such as `docs(<id>): …` fits none of these and would fail.
5. **One gate contradicts recorded owner decisions.** `frontier gates` (5) fails unless all 26 owner questions (Q01–Q17, N1–N9) are `unanswered` and all eleven review gates are `open`. Charlie answered most of them on 5–7 Dec. The gate must change before the decision register can be updated.

## 2. CI jobs, in order

`.github/workflows/ci.yml` runs on every pull request and on pushes to `main`. Four jobs, each on Node 22 and Node 24 (eight required check runs), each on the self-hosted netcup runner with a 30-minute limit. Jobs are independent; nothing is shared between them.

Common steps of every job, in order:

1. `actions/checkout@v4` of `refs/heads/main`, full history (`fetch-depth: 0`), no stored credentials.
2. `actions/checkout@v4` of the event commit (`github.sha`), full history.
3. `test "$(git rev-parse --is-shallow-repository)" = false && git rev-parse --verify 'refs/remotes/origin/main^{commit}'`
4. `actions/setup-node@v4` with the npm cache.
5. `node scripts/lockfile-check.mjs`
6. `npm ci`
7. `npm run build`

| Job | Check names | Commands after the common steps |
| --- | --- | --- |
| `build` | `build (22)`, `build (24)` | `npm run typecheck` |
| `unit` | `unit (22)`, `unit (24)` | `npm test` (runs `node scripts/index.mjs --check` first, as the npm `pretest` hook) |
| `system` | `system (22)`, `system (24)` | `npm run test:system`, then `node scripts/e2e.mjs` |
| `gates` | `gates (22)`, `gates (24)` | `npm run check` (= `node scripts/check-all.mjs`, the 80 gates below) with `BARK_PERF_RUN=1` and `BARK_COMMIT_SCOPE_BASE` set to the PR base commit; then uploads five artefacts kept 7 days: `dist/perf-budgets-report.synthetic.json`, `dist/sbom.cdx.json`, `docs/frontier/STATUS.md`, `docs/audit/OPEN.md`, `dist/gate-summary.json` |

`check-all.mjs` runs the gates one after another and stops at the first failure. It writes `dist/gate-summary.json` (untracked) after every gate. `--from <gate>` restarts from a named gate.

`.github/workflows/ci-optional.yml` is manual only (`workflow_dispatch`), Node 22, 10-minute limit, one lane per run. None is a required check.

| Lane | Command | Network |
| --- | --- | --- |
| `localnet` | `node scripts/ci-optional.mjs localnet` with `BARK_LOCALNET=1`, `BARK_FRONTIER_PROFILE=test` | loopback only; no signing |
| `capture` | `node scripts/ci-optional.mjs capture` with a public devnet program and signature as inputs | public devnet RPC, read-only; uploads `dist/ci-capture/devnet/*.recorded.json` |
| `drift` | `node scripts/program-drift.mjs > dist/program-drift.json` | public devnet RPC, read-only; both mainnet-read flags forced to `0` |

## 3. The 80 gates: what each one is

Order is the order in `GATES`. In the Command column, `T(a, b)` stands for `node --test --test-reporter=tap scripts/a scripts/b`; every other command is written in full. In the last column, **W** means the gate's script writes that committed file in write mode and compares it byte for byte in check mode; **C** means the file is only read and checked.

| # | Gate | Command | What it protects | Inputs | Committed file |
| --- | --- | --- | --- | --- | --- |
| 1 | test-reporter-pinned | `node scripts/test-reporter-pinned.mjs --check` | Every `node --test` call names a reporter, so test output does not depend on the terminal. | All tracked and new JS/TS/shell files and root `package.json` | none |
| 2 | test-reporter-pinned selftests | `T(test-reporter-pinned.test.mjs)` | The reporter lint still catches bad cases. | Synthetic cases, root `package.json` | none |
| 3 | lockfile integrity | `node scripts/lockfile-check.mjs --check` | Dependencies come only from the npm registry, with integrity hashes, and match the manifests. | `package-lock.json`, all `package.json` | C: `package-lock.json` |
| 4 | frontier-boundary | `node scripts/check-frontier-boundary.mjs` | Recon packages never import frontier or app code; frontier code uses recon only through public entry points. | Package sources and manifests | none |
| 5 | frontier gates | `node scripts/frontier-gates.mjs` | Frontier code uses only registered assumptions and does not read key-like environment variables; the assumption and review-gate registers are consistent. | `docs/frontier/assumptions.json`, `decisions.json`, `gates.json`; frontier sources | W: `docs/frontier/ASSUMPTIONS.md`, `docs/frontier/GATES.md` |
| 6 | recon-decisions | `node scripts/recon-decisions.mjs --check` | The decision register shipped inside the build equals the canonical one. | `docs/frontier/decisions.json`; build output in `packages/frontier/dist` | C: `docs/frontier/decisions.json` |
| 7 | recon-fence-sites | `node scripts/recon-fence-sites.mjs --check` | Every call to the owner-decision fence (`requireOwnerDecision`) is listed for review. | Package, app and script sources | W: `docs/frontier/recon-fences.md` |
| 8 | recon-fence-sites selftests | `T(recon-fence-sites.synthetic.test.mjs)` | The fence inventory finds aliased and re-exported calls. | Synthetic sources | none |
| 9 | compliance-sites | `node scripts/compliance-sites.mjs --check` | Every API route tagged effectful or publication has an explicit compliance hook call. | `docs/openapi.json`, package sources | W: `docs/compliance-hook-sites.md` |
| 10 | compliance-sites selftests | `T(compliance-sites.synthetic.test.mjs)` | The hook-coverage check rejects missing or misplaced hooks. | Synthetic sources | none |
| 11 | commit scope | `node scripts/check-commit-scope.mjs` | Each commit touches only paths its lane may touch; a protected edit carries its approval row in the same commit. | Commits `base..HEAD` (subjects, `Prompt:`/`Result:` trailers, trees); `BARK_COMMIT_SCOPE_BASE`; optional file outside the checkout | C: `docs/audit/commit-scope.json`, `protected-regions.json`, `protected-changes.md` |
| 12 | frontier boundary selftests | `T(check-frontier-boundary.synthetic.test.mjs, check-commit-scope.synthetic.test.mjs, frontier-source-policy.test.mjs)` | Gates 4, 5 and 11 still reject bad cases. | Synthetic trees and Git histories in temp directories | none |
| 13 | runtime dependencies | `node scripts/dependency-check.mjs --check` | Recon packages have no third-party runtime dependency; every frontier/app dependency is in the reviewed register. | Lockfile, manifests | W: `docs/dev-dependencies.md`; register section of `docs/frontier/DEPENDENCIES.md` |
| 14 | licences and notices | `node scripts/licence-check.mjs --check` | Every installed package has an allow-listed licence; vendored interfaces carry a notice. | `node_modules`, lockfile, manifests | W: `docs/licences.md` |
| 15 | SBOM | `node scripts/sbom.mjs` | A software bill of materials can be built from the lockfile without inconsistencies. | Lockfile, manifests | none (writes untracked `dist/sbom.cdx.json`) |
| 16 | secret scan | `node scripts/secret-scan.mjs --check` | No secret-shaped text, binary blob or `.env` file in the tree or in any blob changed since the base. | All tracked and new files; blobs changed in `base..HEAD` | C: `config/secret-scan-allowlist.json` |
| 17 | forbidden sources | `node scripts/forbidden-source-check.mjs --check` | No marker of excluded third-party source (Meteora programs, `raydium-sdk-v2`, `hyperliquid-source`) outside documented references. | All tracked and new files | C: `config/forbidden-source-allowlist.json` |
| 18 | supply chain selftests | `T(supply-chain.test.mjs, sbom.test.mjs, security-scan.synthetic.test.mjs)` | Gates 3 and 13–17 still reject bad cases. | Synthetic inputs | none |
| 19 | recorded fixtures | `node scripts/check-recorded-fixtures.mjs` | Recorded RPC fixtures have a valid shape, correct digests, no secrets, and stay under 50 MB. | Fixture files | C: the fixture files themselves |
| 20 | recorded fixture selftests | `T(capture-tx.synthetic.test.mjs, discover-tx.synthetic.test.mjs, devnet-programs.synthetic.test.mjs, recorded-corpus.synthetic.test.mjs)` | Capture and corpus tools still validate their input. | Synthetic RPC replies | none |
| 21 | observability SLO selftests | `T(slo.synthetic.test.mjs)` | The SLO rule compiler is deterministic and covers every alert with a runbook. | Synthetic fixtures | none |
| 22 | program drift selftests | `T(program-drift.synthetic.test.mjs)` | The read-only program monitor fails closed on bad data. | Synthetic accounts | none |
| 23 | perf-budgets selftests | `T(perf-budgets.synthetic.test.mjs, bench-api.synthetic.test.mjs)` | The benchmark harness compares and reports correctly. | Synthetic workloads | none |
| 24 | perf-budgets | `node scripts/perf-budgets.mjs --check` | The calibrated performance budgets are valid. Timing is advisory; it fails only with `BARK_PERF_ENFORCE=1`. | `docs/perf-budgets.json` | C: `docs/perf-budgets.json` (writes untracked `dist/` report) |
| 25 | claims | `node scripts/claims.mjs --check` | Every item in the claim ledger cites, by name, a test that exists. | `docs/claims.json`, test sources | W: `docs/claims.md` (rewritten on every run, also in check mode) |
| 26 | index | `node scripts/index.mjs --check` | The package index and the README package table describe the packages that exist. | Manifests, source exports, `docs/claims.json`, `docs/frontier-todos.md`, test sources | W: `docs/package-index.md`, package table in `README.md`, and everything gate 30 writes |
| 27 | package READMEs | `node scripts/package-readmes.mjs` | Every package has a real README. | Package directories, `protected-regions.json` | C: package READMEs |
| 28 | i18n catalogues | `node scripts/i18n-check.mjs --check` | The English and Swedish catalogues contain exactly the message IDs the code uses. | `packages/i18n/locales/*.json`, sources | C: the catalogues |
| 29 | i18n catalogue selftests | `T(i18n-check.synthetic.test.mjs)` | The catalogue check rejects dynamic or hidden message IDs. | Synthetic sources | none |
| 30 | counts | `node scripts/counts.mjs --check` | Numbers written in prose equal what the repository contains. | Test sources, manifests, `docs/e2e-golden.json`, `docs/claims.json`, `docs/surfaces.json` | W: count sentences in `README.md`, `docs/architecture.md`, `docs/state-of-the-project.md`, `docs/research/bark-map.md` |
| 31 | frontier TODO registry | `node scripts/frontier-todos.mjs --check` | Every `TODO(frontier: Fn)` marker names a known frontier item and is listed. | All files under `packages/` and `scripts/` | W: `docs/frontier-todos.md` |
| 32 | test TODO registry | `node scripts/test-todos.mjs --check` | Every TODO test names a registered blocker and an owner. | Test sources | W: `docs/test-todos.md` |
| 33 | test hygiene selftests | `T(test-todos.synthetic.test.mjs, flaky.synthetic.test.mjs)` | Gate 32 and the flaky-test detector still work. | Synthetic inputs | none |
| 34 | handoff index | `node scripts/handoff-index.mjs --check` | The index of runner handoff notes matches the notes and the commits that delivered them. | `docs/handoff/*.md`, skip records, `git log HEAD` | W: `docs/handoff/INDEX.md` |
| 35 | frontier-status | `node scripts/frontier-status.mjs --check` | The frontier status register matches commit trailers, handoffs, skips and open questions. | `git log HEAD` (must not be shallow), handoffs, `docs/frontier/skips/`, registers | W: `docs/frontier/STATUS.md` |
| 36 | skip record selftests | `T(skip-record.synthetic.test.mjs)` | Runner skip records are redacted and well formed. | Synthetic inputs | none |
| 37 | frontier status selftests | `T(frontier-status.synthetic.test.mjs)` | Gate 35 parses history correctly. | Synthetic histories | none |
| 38 | workspace graph | `node scripts/arch-graph.mjs --check` | The dependency graph in the architecture document matches the manifests. | Package manifests | W: graph block in `docs/architecture.md` |
| 39 | protected-regions | `node scripts/check-protected.mjs` | Money-moving code is unchanged since its reviewed baseline unless a change row records the exact new digest. See section 6. | `docs/audit/protected-regions.json`, `protected-changes.md`, `findings.json`; file list from `git ls-files`; baseline commit and first-parent history | C: `docs/audit/protected-regions.json`, `docs/audit/protected-changes.md` |
| 40 | audit-status | `node scripts/audit-status.mjs --check` | The list of unresolved audit findings matches the status tables, and every "fixed" row points at a real commit. | `docs/audit/FIX-STATUS.md`, `WAVE2-STATUS.md`, audit parts; Git history | W: `docs/audit/findings.json`, `docs/audit/OPEN.md` |
| 41 | R3 audit status | `node scripts/r3-audit-status.mjs --check` | The summary of unresolved round-3 and F13 review findings matches the finding registers. | `docs/audit/R3-FINDINGS.json`, `F13-FINDINGS.json` | W: `docs/audit/R3-OPEN.md` |
| 42 | audit-regressions | `node scripts/audit-regressions.mjs` | Every audit finding marked fixed or partial has a named regression test that runs and passes. | `docs/audit/regressions.json`, `findings.json`, compiled tests (runs them) | C: `docs/audit/regressions.json` |
| 43 | audit regression selftests | `T(audit-regressions.synthetic.test.mjs)` | Gate 42 rejects missing or skipped tests. | Synthetic fixtures | none |
| 44 | project docs | `node scripts/project-docs.mjs --check` | The state document lists the open audit residuals; frontier documents contain no machine-specific paths. | Audit registers, frontier docs | W: audit block in `docs/state-of-the-project.md` |
| 45 | documentation selftests | `T(handoff-index.test.mjs, package-sections.test.mjs, arch-graph.test.mjs, project-docs.test.mjs, audit-status.test.mjs, check-protected.synthetic.test.mjs, review-surface.synthetic.test.mjs, package-readmes.synthetic.test.mjs, ci-workflow-schema.synthetic.test.mjs, ci-gate-summary.synthetic.test.mjs, ci-optional.synthetic.test.mjs)` | The document generators, the protected-region gate, the CI workflow schema and the gate summary still reject bad cases. | Synthetic inputs | none |
| 46 | SQL migrations | `node scripts/migrations-check.mjs` | Reference SQL files are numbered in sequence, keep exact base units, and append-only tables are never mutated. | SQL files, repository sources | C: the SQL files |
| 47 | sql-lint selftests | `T(sql-migrations-inventory.synthetic.test.mjs, sql-lint.synthetic.test.mjs)` | The SQL inventory contains the pinned paths and tables. | SQL files, synthetic cases | none (the path and table list is pinned inside the test file) |
| 48 | privacy data map | `node scripts/privacy-data-map.mjs` | Every file that stores data is registered in the privacy data map, and its storage shape has not changed unreviewed. | Non-test sources and SQL under `packages/`, `apps/`, `scripts/`; `packages/compliance/src/privacy-inventory.ts`; a synthetic retention fixture | C: `docs/privacy-data-map.md` (hand-maintained; 558 evidence rows) |
| 49 | privacy map selftests | `T(privacy-data-map.synthetic.test.mjs)` | Gate 48 detects new or changed storage. | Synthetic sources | none |
| 50 | selftest | `node scripts/selftest.mjs` | The other checkers really fail when their inputs are corrupted. | The real working tree: it corrupts files in place, runs the checker, then restores them | none intended |
| 51 | map | `node scripts/map-check.mjs` | Paths, findings and numbers named in the research map exist and agree. | `docs/research/bark-map.md` | C: `docs/research/bark-map.md` |
| 52 | calibration | `node scripts/calibration.mjs --check` | The synthetic calibration run reproduces its published figures. | Evaluation harness, fixed seed | C: `docs/calibration-golden.json` |
| 53 | held-out evaluation | `node scripts/eval-holdout.mjs --check` | The frozen held-out evaluation reproduces byte for byte. | `config/eval-protocol.json`, label and signal snapshots | C: `docs/eval/holdout-latest.json`, `docs/eval/holdout-2026-12-04.md` |
| 54 | AstraSol model cards | `node scripts/astrasol-modelcards.mjs` | Every synthetic model capability has a complete model card and an evaluation summary. | `packages/evidence` build output, `docs/eval/` | C: the evaluation summary files the cards name |
| 55 | system tests | `npm run test:system` | Cross-package flows and failure scenarios behave. | `packages/integration` compiled tests | none |
| 56 | e2e dry run | `node scripts/e2e.mjs --dry-run --check` | The offline end-to-end steps run and the step list has not shrunk. | Fixtures | C: `docs/e2e-golden.json` |
| 57 | unit tests | `npm test` | All workspace tests pass offline. Runs gate 26 again first (`pretest`). One of its tests compares `docs/gates.md` with the gate list. | Compiled tests of every package (listed one by one in root `package.json`) | C: `docs/gates.md`, plus the files of gate 26 |
| 58 | serve doc | `node scripts/serve-doc.mjs --check` | Every server flag is documented and every documented flag exists. | `scripts/serve.mjs`, `serve-args.mjs`, `docs/serve-flags.json` | W: `docs/serve-flags.md` |
| 59 | serve self test | `node scripts/serve.mjs --self-test` | Store, scheduler and server start together and `/health` answers. | Build output | none |
| 60 | cli | `node scripts/cli-check.mjs` | CLI commands return the expected exit codes and JSON keys. | Built CLI, temp fixtures | none |
| 61 | commands doc | `node scripts/commands-doc.mjs --check` | Every CLI command is documented. | `packages/cli/src/main.ts`, `docs/commands.json` | W: `docs/commands.md` |
| 62 | review attack surface | `node scripts/review-surface.mjs --check` | The security-review inventory lists every route, CLI command, script, environment variable, file write, network destination and parser. | Compiled route table, all sources under `packages/` and `scripts/`, manifests, both CI workflows, `docs/commands.json`, `docs/env.md` | W: `docs/review/attack-surface.md` (1,480 lines) |
| 63 | routes doc | `node scripts/routes-doc.mjs --check` | The route reference matches the route table. | Compiled route table, `docs/surfaces.json` | W: `docs/routes.md` |
| 64 | OpenAPI contract | `node scripts/openapi.mjs --check` | The OpenAPI document matches the typed routes, and a breaking change against the base has a changelog entry. | Compiled routes and wire schemas; `docs/openapi.json` at the base ref, at `HEAD^` and at the PR base; `docs/api-changelog.md` | W: `docs/openapi.json`, `packages/api-client/src/generated.ts` |
| 65 | api-client-drift | `node scripts/gen-api-client.mjs --check` | The generated API client equals what the OpenAPI document produces. | `docs/openapi.json` | W: `packages/api-client/src/generated.ts` |
| 66 | api-client-drift selftests | `T(gen-api-client.synthetic.test.mjs)` | Gate 65 detects drift. | Synthetic contract | none |
| 67 | api-docs | `node scripts/gen-api-docs.mjs --check` | The API reference equals what the OpenAPI document and the example fixtures produce. | `docs/openapi.json`, example fixture in `packages/integration` | W: `docs/api-reference.md` (30,353 lines) |
| 68 | api-changelog | `node scripts/gen-api-changelog.mjs --check` | The generated list of API differences against the base branch is current. | `docs/openapi.json` now and at `origin/main` (or `BARK_BASE_REF`) | W: generated blocks in `docs/api-changelog.md` |
| 69 | api-docs selftests | `T(gen-api-docs.synthetic.test.mjs, gen-api-changelog.synthetic.test.mjs, api-docs-gate.synthetic.test.mjs)` | Gates 67 and 68 detect drift. | Synthetic contracts | none |
| 70 | plan | `node scripts/plan-check.mjs` | Every build-plan item marked done cites a path that exists. | `docs/research/bark-map.md` | C: same |
| 71 | blockers | `node scripts/blockers-check.mjs` | Every claim listed as unverified has one blocker entry saying what would settle it. | `docs/unverified.json`, `docs/blockers.json` | C: both |
| 72 | sources | `node scripts/sources-check.mjs --offline` | Every source in the research bibliography is cited and dated; no URL repeats. | `docs/research/bark-map.md` | C: same |
| 73 | urls | `node scripts/urls-check.mjs` | Every web host named anywhere under `docs/` is in the bibliography or an explained exception. | All `docs/**/*.md`, `docs/url-allowlist.json` | C: `docs/url-allowlist.json` |
| 74 | findings refs | `node scripts/findings-refs-check.mjs` | Every research finding number cited under `docs/` exists in the map. | All of `docs/` | C: `docs/research/bark-map.md` |
| 75 | ranks | `node scripts/ranks-check.mjs` | Both top-25 rankings have ranks 1–25 with no gap or duplicate. | `docs/research/bark-map.md` | C: same |
| 76 | ledger refs | `node scripts/ledger-refs-check.mjs` | The final ranking agrees with the claim ledger. | `docs/research/bark-map.md`, `docs/claims.json` | C: both |
| 77 | matrix | `node scripts/matrix-check.mjs` | The capability-matrix summary recomputes from its cells. | `docs/research/bark-map.md` | C: same |
| 78 | verification index | `node scripts/verify-index.mjs --check` | Every command CI runs is described, CI runs this same gate list, and the CI workflow has the pinned shape. | `GATES`, `docs/verification.json`, both CI workflow files, `scripts/gate-timings.mjs`, root `package.json` | W: `docs/verification.md` |
| 79 | validator | `node scripts/validator.mjs` | Reports whether the local validator toolchain is present. Always exits 0; a skip is reported, not hidden. | Local tools | none |
| 80 | unverified | `node scripts/unverified.mjs --check` | The list of things a green build does **not** prove is well formed and still blocked. | `docs/unverified.json`, `docs/claims.json` | C: `docs/unverified.json` |

## 4. The 80 gates: collisions and recommendation

Classes for "what happens when two branches change code in parallel":

- **none**: the gate adds no collision beyond an ordinary edit of the same source file.
- **regenerate-only conflict**: the gate compares a committed, derived file byte for byte. Two branches each regenerate it; Git then reports a text conflict, or merges cleanly into a file that is stale. The cure is always "run the generator again", never a judgement.
- **history-dependent**: the result depends on commits: a base ref, ancestry, commit subjects or trailers, or commit IDs written into a document. Rebasing, squashing or changing the base changes the result.

"Pins" says what the committed file fixes: C = counts, L = line numbers, F = file or symbol lists, H = hashes. "Trigger" says how easily ordinary work sets the collision off.

Recommendation meanings: **keep** = same logic in BLOOM (path or base-branch settings may need adjusting); **change** = the logic or the committed output should change; **drop** = stop running it and freeze the document it maintains.

| # | Gate | Pins | Reads Git history | Parallel class (trigger) | Recommendation | Reason |
| --- | --- | --- | --- | --- | --- | --- |
| 1 | test-reporter-pinned | – | no (file list only) | none | keep | Cheap portability lint; scans every tracked file, so see section 8.1. |
| 2 | test-reporter-pinned selftests | – | no | none | keep | Guards gate 1. |
| 3 | lockfile integrity | H | no | none | keep | Supply-chain rule in the root `CLAUDE.md`. |
| 4 | frontier-boundary | – | no | none | keep | Keeps the recon / frontier split reviewable. |
| 5 | frontier gates | C, F | no | regenerate-only (registers only) | **change** | Requires all 26 owner questions `unanswered` and G1–G11 `open`; contradicts the 5–7 Dec decisions once the register is updated. Keep the assumption and key-boundary checks. |
| 6 | recon-decisions | – | no | none | keep | One-line consistency check. |
| 7 | recon-fence-sites | L, C | no | regenerate-only (any line shift above a fence call) | **change** | Pins `file:line:column` and two totals. Pin by enclosing symbol and fence site name instead. |
| 8 | recon-fence-sites selftests | – | no | none | keep | Guards gate 7. |
| 9 | compliance-sites | L, F | no | regenerate-only (any line shift in a file with a hook) | **change** | Rows already carry the symbol; the line number adds collisions, not coverage. Route coverage check stays. |
| 10 | compliance-sites selftests | – | no | none | keep | Guards gate 9. |
| 11 | commit scope | H, F | **yes**: `base..HEAD`, trailers, six hard-coded commit IDs | history-dependent | **change** | See section 7. Lane grammar is retired; current commits pass by exemption. |
| 12 | frontier boundary selftests | – | no (builds its own temp histories) | none | keep | Follows gates 4, 5, 11. |
| 13 | runtime dependencies | F | no | regenerate-only (dependency changes only) | keep | "Recon packages keep zero runtime dependencies" is a root rule. |
| 14 | licences and notices | F | no | regenerate-only (dependency or new package) | keep | Licence clearance (6 Dec #6, #11). |
| 15 | SBOM | – | no | none | keep | Root rule: supply-chain checks include SBOM. |
| 16 | secret scan | H (allowlist) | **yes**: blobs changed in `base..HEAD` | history-dependent | keep | Root rule. Needs BLOOM's trunk as base; a secret in an intermediate commit fails until history is rewritten. See section 8.1. |
| 17 | forbidden sources | H (allowlist) | no | none | keep | Licence clearance. See section 8.1. |
| 18 | supply chain selftests | – | no | none | keep | Guards gates 3, 13–17. |
| 19 | recorded fixtures | H | no | none | keep | Evidence integrity. |
| 20 | recorded fixture selftests | – | no | none | keep | – |
| 21 | observability SLO selftests | – | no | none | keep | – |
| 22 | program drift selftests | – | no | none | keep | Supports 6 Dec #4 (a program change pauses the integration). |
| 23 | perf-budgets selftests | – | no | none | keep | – |
| 24 | perf-budgets | – | no | none | keep | Advisory only. |
| 25 | claims | F (test names) | no | none | keep | Honesty record. Note: it writes `docs/claims.md` even in check mode, so a check run can dirty the tree. |
| 26 | index | C, F | no | regenerate-only (**any new test, export or package**) | **change** | Per-package test counts and a total; also repeats gate 30. See section 5. |
| 27 | package READMEs | – | no | none | keep | – |
| 28 | i18n catalogues | F | no | none | keep | – |
| 29 | i18n catalogue selftests | – | no | none | keep | – |
| 30 | counts | C | no | regenerate-only (**any new test**) | **change** | Writes the test total into four prose documents and also pins the research map's line count. |
| 31 | frontier TODO registry | L, C | no | regenerate-only (**any line shift above one of 322 markers**) | **change** | One row per marker with `file:line`, plus a total. |
| 32 | test TODO registry | L, C | no | regenerate-only (**any line shift above one of 152 TODO tests**) | **change** | Same pattern; the test title is already a stable key. |
| 33 | test hygiene selftests | – | no | none | keep | – |
| 34 | handoff index | H (commit IDs), C | **yes**: all of `git log HEAD`, by subject | history-dependent | **drop** | Indexes wave/astra runner handoffs by commit ID. No new rows arrive under the queue. Freeze `docs/handoff/` byte for byte. |
| 35 | frontier-status | F | **yes**: all of `git log HEAD`, subjects and trailers; refuses shallow clones | history-dependent | **drop** | Same: it parses `astra-*` commits only. Freeze `docs/frontier/STATUS.md`. |
| 36 | skip record selftests | – | no | none | **drop** | Only serves the runner-skip path of gates 11, 34, 35. |
| 37 | frontier status selftests | – | no | none | **drop** | Follows gate 35. |
| 38 | workspace graph | F | no | regenerate-only (package dependency changes) | keep | Rare trigger; useful picture. |
| 39 | protected-regions | H | **yes**: baseline commit, ancestry, first-parent provenance of approval rows | history-dependent | **change** | Keep the seals. Change where approval rows live and how they are bound. See section 6. |
| 40 | audit-status | F, H (commit IDs) | **yes**: commit existence, `Prompt:` trailer lookup, first-parent provenance | history-dependent | **change** | Keep the generated list of unresolved findings. Stop binding new rows to bark-recon's commit graph. |
| 41 | R3 audit status | C | no | regenerate-only (PRs that close review findings) | keep | Collides only between finding-closing PRs, which the queue already runs one at a time. |
| 42 | audit-regressions | F (test names) | no | none | keep | Strong gate: a "fixed" finding must have a passing named test. |
| 43 | audit regression selftests | – | no | none | keep | – |
| 44 | project docs | F | no | regenerate-only (audit status changes) | keep | Rare trigger. |
| 45 | documentation selftests | – | no | none | keep | Its file list follows gates 34 and 78. |
| 46 | SQL migrations | F | no | none | keep | Two branches that both add the next migration number produce a duplicate the gate rejects: a real ordering conflict, not gate noise. |
| 47 | sql-lint selftests | F | no | none | keep | – |
| 48 | privacy data map | H (per-file shape digest) | no | regenerate-only (two PRs changing storage in the same file) | keep | Already pinned by structure, not by line; formatting and line shifts do not change the digest. |
| 49 | privacy map selftests | – | no | none | keep | – |
| 50 | selftest | – | no | none | keep | Edits real files in place and restores them: never run two gate runs in one worktree. |
| 51 | map | F, C | no | none | keep | Scoped to one research document. |
| 52 | calibration | H (golden figures) | no | regenerate-only (evaluation harness changes) | keep | Rare trigger. |
| 53 | held-out evaluation | H (golden report) | no | regenerate-only (evaluation inputs change) | keep | Rare trigger. |
| 54 | AstraSol model cards | F | no | none | keep | Bark-owned code in `packages/evidence`; only the name refers to AstraSol. |
| 55 | system tests | – | no | none | keep | – |
| 56 | e2e dry run | F (step list) | no | regenerate-only (e2e steps change) | keep | Rare trigger. |
| 57 | unit tests | C, F | no | regenerate-only (inherits gate 26; `docs/gates.md` when a gate is added) | keep | Keep the tests; the `pretest` hook follows gate 26. Root `package.json` lists every package, so a new package edits three long lines there. |
| 58 | serve doc | F | no | regenerate-only (server flags change) | keep | Rare trigger. |
| 59 | serve self test | – | no | none | keep | – |
| 60 | cli | – | no | none | keep | – |
| 61 | commands doc | F | no | regenerate-only (CLI commands change) | keep | Rare trigger. |
| 62 | review attack surface | L, C, F | no | regenerate-only (**new script, route, environment read, file write or parser; line shift near an environment read**) | **change** | 1,480 lines compared byte for byte; three totals in headings; `file:line` for 69 environment names. |
| 63 | routes doc | F | no | regenerate-only (routes change) | keep | Rare trigger. |
| 64 | OpenAPI contract | H (contract digests) | **yes**: `docs/openapi.json` at base, `HEAD^`, PR base | history-dependent | keep | Breaking-change detection needs a base by design. Base must become BLOOM's trunk. |
| 65 | api-client-drift | F | no | regenerate-only (API changes) | keep | – |
| 66 | api-client-drift selftests | – | no | none | keep | – |
| 67 | api-docs | F | no | regenerate-only (API changes) | **change** | 30,353 generated lines; it adds nothing a reviewer cannot get from `docs/openapi.json`. Build it in CI. |
| 68 | api-changelog | H (base commit ID, digest pairs) | **yes**: base ref | history-dependent | **change** | Writes the base commit ID into a committed file; stale as soon as another API PR merges. Keep the hand-written breaking-change entries that gate 64 enforces. |
| 69 | api-docs selftests | – | no | none | keep | Follows gates 67, 68. |
| 70 | plan | F | no | none | keep | – |
| 71 | blockers | F | no | none | keep | Honesty record. |
| 72 | sources | C | no | none | keep | – |
| 73 | urls | F | no | none | keep | Walks all of `docs/`; see section 8.1. |
| 74 | findings refs | F | no | none | keep | Walks all of `docs/`; see section 8.1. |
| 75 | ranks | C | no | none | keep | – |
| 76 | ledger refs | F | no | none | keep | – |
| 77 | matrix | C | no | none | keep | – |
| 78 | verification index | C, F | no | regenerate-only (gate list or CI file changes) | **change** | Pins the CI workflow's exact shape (jobs, runner label, Node versions, artefact paths), which must differ in BLOOM. See section 8.3. |
| 79 | validator | – | no | none | keep | Advisory; says so. |
| 80 | unverified | F | no | none | keep | Honesty record: what a green build does not prove. |

Totals: none 48, regenerate-only 24, history-dependent 8. Keep 62, change 14, drop 4.

## 5. Line- and count-pinning generators

### 5.1 What is pinned today

| Gate | Committed file | What it pins | Size at the commit read |
| --- | --- | --- | --- |
| 26 index, 57 unit tests (`pretest`) | `docs/package-index.md`, `README.md` package table | Tests per package, `Totals: N packages, N tests`, exported names per package, frontier markers per package (taken from gate 31's file) | 1,466 lines |
| 30 counts | `README.md`, `docs/architecture.md`, `docs/state-of-the-project.md`, `docs/research/bark-map.md` | `All 4309 tests run offline` and the same total in three more documents; system-test, e2e-step, route and package counts; the line count of the research map | about 20 sentences |
| 31 frontier TODO registry | `docs/frontier-todos.md` | `**322 markers**` and one row per marker as `file:line` with a `#L` link | 322 rows |
| 32 test TODO registry | `docs/test-todos.md` | `**152 TODO declarations**` and one row per test as `file:line` | 152 rows |
| 62 review attack surface | `docs/review/attack-surface.md` | `HTTP routes (194)`, `CLI commands (38)`, `Environment variable names (69)`; `file:line` for every environment read; every root script file; file-write, network and parser sites per file | 1,480 lines |
| 7 recon-fence-sites | `docs/frontier/recon-fences.md` | `Runtime call sites: 9. Test call sites: 4.`; `file:line:column` per call | 13 rows |
| 9 compliance-sites | `docs/compliance-hook-sites.md` | `file:line`, symbol, hook and category per call | 212 rows |

"Test count" here means declarations found in the source by a regular expression (including `test.todo` and `test.skip`), not tests that passed. The generators say so themselves.

The gates are also chained: gate 26 reads the file gate 31 writes and runs gate 30's check itself, and gate 57 runs gate 26 again. One new test changes five files (`docs/package-index.md`, `README.md`, `docs/architecture.md`, `docs/state-of-the-project.md`, `docs/research/bark-map.md`) and fails gates 26, 30 and 57. If the new test sits above a frontier marker or a TODO test in the same file, gates 31 and 32 fail too and two more files change.

`docs/privacy-data-map.md` (gate 48) is often named with this group but does not belong in it. It is hand-maintained, has no write mode, and pins each file by a digest of its storage *shape* (declarations, fields, storage calls), which ignores line numbers and formatting. It collides only when two PRs change storage in the same file.

### 5.2 Parallel-safe designs

**Design A: build the document in CI as an artefact; commit only a short acknowledgement list.**
The generator runs in the `gates` job and uploads the full document. Nothing generated is committed. The check becomes: "is there an entry in the output that the committed acknowledgement list does not explain?" The list is keyed by stable names (route path, environment variable name, script name, frontier item per file), sorted, one entry per line.

- Gains: two PRs collide only if both add an entry at the same place in a short sorted list. Line links in the artefact are exact for that commit.
- Loses in review value: the reviewer no longer sees the inventory change in the PR diff; they see only new acknowledged names and must open the artefact for detail. The document is no longer in the tree at each commit, so an outside auditor must run the generator or be given the artefact. Artefacts expire (7 days today).

**Design B: keep the committed document, but pin by symbol instead of by line, and remove totals.**
Each row is keyed by file plus enclosing symbol (function, class member or test title), with an ordinal when a symbol holds several entries. No line numbers, no `#L` links, no grand totals.

- Gains: the document and its PR diff stay. Line shifts and unrelated new tests no longer touch it.
- Loses in review value: no clickable exact position; the reader searches for the symbol. A marker that moves inside the same function is invisible. Entries outside any symbol need a fallback key. Two PRs adding rows next to each other in the sorted table still conflict, though far less often.

**Design C: one generated file per package, no cross-package totals.**
For example `docs/generated/<package>/todos.md`. A PR touches only the files of the packages it changes.

- Gains: the queue's "areas" rule (no two items in the same files) then also covers the generated files, with no extra rule.
- Loses in review value: no single overview page or headline number; that must come from an artefact or a command. Cross-cutting sections (environment variables used by many packages, the script list) do not split by package. Inside one package, line shifts still collide unless combined with design B. About 70 packages means many small files.

**Design D (rejected): regenerate on trunk after each merge.** A job would commit the regenerated files to trunk. Agents never push to `main` or the integration branch, so this needs a bot with push rights to a protected branch. Not recommended.

**Design E (part of any choice): stop writing totals into prose.** Replace `All 4309 tests run offline` with a sentence without a number, or with a link to the CI artefact. Loses an at-a-glance number that was never a pass count.

### 5.3 Recommended mix

Pin the small review registers by symbol with no line numbers and no totals (design B, gates 7, 9, 31, 32), and build the large inventories in CI as artefacts checked only for unexplained new entries (design A, gates 26, 62, 67, 68), with totals removed from prose (design E, gate 30).

Reasoning against the owner yardsticks:

- *Protected money paths stay reviewable.* None of these generators is the money-path protection; that is gate 39, which already pins by symbol. The fence-site and compliance-hook registers (gates 7, 9) are review aids for authority and compliance boundaries, so they stay committed and visible in every PR diff (design B, not A).
- *Same-model review is not an audit.* The attack-surface inventory exists for the outside security review. Under design A the outside reviewer receives the artefact for the exact commit under review, which is at least as good as a committed copy. The acknowledgement list keeps the one thing the gate really enforces today: a new route or environment name cannot appear without someone noticing.
- *Minimum necessary work at full quality.* Seven generators change; the other 17 regenerate-only gates have narrow triggers and are left alone.

## 6. Protected-path mechanism

### 6.1 How it works today

Files: `scripts/check-protected.mjs` (gate 39), `docs/audit/protected-regions.json` (the registry), `docs/audit/protected-changes.md` (the change log), with helpers `scripts/register-self-row.mjs` and `scripts/security-scan-io.mjs`. Gate 11 reuses the same hashing per commit.

The registry at the commit read holds:

- `baselineCommit`: `245cc88`. The script also hard-codes the full ID and fails if the registry names any other baseline while that commit is reachable.
- **89 regions**, each one piece of a file tied to money-moving audit findings (`auditIds`): 69 selected by symbol name, 9 by test title, 1 by an `if` condition inside a named function, 10 by a pair of unique anchor lines. Each has a SHA-256 of that piece of text only. Adding code above or below does not change the digest. This part is already parallel-safe.
- **27 whole paths**, each a directory or file sealed as a whole: `packages/execution/`, `txbuilder/`, `wallet/`, `launch/`, `rewards/`, `simulate/`, `embedded/`, `auth/`; `packages/orders/src/keeper.ts`; `packages/runner/src/market.ts`; thirteen `packages/frontier-*/`; `apps/web/`; and three `programs/` crates. The digest covers the sorted list of every file in the scope and each file's bytes, including untracked new files. Any edit, addition or deletion anywhere in the scope changes it.

What the gate checks:

1. Every registered digest equals the digest computed from the baseline commit's tree (read through Git). Nobody can "re-baseline" quietly.
2. Every region and scope today has either its baseline digest, or a row in `protected-changes.md` with exactly the current digest.
3. A change row has five cells: region, new SHA-256, commit, reason, and the literal text `frontier review: pending`. No other review text is accepted. New rows must write `self` in the commit cell.
4. For every row, the gate finds the commit that introduced the row by walking the first-parent history of `protected-changes.md`, and requires that the protected content has the recorded digest at that commit and a different digest at every parent. A row added later to cover an earlier edit fails.
5. Every file cited by a money-moving finding in `docs/audit/findings.json` is covered by a region. Every `packages/frontier-*`, `apps/*` and `programs/*` directory has a whole-path seal; a new one without a seal fails.

The change log at the commit read has 235 lines and 143 rows (current and historical), 104 of them `self`.

What the mechanism does and does not give: it makes every change to money-moving code visible and tied to one commit and one stated reason. It does **not** record that anyone reviewed the change; the only disposition it accepts is "pending". It is local change provenance, not a review record and not an audit.

### 6.2 Why it serialises work

- **One file, appended at the end.** Every protected PR adds rows at the bottom of `protected-changes.md`. Two open PRs conflict in the same hunk even when they touch different packages. (Owner decision 7 Dec 23:15, Q3, handles this by running the `rf-*` items one at a time.)
- **Whole-scope digests.** A row records the digest of the entire package as it is on that branch. If PR A and PR B both edit `packages/launch/`, then after A merges, B's recorded digest matches no tree that will ever exist on trunk. B must rebase, recompute and re-commit its row together with its edit. That second effect is inherent in sealing whole packages and is the intended cost of protecting them.
- **Merge shape (as read, not run).** Step 4 follows first-parent history and rejects an introducing commit if *any* parent already contains the row. A squash merge or a rebase merge satisfies this. A two-parent merge commit does not: its second parent is the PR branch, which already has the row. GitHub's pull-request CI checks out exactly such a merge commit (`github.sha`). The synthetic tests contain no merge case. This must be rehearsed before the import; it belongs to `IMPORT-PLAN.md`.

### 6.3 What it needs in BLOOM

1. **The baseline commit and the `wave4-85` migration commit must stay reachable, with first-parent history intact**, or the gate fails at start ("protected baseline commit is missing or unreachable"). Either the import preserves bark-recon's history, or Charlie signs off one recorded re-baseline at the import commit, with the old registry and change log kept byte for byte as history. Re-baselining silently is exactly what the gate exists to prevent, so it is an owner decision (section 9, D1).
2. **Paths.** Registry paths are relative to the repository root. If the import puts bark-recon under a sub-directory, every path, the hard-coded scope patterns in the script and the finding citations must move together, in one reviewed change.
3. **One change log per protected scope** (for example `docs/audit/protected-changes/<scope>.md`) instead of one shared file. Two PRs in different packages then no longer conflict, and the queue's area rule covers the log file automatically. Review value lost: none; the same rows exist, grouped by scope. The existing file stays as frozen history.
4. **A way to record the review.** Today the only accepted text is `frontier review: pending`. Charlie is the named human reviewer up to devnet (7 Dec 16:44 #2), and CRITICAL changes need two fresh review sessions plus his sign-off. BLOOM needs a second accepted disposition that names the sign-off (for example the merged PR number), or an explicit statement that Charlie's merge is the record. Without it the log can never show that a money-path change was reviewed (section 9, D2).
5. **Merge method.** Decide and rehearse which merge method keeps step 4 valid (section 9, D3).
6. **Unchanged:** the digests, the selectors, the "no silent re-baseline" rule, the requirement that every money-moving finding is covered, and the rule that a green gate is not an approval.

## 7. Commit-scope mechanism

### 7.1 How it works today

Files: `scripts/check-commit-scope.mjs` (gate 11), `docs/audit/commit-scope.json` (the exception list: 75 rows for three prompts, `wave4-84`, `astra-A06c`, `astra-A07c`), plus the two protected-path files.

The gate looks at committed changes only, for every commit in `base..HEAD`. The base is `--base`, else `BARK_COMMIT_SCOPE_BASE` (CI sets it to the PR base commit), else `BARK_BASE_REF`, else `origin/main`.

It classifies each commit by its subject line and its `Prompt:` trailer:

| Class | Subject must look like | What the commit may touch |
| --- | --- | --- |
| `sol` | `wave4-NN(slug): …` with `Prompt: wave4-NN` | Anything except protected regions, protected whole paths and implementation paths (`packages/frontier-*`, `apps/`, `programs/`), unless an exact exception row exists |
| `astra` | `astra-ANN(slug): …` with matching `Prompt:` | Implementation paths, `docs/`, `scripts/frontier*`, workflows and root files; recon packages only with an exception row naming an audit finding; every protected scope it touches needs a `self` change row in the same commit |
| `runner` | `r3-runner(…): …` or `r2-rebase(…): …` | Only 22 named generated documents (`README.md`, `docs/package-index.md`, `docs/frontier-todos.md`, …) |
| `runner-skip` | `r3-runner(skip): astra-ANN …` with `Result: skipped` | Only the one matching skip record |
| `review`, `review-fix`, `ci` | `review(…): `, `fix(review-…): `, `ci: ` or `ci(…): ` | **Not checked at all** |
| merge commit | two or more parents | **Not checked at all** (the code comment calls unique merge resolutions "a known, accepted gap") |
| anything else | – | Fails: "invalid round3 subject/Prompt classification" |

Other properties:

- An exception row in `commit-scope.json` only counts if it is also authorised from outside the checkout: either it is in the snapshot at a hard-coded commit, or it is in a file the runner supplies through `BARK_COMMIT_SCOPE_AUTHORIZATION_FILE`, which must lie outside the worktree. A PR cannot grant itself an exception.
- Six commit IDs are hard-coded in the script: the round-2 tip `d7704ce…` (commits before it are not classified), the accepted policy snapshot `54e95ed…`, three accepted exception commits, and one more commit that predates the policy file. The round-2 tip and the snapshot are read on every run.
- Older `wave3-*` commits are checked by a simpler rule: no protected path or region may change.

### 7.2 What this means now

The bark-recon work I looked at after the round-3 consolidation (the `rf-*` review-fix branches, a queue branch, the CI change) uses `fix(review-…): ` or `ci: ` subjects, so gate 11 passes without checking any path. The role split it was built to enforce (one lane for recon, one for frontier, a runner that only regenerates documents) is no longer how work is assigned.

Money paths are still protected for these commits, by gate 39 alone: it demands the digest row and, through the provenance rule in section 6.1 step 4, that the row and the edit arrive in the same commit. What is no longer checked is whether a commit stayed inside its assigned area, and whether an edit to a recon package was authorised from outside the PR.

In BLOOM, queue commits use subjects like `docs(<id>): …`, `fix(<id>): …`, `feat(<id>): …`. As read, each would fail classification.

### 7.3 What it needs in BLOOM

1. **Replace the lane grammar with the queue's own scope record.** Each queue item already declares its areas (owner decision 7 Dec 20:18: "areas are declared per item; no two items may touch the same files at once"). A BLOOM commit-scope check can read the item id from the subject, look up its declared areas, and fail when the PR's changed paths fall outside them. That keeps the purpose (one owner per file, bounded tasks) and removes the retired lane names. The areas must come from a source the PR cannot edit, as today's outside-the-worktree rule requires.
2. **Do not duplicate gate 39.** "A protected edit arrives together with its change row" is already enforced there for every commit, whatever its subject. The new scope check only needs to answer "did this PR stay inside its item's areas?".
3. **Remove the blanket exemption** for `review`, `review-fix` and `ci` subjects once item 1 exists. A subject prefix should not switch off scope checking.
4. **Hard-coded commit IDs** follow the same rule as the protected baseline: reachable history, or one recorded migration signed off by Charlie.
5. **Freeze** `docs/audit/commit-scope.json` as history; its 75 rows describe three finished prompts.
6. Gate 12's synthetic tests and gate 36 follow whatever replaces the lane grammar.

Until this is decided, the honest description for the import is: "commit scope is enforced for historical lanes only; current work is not scope-checked by CI".

## 8. Other facts the import needs

### 8.1 Gates that scan the whole repository

These gates walk every tracked file, or all of `docs/`, with no notion of "bark-recon's part": 1 (test-reporter-pinned), 16 (secret scan), 17 (forbidden sources), 31 (frontier TODO registry: all of `packages/` and `scripts/`), 62 (attack surface: all of `packages/` and `scripts/`), 73 (urls: all `docs/**/*.md`), 74 (findings refs: all of `docs/`). In a combined tree they will also read BLOOM's existing files.

The queue research report `research-10-bloom-import-readiness` (8 Dec, a proposal, not re-verified here) reports that four of them fail on BLOOM's current tree: reporter lint (13 hits), urls (147 unlisted hosts), forbidden sources (retained research paths containing `raydium-sdk-V2`), secret scan (BLOOM's tracked binary files). Each needs a reviewed scope setting, not a blanket allowlist. That work is outside this inventory.

### 8.2 Hard-coded history

| Script | Hard-coded | Fails when missing |
| --- | --- | --- |
| `check-protected.mjs` | baseline `245cc88…`, round-2 tip `d7704ce…`, lookup of the commit with trailer `Prompt: wave4-85` | at start |
| `check-commit-scope.mjs` | round-2 tip, snapshot `54e95ed…`, three accepted commits, one further pre-policy commit | at start |
| `audit-status.mjs` | every commit ID in `docs/audit/FIX-STATUS.md` (about 59 rows carry one), `Prompt: wave3-NN` trailer lookups | per row |
| `handoff-index.mjs` | writes short commit IDs into about 195 rows of `docs/handoff/INDEX.md` | document goes stale |
| `frontier-status.mjs` | refuses a shallow clone; reads every `astra-*` commit | at start |
| `gen-api-changelog.mjs` | writes the base commit ID into `docs/api-changelog.md` | document goes stale |

All were reachable from the commit read (checked for the baseline and the round-2 tip with `git merge-base --is-ancestor`).

### 8.3 The verification index and the CI file disagree at this commit (as read)

Gate 78 validates `.github/workflows/ci.yml` against a schema in `scripts/ci-workflow-schema.mjs`. The schema expects `runs-on: ubuntu-latest` (lines 121 and 152). The workflow at the commit read uses `runs-on: [self-hosted, linux, x64, netcup]`. As read, gate 78 and the CI-schema test inside gate 45 cannot both pass with this workflow. I did not run them. The queue research report cited above reports the same from a read-only run. Fix this in bark-recon before the import, so an import rehearsal does not start from a red baseline.

### 8.4 Smaller notes

- Gate 50 (`selftest`) corrupts real files in place and restores them in `finally` blocks. A killed run can leave a corrupted file. One gate run per worktree.
- Gate 25 (`claims`) writes `docs/claims.md` on every run, including `--check`. Low impact; noted so nobody is surprised by a dirty tree after a check.
- `npm run build`, `npm run clean` and `npm test` in root `package.json` each list every package by name. A new package edits three very long lines there. BLOOM's root has its own `package.json`; how the two combine is a layout question for `IMPORT-PLAN.md`.
- Adding or removing a gate changes four committed files: `scripts/check-all.mjs`, `docs/verification.json`, `docs/verification.md` (numbered rows) and `docs/gates.md`, and usually `docs/review/attack-surface.md` (script list). Gate changes therefore also collide with each other.

## 9. Owner decisions needed

Each has a recommended default. None is taken by this document.

| # | Decision | Recommended default |
| --- | --- | --- |
| D1 | Protected baseline at import: preserve bark-recon's commit history so the existing baseline and all change rows stay valid, **or** record one re-baseline at the import commit. | Preserve history. A re-baseline discards the tie between each money-path change and its commit; do it only if history cannot be kept, and then only with Charlie's named sign-off and the old files frozen. |
| D2 | How a reviewed money-path change is recorded, now that `frontier review: pending` is the only accepted text. | Add one accepted disposition naming the merged PR, with Charlie's merge as the sign-off (he is the named reviewer up to devnet). State in the file that this is same-model review plus owner sign-off, not an outside audit. |
| D3 | Merge method for PRs that add protected change rows. | Rehearse first. As read, squash or rebase merges keep the provenance rule valid and two-parent merge commits do not. Do not relax the rule to fit the merge button. |
| D4 | One shared `protected-changes.md`, or one file per protected scope. | One per scope. Same rows, no cross-package conflicts, and the queue's area rule then covers it. |
| D5 | Commit scope in BLOOM: keep the retired lane grammar, or check each PR against its queue item's declared areas. | Check against declared areas, leave "protected edit and its row arrive together" to gate 39, remove the subject-prefix exemption. |
| D6 | Generated review registers (gates 7, 9, 31, 32): keep line numbers, or pin by symbol and drop totals. | Pin by symbol, no totals (design B). |
| D7 | Large generated inventories (gates 26, 62, 67, 68): keep committed, or build in CI with a short committed acknowledgement list. | Build in CI (design A); extend artefact retention for commits that go to outside review. |
| D8 | Test totals written into prose (gate 30). | Remove the numbers from prose. They are declaration counts, not pass counts. |
| D9 | Runner-era registers (gates 34–37: handoff index, frontier status and their selftests). | Stop running them and freeze `docs/handoff/` and `docs/frontier/STATUS.md` byte for byte, pinned the way BLOOM pins its history documents. |
| D10 | Gate 5's rule that all 26 owner questions are unanswered and G1–G11 are open. | Change it to accept answered rows that cite a dated owner decision, when the decision register is updated (queue Q9). Review gates G1–G11 stay as they are until someone with the authority named in the register signs them. |
| D11 | Audit-status provenance (gate 40) for findings fixed after the import. | Keep the generated list of unresolved findings. For new "fixed" rows, accept a merged PR reference in place of first-parent commit provenance; freeze existing rows. |
| D12 | Whether the research-map gates (51, 70, 72–77) keep running or the map is frozen. | Keep running for the import; they cause no collisions. Decide freezing later, together with the layout. |
| D13 | When to make these changes: in bark-recon before the import, or in BLOOM after it. | Before the import, one gate family per PR, each reviewed; gates 11 and 39 as CRITICAL (two fresh review sessions and Charlie's sign-off). The import then moves a tree whose gates already tolerate parallel work. |

## 10. Limits of this inventory

- Read at one commit of one branch. `origin/main` of bark-recon is 345 commits behind it and was not inventoried.
- No gate was executed, in bark-recon or in a combined tree. Statements marked "as read" need a rehearsal.
- Selftest gates were classified from their command and file names plus the verification index, not by reading every test file.
- "Trigger" judgements describe ordinary feature and fix work. Unusual changes (renaming a package, moving `scripts/`) touch many more gates.
