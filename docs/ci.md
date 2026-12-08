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
