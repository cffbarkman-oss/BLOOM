# CI checks and review artifacts

This is the required-check policy for reviewing the private draft stack, not a
claim about the repository's current GitHub branch-protection settings. No PR is
authorized for merge, including after all CI jobs pass.

## Automatic workflow

[.github/workflows/ci.yml](../.github/workflows/ci.yml) runs on pull requests and
pushes to main. Four independent jobs each run on Node 22 and Node 24; neither
matrix leg substitutes for the other. Each job checks out main and then the
event SHA with full Git history and no persisted checkout credentials, verifies
the base ref, sets up Node with npm's lockfile-keyed download cache, checks the
lockfile before installation, runs `npm ci`, and builds the workspace. Build
outputs and installed dependencies are not shared between jobs; caching
downloads does not replace the locked install.

| Job | Required check names | Work after the common build |
| --- | --- | --- |
| build | `build (22)`, `build (24)` | `npm run typecheck` |
| unit | `unit (22)`, `unit (24)` | `npm test` |
| system | `system (22)`, `system (24)` | `npm run test:system` and `node scripts/e2e.mjs` |
| gates | `gates (22)`, `gates (24)` | Full `npm run check`, with event base SHA for the commit-scope gate and advisory synthetic performance measurement |

Require **all eight** automatic check runs to succeed on the PR's current
revision. Do not treat a missing, skipped, incomplete, stale, or cancelled job
as success. The PR event SHA is the checked-out revision; the separately
fetched main ref is for the history and diff-based checks. The event's PR base
SHA (or before SHA on a push) is used for commit-scope validation. The local
aggregate still exercises its complete gate list, including deliberate
additional workspace, system and offline E2E checks. Splitting CI does not
remove coverage from the local aggregate.

Every automatic and manual job runs on the owner-approved self-hosted runner,
`runs-on: [self-hosted, linux, x64, netcup]`, because GitHub-hosted Actions
minutes were exhausted (runner move of 7 Dec 2026; job names, and so the
required check names, are unchanged). The local workflow schema pins that exact
label array, in that order, for every job: a job that moves to a hosted image
such as `ubuntu-latest`, drops, adds or reorders a label, or loses its
`runs-on` field fails the schema check.

The workflow uses read-only repository permissions; normal checkout,
setup-node caching and report upload are GitHub Actions infrastructure.
No deploy, secret input, wallet, funded action or public-data probe runs
automatically. No mainnet access is permitted.

**Superseded runs (ci-03).** On 9 Dec 2026 02:20 the netcup CI queue was
measured: since 8 Dec 18:00 the median bark-recon job waited 65 minutes to
start (max 330) but ran for 3.5 minutes, and 14 of 18 queued runs were for
commits already replaced on the same PR (12 of them PR #10). So the workflow
sets `concurrency` with group
`ci-${{ github.event.pull_request.number || github.ref }}` and
`cancel-in-progress: ${{ github.event_name == 'pull_request' }}`: a newer
commit on a PR cancels that PR's older run, while a running push-to-`main` run
is never cancelled (GitHub's documented concurrency behaviour, not tested
here: `main` pushes then run one at a time, and a newer waiting run replaces
an older one that has not started). The schema pins exactly this block; a
cancelled run is evidence for nothing and never counts as a pass.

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
A full run must fit the `gates` job's time limit, which is 60 minutes (owner
decision on #69, 9 Dec 2026; the other automatic jobs keep 30). All 80 gates
took about 27 minutes on netcup on 9 Dec 2026. A run cut off at the limit
prints no `failed:` line and leaves the summary at `running`, so it never
counts as a pass.

## Self-hosted runner execution policy (9 Dec 2026)

Recorded on 9 Dec 2026 from the workflow files at commit `97d64975`; line
references updated for the ci-03 concurrency block. This
section describes what the repository shows. It is not a security review, and
it does not say the runner host is safe for untrusted code. Same-model review
only; not an audit; nothing here is cleared for real funds.

**Which jobs run there.** All eight automatic check runs (the `build`, `unit`,
`system` and `gates` jobs on Node 22 and 24) and all three dispatch-only jobs
(`localnet`, `capture`, `drift`) declare
`runs-on: [self-hosted, linux, x64, netcup]`
(`.github/workflows/ci.yml:17,45,73,102`;
`.github/workflows/ci-optional.yml:26,54,90`). The workflow schema pins that
label array (`scripts/ci-workflow-schema.mjs:95-99`). No job runs on a
GitHub-hosted image.

**PR code runs on the host.** On a `pull_request` event each automatic job
checks out the event's merge commit (GitHub's merge of the PR into its base,
`refs/pull/<n>/merge`; `.github/workflows/ci.yml:29-33`) and then runs
the PR's own code on the netcup host:

- `npm ci` with the PR's lockfile, including the install scripts of its
  dependencies (`ci.yml:40,68,96,125`);
- the PR's build, `npm run build` (`ci.yml:41,69,97,126`);
- its tests: `npm test` (`ci.yml:70`), `npm run test:system` and
  `node scripts/e2e.mjs` (`ci.yml:98-99`);
