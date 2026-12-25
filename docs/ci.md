# CI checks and review artifacts

This is the required-check policy for reviewing the private draft stack, not a
claim about the repository's current GitHub branch-protection settings. No PR is
authorized for merge, including after all CI jobs pass.

## Automatic workflow

[.github/workflows/ci.yml](../.github/workflows/ci.yml) runs on pull requests
(activity types `opened`, `synchronize`, `reopened` and `labeled`), pushes to
main, a nightly schedule (`cron: "17 1 * * *"`, 01:17 UTC) and manual
dispatches (`workflow_dispatch`, without inputs). It has eight jobs: `changes`
picks the tier, `light` runs the light gate subset, four jobs (`build`, `unit`,
`system`, `gates`) each have a Node 22 and a Node 24 leg, `shards` runs the
gates on parallel machines (see [Gate shards](#gate-shards-ci-30)), and
`CI result` combines them. Every run that is not label-only reports the same
eleven check names: `changes`, `light`, `build (22)` ... `gates (24)` and
`CI result`, plus one `shards (<node>, <shard>)` check per shard that ran. Which
legs do work depends on the tier (see [Two tiers (t296)](#two-tiers-t296);
earlier: owner pick Q3 of 9 Dec 2026 late, CPU plan B of 10 Dec 2026, ci-05;
T3 decisions t226 and t229 of 11 Dec 2026 and t247 of 12 Dec 2026).

Since the bark-recon import (#102, merge commit `99f9e652`) BLOOM `main` is the
single trunk. Before t226 a full run on a pull request was keyed on the head
branch `frontier/round3b-2026-12` (the old bark-recon trunk); that branch name
is no longer special.

| Run | Tier | Checks that do work | Synthetic performance measurement |
| --- | --- | --- | --- |
| Pull request that changes only light-eligible Markdown, without `full-ci` | light | `changes` (classifier), `light`, `CI result` | no |
| Any other pull request without `full-ci`, draft or not | heavy | `changes` (classifier), `build (22)`, the Node 22 `shards`, `gates (22)`, `CI result` | no (`BARK_PERF_RUN=0`) |
| Pull request labelled `full-ci`, draft or not | full | `build`, `system` (e2e script only), `shards` and `gates` on 22 and 24, `CI result` | yes (`BARK_PERF_RUN=1`) |
| Push to `main` | full | as for `full-ci` | yes |
| Nightly schedule, manual dispatch | full | as for `full-ci`, plus `unit (22)`, `unit (24)` and `system`'s `npm run test:system` | yes |
| Label-only run: a `labeled` event that adds any label other than `full-ci` | none | none: all seven jobs skip at the job level | no |

A check that does no work skips every step and reports success; `changes` on a
full run reports success without running the classifier (its output is `full`).

The workflow-level variable `BARK_CI_TRUNK` (`ci.yml:43`) is `1` on a full run:
when the event is not `pull_request`, or when
`contains(github.event.pull_request.labels.*.name, 'full-ci')`. Any event other
than `pull_request` counts as a full run, so a new trigger means more work, not
less. The `changes` job's `tier` output (`ci.yml:52-53`) is `full` when
`BARK_CI_TRUNK` is `1`, and otherwise what `scripts/ci-tier.mjs` prints for the
pull request's base and head SHAs (`ci.yml:70-72`). Every step's `if:` in
`light`, `build`, `unit`, `system` and `gates` reads that output, and the `gates`
and `light` aggregate steps pass `BARK_PERF_RUN` from `BARK_CI_TRUNK`. A leg
that does no work skips each of its steps, and GitHub reports a job whose steps
were all skipped as a success (expected GitHub behaviour; observed on this
repository for the light-run legs since ci-05).

The run mode changes only when `full-ci` is added to a pull request (`labeled`,
a full run starts). A `labeled` event for any other label changes
nothing, so it must not start a run that does work. GitHub cannot filter
`labeled` by label name in the trigger, so the workflow handles it in two
places:

- Each of the seven jobs has one job-level condition
  (`ci.yml:48,77,121,159,197,237,318`):
  `github.event.action != 'labeled' || github.event.label.name == 'full-ci'`
  (for `CI result` inside `always() && (...)`). On a label-only run every job
  skips before it takes a runner. A matrix job skipped at the job level is not
  expanded, so its skipped check is reported under the bare job name (`build`,
  `unit`, `system`, `gates`), never under one of the eight `(22)`/`(24)` names.
  `light` and `CI result` take their check names from a one-entry matrix
  (`name: ${{ matrix.check }}`), for the same reason: skipped at the job level
  they do not report `light` or `CI result`, so a label-only run cannot replace
  a real result of either required check on the same head (expected GitHub
  behaviour, not yet observed for these two names). `changes` keeps its plain
  name; nothing requires it from another run. On every other run the condition
  is true, all jobs start, and the per-step conditions choose the layout (the
  `matrix` context is not available at the job level).
- The concurrency group of a label-only run is `ci-label-<run id>`, a group
  of its own, so it never cancels, or queues behind, the pull request's real
  run (see ci-03 below). Without this, adding a status label such as
  `in-progress` would cancel the run in progress and leave the head with no
  result.

`unlabeled` is not a trigger: removing `full-ci` only means a later push gets a
light or heavy run.

Each leg that does work checks out main and then the event SHA with full Git
history and no persisted checkout credentials, verifies the base ref, sets up
Node with npm's lockfile-keyed download cache, checks the lockfile before
installation and runs `npm ci`. The four matrix jobs then build the whole
workspace; `light` compiles only `packages/support` (and the projects it
references) with `node_modules/.bin/tsc -b packages/support`, because the
secret scan and the privacy data map import its compiled detectors. Installed
dependencies are not shared between jobs; caching downloads does not replace the
locked install. Compiler output is not shared either, except that the shards
start from the output of an earlier `main` build
(see [Build cache](#build-cache-ci-32)).

| Job | Required check names | Work after the common setup | Does work on |
| --- | --- | --- | --- |
| changes | `changes` | `node scripts/ci-tier.mjs --base <PR base SHA> --head <PR head SHA>` into the job output | pull requests without `full-ci` (on full runs it only reports `full`) |
| light | `light` | `tsc -b packages/support`, then `node scripts/check-all.mjs --tier light` with the same variables as `gates` | the light tier |
| build | `build (22)`, `build (24)` | `npm run typecheck` | Node 22 on heavy and full runs; Node 24 on full runs |
| unit | `unit (22)`, `unit (24)` | `npm test` | the nightly schedule and manual dispatches |
| system | `system (22)`, `system (24)` | `node scripts/e2e.mjs` on full runs; `npm run test:system` on the nightly schedule and manual dispatches | full runs |
| gates | `gates (22)`, `gates (24)` | Full `npm run check`, with the event's base for the commit-scope gate; advisory synthetic performance measurement on full runs only | Node 22 on heavy and full runs; Node 24 on full runs |
| CI result | `CI result` | `node scripts/ci-tier.mjs --result tier=... changes=... light=... build=... unit=... system=... gates=...` | every run that is not label-only, also after a failed or cancelled job |

On a heavy run, and on every full run, the workspace, system and offline
end-to-end suites run inside `gates`: `npm run check` runs its `system tests`,
`e2e dry run` and `unit tests` gates (`scripts/check-all.mjs:76-78`; the e2e
script runs dry unless `--live` is given), and since ci-04 it runs every gate
even after one fails. Typechecking is not one of its gates, so `build (22)`
works on every heavy and full run.

**Test worker cap (ci-06, 10 Dec CPU plan C).** Every `node --test` command
that runs more than one file passes `--test-concurrency=4`: `npm test` and
`npm run test:system` in the root `package.json`, and the multi-file selftest
gates in `scripts/check-all.mjs`. Without it Node starts one worker per CPU
minus one (15 on the 16-CPU netcup host) per run, and parallel queue agents and
CI jobs overload the host. Node refuses `--test-concurrency` in `NODE_OPTIONS`
(exit 9), so the cap lives in the commands. The `api-docs selftests` gate keeps
its old form because `scripts/api-docs-gate.synthetic.test.mjs` pins it; with
three files it never starts more than three workers anyway.

## Two tiers (t296)

T3 decision t296 (13 Dec 2026, under Charlie's t227u "fix the CI load"; research
option O3, item ci-07) splits CI by what a pull request touches. Measured on
13 Dec (run 49146929372): a full run was 8 jobs and about 63 runner-minutes
(gates 21-25 minutes per leg, unit about 5, system about 2.5, build about 1.3),
and a pull request waited 50-150 minutes, mostly in the runner queue.

**What each tier runs.**

- **light**: a pull request whose changed files (`git diff --name-only
  --no-renames <base>...<head>`) are all light-eligible Markdown. The `light`
  job installs, compiles `packages/support` and runs
  `node scripts/check-all.mjs --tier light`: the gates named in `LIGHT_GATES`
  (`scripts/check-all.mjs`), with the same commands, order and keep-going
  summary as the full list. No build, typecheck or test suite runs, because a
  Markdown file that no test, build or heavy gate reads cannot change their
  results.
- **heavy**: every other pull request without `full-ci`, and every case the
  classifier is unsure about: `build (22)` and `gates (22)`, as before ci-07
  (t247).
- **full**: a pull request labelled `full-ci`, a push to `main`, the nightly
  schedule and a manual dispatch: `build`, `system` and `gates` on Node 22 and
  24, with the perf measurement. The nightly schedule and a manual dispatch
  also run `unit` on both Node versions and `system`'s `npm run test:system`.

**Why `unit` and `test:system` moved to the nightly run.** `gates`' `npm run
check` already runs `npm test` (its `unit tests` gate) and `npm run
test:system` (`system tests`), plus the e2e dry run. On every full run the
direct `unit` jobs and `system`'s `test:system` step repeated that work on the
same Node versions. They now run once a day on the schedule (and on a manual
dispatch), where a direct suite failure is still reported under its own check
name. `system` keeps the real `node scripts/e2e.mjs` on every full run; the
aggregate only runs it with `--dry-run`. The local aggregate (`npm run check`)
is unchanged and still runs every gate and suite.

**Merge rule** (what the queue runner and the merge pattern read; GitHub
branch protection is not changed by this item):

- light pull request: `light` and `CI result` green on the reviewed head;
- ordinary (heavy) pull request: `build (22)`, `gates (22)` and `CI result`
  green on the reviewed head;
- `full-ci` pull request: `build`, `system` and `gates` on 22 and 24 and
  `CI result` green on the reviewed head from a full run; `unit` is not
  required (it does no work on a pull request);
- `main` pushes and the nightly schedule run everything; a failure that only
  Node 24, the direct suites or the real e2e run shows first appears there.

Money, protected and gate changes still get `full-ci` before merge (t247). Do
not treat a missing, incomplete, stale or cancelled job as success, and do not
count a skipped job that the tier needs: on a light or heavy run most checks
succeed without doing anything, which says only that the leg was not needed,
not that Node 24 or a direct suite passed. The PR event SHA is the checked-out
revision; the separately fetched main ref is for the history and diff-based
checks. The event's PR base SHA (or the before SHA on a push, or `origin/main`,
the fetched main ref, on a schedule or manual dispatch, which have neither) is
used for commit-scope validation. The secret scan keeps the fetched main ref as
its base on a pull request, a schedule and a manual dispatch; on a push the step
passes `BARK_SECRET_SCAN_EVENT` and the before SHA (`BARK_SECRET_SCAN_BEFORE`),
and it reads the pushed commits instead, failing closed if no range resolves
([secret-scan runbook](runbooks/secret-scan.md)). The local aggregate still
exercises its complete gate list, including deliberate additional workspace,
system and offline E2E checks. Splitting CI does not remove coverage from the
local aggregate.

**`CI result`** (`ci.yml:315-332`) needs every other job and runs after a
failure too (`always()`, except on label-only runs). Its one step fails unless
`changes` succeeded, the tier is `light`, `heavy` or `full`, the jobs that tier
needs succeeded (light: `light`; heavy: `build`, `shards`, `gates`; full:
`build`, `system`, `shards`, `gates`, `unit`), and no job failed or was cancelled. It prints the
tier and every job's result. A skipped job counts as success only when the tier
does not need it.

**The classifier** (`scripts/ci-tier.mjs`, pure Node, no dependencies, no
network) prints `tier=light` or `tier=heavy`; the `changes` step appends that
line to `$GITHUB_OUTPUT`. It fails closed: an empty diff, a malformed or
unknown ref, a git failure or output it cannot parse gives `heavy`, with the
reason on stderr, and the script still exits 0 (a classifier problem costs
runner time, never coverage). Renames count as a deletion plus an addition, so
moving a file out of `scripts/` into `docs/` is heavy. A path is light-eligible
(`lightEligible`) only when it is a plain `*.md` path under `docs/` or at the
repository root, outside `docs/audit/`, `docs/review/` and `docs/frontier/`,
without `protected-changes` in it, and not in `HEAVY_READ_DOCS`: the docs that
a gate outside `LIGHT_GATES` reads, listed per gate in `HEAVY_GATE_DOCS` (a
trailing slash covers a folder that gate walks). Every `GATES` name is in
exactly one of `LIGHT_GATES` and `HEAVY_GATE_DOCS`
(`scripts/ci-tier.synthetic.test.mjs` and `selftest`), so a new gate cannot
stay out of the light tier without stating which docs it reads. The
bark-queue runner keeps its own copy of the rule, which may only be stricter.

The heavy-read list was derived on 13 Dec 2026 from each gate's script and a
traced run of every gate (every Markdown file and folder each gate process
opened). In short: the unit tests read `docs/gates.md`, `docs/env.md`,
`docs/lifecycle.md`, `docs/api-launchpad.md`, `docs/embed-widget.md`,
`docs/frontier-todos.md`, `docs/runbooks/alerts.md` and the `docs/eval/`,
`docs/evidence/`, `docs/fixtures/`, `docs/oracles/` and `docs/recon/` folders;
the system tests walk `docs/recon/` and `docs/evidence/`; `selftest` mutates
`docs/research/bark-map.md`, `docs/serve.md`, `docs/routes.md`,
`docs/package-index.md`, `docs/state-of-the-project.md` and
`docs/frontier-todos.md`; the documentation selftests read
`docs/package-index.md`, `docs/state-of-the-project.md` and `docs/recon/`; the
remaining build-dependent gates read `docs/env.md`, `docs/routes.md`,
`docs/serve.md`, `docs/api-changelog.md`, `docs/embed-widget.md`,
`docs/runbooks/alerts.md`, `docs/bark/recon-import/combined-gate-scope.md` and
`docs/eval/`. `README.md` stays light: `selftest` mutates two of its strings,
and the light `counts` and `index` gates pin both exactly. The gates that read
every Markdown file (licences, SBOM, secret scan, forbidden sources, URLs,
findings references) are all light.

**LIGHT_GATES** are the fast tree-wide gates that need no `npm run build`
output: `test-reporter-pinned`, `lockfile integrity`, `compliance-sites`,
`commit scope`, `runtime dependencies`, `licences and notices`, `SBOM`,
`secret scan`, `forbidden sources`, `claims`, `index`, `package READMEs`,
`counts`, `frontier TODO registry`, `test TODO registry`, `history pins`,
`history pins self test`, `workspace graph`, `protected-regions`,
`audit-status`, `R3 audit status`, `project docs`, `privacy data map`, `map`,
`serve doc`, `commands doc`, `api-docs`, `plan`, `blockers`, `sources`, `urls`,
`findings refs`, `ranks`, `ledger refs`, `matrix`, `verification index` and
`unverified`. Each was run without any build output on 13 Dec 2026; only
`secret scan` and `privacy data map` need compiled code, from `packages/support`,
which the light job compiles. `protected-regions` dominates the run time.

**Runner time.** A light pull request does about 7-11 runner-minutes of work
instead of about 26: on 13 Dec 2026 on netcup, without any build output,
`tsc -b packages/support` took 27 s and `check-all.mjs --tier light` 9 min 1 s
(all 37 gates ok) at a load average of 30-41 on 16 CPUs, 5 min 49 s in an
earlier run at lower load; `protected-regions` took 423 s of it, the rest
under 2 minutes together. A heavy pull
request is unchanged at about 26; a full run drops from about 63 to about 52
runner-minutes, plus one nightly run with `unit` (about 63) a day. Each
check that does no work still needs a free runner for a few seconds, so it can
wait in the runner queue. A label-only run takes no runner.

Every automatic and manual job runs on the standard GitHub-hosted runner,
`runs-on: ubuntu-latest`. BLOOM became a public repository on 15 Dec 2026
(Charlie t251u), and standard hosted runners are free and unlimited for a
public repository, so the netcup self-hosted move of 7 Dec 2026 (made when the
private repository's hosted minutes were exhausted) is reversed; job names, and
so the required check names, are unchanged. Only the standard runner is allowed:
larger runners are billed, and a self-hosted runner on a public repository
would run pull request code on the server. The local workflow schema pins the
exact scalar `ubuntu-latest` for every job: a job that goes back to a
self-hosted runner, uses a larger or other image or a label array, or loses its
`runs-on` field fails the schema check. The standard runner limit on a
GitHub Pro plan was 40 concurrent jobs when this was written (15 Dec 2026; a plan limit that the repository does not pin).

**Commit-scope areas on a hosted runner (ci-20).** The commit-scope gate checks
each commit's paths against the areas its queue item declared, and the pull
request under check must not be able to edit them. A hosted runner cannot read
the queue runner's file on the server, so the queue runner publishes the same
TSV to the `queue-areas` branch of this repository (file
`commit-scope-areas.tsv`), and a CI run reads it from the remote-tracking
ref `refs/remotes/origin/queue-areas` that its checkout fetched (every branch,
`fetch-depth: 0`), never from the pull request's own tree. A missing ref or
file fails the gate. `BARK_COMMIT_SCOPE_AREAS_FILE`, when set, still wins, so a
self-hosted runner service keeps working. The branch holds ids and paths only.

**Trust model of the queue-areas branch.** Write access to the repository is not trust here: the queue agents push with the same GitHub identity as the publisher, so anyone who can push a branch could rewrite queue-areas. The areas are therefore signed. The publisher (~/bin/publish-queue-areas.sh on the queue host, run every minute from cron, fast-forward pushes only) signs each TSV it publishes with an Ed25519 key that only the queue host's bark user can read (mode 600 under that user's home, which the agent and runner accounts cannot enter), and commits the signature beside it as commit-scope-areas.tsv.sig: base64 of the signature over the line bark-queue-areas/v1 and a newline followed by the exact TSV bytes. In CI, scripts/check-commit-scope.mjs verifies that signature against the public key pinned in the script itself (AREAS_VERIFY_KEY), never a key taken from the branch or the pull request's tree, and a missing, malformed or invalid signature fails the gate. Rewriting the branch therefore cannot widen an item's areas; changing the pinned key or the verification is a change to the checker, which is a reviewed code change as it always was. What a branch writer can still do is replay an older signed TSV, which can only drop items added since (their commits then fail) or restore areas an item had earlier; the branch should still never be a pull request branch and should get a branch ruleset (no deletion, no force-push) in the repository settings. Rotating the key: generate a new pair on the queue host, change AREAS_VERIFY_KEY in a reviewed pull request, and let the publisher re-sign. Roll-out order: the branch exists and the publisher signs before a workflow that reads it merges. A queue item shows up on the branch within a minute of being added, and a pull request whose commit names an item that is not on the branch yet fails the gate until it is.

The workflow uses read-only repository permissions; normal checkout,
setup-node caching and report upload are GitHub Actions infrastructure.
No deploy, secret input, wallet, funded action or public-data probe runs
automatically. No mainnet access is permitted.

**Superseded runs (ci-03).** On 9 Dec 2026 02:20 the netcup CI queue was
measured: since 8 Dec 18:00 the median bark-recon job waited 65 minutes to
start (max 330) but ran for 3.5 minutes, and 14 of 18 queued runs were for
commits already replaced on the same PR (12 of them PR #10). So the workflow
sets `concurrency` with group `ci-<pull request number>` on a pull request and
`ci-<ref>` otherwise, and
`cancel-in-progress: ${{ github.event_name == 'pull_request' }}`: a newer
commit on a PR (or a newer event that changes its mode, such as
adding `full-ci`) cancels that PR's
older run, while a running push-to-`main` or manual-dispatch run is never
cancelled (GitHub's documented concurrency behaviour, not tested here: `main`
pushes, and dispatches of one branch, then run one at a time, and a newer
waiting run replaces an older one that has not started). A label-only run (see
above) uses `ci-label-<run id>` instead (`format()` in the group expression,
`ci.yml:22-24`), so it touches no other run. The schema pins exactly this
block; a cancelled run is evidence for nothing and never counts as a pass.

**Every gate runs (ci-04).** `scripts/check-all.mjs` (`npm run check`) no
longer stops at the first failing gate. A full run and a `--from <gate>` run
both execute every selected gate in order, print `ok` or `FAIL` (with the last
25 output lines) per gate, and record each as `pass` or `fail` in
`dist/gate-summary.json`. The summary's status stays `running` until the last
gate ends, then becomes `failed` if any gate failed; the run exits 1 and its
last stderr line is `failed: <name>, <name>, ...`, every failed gate in order.
A red gate, such as `protected-regions` on the trunk on 9 Dec 2026, no
longer hides the 41 gates after it. A failed run now takes as long as a
passing one, and one gate's failure can leave state that fails a later gate.
In CI each shard has 30 minutes, and the `gates` legs, which only read the
results, have 10. (Before ci-30 one `gates` leg ran every gate and had 60, owner
decision on #69, 9 Dec 2026.) A shard cut off at the limit uploads no result, so
each of its gates fails in the `gates` leg.

**Nightly full run and browser tests (ci-05, ci-07).** Since ci-07 the
workflow has a `schedule:` trigger (`cron: "17 1 * * *"`, `ci.yml:10-11`), so the
nightly full run, with the direct `unit` and `test:system` suites, runs from the
repository on the default branch `main` (GitHub's documented schedule
behaviour; not yet observed on this repository). A manual dispatch is also a
full run and runs the same work. Before ci-07 the nightly run was a manual
dispatch. Before the import it was a dispatch of the bark-recon trunk
(`gh workflow run ci.yml -R cffbarkman-oss/bark-recon --ref frontier/round3b-2026-12`,
from a T3 cron job on netcup at 03:30 Europe/Stockholm). Since the import the
trunk is BLOOM `main`, which carries this workflow with its
`workflow_dispatch` trigger, so the matching dispatch is
`gh workflow run ci.yml -R cffbarkman-oss/BLOOM --ref main`. The cron job lives
on the host, not in the repository, and no gate checks it; whether it has been
moved to BLOOM `main` is **unverified** here. With the schedule in place that
cron dispatch is redundant; removing it is a host change outside this
repository. The browser tests
(`npm --prefix apps/web run test:browser`) belong to full runs only (owner
pick Q2 C of 10 Dec 2026), but they are not in the workflow yet: they need a
browser download, which comes in its own supply-chain-checked pull request.

## Gate shards (ci-30)

Until ci-30 one machine per Node version ran all gates of
`scripts/check-all.mjs` in a row. `scripts/gate-shards.mjs` now spreads them:

| Shard | Gates |
| --- | --- |
| `unit-1` ... `unit-6` | `unit tests`, one part of the test files each (`BARK_TEST_SHARD`, `scripts/test-shards.mjs`) |
| `selftest` | `selftest`, which edits tracked files while it runs |
| `audit`, `cli` | the slow gates that must run alone on their machine |
| `scan` | the slow gates that read the whole tree, at once (`secret scan`, `recon-fence-sites` and others) |
| `pool` | every other gate, up to four at once where `POOL_SAFE_GATES` allows it; also any gate nobody placed |
| `perf` | `perf-budgets` alone, on full runs only; on a heavy run it reports `not-run` in `cli` |

Each shard uploads `dist/gate-shard.json`: status and time per gate, and for a
failed gate the excerpt that its own job log shows. `gates (22)` and `gates (24)`
start no gate. They read these files and print, in `GATES` order, what one
`npm run check` prints, with the same `failed:` line, summary and exit code. A
gate passes there only with exactly one valid result from its shard, Node version
and run mode. The six unit parts must also name the same file list and add up to
it. A shard that crashed, was cancelled or is missing therefore fails its gates.

A shard with a failed gate is red too, so "Re-run failed jobs" runs those gates
again and judges them again. Locally nothing changes: `npm run check` still runs
every gate on one machine. To repeat one shard after a build:
`node scripts/gate-shards.mjs run unit-2`.

A checkout that stalls (under 1000 bytes/s for 20 s) fails and
`actions/checkout` tries again, up to 3 times (`GIT_HTTP_LOW_SPEED_LIMIT` and
`GIT_HTTP_LOW_SPEED_TIME` in `ci.yml`), so one hung fetch does not hold the run.

To add a shard, change the plan in `scripts/gate-shards.mjs` and the two matrix
lists in `ci.yml`. The workflow schema fails until they are equal.

## Build cache (ci-32)

Every shard needs the compiled workspace. Compiling it from nothing takes 35 to
60 seconds per machine. So a push to `main` saves the output of its `build (22)`
job in the GitHub Actions cache, and each shard restores the newest one before
`npm run build`. That build is an incremental `tsc -b`: it compares the content
hash of every source and compiles only what differs.

| Question | Answer |
| --- | --- |
| Who writes the cache? | Only `build (22)` of a push to `main`. A pull request never saves one. |
| When is it not used? | The key holds the lockfile and every `package.json` and `tsconfig.json`, so a change to one of these starts from nothing. |
| Who reads it? | Only `shards`. `build`, `unit` and `system` always compile from nothing. |
| What if it is stale or wrong? | Every gate of that shard fails. `build` publishes a digest over the path and content of every output file, each shard takes the same digest before its gates start, and the `gates` leg compares them. |

`scripts/build-cache.mjs prepare` readies a restored tree: it drops the output of
a project that has a file no present source explains, and sets file times so that
`tsc -b` never trusts an old timestamp. If the digest check ever fails on a
correct tree, change `tsc-build-v1` in the key (`ci.yml` and
`scripts/ci-workflow-schema.mjs`) to start again from nothing.

## Self-hosted runner execution policy (9 Dec 2026)

**Superseded for BLOOM on 15 Dec 2026 (ci-20).** BLOOM's jobs now run on
`ubuntu-latest`, so the host observations below no longer describe where
BLOOM pull request code runs. The section stays as the record of the earlier
setup (the bark-recon runners, which stay on the server, keep the same
exposure).

Recorded on 9 Dec 2026 from the workflow files at commit `97d64975`; line
references updated for the ci-03 concurrency block, the ci-05 run layout and
the ci-bloom-main-trunk-mode job conditions, the ci-07 tiers and the gates-04b
`mutations` lane. This
section describes what the repository shows. It is not a security review, and
it does not say the runner host is safe for untrusted code. Same-model review
only; not an audit; nothing here is cleared for real funds.

**Which jobs run there.** All eleven automatic check runs (`changes`, `light`,
the `build`, `unit`, `system` and `gates` jobs on Node 22 and 24, and
`CI result`) and the three dispatch-only jobs `localnet`, `capture` and `drift`
declared `runs-on: [self-hosted, linux, x64, netcup]` until ci-20 (all of them, `changes`, `light` and `CI result` included, now declare `runs-on: ubuntu-latest`, as does the later dispatch-only `mutations` job)
(`.github/workflows/ci.yml:49,78,122,160,198,238,319`;
`.github/workflows/ci-optional.yml:26,54,90,126`). The workflow schema pins that
label array (`scripts/ci-workflow-schema.mjs:95-99`). No job runs on a
GitHub-hosted image. A leg that does no work (ci-05, ci-07) still takes a
runner for the few seconds it needs to report success; a label-only run skips
its jobs before they take a runner.

**PR code runs on the host.** On a `pull_request` event each automatic job
that does work (`changes`, then `light` on a light run, `build (22)` and
`gates (22)` on a heavy run, `build`, `system` and `gates` on both Node versions
on a full run, and `CI result`) checks out the event's merge commit (GitHub's
merge of the PR into its base, `refs/pull/<n>/merge`; for example
`.github/workflows/ci.yml:135-140`) and then runs the PR's own code on the
netcup host: `changes` runs the PR's `scripts/ci-tier.mjs` and `CI result` runs
it again in `--result` mode, so a PR can change how its own tier is chosen or
judged (the schema gate fails such a PR on a heavy run, after the fact; review
and the owner's merge are the guard). Skipping legs changes how often PR code
runs, not what it can reach: `gates (22)` alone installs, builds and runs the
full aggregate, which runs the same suites.

- `npm ci` with the PR's lockfile, including the install scripts of its
  dependencies (`ci.yml:105,150,188,226,266`);
- the PR's build, `npm run build` (`ci.yml:152,190,228,268`), or on a light
  run `tsc -b packages/support` (`ci.yml:109`);
- its tests: `npm test` (`ci.yml:192`), `npm run test:system` and
  `node scripts/e2e.mjs` (`ci.yml:230,232`);
- the full aggregate `npm run check` (`ci.yml:272`), which includes the
  `selftest` gate (`scripts/check-all.mjs:71`), or on a light run
  `check-all.mjs --tier light` (`ci.yml:111`), which does not. `selftest`
  corrupts tracked files of the checkout in place and restores them in a
  `finally` block (`scripts/selftest.mjs:9-11,50-68`). A job killed between the write and the
  restore can leave a mutated checkout on the host.

On a pull request the jobs come from the workflow file in the PR's own
revision, so a PR that edits `.github/workflows/*.yml` runs its edited jobs
(GitHub's documented `pull_request` behaviour; not tested here:
**unverified**). The schema gate (`scripts/ci-workflow-schema.mjs:333-352`,
run by `scripts/verify-index.mjs`) then fails the `gates` job, but only after
the changed jobs have run. The gate detects a changed workflow; it does not
stop that workflow from running. It does so only for a PR that does not also
change the gate: the `gates` job runs the PR's own scripts
(`scripts/verify-index.mjs:17` imports `scripts/ci-workflow-schema.mjs`), that
script is not a protected region, and the repository has no `CODEOWNERS` file.
The gate catches an accidental workflow change; the guard against a deliberate
one is review and the owner's merge.

**What PR code can reach.** The repository limits the job token to
`permissions: contents: read` (`ci.yml:13-14`; `ci-optional.yml:20-21`). Beyond
the token, a job's processes run with the runner account's own rights: the
files that account can read, the network, the npm download cache that
`actions/setup-node` keeps on the host (for example `ci.yml:143-147`), and any files left in
the runner's work directory by earlier jobs. A self-hosted runner does not
start each job on a clean machine. The repository does not describe the host
side.

Host observation, 9 Dec 2026 02:30 (process list and systemd units on
netcup; not pinned by the repository and not re-checked by any gate; the host
can change without a PR): both bark-recon runners, `netcup-recon` and
`netcup-recon-2`, run as the `bark-ci` account from
`/srv/actions-runners/bark-recon` and `/srv/actions-runners/recon-2`. Each
service's systemd drop-in sets `User=bark-ci`. They moved there from the
`bark` account at 02:13 on 9 Dec 2026 (owner decision of 9 Dec 2026 02:00,
bq2-004). `bark-ci` has no sudo rights, and `/home/bark` is mode 700, so a job
cannot read the files of the `bark` account that runs the Bark queue. PR code
still reaches everything `bark-ci` can read, the network, the shared npm and
tool caches, and files left in the runner's work directory by earlier jobs,
and it shares the host's CPU, memory and disk with the queue. The runner
services also set `BARK_COMMIT_SCOPE_AREAS_FILE` to
`/srv/bark-queue/commit-scope-areas.tsv` (owner decision A7 of 8 Dec 2026
evening), so every job inherits that variable although no workflow `env` sets
it. It is not a credential, but it is job environment that the workflow files
do not show; no script on this commit reads it. Which runner takes a given
job, and each runner's registered labels, are **unverified**.

Host observation, 9 Dec 2026 (file owners and modes by `stat`, service users by
`systemctl show`, `sysctl kernel.yama.ptrace_scope`; no file contents read; not
pinned by the repository and not re-checked by any gate): the `bark-ci`
isolation protects `/home/bark`, but not the runners from the jobs they run.

- The BLOOM runner `netcup-bloom` also runs as `bark-ci`, from
  `/srv/actions-runners/BLOOM` (drop-in `20-bark-ci.conf`, `User=bark-ci`). All
  three runners share that one account.
- In all three runner directories (`bark-recon`, `recon-2`, `BLOOM`) the
  registration files `.credentials_rsaparams` (mode 600), `.credentials` and
  `.runner` (mode 664), the runner binaries (`bin/Runner.Worker`) and the tool
  cache (`_work/_tool`) are owned by `bark-ci`, the account the jobs run as.
- So code in a bark-recon PR (its `npm ci` install scripts, build or tests) can
  read the registration key of any of the three runners, BLOOM's included, and
  act as that runner; and it can rewrite the runner binaries or the
  `actions/setup-node` tool cache that later jobs run, including `push`-to-`main`
  and dispatch jobs. A PR job can therefore change what later trusted jobs run.
- `kernel.yama.ptrace_scope` is `0`, so job code can attach to and read the
  memory, including the job token, of any other `bark-ci` process running at
  the same time, such as another runner's job.

No repository change can close this; it is a host setting.

**Fork pull requests.** The automatic workflow triggers on `push` to `main`,
on `pull_request` (types `opened`, `synchronize`, `reopened`,
`labeled`), on `workflow_dispatch` and on the nightly `schedule`
(`ci.yml:4-11`); it
does not use `pull_request_target`. The schema pins the trigger set and the
activity types exactly
(`scripts/ci-workflow-schema.mjs:218-224, 333-352`), so adding
`pull_request_target` or any other trigger fails the gate for a PR that does
not also change the gate (the gate runs the PR's own scripts, so the guard
against a deliberate change is review and the owner's merge). The dispatch
trigger has no inputs; who may dispatch is a GitHub repository permission
(write access, GitHub's documented behaviour; not tested here). A pull request
labelled `full-ci`, a fork's included, is a
full run (`ci.yml:43`): it runs `build`, `system` and `gates` on both Node
versions with the performance measurement. A fork can also make a pull request
light only by changing nothing but light-eligible Markdown, which the PR's own
classifier decides (see above). The head branch name no longer matters. That costs runner time
and grants nothing else; the token, permissions and steps are the same.
The optional workflow is `workflow_dispatch` only
(`ci-optional.yml:3-4`). Under `pull_request`, GitHub gives a run from a fork
no repository secrets and a read-only token (GitHub's documented behaviour; not
tested here). Whether fork PRs run workflows at all, and whether a run needs
approval first, are repository or organisation settings that are not stored in
the repository. Those settings, and the repository's visibility, are
**unverified**. Until someone reads and records them, the fork-PR state is
unknown, not "off".

**Credentials.**

- No workflow step references `secrets.*` or `github.token`, and neither a
  step environment nor the workflow-level one sets a credential
  (`ci.yml:43,113-117,273-278`; `ci-optional.yml:48-50,76-80,112-116,148-149`). The
  schema pins every step, including its `env` and its `if:`, and the
  workflow-level `env` (`scripts/ci-workflow-schema.mjs:218-352`), so adding a secret fails the gate
  for a PR that does not also change the gate; the gate runs the PR's own
  scripts, so the guard against a deliberate change is review and the owner's
  merge.
- Every checkout in every job uses `persist-credentials: false`
  (for example `ci.yml:129-140`), so the checkout token is not left in the
  checkout's Git configuration for later steps. The schema pins this
  (`scripts/ci-workflow-schema.mjs:173,272`), and `selftest` checks that a
  persisted checkout credential fails the gate
  (`scripts/selftest.mjs:660-663,676-679`).
- The dispatch lanes use only the public devnet RPC root and pass the
  `program` and `signature` inputs through the environment
  (`ci-optional.yml:78-80,114`); both mainnet-read flags are set to `0`
  (`ci-optional.yml:115-116`). No lane holds a key, seed or wallet credential.
- The runner's own registration files and the GitHub-supplied job token live
  on the host outside the repository. They are **not** protected from job code:
  the 9 Dec 2026 host observation above shows the registration files writable
  and readable by the job account and `ptrace_scope` `0` (observed on the host;
  not pinned by the repository).

## Required checks per draft PR

For review purposes, the required contexts depend on the workflow present in the
draft's tested revision. Legacy workflow definitions can be inspected locally
in the retained branches: `build/wave2-2026-12`, `build/wave3-2026-12`,
`frontier/astra-2026-12` and `frontier/astra-2026-12-r2` all declare the
three-leg `verify` job (Node 20, 22, 24). Those legacy legs remain the
review baseline only for revisions that declare them. The runner's branch plan identifies
PR #8 with the round-2 head and PR #9 with its round-3 successor; it does not
supply the live PR metadata or rulesets for #5–#7.

| Draft PR | Required review checks on its own revision |
| --- | --- |
| #5 | Legacy policy: `verify (20)`, `verify (22)`, `verify (24)` if the head uses the retained legacy workflow. Confirm head and contexts before review. |
| #6 | Legacy policy: `verify (20)`, `verify (22)`, `verify (24)` if the head uses the retained legacy workflow. Confirm head and contexts before review. |
| #7 | Legacy policy: `verify (20)`, `verify (22)`, `verify (24)` if the head uses the retained legacy workflow. Confirm head and contexts before review. |
| #8 | Round-2 (`frontier/astra-2026-12-r2`, retained head `d7704ce`): `verify (20)`, `verify (22)`, `verify (24)`. |
| #9 | Planned round-3 draft, stacked on #8: `verify (22)` and `verify (24)` at the pre-S129 workflow; all eight contexts above for a revision containing S129. |

The S129 runner used the continuation branch `frontier/round3b-2026-12`
(bark-recon's trunk until the import into BLOOM `main`, #102);
the eight-context policy applied to its S129 revision irrespective of
draft PR number. The branch plan named `frontier/round3-2026-12` for #9;
no claim is made here that the hosting service has retargeted that draft.

Actual required-check rules and their source applications must be confirmed by
the maintainer against the current PR head and GitHub Actions run list when
reviewing. A hosting UI may display the workflow and event alongside the raw
job names; match the actual CI check contexts. Do not change PRs #5–#8,
their branches or main. For the new workflow the old `verify` contexts alone
are insufficient; the maintainer should require the complete split set after
confirming those check names on the new revision. This document neither
updates existing settings nor opens, approves or merges PRs.

## Gate artifacts

The shards and the `gates` legs upload only individually named reports, with
a seven-day retention window: for Node 22 and 24 on a full run, for Node 22 alone
on a heavy run. A light run uploads no artifact (the `light` job keeps its gate
summary in the job log only). Read each artifact as evidence for **that run** and
revision, not a stable release certificate.

| Artifact name (append `22` or `24` to the prefix) | Source path | Meaning |
| --- | --- | --- |
| `status-node-` | `docs/frontier/STATUS.md` | Frontier status register; includes pending dispositions. |
| `open-node-` | `docs/audit/OPEN.md` | Unresolved audit findings; not an assertion that all findings are closed. |
| `perf-budgets-node-` | `dist/perf-budgets-report.synthetic.json` | Advisory synthetic performance comparison, not a production latency SLO. Measured on full runs only; on a heavy run the report records `not-run`. |
| `sbom-node-` | `dist/sbom.cdx.json` | Lockfile/inventory SBOM, not an independent licence or security audit. |
| `gate-summary-node-` | `dist/gate-summary.json` | Gate execution summary, from the `gates` leg; an omitted or unrun gate is not successful. `unit tests` shows the sum of its parts' times. |
| `build-digest-node-` | `dist/build-digest.json` | SHA-256 over the output of the `build` job's compile from nothing, which the `gates` leg compares with each shard. |
| `gate-shard-node-` (then also `-<shard>`) | `dist/gate-shard.json` | One shard's results, which the `gates` leg reads. |

Report uploads are attempted after failure as well as success where possible;
failure or cancellation before report generation can leave an artifact absent.
A missing artifact is missing evidence, never a pass. Look at the check result
and gate summary before interpreting a report. Do not attach arbitrary logs,
workspace trees, ignored files or a cache as report artifacts. These reports
remain within the private repository's Actions artifact access controls; do
not distribute them outside the authorized review group.

## Explicit manual jobs

The [CI optional workflow](../.github/workflows/ci-optional.yml) is
dispatch-only. Choose the `lane` input (`localnet`, `capture`, `drift` or
`mutations`) to request one of its four manual jobs. Each uses Node 22 and the common
checkout, lockfile validation, install and build setup. None is a required
check for a draft PR. A successful dispatch does not replace any automatic
check. Use the test profile only, without keys, seeds, wallet credentials
or funded accounts. These dispatches have not been run on the hosted service
as part of S129. The maintainer must confirm dispatch availability (the
hosting service requires the workflow to exist on the default branch); this
document does not authorize putting it on main.

- **localnet:** `BARK_LOCALNET=1`, test profile, and
  `node scripts/ci-optional.mjs localnet` perform a keyless loopback health
  check using the existing harness. No signing, airdrop, sending or deployment
  step runs. The workflow does not download the validator toolchain; runner
  absence is a blocker, not evidence of execution.
- **capture:** provide the `program` and `signature` inputs (public data only).
  The job calls `node scripts/ci-optional.mjs capture` with
  `BARK_CAPTURE_ENABLED=1` and an explicit official public devnet RPC root.
  It retains the bounded recorded observation, not a signed transaction wire
  or a qualified parity result. The `capture-devnet` artifact contains only
  `dist/ci-capture/devnet/*.recorded.json`.
- **mutations** (gates-04b-dispatch-lane, owner decision Q27 A of 11 Dec
  2026): `BARK_GATE_MUTATIONS=1` and `node scripts/gate-mutations.mjs` run the
  full offline gate mutation suite (every case, no `--gate` filter) on the
  dispatched commit, as described in the [gate guide](gates.md#when-to-run-the-full-suite).
  The job limit is 60 minutes (`ci-optional.yml:127`), not the 10 minutes of the
  other lanes: the suite took 27 to 31 minutes on netcup. The schema pins the
  limit, the exact opt-in and the single step
  (`scripts/ci-workflow-schema.mjs:284-296,325`). The lane uploads nothing; the
  verdict lines and the summary line are in the job log, and the job fails on
  a `MISSED` or `ERROR` line. A run cut off at the limit has no summary line and
  is not a result. Like every lane here it is never a required check, and no
  automatic event starts it.

  **Dispatch needs the workflow on the default branch.** GitHub dispatches only
  a workflow that is on the default branch (`main`). The `mutations` job is in
  `.github/workflows/ci-optional.yml` (gates-04e-ci-optional-file), so the lane
  can be dispatched once that change is on `main`. The other lanes here are not
  affected. Like every job here it runs on `ubuntu-latest` (ci-20); the 27 to 31
  minutes were measured on netcup, not on the hosted runner. Until the lane can
  be dispatched, a weekly host job outside the repository runs the
  suite on a clean copy of the trunk. That job is not in the repository, no
  gate checks it, and the repository keeps none of its logs.
- **drift:** `BARK_DRIFT_ENABLED=1` and the official public devnet RPC root
  enable `node scripts/program-drift.mjs`. Both mainnet-read enable flags are
  explicitly off. The `program-drift-devnet` artifact contains
  `dist/program-drift.json`. A drift report is observational evidence:
  unavailable data, changed pins or refused requests do not imply an
  unchanged programme or qualification.

Capture and drift uploads fail when their expected files are missing; the
mutations lane has no upload.
Retention is seven days within private Actions access controls. There is no deployment,
funding or signing in any lane.

No optional workflow runs on PR or push events. Localnet data is synthetic, and
even a real devnet observation is not by itself a qualified transaction record.
A failed or unavailable manual observation must remain visibly unavailable.

## Offline local verification

A fresh `origin/main` is required before the history-dependent checks. After
the runner has fetched it, execute:

```sh
npm ci && npm run build && npm run typecheck && npm test && npm run test:system &&
node scripts/e2e.mjs && npm run check
```

The aggregate includes a local workflow schema check; no hosted workflow
runner or `act` is needed to check the configuration. See the
[verification index](verification.md) for the individual offline gates.
The local run checks configuration and test behavior, not hosted scheduling,
cache execution, check publication or artifact delivery.

Neither a green CI run nor an artifact changes the owner-decision fences,
frontier pending defaults, or human, counsel and external review requirements.
No non-test money path is enabled by CI.
