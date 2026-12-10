# Tree hygiene inventory — S132

Baseline: reachable `3766d76` on lane A; entry `git status --porcelain=v1` was empty.
This is a static source inventory, not a claim that any particular file caused S109.
The S109 attempt has no completed handoff here; its actual dirty-file list remains in
runner logs. S107/S108 were inspected at this baseline, including their handoffs.

## Contract

- Keep incidental reports/journals and test directories in a unique external
  `os.tmpdir()` directory with teardown in `finally` or `t.after`; keep compiler
  and other explicitly retained non-source artifacts under existing ignored `dist/`.
  Set the runner's temporary-directory environment outside the worktree. The
  requested `.bark-out/` alternative is **not** ignored at this baseline and
  `.gitignore` is outside lane A; do not use it until T3 explicitly registers it.
- Durable application stores and user-selected exports are not disposable.
  Supply an external destination for runner invocations; preserve reviewed
  evidence separately. Intentional tracked golden/regeneration modes must be
  explicit and their result committed with their inputs, not silently discarded.
- Preflight classifies by exact paths (or narrowly scoped documented filename
  layouts), not file contents or proof of provenance. Any dirty entry, including
  a candidate register or known output, returns nonzero. Unknown includes
  arbitrary caller-selected destinations, source/config changes, and unexpected
  files even under evidence directories. See the [runner procedure](runbooks/runner-preflight.md).
- Scope: tracked JS/TS/shell source writing calls (`writeFile`, `mkdir`,
  `createWriteStream`, `--out`, `--write`, `appendFile`, `mkdtemp`, plus related
  copy/rename/open operations) and indirect persistent-store calls, fixtures,
  build and opt-in tooling. The 279 initial lexical candidates were triaged;
  `packages/cli/src/main.ts`, `packages/cli/src/series-cli.ts`,
  `packages/cli/test/series-cli.test.ts` contain flag help/parsing/tests only,
  and `scripts/privacy-data-map.mjs` inventories call shapes, not file writes.
  Tables group shared helpers and paths; test cleanup means normal exit/failure
  handling, not a guarantee under process kill. Arbitrary shell redirection
  or user-provided filenames cannot be statically enumerated.

## Root scripts, generators and app/program tooling (baseline 3766d76)

Inventory method: tracked-source search for `writeFile`, `mkdir`, `createWriteStream`, `--out`, `--write` and append/copy/rename/mkdtemp/open variants; inspection of path construction, local-store use and cleanup. Entries with similar destinations are grouped but retain individual script names. A destination for a caller-specified path is not a general claim that arbitrary dirt is known output. “Outside” means outside checkout (not dependent on Git ignore rules). “Tracked” means explicit retained evidence/generated documentation, not scratch space.

### Register generators (intentional tracked outputs)

These must be regenerated only when intended, checked for drift, and committed with their inputs by the runner. The mixed-content register paths (e.g. README, architecture, state of the project, map) are classification hints only; arbitrary edits to those documents are not automatically regenerable. All writers in this table predate S132 and are outside the exact lane A script grant.

| Script | Path written | Ignored? | Cleanup |
| --- | --- | --- | --- |
| `scripts/arch-graph.mjs --write` | `docs/architecture.md` (generated graph section) | No; tracked | Retained |
| `scripts/audit-status.mjs --write` | `docs/audit/findings.json`, `docs/audit/OPEN.md` | No; tracked | Retained |
| `scripts/claims.mjs` | `docs/claims.md`, **even with --check** | No; tracked | Retained |
| `scripts/commands-doc.mjs` | `docs/commands.md` | No; tracked | Retained |
| `scripts/compliance-sites.mjs --write` | `docs/compliance-hook-sites.md` | No; tracked | Retained |
| `scripts/counts.mjs --write` | count sections in `README.md`, `docs/architecture.md`, `docs/state-of-the-project.md`, `docs/research/bark-map.md` | No; tracked | Retained |
| `scripts/dependency-check.mjs`, `scripts/licence-check.mjs` (via supply-chain-inventory.mjs document()) | `docs/dev-dependencies.md`, `docs/licences.md` respectively | No; tracked | Retained; --check compares |
| `scripts/calibration.mjs --golden` / `--write` | `docs/calibration-golden.json` / `docs/calibration-synthetic.md` | No; tracked | Retained; check-only does not write unless combined with explicit write flags |
| `scripts/e2e.mjs --golden` | `docs/e2e-golden.json` | No; tracked | Retained |
| `scripts/frontier-gates.mjs --write` | `docs/frontier/ASSUMPTIONS.md`, `docs/frontier/GATES.md` | No; tracked | Retained |
| `scripts/frontier-status.mjs --write`, `scripts/frontier-todos.mjs`, `scripts/handoff-index.mjs` | `docs/frontier/STATUS.md`, `docs/frontier-todos.md`, `docs/handoff/INDEX.md` respectively | No; tracked | Retained |
| `scripts/index.mjs` | `docs/package-index.md`, package table in `README.md` | No; tracked | Retained |
| `scripts/gen-api-client.mjs --write`, `scripts/openapi.mjs --write` | `packages/api-client/src/generated.ts`; also `docs/openapi.json` for openapi | No; tracked | Retained |
| `scripts/lifecycle-doc.mjs` | `docs/lifecycle.md` | No; tracked | Retained |
| `scripts/project-docs.mjs --write` | audit summary in `docs/state-of-the-project.md`; rewrites nonportable references in individual markdown files beneath `docs/frontier/` | No; tracked | Retained; don't classify all frontier markdown as a generated register |
| `scripts/r3-audit-status.mjs --write` | `docs/audit/R3-OPEN.md` | No; tracked | Retained |
| `scripts/recon-fence-sites.mjs --write` | `docs/frontier/recon-fences.md` | No; tracked | Retained |
| `scripts/review-surface.mjs` | `docs/review/attack-surface.md` | No; tracked | Retained |
| `scripts/routes-doc.mjs` | `docs/routes.md` | No; tracked | Retained |
| `scripts/serve-doc.mjs` | `docs/serve-flags.md` | No; tracked | Retained |
| `scripts/sources-check.mjs` | Appendix B in `docs/research/bark-map.md` | No; tracked | Retained |
| `scripts/verify-index.mjs` | `docs/verification.md` | No; tracked | Retained |

### Operational tools and evidence writers