- the full aggregate `npm run check` (`ci.yml:128`), which includes the
  `selftest` gate (`scripts/check-all.mjs:66`). `selftest` corrupts tracked
  files of the checkout in place and restores them in a `finally` block
  (`scripts/selftest.mjs:9-11,47-62`). A job killed between the write and the
  restore can leave a mutated checkout on the host.

On a pull request the jobs come from the workflow file in the PR's own
revision, so a PR that edits `.github/workflows/*.yml` runs its edited jobs
(GitHub's documented `pull_request` behaviour; not tested here:
**unverified**). The schema gate (`scripts/ci-workflow-schema.mjs:210-225`,
run by `scripts/verify-index.mjs`) then fails the `gates` job, but only after
the changed jobs have run. The gate detects a changed workflow; it does not
stop that workflow from running. It does so only for a PR that does not also
change the gate: the `gates` job runs the PR's own scripts
(`scripts/verify-index.mjs:17` imports `scripts/ci-workflow-schema.mjs`), that
script is not a protected region, and the repository has no `CODEOWNERS` file.
The gate catches an accidental workflow change; the guard against a deliberate
one is review and the owner's merge.

**What PR code can reach.** The repository limits the job token to
`permissions: contents: read` (`ci.yml:8-9`; `ci-optional.yml:20-21`). Beyond
the token, a job's processes run with the runner account's own rights: the
files that account can read, the network, the npm download cache that
`actions/setup-node` keeps on the host (`ci.yml:35-38`), and any files left in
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

**Fork pull requests.** The automatic workflow triggers on `push` to `main` and
on `pull_request` (`ci.yml:3-6`); it does not use `pull_request_target`. The
schema pins the trigger set exactly (`scripts/ci-workflow-schema.mjs:147,
214-219`), so adding `pull_request_target` or any other trigger fails the gate
for a PR that does not also change the gate (the gate runs the PR's own
scripts, so the guard against a deliberate change is review and the owner's
merge).
The optional workflow is `workflow_dispatch` only
(`ci-optional.yml:3-4`). Under `pull_request`, GitHub gives a run from a fork
no repository secrets and a read-only token (GitHub's documented behaviour; not
tested here). Whether fork PRs run workflows at all, and whether a run needs
approval first, are repository or organisation settings that are not stored in
the repository. Those settings, and the repository's visibility, are
**unverified**. Until someone reads and records them, the fork-PR state is
unknown, not "off".

**Credentials.**

- No workflow step references `secrets.*` or `github.token`, and no step
  environment sets a credential (`ci.yml:129-131`; `ci-optional.yml:48-50,
  76-80,112-116`). The schema pins every step, including its `env`
  (`scripts/ci-workflow-schema.mjs:206-225`), so adding a secret fails the gate
  for a PR that does not also change the gate; the gate runs the PR's own
  scripts, so the guard against a deliberate change is review and the owner's
  merge.
- Both checkouts in every job use `persist-credentials: false`
  (for example `ci.yml:24-33`), so the checkout token is not left in the
  checkout's Git configuration for later steps. The schema pins this
  (`scripts/ci-workflow-schema.mjs:117-118`), and `selftest` checks that a
  persisted checkout credential fails the gate
  (`scripts/selftest.mjs:646-649,662-665`).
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

The S129 runner uses the continuation branch `frontier/round3b-2026-12`;
the new eight-context policy applies to its S129 revision irrespective of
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

The gates job uploads only individually named reports, per Node leg, with a
seven-day retention window. Read each artifact as evidence for **that run**
and revision, not a stable release certificate.

| Artifact name (append `22` or `24` to the prefix) | Source path | Meaning |
| --- | --- | --- |
| `status-node-` | `docs/frontier/STATUS.md` | Frontier status register; includes pending dispositions. |
| `open-node-` | `docs/audit/OPEN.md` | Unresolved audit findings; not an assertion that all findings are closed. |
| `perf-budgets-node-` | `dist/perf-budgets-report.synthetic.json` | Advisory synthetic performance comparison, not a production latency SLO. |
| `sbom-node-` | `dist/sbom.cdx.json` | Lockfile/inventory SBOM, not an independent licence or security audit. |
| `gate-summary-node-` | `dist/gate-summary.json` | Gate execution summary; an omitted or unrun gate is not successful. |

Report uploads are attempted after failure as well as success where possible;
failure or cancellation before report generation can leave an artifact absent.
A missing artifact is missing evidence, never a pass. Look at the check result
and gate summary before interpreting a report. Do not attach arbitrary logs,
workspace trees, ignored files or a cache as report artifacts. These reports
remain within the private repository's Actions artifact access controls; do
not distribute them outside the authorized review group.

## Explicit manual jobs

The [CI optional workflow](../.github/workflows/ci-optional.yml) is
dispatch-only. Choose the `lane` input (`localnet`, `capture` or `drift`) to
request one of its three manual jobs. Each uses Node 22 and the common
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
- **drift:** `BARK_DRIFT_ENABLED=1` and the official public devnet RPC root
  enable `node scripts/program-drift.mjs`. Both mainnet-read enable flags are
  explicitly off. The `program-drift-devnet` artifact contains
  `dist/program-drift.json`. A drift report is observational evidence:
  unavailable data, changed pins or refused requests do not imply an
  unchanged programme or qualification.

Capture and drift uploads fail when their expected files are missing.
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