| Script(s) | Path written | Ignored? | Cleanup / owner action |
| --- | --- | --- | --- |
| `scripts/bench-api.mjs` (S107) | `os.tmpdir()/bark-api-perf-*/events.synthetic.jsonl`; optional `--output`, `--profile` caller paths | Outside by default; caller path conditional | Journals removed in finally; explicit reports/profiles retained. T3 should limit scratch invocations to temp/ignored path. |
| `scripts/perf-budgets.mjs` (S107) | `dist/perf-budgets-report.synthetic.json`, only opt-in measured run | Yes (`dist/`) | Retained; no change needed |
| `scripts/audit-sample.mjs` | default `docs/audit/{labels-audit-sheet,labels-audit-key}.jsonl`, optional --out dir | No by default; tracked | Retained; T3 default to off-tree staging, explicitly promote reviewed evidence |
| `scripts/benchmark-dryrun.mjs` | `os.tmpdir()/bark-dryrun-*/{events,labels}.synthetic.jsonl` | Outside | No cleanup; T3 add finally (stdout report names local paths) |
| `scripts/backfill-demo.mjs` | default `/tmp/bark-backfill.json`; optional --state, sibling `.bark-backfill-*/state.json` | Outside default, caller conditional | Temp removed in finally; checkpoint retained; T3 require off-tree path for routine run |
| `scripts/capture-tx.mjs` | explicit --out recorded file, canonical in-tree layout `fixtures/recorded/<cluster>/<program>-<12-character-signature-prefix>.recorded.json`, sibling `.bark-capture-*/` stage | No if in corpus; caller conditional | Stage removed in finally; reviewed evidence retained; T3 use explicit off-tree evidence staging |
| `scripts/discover-tx.mjs` | `fixtures/recorded/devnet/<program>/` recorded rows + `manifest.recorded.json`, sibling `.bark-discover-*/` stage | No | Stage removed in finally; explicit capture corpus retained. T3 stage separately and promote reviewed records. |
| `scripts/record-rpc.mjs` | explicit positional `*.synthetic.json` | Caller conditional | Retained, exclusive create. T3 keep output outside checkout pending evidence review. |
| `scripts/cli-check.mjs` | normal `os.tmpdir()/bark-cli-check-*/` incl. events, labels, CLI outputs and local moderation journal; --snapshot caller dir plus specified JSON and `.raw` | Outside by default; caller conditional | No normal scratch cleanup; T3 wrap temp in finally; retain snapshot only intentionally |
| `scripts/e2e.mjs` | `os.tmpdir()/bark-e2e-{runner-,page-,}*/events.jsonl`, `os.tmpdir()/bark-e2e-project-index-*/events.synthetic.json` | Outside | First three dirs not cleaned; project-index finally cleans. T3/S147 add finally to first three. |
| `scripts/eval-holdout.mjs` | `data/eval/split-ids.json` (--init-split); `docs/eval/holdout-<protocol.reportDate>.md` and `docs/eval/holdout-latest.json` (normal/write); current date file `holdout-2026-12-04.md` | No; tracked | Retained evaluation record. Check-only compares; routine runner use check, T3 use explicit staging for new reports. |
| `scripts/frontier/devnet-meteora.mjs` | `os.tmpdir()/bark-devnet-idls-*/*.json` via tooling | Outside | Finally removes directory |
| `scripts/frontier/localnet-wallet.mjs` | `os.tmpdir()/bark-f9-validator-*/` localnet funding fixture/validator files | Outside | Finally removes directory |
| `scripts/frontier/meteora-probe.mjs` | `packages/frontier-solana/test/fixtures/recorded/devnet/meteora-probe.YYYY-MM-DD.json`, .meteora-* stage | No | Stage removed in finally; date report retained; lane B staging responsibility |
| `scripts/frontier/store-durability.synthetic.mjs` | path passed by temporary test harness | Outside in test | Harness t.after; standalone caller owns path |
| `scripts/label-capture.mjs`, `scripts/label-decay.mjs`, `scripts/sample-launchlab.mjs`, `scripts/sample-launchpads.mjs`, `scripts/sample-pools.mjs --write`, `scripts/sample-pump-launches.mjs` | default `labels.jsonl`, optional --file | No by default; tracked | Retained labels (append except decay rewrites). Sample-pools defaults read-only. T3 use external file and explicitly import reviewed evidence. |
| `scripts/matrix-offline.mjs` | optional --json path (default no file) | Caller conditional | Retained; runner use stdout or off-tree path |
| `scripts/score-queue.mjs`, `scripts/watchlist.mjs` | default `/tmp/unscored-mints.json`, `/tmp/bark-watchlist.txt` respectively; optional --out | Outside default; caller conditional | Retained; runner enforce off-tree diagnostics |
| `scripts/score-signals.mjs` | default `/tmp/bark-signals.jsonl`, --cache override | Outside default; caller conditional | Retained incremental cache |
| `scripts/seed.mjs` | caller-supplied dir/`dataset.synthetic.json` + same-directory pending file | Caller conditional | Atomic rename and pending cleanup; retained explicit seed |
| `scripts/liquidity-watch.mjs` | caller --state path and associated lock/staged files by library | Caller conditional | Persistent state intentional; use off-tree path |
| `scripts/serve.mjs` | default `.bark-data/` (created by --self-test too), `events.jsonl` and store sidecars, or --data | No by default | Persistent when serving. --self-test creates empty directory without cleanup; T3 use temporary isolated self-test store, move live default outside repo or ignored output. |
| `scripts/sbom.mjs` | `dist/sbom.cdx.json`, `dist/.sbom-*/` staging | Yes | Stage cleaned in finally; ignored report retained |
| `scripts/recon-decisions.mjs --write` (build) | `packages/frontier/dist/src/decisions.json` | Yes | Retained build output |
| `scripts/unverified.mjs`, `scripts/validator.mjs` | CI-supplied `GITHUB_STEP_SUMMARY` | Outside in CI; caller conditional | Retained CI artifact |
| `scripts/verify-chain.mjs` | `docs/evidence/write-path-latest.json` | No; tracked | Retained; do not run as read-only check; T3 stage locally and address open AUD-114 before evidence use |
| `scripts/program-drift.mjs` | no disk output, report stdout only | N/A | Caller must not redirect into checkout except deliberate reviewed evidence |
| `scripts/selftest.mjs` | deliberately changes tracked files then restores (listed below); isolated `os.tmpdir()/bark-frontier-selftest-*/` fixture for frontier controls | No in-place subset; outside isolated fixture | **Restores only in finally.** T3 move all mutations to separate scratch checkout, verify unchanged parent tree even on process interruption. |
| `apps/web/build.mjs`, `apps/web/test/browser.mjs` | `apps/web/dist/` bundles and screenshot artifacts | Yes | Retained |
| `programs/bark-liquidity-controller/build.localnet.sh`, `programs/bark-settlement/build.localnet.sh`, `programs/bark-wallet-receipt/build.localnet.sh` | explicit build output dir; compiler/linker files; controller --check uses mktemp dir | Caller conditional; controller --check outside | Explicit build artifacts retained; --check trap cleans. Lane B owns; keep all output external. |
| `programs/bark-liquidity-controller/test.localnet.sh` | mktemp dir for test binary | Outside | Exit trap cleans |
| `npm ci`, TypeScript build/typecheck, package builds | `node_modules/`, workspace `dist/`, `*.tsbuildinfo` | Yes | Retained; no package-lock rewrite by npm ci |

The tracked paths mutated by `scripts/selftest.mjs` are exactly `docs/package-index.md`, `docs/claims.json`, `docs/research/bark-map.md`, `scripts/cli-check.mjs`, `docs/verification.json`, `docs/commands.json`, `packages/cli/src/read-cmd.ts`, `docs/cli-schemas/project-list.schema.json`, `docs/routes.md`, `docs/blockers.json`, `docs/serve.md`, `docs/url-allowlist.json`, `.github/workflows/ci.yml`, `scripts/gate-timings.mjs`, `scripts/serve.mjs`, `packages/cli/src/basis.ts`, `README.md`, `docs/state-of-the-project.md`, `scripts/check-all.mjs`, `docs/surfaces.json`. Treat source/config paths as unknown if dirty, not automatically restorable; a previous interrupted mutation is only a hypothesis, never proof of authorship.

### Root script test writers and fixture helpers

| Script(s) | Written paths (relative to fresh temp fixture unless specified) | Ignored? | Cleanup |
| --- | --- | --- | --- |
| `arch-graph.test.mjs`, `audit-status.test.mjs`, `gen-api-client.synthetic.test.mjs`, `project-docs.test.mjs` | scratch copy of docs, package manifests/generated client | Outside | finally |
| `audit-regressions.synthetic.test.mjs`, `capture-tx.synthetic.test.mjs`, `discover-tx.synthetic.test.mjs`, `recorded-corpus.synthetic.test.mjs` | scratch audit refs, simulated recorded corpus and manifests, invalid fixture paths | Outside | t.after |
| `check-commit-scope.synthetic.test.mjs`, `check-frontier-boundary.synthetic.test.mjs`, `check-protected.synthetic.test.mjs`, `frontier-status.synthetic.test.mjs`, `handoff-index.test.mjs`, `register-git.synthetic.mjs` | scratch repository fixtures, source/config/docs; helper temporary Git fixture | Outside | t.after/helper owns cleanup |
| `frontier/corpus-lane.recorded.test.mjs`, `frontier/recorded-inventory.synthetic.test.mjs`, `frontier/store-durability.synthetic.test.mjs` | scratch recorded fixture mutations/manifests or durability journal | Outside | t.after |
| `ops-status-metrics.synthetic.test.mjs`, `sbom.test.mjs`, `slo.synthetic.test.mjs` | status fixtures, scratch SBOM or dashboard fixtures | Outside | finally |
| `package-readmes.synthetic.test.mjs`, `package-sections.test.mjs` | package fixture readmes/manifests/source | Outside | t.after |
| `security-scan.synthetic.test.mjs`, `skip-record.synthetic.test.mjs`, `supply-chain.test.mjs`, `synthetic-check.synthetic.test.mjs` | scratch scan/store/config and sentinel fixtures | Outside | t.after |
| `frontier-reconcile-mutations.synthetic.mjs` | scratch copies of compiled packages and mutated modules | Outside | finally |
| `privacy-data-map.synthetic.test.mjs`, `review-surface.synthetic.test.mjs` | fs calls occur in inline source strings only (static scanner tests) | N/A | No real writes from these strings |

### Historical evidence / T3 follow-up

S107's handoff and actual source already confirm external scratch and finally cleanup for benchmark journals; the measured report is under ignored `dist/`. Explicit overrides are not inherently safe. S108's handoff confirms clean/resumed/rebuilt journals under temporary harness with cleanup and synthetic labels. S109 has no completed handoff in reachable worktree history; the prompt supplies the STOP reason but only the runner has the actual dirty paths. The in-place gate mutation and even check-mode claims rewrite are stronger candidates than S107/S108's default modes, but cannot be ascribed to S109 without its runner log. T3 should repair these first and run the original candidate workflows in a disposable checkout with a post-command preflight (including interruption), use --check for generation-only tools, and explicitly stage/promote reviewed evidence rather than writing captures/reports into source checkouts. Existing producers are outside lane A, including existing scripts referred to by S107/S108; the current change can document/classify, not modify them.

## Package and application tools

### Package/runtime writers (including caller-owned persistent stores)

Durable destinations are not temporary test reports. They are intentionally retained; changing them to temporary storage would change the persistence contract. A caller can point them at a checkout, so runner tools must supply a separate scratch directory or explicit external evidence destination. A caller-selected name has no generic ignore guarantee. Do not classify arbitrary matching suffixes as known output. Root ignore rules at this revision cover `dist/`, `node_modules/`, `*.tsbuildinfo`, `coverage/`, `.DS_Store`, `.env` and most `.env.*`, not general JSON/JSONL or hidden `.bark-*` names.

| Writer | Destination | Ignored? | Exit cleanup / owner |
| --- | --- | --- | --- |
| `packages/alerts/src/liquidity-state-file.ts` and CLI `commands/liqalert.ts` | Caller state path (CLI default `.bark-watch.json`); sibling `<path>.lock/state.json`, `<path>.unreadable-*/state.json` | Default no; caller dependent | State and recovery archive retained; lock cleaned in finally. Outside A; keep explicit persistence, document external default. |
| `packages/api/src/limits.ts` | Bucket state path, sibling `<path>.lock` and `.buckets-*/state.json` | Caller dependent | State retained; staging and lock cleaned in finally. Outside A. |
| `packages/auth/src/binding-store-file.ts` | Configured binding state, sibling `<path>.tmp` | Caller dependent | Rename removes temp on success; no failure cleanup; state retained. Outside A. |
| `packages/cli/src/asset-cache.ts`, `commands/resolve.ts` | Caller `--cache` asset cache | Caller dependent | Retained; outside A. |
| `packages/cli/src/backup.ts` | Explicit backup target; sibling `.bark-backup-*/` with backup members | Caller dependent | Stage renamed to target, removed on failure; backup intentionally retained. Outside A. |
| `packages/cli/src/commands/alerts.ts` | Explicit `--out` rule proposal JSON | Caller dependent | Retained; outside A. |
| `packages/cli/src/commands/basis.ts` | `--out` or `.bark-basis.jsonl` | Default no | Retained; outside A. |
| `packages/cli/src/commands/believe.ts` | Explicit `--out` HTML | Caller dependent | Retained; outside A. |
| `packages/cli/src/commands/demo.ts` | `--out` or `.bark-demo.html` | Default no | Retained; outside A. |
| `packages/cli/src/commands/label.ts` | Label add `--file` or tracked `labels.jsonl`; export `--out`, sibling `.label-export-*/` | Default no; tracked labels cannot be ignored | Labels and export retained, staging removed in finally. Outside A; runner must pass scratch file. |
| `packages/cli/src/commands/lag.ts` | `--out` or `.bark-lag.jsonl` | Default no | Retained; outside A. |
| `packages/cli/src/commands/page.ts` | Explicit `--out` SVG and `--html` page | Caller dependent | Retained; outside A. |
| `packages/cli/src/commands/pnlcard.ts` | Explicit `--out` card | Caller dependent | Retained; outside A. |
| `packages/cli/src/replay.ts` | `tmpdir()/bark-replay-*/` or caller scratch parent; atomic replay snapshots and `report.json` | Outside by default | Scratch retained intentionally as review output; outside A, runner must keep scratch parent outside checkout. |
| `packages/execution/src/order-store.ts` | Caller path and `<path>.tmp` | Caller dependent | Published state retained; failed staging may remain. Outside A. |
| `packages/frontier-localnet/src/harness.localnet.ts` | `tmpdir()/bark-localnet-*/` ledger, genesis files; `programs/<program>/dist/run-*/` build | External temp, build ignored | Both removed by stop/finally incl SIGINT/SIGTERM; outside A. |
| `packages/frontier-wallet/src/reservation.ts` | Caller reservation directory, attempt/stage files | Caller dependent | Durable reservation intended; test owners clean. Outside A. |
| `packages/integration/src/scenario.ts` | `tmpdir()/bark-{scenario,labels,fail,fail-labels,migration}-*/` event/label JSONL | External | No automatic cleanup; outside A; T3 should register scenario teardown. |
| `packages/labels/src/store.ts` | Caller label JSONL path, parent directory | Caller dependent | Journal retained (deliberately); lane A, no change to durable contract. |
| `packages/ledger/src/store.ts` | Caller ledger JSONL, parent directory | Caller dependent | Durable journal retained. Outside permitted ledger/test-kit path. |
| `packages/lifecycle/src/log.ts` | Caller event-log JSONL, parent directory | Caller dependent | Durable journal retained; lane A, no change to contract. |
| `packages/project/src/repository.ts` | Caller project JSONL, parent directory | Caller dependent | Durable journal retained. Outside A. |
| `packages/projection/src/pipeline-store.ts` | Caller directory, `pipeline-state.bin`, `.pipeline-state-<uuid>.tmp` | Caller dependent | Published snapshot retained; staging removed in finally except crash; lane A, do not move same-filesystem atomic staging. |
| `packages/runner/src/history.ts` | Caller gap history/checkpoint, sibling temp then rename | Caller dependent | Published history retained, staging removed on failure. Outside A. |
| `packages/runner/src/store.ts` | Caller event JSONL, parent directory | Caller dependent | Durable journal retained. Outside A. |
| `packages/telemetry/src/product-sinks.ts` | Caller synthetic product telemetry JSONL | Caller dependent | Durable output retained, closes file descriptor. Outside A. |
| `packages/telemetry/src/logger.ts` | fd 2 (stderr) | N/A | Not a file path; only shell redirection could produce a file. |
| `programs/bark-liquidity-controller/build.localnet.sh` | Explicit output directory with object and ELF; `--check` uses two builds under `mktemp -d` | Caller dependent, check external | Check trap removes scratch; explicit artifacts retained. Outside A. |

### Tests and test harnesses with file writes

Each listed temp prefix means a uniquely suffixed directory under `os.tmpdir()` (outside the checkout under the standard runner environment). Contents include test journals, synthetic inputs, mock-provider requests and staged files according to the test. The inventory includes directory creation and indirect persistence by stores; a harness row covers writes by helper fixtures under that prefix. Cleanup entries describe normal test teardown/finally, not a guarantee after SIGKILL. A user-configured temp directory inside the checkout should not be used. Direct flag strings in parser-only tests and read-only comments were excluded.

| Test/harness | Destination(s) | Ignored / outside? | Cleanup |
| --- | --- | --- | --- |
| `apps/web/test/browser.mjs` | `apps/web/dist/register-<width>.synthetic.png` | Yes (dist/) | No; retained visual comparison output, lane B. |
| `packages/alerts/test/liquidity-watch-recovery.synthetic.test.ts` | `tmpdir()/bark-synthetic-liquidity-*` | External | Yes; teardown/finally or helper. |
| `packages/alerts/test/liquidity-watch-script.test.ts` | `tmpdir()/bark-liquidity-watch-*` | External | Yes; teardown/finally or helper. |
| `packages/alerts/test/repository-contract.synthetic.test.ts` | `tmpdir()/bark-alert-contract-*` | External | Yes; teardown/finally or helper. |
| `packages/api/test/limits.synthetic.test.ts` | `tmpdir()/buckets-*` | External | Yes; teardown/finally or helper. |
| `packages/auth/test/binding-store-file.test.ts` | `tmpdir()/bark-bind-*` | External | No; outside A. |
| `packages/auth/test/persistence.synthetic.test.ts` | `tmpdir()/binding-synthetic-*` | External | Yes; teardown/finally or helper. |
| `packages/cli/test/alerts.test.ts` | `tmpdir()/bark-alerts-*` | External | Yes; teardown/finally or helper. |
| `packages/cli/test/asset-cache.test.ts` | `tmpdir()/bark-cache-*`, `tmpdir()/bark-cache-root-*`, `tmpdir()/bark-cache-clock-*` | External | Mixed; some scratch directories leak. |
| `packages/cli/test/backup-cmd.synthetic.test.ts` | `tmpdir()/bark-backup-cli-*` | External | Yes; teardown/finally or helper. |
| `packages/cli/test/backup-drill.synthetic.test.ts` | `tmpdir()/bark-backup-drill-*` | External | Yes; teardown/finally or helper. |
| `packages/cli/test/backup.synthetic.test.ts` | `tmpdir()/bark-backup-test-*` | External | Yes; teardown/finally or helper. |
| `packages/cli/test/basis-series.test.ts` | `tmpdir()/bark-basis-watch-*` | External | Yes; teardown/finally or helper. |
| `packages/cli/test/chronology.synthetic.test.ts` | `tmpdir()/bark-alert-replay-*` | External | Yes; teardown/finally or helper. |
| `packages/cli/test/denomination.synthetic.test.ts` | `tmpdir()/bark-fill-units-*`, `tmpdir()/bark-alert-units-*` | External | Yes; teardown/finally or helper. |
| `packages/cli/test/fill-input.synthetic.test.ts` | `tmpdir()/bark-fill-input-*` | External | Yes; teardown/finally or helper. |
| `packages/cli/test/holders.test.ts` | `tmpdir()/bark-holders-*` | External | Yes; teardown/finally or helper. |
| `packages/cli/test/label-audit.test.ts` | `tmpdir()/bark-label-audit-*`, `tmpdir()/bark-label-cost-*` | External | Yes; teardown/finally or helper. |
| `packages/cli/test/label-export.test.ts` | `tmpdir()/bark-label-export-*`, `tmpdir()/bark-label-add-*` | External | Yes; teardown/finally or helper. |
| `packages/cli/test/lag.test.ts` | `tmpdir()/bark-lag-watch-*` | External | Yes; teardown/finally or helper. |
| `packages/cli/test/launch-config.synthetic.test.ts` | `tmpdir()/bark-launch-config-*` | External | Yes; teardown/finally or helper. |
| `packages/cli/test/liquidity-alert.test.ts` | `tmpdir()/bark-liqalert-*` | External | Yes; teardown/finally or helper. |
| `packages/cli/test/liquidity-state-preservation.synthetic.test.ts` | `tmpdir()/bark-liquidity-state-*` | External | Yes; teardown/finally or helper. |
| `packages/cli/test/moderation-verify.synthetic.test.ts` | `tmpdir()/bark-moderation-cli-*` | External | Yes; teardown/finally or helper. |
| `packages/cli/test/output-contract.synthetic.test.ts` | `tmpdir()/bark-output-contract-*` | External | Yes; teardown/finally or helper. |
| `packages/cli/test/page-contract.test.ts` | `docs/page-golden.txt` only with `UPDATE_GOLDEN=1` | No (tracked) | No; explicit golden regeneration, outside A. |
| `packages/cli/test/page-html-golden.test.ts` | `docs/page-golden.html` only with `UPDATE_GOLDEN=1` | No (tracked) | No; explicit golden regeneration, outside A. |
| `packages/cli/test/pnl-order.test.ts` | `tmpdir()/bark-pnl-order-*` | External | Yes; teardown/finally or helper. |
| `packages/cli/test/project-cmd.synthetic.test.ts` | `tmpdir()/bark-project-cli-*` | External | Yes; teardown/finally or helper. |
| `packages/cli/test/read-cmd.synthetic.test.ts` | `tmpdir()/bark-read-cli-*` | External | Yes; teardown/finally or helper. |
| `packages/cli/test/replay-cmd.synthetic.test.ts` | `tmpdir()/bark-replay-cli-*` | External | Yes; teardown/finally or helper. |
| `packages/cli/test/replay-journal.synthetic.test.ts` | `tmpdir()/bark-replay-journal-*` | External | Yes; teardown/finally or helper. |
| `packages/cli/test/replay-models.synthetic.test.ts` | `tmpdir()/bark-models-*` | External | Yes; teardown/finally or helper. |
| `packages/cli/test/replay.synthetic.test.ts` | `tmpdir()/bark-replay-test-*` | External | Yes; teardown/finally or helper. |
| `packages/cli/test/venues-cmd.test.ts` | `tmpdir()/bark-venues-basis-*`, `tmpdir()/bark-venues-page-*` | External | Yes; teardown/finally or helper. |
| `packages/community/test/harden-wave1.synthetic.test.ts` | `tmpdir()/community-policy.synthetic.*`, `tmpdir()/posting-limits.synthetic.*`, `tmpdir()/community-harden.synthetic.*`, `tmpdir()/community-preference.synthetic.*`, `tmpdir()/community-journal.synthetic.*`, `tmpdir()/community-writer.synthetic.*`, `tmpdir()/community-integer-policy.synthetic.*` | External | Yes; teardown/finally or helper. |
| `packages/community/test/moderation-composition.synthetic.test.ts` | `tmpdir()/bark-moderation-*` | External | Yes; teardown/finally or helper. |
| `packages/community/test/moderation-workspace.synthetic.test.ts` | `tmpdir()/moderation-synthetic-*` | External | Yes; teardown/finally or helper. |
| `packages/community/test/preferences-validation.synthetic.test.ts` | `tmpdir()/bark-preference-validation-*` | External | Yes; teardown/finally or helper. |
| `packages/community/test/profile.test.ts` | `tmpdir()/community-preferences-*` | External | Yes; teardown/finally or helper. |
| `packages/community/test/replay.test.ts` | `tmpdir()/community-replay-*` | External | Yes; teardown/finally or helper. |
| `packages/community/test/repository-parity.synthetic.test.ts` | `tmpdir()/community-parity.synthetic.*` | External | Yes; teardown/finally or helper. |
| `packages/community/test/repository.test.ts` | `tmpdir()/community-*` | External | Yes; teardown/finally or helper. |
| `packages/community/test/social-consent.synthetic.test.ts` | `tmpdir()/social-consent.synthetic.*`, `tmpdir()/consent-replay.synthetic.*` | External | Yes; teardown/finally or helper. |
| `packages/community/test/social-hardening.synthetic.test.ts` | `tmpdir()/social-backend.synthetic.*` | External | Yes; teardown/finally or helper. |
| `packages/community/test/social-moderation.synthetic.test.ts` | `tmpdir()/social-moderation-synthetic-*` | External | Yes; teardown/finally or helper. |
| `packages/community/test/social-privacy.synthetic.test.ts` | `tmpdir()/social-privacy.synthetic.*` | External | Yes; teardown/finally or helper. |
| `packages/community/test/social.synthetic.test.ts` | `tmpdir()/social.synthetic.*` | External | Yes; teardown/finally or helper. |
| `packages/curve/test/config.test.ts` | `tmpdir()/bark-curve-*` | External | Yes; teardown/finally or helper. |
| `packages/curve/test/recorded-tx.test.ts` | `tmpdir()/bark-recorded-tx-*` | External | Yes; teardown/finally or helper. |
| `packages/eval/test/audit-files.test.ts` | `tmpdir()/bark-audit-agree-*` | External | Yes; teardown/finally or helper. |
| `packages/eval/test/capture-provider.test.ts` | `tmpdir()/bark-label-test-*` | External | Yes; teardown/finally or helper. |
| `packages/eval/test/holdout-protocol.test.ts` | `tmpdir()/bark-holdout-check-*`, `tmpdir()/bark-holdout-reproduce-*` | External | Yes; teardown/finally or helper. |
| `packages/eval/test/sampler-provider.test.ts` | `tmpdir()/bark-sampler-provider-*` | External | Yes; teardown/finally or helper. |
| `packages/evidence/test/core-hardening.synthetic.test.ts` | `tmpdir()/bark-evidence-*` | External | Yes; teardown/finally or helper. |
| `packages/evidence/test/modelcard-intelligence-properties.synthetic.test.ts` | `tmpdir()/bark-holdout-*` | External | Yes; teardown/finally or helper. |
| `packages/execution/test/order-store.test.ts` | `tmpdir()/bark-orders-*` | External | No; outside A. |
| `packages/frontier-gates/test/guards.test.ts` | `tmpdir()/bark-gates-*` | External | Yes; teardown/finally or helper. |
| `packages/frontier-localnet/test/selection.synthetic.test.ts` | `tmpdir()/bark-selection-*` | External | Yes; teardown/finally or helper. |
| `packages/frontier-localnet/test/signing.localnet.mjs` | `tmpdir()/bark-f9-localnet-*` | External | Yes; teardown/finally or helper. |
| `packages/frontier-migration/test/handoff.localnet.mjs` | `tmpdir()/bark-a34-evidence-*/fixtures/localnet/f7-f8.localnet.json` and tracked `packages/frontier-migration/test/fixtures/localnet/f7-f8.localnet.json` (opt-in) | External + tracked | No; intentionally retains full evidence outside checkout and rewrites tracked canonical fixture, lane B. |
| `packages/frontier-wallet/test/scenario.synthetic.ts` | `tmpdir()/bark-f9-*` | External | Caller invokes returned clean callback. |
| `packages/frontier/test/decision.synthetic.test.ts` | `tmpdir()/bark-recon-decisions.synthetic.*` | External | Yes; teardown/finally or helper. |
| `packages/harness/test/config-scenario-hardening.synthetic.test.ts` | `tmpdir()/bark-harness-hardening-*` | External | Yes; teardown/finally or helper. |
| `packages/harness/test/read-model-hardening.synthetic.test.ts` | `tmpdir()/bark-harness-read-*` | External | Yes; teardown/finally or helper. |
| `packages/harness/test/seed-concurrency.synthetic.test.ts` | `tmpdir()/bark-seed-concurrency-*` | External | Yes; teardown/finally or helper. |
| `packages/harness/test/seed.test.ts` | `tmpdir()/bark-seed-test-*` | External | Yes; teardown/finally or helper. |
| `packages/integration/test/fetch-history.synthetic.test.ts` | `tmpdir()/bark-fetch-history-synthetic-*`, `tmpdir()/bark-fetch-once-synthetic-*` | External | Yes; teardown/finally or helper. |
| `packages/integration/test/finalized-history.test.ts` | `tmpdir()/bark-finalized-*` | External | Yes; teardown/finally or helper. |
| `packages/integration/test/launchpad.test.ts` | `tmpdir()/bark-launchpad-system-*` | External | Yes; teardown/finally or helper. |
| `packages/integration/test/market-store.synthetic.test.ts` | `tmpdir()/bark-market-journal-*` | External | Yes; teardown/finally or helper. |
| `packages/integration/test/openapi-contract.synthetic.test.ts` | `tmpdir()/bark-openapi-synthetic-*` | External | Yes; teardown/finally or helper. |
| `packages/integration/test/post-contract.synthetic.test.ts` | `tmpdir()/bark-post-contract-synthetic-*` | External | Yes; teardown/finally or helper. |
| `packages/integration/test/project-index.synthetic.test.ts` | `tmpdir()/bark-project-index-system-*` | External | Yes; teardown/finally or helper. |
| `packages/integration/test/quote-indexing.test.ts` | `tmpdir()/bark-quote-indexing-*` | External | Yes; teardown/finally or helper. |
| `packages/integration/test/scope-rate-contract.synthetic.test.ts` | `tmpdir()/bark-http-policy-synthetic-*` | External | Yes; teardown/finally or helper. |
| `packages/integration/test/social-store.synthetic.test.ts` | `tmpdir()/social-store.synthetic.*`, `tmpdir()/social-consent-flow.synthetic.*` | External | Yes; teardown/finally or helper. |
| `packages/integration/test/store-contract.ts` | `tmpdir()/bark-strict-store-*` | External | Yes; teardown/finally or helper. |
| `packages/integration/test/unknown-quote-indexing.synthetic.test.ts` | `tmpdir()/bark-unknown-quote-*` | External | Yes; teardown/finally or helper. |
| `packages/labels/test/observability.synthetic.test.ts` | `tmpdir()/bark-observe-labels-*` | External | Yes; teardown/finally or helper. |
| `packages/labels/test/store.test.ts` | `tmpdir()/bark-labels-*` | External | Baseline mixed; five scratch directories leaked (fixed by S132, below). |
| `packages/ledger/test/config.test.ts` | `tmpdir()/bark-ledger-config-*` | External | Yes; teardown/finally or helper. |
| `packages/ledger/test/properties.synthetic.test.ts` | `tmpdir()/bark-ledger-planning-properties-*`, `tmpdir()/bark-ledger-history-properties-*`, `tmpdir()/bark-ledger-queued-*` | External | Yes; teardown/finally or helper. |
| `packages/ledger/test/repository-contract.synthetic.test.ts` | `tmpdir()/ledger-contract-*` | External | Yes; teardown/finally or helper. |
| `packages/ledger/test/store.test.ts` | `tmpdir()/bark-ledger-contract-*`, `tmpdir()/bark-ledger-reopen-*`, `tmpdir()/bark-ledger-invalid-*`, `tmpdir()/bark-ledger-write-failure-*`, `tmpdir()/bark-ledger-relative-*` | External | Yes; teardown/finally or helper. |
| `packages/lifecycle/test/log.test.ts` | `tmpdir()/lifecycle-*` | External | Yes; teardown/finally or helper. |
| `packages/lifecycle/test/provider.test.ts` | `tmpdir()/lifecycle-policy-*` | External | Yes; teardown/finally or helper. |
| `packages/lifecycle/test/repository-contract.synthetic.test.ts` | `tmpdir()/lifecycle-contract-*` | External | Yes; teardown/finally or helper. |
| `packages/market/test/domain-hardening.synthetic.test.ts` | `tmpdir()/bark-market-listing-model-*`, `tmpdir()/bark-market-search-model-*` | External | Yes; teardown/finally or helper. |
| `packages/market/test/feed.synthetic.test.ts` | `tmpdir()/bark-market-feed-*` | External | Yes; teardown/finally or helper. |
| `packages/market/test/listing-workflow.synthetic.test.ts` | `tmpdir()/bark-listing-workflow-*` | External | Yes; teardown/finally or helper. |
| `packages/market/test/persistence.synthetic.test.ts` | `tmpdir()/bark-market-listings-*`, `tmpdir()/bark-market-search-*` | External | Yes; teardown/finally or helper. |
| `packages/market/test/read-model-hardening.synthetic.test.ts` | `tmpdir()/bark-market-partitions-*` | External | Yes; teardown/finally or helper. |
| `packages/market/test/repository-contract.synthetic.test.ts` | `tmpdir()/bark-market-contract-*` | External | Yes; teardown/finally or helper. |
| `packages/market/test/store-hardening.synthetic.test.ts` | `tmpdir()/bark-private-watchlist-model-*`, `tmpdir()/bark-market-corrupt-journals-*`, `tmpdir()/bark-market-concurrent-model-*`, `tmpdir()/bark-private-watchlist-history-*` | External | Yes; teardown/finally or helper. |
| `packages/market/test/watchlist.synthetic.test.ts` | `tmpdir()/bark-private-watchlist-*`, `tmpdir()/bark-watchlist-reverify-*` | External | Yes; teardown/finally or helper. |
| `packages/messaging/test/backend.synthetic.test.ts` | `tmpdir()/bark-messaging-synthetic-*` | External | Yes; teardown/finally or helper. |
| `packages/messaging/test/domain.synthetic.test.ts` | `tmpdir()/messaging-limits.synthetic.*`, `tmpdir()/messaging-domain-synthetic-*` | External | Yes; teardown/finally or helper. |
| `packages/messaging/test/moderation.synthetic.test.ts` | `tmpdir()/bark-message-moderation-*` | External | Yes; teardown/finally or helper. |
| `packages/messaging/test/repository-parity.synthetic.test.ts` | `tmpdir()/messaging-parity.synthetic.*` | External | Yes; teardown/finally or helper. |
| `packages/paper/test/domain-hardening.synthetic.test.ts` | `tmpdir()/bark-paper-config-*`, `tmpdir()/bark-paper-members-*` | External | Yes; teardown/finally or helper. |
| `packages/project/test/repository-contract.synthetic.test.ts` | `tmpdir()/project-contract-*` | External | Yes; teardown/finally or helper. |
| `packages/project/test/repository.test.ts` | `tmpdir()/bark-project-contract-*`, `tmpdir()/bark-project-reopen-*`, `tmpdir()/bark-project-malformed-*`, `tmpdir()/bark-project-truncated-*`, `tmpdir()/bark-project-version-*`, `tmpdir()/bark-project-unwritable-*`, `tmpdir()/bark-project-roundtrip-*`, `tmpdir()/bark-project-data-*`, `tmpdir()/bark-project-clock-*`, `tmpdir()/bark-project-invalid-replay-*`, `tmpdir()/bark-project-encoding-*`, `tmpdir()/bark-project-clock-reentry-*`, `tmpdir()/bark-project-path-*`, `tmpdir()/bark-project-version-token-*` | External | Yes; teardown/finally or helper. |
| `packages/projection/test/observability.synthetic.test.ts` | `tmpdir()/bark-store-observability-*` | External | Yes; teardown/finally or helper. |
| `packages/projection/test/pipeline-boundaries.synthetic.test.ts` | `tmpdir()/bark-pipeline-boundaries-*`, `tmpdir()/bark-pipeline-registry-*` | External | Yes; teardown/finally or helper. |
| `packages/projection/test/pipeline-store.test.ts` | `tmpdir()/bark-pipeline-*` | External | Yes; teardown/finally or helper. |
| `packages/projection/test/repository-contract.synthetic.test.ts` | `tmpdir()/projection-contract.synthetic-*` | External | Yes; teardown/finally or helper. |
| `packages/projection/test/rpc-record.synthetic.test.ts` | `tmpdir()/bark-rpc-record-*`, `tmpdir()/bark-rpc-record-guards-*` | External | Yes; teardown/finally or helper. |
| `packages/projection/test/source.test.ts` | `tmpdir()/bark-projection-*`, `tmpdir()/bark-projection-torn-*`, `tmpdir()/bark-projection-reload-*` | External | Yes; teardown/finally or helper. |
| `packages/runner/test/durability.synthetic.test.ts` | `tmpdir()/bark-replay-synthetic-*` | External | Yes; teardown/finally or helper. |
| `packages/runner/test/ingest-soak-harness.synthetic.ts` | `tmpdir()/bark-ingest-soak-*` | External | Yes; teardown/finally or helper. |
| `packages/runner/test/ingest-soak.synthetic.test.ts` | `tmpdir()/bark-soak-checkpoint-*` | External | Yes; teardown/finally or helper. |
| `packages/runner/test/market.test.ts` | `tmpdir()/bark-market-*` | External | No; outside A. |
| `packages/runner/test/observability.synthetic.test.ts` | `tmpdir()/bark-observe-store-*` | External | Yes; teardown/finally or helper. |
| `packages/runner/test/replay-scale.synthetic.test.ts` | `tmpdir()/bark-scale-replay-*` | External | Yes; teardown/finally or helper. |
| `packages/runner/test/replay-store.synthetic.test.ts` | `tmpdir()/bark-replay-*` | External | Yes; teardown/finally or helper. |
| `packages/runner/test/runner.test.ts` | `tmpdir()/bark-runner-*` | External | Yes; teardown/finally or helper. |
| `packages/runner/test/scheduler-freshness.synthetic.test.ts` | `tmpdir()/bark-freshness-synthetic-*` | External | Yes; teardown/finally or helper. |
| `packages/runner/test/scheduler.test.ts` | `tmpdir()/bark-sched-*`, `tmpdir()/bark-serve-args-*` | External | Mixed; some scratch directories leak. |
| `packages/runner/test/store-freshness.synthetic.test.ts` | `tmpdir()/bark-store-freshness-*` | External | Yes; teardown/finally or helper. |
| `packages/runner/test/store-index.test.ts` | `tmpdir()/bark-store-*` | External | Yes; teardown/finally or helper. |
| `packages/search/test/privacy-replay.synthetic.test.ts` | `tmpdir()/bark-privacy-projection-*`, `tmpdir()/bark-privacy-search-*` | External | Yes; teardown/finally or helper. |
| `packages/server/test/auth-challenge.synthetic.test.ts` | `tmpdir()/bark-auth-challenge-*` | External | Yes; teardown/finally or helper. |
| `packages/server/test/creator-content-http.synthetic.test.ts` | `tmpdir()/bark-creator-content-http-synthetic-*` | External | Yes; teardown/finally or helper. |
| `packages/server/test/fixtures/launchpad.synthetic.ts` | `tmpdir()/bark-launchpad-synthetic-*` | External | Yes; teardown/finally or helper. |
| `packages/server/test/fixtures/market.synthetic.ts` | `tmpdir()/bark-market-synthetic-*` | External | Yes; teardown/finally or helper. |
| `packages/server/test/health-contract.test.ts` | `tmpdir()/bark-contract-*` | External | No; outside A. |
| `packages/server/test/history-window.synthetic.test.ts` | `tmpdir()/bark-history-window-*` | External | Yes; teardown/finally or helper. |
| `packages/server/test/http-errors.synthetic.test.ts` | `tmpdir()/bark-http-errors-synthetic-*` | External | Yes; teardown/finally or helper. |
| `packages/server/test/http-hardening.synthetic.test.ts` | `tmpdir()/bark-http-hardening-*` | External | Yes; teardown/finally or helper. |
| `packages/server/test/intel.synthetic.test.ts` | `tmpdir()/bark-intel-*` | External | Yes; teardown/finally or helper. |
| `packages/server/test/launches-contract.synthetic.test.ts` | `tmpdir()/bark-launches-contract-*` | External | Yes; teardown/finally or helper. |
| `packages/server/test/listing-http.synthetic.test.ts` | `tmpdir()/bark-listing-http-synthetic-*` | External | Yes; teardown/finally or helper. |
| `packages/server/test/messaging-http.synthetic.test.ts` | `tmpdir()/bark-messaging-http-*` | External | Yes; teardown/finally or helper. |
| `packages/server/test/moderation-http.synthetic.test.ts` | `tmpdir()/bark-moderation-http-synthetic-*` | External | Yes; teardown/finally or helper. |
| `packages/server/test/notify-http.synthetic.test.ts` | `tmpdir()/bark-notify-http-synthetic-*` | External | Yes; teardown/finally or helper. |
| `packages/server/test/observability.synthetic.test.ts` | `tmpdir()/bark-observability-synthetic-*`, `tmpdir()/bark-indexer-freshness-synthetic-*`, `tmpdir()/bark-indexer-fault-synthetic-*` | External | Yes; teardown/finally or helper. |
| `packages/server/test/page-html-contract.test.ts` | `tmpdir()/bark-html-*` | External | No; outside A. |
| `packages/server/test/page-subject.synthetic.test.ts` | `tmpdir()/bark-page-subject-*` | External | Yes; teardown/finally or helper. |
| `packages/server/test/paper-records-http.synthetic.test.ts` | `tmpdir()/bark-paper-http-synthetic-*` | External | Yes; teardown/finally or helper. |
| `packages/server/test/privacy-http.synthetic.test.ts` | `tmpdir()/bark-rights-synthetic-*` | External | Yes; teardown/finally or helper. |
| `packages/server/test/r1-views.synthetic.test.ts` | `tmpdir()/bark-r1-views-*` | External | Yes; teardown/finally or helper. |
| `packages/server/test/rate-limit.synthetic.test.ts` | `tmpdir()/bark-quota-*`, `tmpdir()/bark-rate-record-*` | External | Yes; teardown/finally or helper. |
| `packages/server/test/read-store-performance.synthetic.test.ts` | `tmpdir()/bark-read-perf-*` | External | Yes; teardown/finally or helper. |
| `packages/server/test/search-http.synthetic.test.ts` | `tmpdir()/bark-search-http-synthetic-*` | External | Yes; teardown/finally or helper. |
| `packages/server/test/serve-venues.synthetic.test.ts` | `tmpdir()/bark-serve-unsupported-*` | External | Yes; teardown/finally or helper. |
| `packages/server/test/server.test.ts` | `tmpdir()/bark-server-*`, `tmpdir()/bark-rate-limit-*`, `tmpdir()/bark-rate-limit-synthetic-*`, `tmpdir()/bark-health-*`, `tmpdir()/bark-server-order-*`, `tmpdir()/bark-labels-srv-*`, `tmpdir()/bark-labels-store-*`, `tmpdir()/bark-order-store-*`, `tmpdir()/bark-orders-*`, `tmpdir()/bark-wallet-*`, `tmpdir()/bark-wallet-order-*`, `tmpdir()/bark-wallet-malformed-*`, `tmpdir()/bark-launches-*`, `tmpdir()/bark-markers-*`, `tmpdir()/bark-server-metrics-order-*`, `tmpdir()/bark-unmatched-*` | External | Mixed; some scratch directories leak. |
| `packages/server/test/shutdown.test.ts` | `tmpdir()/bark-shutdown-*`, `tmpdir()/bark-shutdown-synthetic-*` | External | Mixed; some scratch directories leak. |
| `packages/server/test/social-http.synthetic.test.ts` | `tmpdir()/bark-social-http-*` | External | Yes; teardown/finally or helper. |
| `packages/server/test/surface-contract.synthetic.test.ts` | `tmpdir()/bark-surface-*`, `tmpdir()/bark-read-unavailable-*`, `tmpdir()/bark-replay-cursor-*`, `tmpdir()/bark-replay-health-*`, `tmpdir()/bark-health-freshness-*`, `tmpdir()/bark-health-unavailable-*`, `tmpdir()/bark-health-recency-*` | External | Yes; teardown/finally or helper. |
| `packages/server/test/wallet-tracking-http.synthetic.test.ts` | `tmpdir()/bark-tracking-http-synthetic-*` | External | Yes; teardown/finally or helper. |
| `packages/server/test/webhooks-http.synthetic.test.ts` | `tmpdir()/bark-webhooks-http-synthetic-*` | External | Yes; teardown/finally or helper. |
| `packages/stream/test/backfill-run.test.ts` | `tmpdir()/bark-backfill-*` | External | Yes; teardown/finally or helper. |
| `packages/support/test/audit.test.ts` | `tmpdir()/support-audit-*` | External | Yes; teardown/finally or helper. |
| `packages/support/test/repository-parity.synthetic.test.ts` | `tmpdir()/support-parity.synthetic.*` | External | Yes; teardown/finally or helper. |
| `packages/support/test/repository.test.ts` | `tmpdir()/support-*` | External | Yes; teardown/finally or helper. |
| `packages/support/test/retention-policy.synthetic.test.ts` | `tmpdir()/bark-retention-policy-synthetic-*` | External | Yes; teardown/finally or helper. |
| `packages/support/test/secret-boundary.test.ts` | `tmpdir()/support-secrets-*` | External | Yes; teardown/finally or helper. |
| `packages/support/test/state-store-properties.synthetic.test.ts` | `tmpdir()/support-property-*`, `tmpdir()/support-journal-property-*`, `tmpdir()/support-competing-*` | External | Yes; teardown/finally or helper. |
| `packages/telemetry/test/product-analytics.synthetic.test.ts` | `tmpdir()/bark-analytics-*` | External | Yes; teardown/finally or helper. |
| `packages/telemetry/test/product-sinks.synthetic.test.ts` | `tmpdir()/bark-product-sink-*` | External | Yes; teardown/finally or helper. |
| `packages/venues/test/watchlist-identity.synthetic.test.ts` | `tmpdir()/bark-synthetic-watchlist-*` | External | Yes; teardown/finally or helper. |

**T3 follow-up (package tools outside A):** retain the golden-update modes as explicit reviewed regeneration operations; ensure normal runner commands have `UPDATE_GOLDEN` unset. Lane B should keep recorded localnet evidence outside the checkout by default and reserve its tracked canonical fixture rewrite for a distinct explicit reviewed update operation. Round-3 CLI tools should use explicit external output/cache/state/label paths in runner invocations (especially tracked root `labels.jsonl`) and move incidental defaults to documented scratch output, preserving caller-owned user state. The listed outside-A test cleanup leaks are off-tree rather than a cause of S109; register teardown for those in their owner lane. Existing ignored browser screenshots and build artifacts need no move. Normal lane-A package writer tests already use external temporary directories; the labels store test has five missing cleanup registrations in its baseline (not an observed dirty-tree cause). Do not redirect authoritative durable repositories to temp paths.

## S132 changes and residual risk

| New or revised tool/test | Path written | Ignored? | Cleanup |
| --- | --- | --- | --- |
| `scripts/runner-preflight.mjs` / `packages/indexer/test/runner-preflight.synthetic.test.ts` | No file writes; reads porcelain status and outputs to stdout | N/A | No writes or deletes; no optional Git index refresh |
| `packages/eval/test/tree-hygiene.synthetic.test.ts` | `tmpdir()/bark-tree-hygiene-*/checkout/` (materialized HEAD, ignored build artifacts and local workspace links), external `outside-*` scratch dirs, one transient `hygiene-probe.synthetic.json` | Outside | `after` and `finally` remove all test-owned paths; uses existing index read-only, does not clone or mutate Git metadata |
| `packages/labels/test/store.test.ts` (revised) | `tmpdir()/bark-labels-*/` | Outside | All fixture paths now register `t.after` at creation; five previously leaked dirs are covered |

The isolated checkout regression exercises the lane-A writing modes through
actual offline package harnesses (labels, lifecycle, projection, stream and eval),
including the synthetic injected transport for recording. It verifies clean
porcelain status before and after each mode, an empty outside scratch directory,
and that a known synthetic dirt probe is detected without being altered. It
uses `git archive HEAD` with a read-only existing index in lieu of a Git-writing
clone. The runner starts with no staged changes; the isolation test requires
that the source index match HEAD. The source worktree itself may be dirty while
running tests. Existing scripts that are owned by another lane are inventoried,
not patched here. No live RPC, mainnet data or funds are involved.

A real interruption of the *parent* process (SIGKILL, host failure) cannot
execute `finally` or `t.after`. The hygiene guarantee for such failures is the
external scratch boundary plus a preflight before any new prompt. For existing
in-place mutations or explicit retained tracked evidence, the T3 actions in the
inventory are still needed. No classification automatically authorizes deletion.
