# One command for the gate list, because the list drifted twice

Two consecutive rounds went red on `commands-doc --check`. Both times the local checklist was green:
it named fewer gates than CI. The check was right and the shortlist was wrong.

CI has three tiers (ci-07, T3 t296; see [ci.md](ci.md#two-tiers-t296)). On a full run (a push to
`main`, the nightly schedule, a manual dispatch, or a pull request labelled `full-ci`) `build`,
`system` (the E2E script) and `gates` (the whole aggregate) work on both Node 22 and Node 24; the
direct `npm test` and `npm run test:system` jobs work only on the nightly schedule and on a dispatch,
because the aggregate already runs both suites. On a heavy run (any other pull request that changes
more than light-eligible Markdown) only `build (22)` and `gates (22)` work: the sequence runs once,
on Node 22, with the workspace, system and offline E2E suites inside the aggregate. On a light run
(a pull request that changes only light-eligible Markdown) only the `light` job works:
`node scripts/check-all.mjs --tier light`. Run the same sequence in order locally:

```sh
npm ci
npm run build
npm run typecheck
npm test
npm run test:system
node scripts/e2e.mjs
npm run check
```

`scripts/check-all.mjs` (`npm run check`) runs the offline gate list in order and keeps going after a
failure: each failing gate prints its last twenty-five lines of output, every gate runs, and the run
exits 1 with a final `failed: <name>, ...` line (see [ci.md](ci.md)). `--from <gate>` starts at a named
gate for local iteration only. `--tier light` runs only the gates named in `LIGHT_GATES`, with the
same commands, order and keep-going summary; it needs `npm ci` and
`node_modules/.bin/tsc -b packages/support` (the compiled detectors the secret scan and the privacy
map import), not a full build. CI runs the entire list on every heavy and full run, and the light
list only on a light run.

The verification index expands the aggregate into its individual commands for the reference in
[verification.md](verification.md). Its check rejects a workflow with missing, duplicated, extra or
reordered run commands, a changed aggregate entry point, or an undocumented local gate. Selftest
exercises those drift guards. When adding a gate, change the runner and its verification metadata,
then regenerate with `node scripts/verify-index.mjs`.

The common locked install and build run in each job; no compiled output is shared. Typecheck,
workspace tests, system tests with E2E, and the full aggregate have independent job results (on a
heavy run the workspace and system jobs do no work and their suites run only inside the aggregate;
on a full run that is not the nightly schedule or a dispatch the system job runs only the E2E
script). `CI result` combines them per tier.
Install, build and typecheck are not repeated inside the aggregate. The workspace and system
suites deliberately run again inside it, and it retains the offline end-to-end golden-step check.
The verification index rejects unauthorized command repetition or omission. See
[CI checks and artifacts](ci.md) for required contexts, reports and dispatch-only lanes.
The supported Node range is `>=22.12 <25`; `.nvmrc` pins the local runner version. The source inventory gate uses `--offline`; the network-dependent
`npm run check:sources` is a [manual job](sources-check.md), not part of CI or the aggregate.

## Test debt and intermittent outcomes

The [test TODO registry](test-todos.md) records the declared TODO tests, responsible
owners and outstanding references. Regenerate it with `node scripts/test-todos.mjs --write`;
the offline aggregate checks it with `--check`. A TODO is not a passing qualification test.

After installing and building, opt in to repeated runs of the root unit suite:

```sh
BARK_FLAKY=1 node scripts/flaky.mjs                  # three runs by default
BARK_FLAKY=1 node scripts/flaky.mjs --runs 5 --seed 126
```

The seed reproduces the shuffled scheduling order. It cannot control other timing
or execution differences.
Compare outcomes by test identity, not TAP output order or elapsed duration.
Report recon differences for investigation and frontier differences for Astra;
no outcome is silently retried away. A clean sample is not proof of no flakes.
The repeated suite is deliberately excluded from CI and `npm run check`; only
the deterministic offline detector selftests run in the aggregate. Use a normal
Node shell without `NODE_OPTIONS`; unset live RPC, localnet and other extended-run
opt-ins before invocation (including inherited `BARK_DEVNET_RPC`).

## Repository gate negative controls

The full mutation catalogue plants one synthetic violation for each gate in a
disposable copy and requires the real gate command to reject it. No CI run
starts it automatically, and its dispatch-only CI lane (`mutations`) can be
dispatched only once the hand-committed workflow text with it is on `main`;
when this was written it was not (see [CI](ci.md#explicit-manual-jobs)). Run it before every
gate-changing merge and once a week on the trunk head. The
[gate guide](gates.md#when-to-run-the-full-suite) defines both points, and its
[open items](gates.md#open-items) list what the suite leaves out.

### Run the full suite

Start from a clean checkout of the commit the result is for:

```sh
git status --short    # must print nothing: uncommitted files are copied too
git rev-parse HEAD    # the commit the result belongs to
node --version
npm ci
npm run build
BARK_GATE_MUTATIONS=1 node scripts/gate-mutations.mjs 2>&1
```

The verdict lines and the summary line go to stdout; the reason and the last
output lines under an `ERROR` or `MISSED` line go to stderr. Keep `2>&1` (or
capture both streams) so a saved log has the reasons next to their verdicts.

To run one case, name its gate exactly as in the guide's table:

```sh
BARK_GATE_MUTATIONS=1 node scripts/gate-mutations.mjs --gate "counts" 2>&1
```

Before you start:

- The run is opt-in and refuses without `BARK_GATE_MUTATIONS=1`. For each case
  it runs the gate's real command twice in one disposable copy: once clean,
  then once with the violation planted. That includes the complete unit and
  system suites. The normal unit suite runs only the small default subset
  named in the guide, plus case-catalogue and verdict tests.
- Each case copies the working tree as it is at that moment, with
  `node_modules` and the `dist` directory beside each package manifest. Build
  first, and do not edit the checkout while the suite runs.
- The gate commands in the copy read the checkout's Git history, so the
  [base ref](#history-and-base-ref) must be present, as for `npm run check`.
  No violation is planted in the checkout itself.
- Each command gets a minimal environment, and `HOME` is a directory
  inside the copy's temporary directory. `PATH`, `BARK_BASE_REF`,
  `BARK_COMMIT_SCOPE_BASE` and `BARK_COMMIT_SCOPE_AUTHORIZATION_FILE` are
  passed on. Live RPC, localnet and other extended-run settings are not
  passed, and neither is `NODE_OPTIONS`. The home starts with one file, an
  `.npmrc` with `update-notifier=false`, which npm reads in place of your
  own `~/.npmrc`. So the `npm test` and `npm run test:system` commands of
  the `unit tests` and `system tests` cases make no update check against
  the npm registry.
- The copies go to the system temporary directory, one at a time, and each is
  removed when its case ends. A killed run can leave a
  `bark-gate-mutation.synthetic.*` directory there; delete it.
- Allow half an hour or more, and room for one copy in the temporary
  directory. On netcup on 10 Dec 2026, on a busy host, a full run took about
  half an hour and a copy was about 170 MB. That is an observation, not a
  budget.

### Read the result

Each case prints one line, and the run ends with a summary line:

```text
CAUGHT counts (control=0, mutant=1)
synthetic gate mutations: 1 caught, 0 advisory, 0 missed, 0 errors (1 cases)
```

A nonzero process exit alone does not establish a catch. A passing clean
control, a completed mutated process, and its specific rejection diagnostic
are required.

- `CAUGHT`: the clean run passed, and the mutated run was rejected with the
  case's own diagnostic.
- `ADVISORY`: the `validator` case only. That gate exits zero by design and
  printed its `SKIPPED` line. It is not a rejection.
- `MISSED`: the clean run passed, but the mutated run was accepted, or was
  rejected with a different diagnostic. Find out which. If the gate accepts
  the planted violation, the gate is broken and must be fixed. If the gate
  still rejects it and only its wording changed, update the case's expected
  text in a reviewed change. Never change a case so that it passes without the
  gate rejecting the same violation.
- `ERROR`: there is no verdict for that gate. The next line, on stderr, gives
  the reason:
  - `clean control did not pass`: the gate failed on the unchanged copy
    (`control=` shows its nonzero exit status), or it did not finish
    (`control=unknown`: it reached the time limit of 900 seconds per command
    or was killed). The last
    lines of its output follow. Usual causes are a checkout that is not built,
    a missing base ref, a build output that the copy does not include, or a
    gate that is red at that commit. The case gives no evidence until the gate
    passes on a clean tree.
  - `mutated process did not complete`: the mutated run reached the time limit
    or was killed. Run that gate alone with `--gate` when the host is less
    busy.
  - any other text: the copy could not be made, or the case could not plant
    its violation because the file it edits has changed (for example
    `synthetic mutation anchor missing`). A case that cannot plant its
    violation is stale and needs a reviewed update.

A run with a `MISSED` or `ERROR` line exits nonzero. Report the final summary
line with the commit and the Node version. If you ran one gate again on its
own, quote both outputs; do not fold them into one summary line. A run that
stopped before its summary line is not a result.

Regenerate the gate guide after a manifest, case or runner change with
`node scripts/gate-mutations.mjs --write-docs`.

## History and base ref

Each CI job that installs (and the `changes` job on a pull request without `full-ci`) explicitly
fetches `refs/heads/main` with a full-depth checkout, then checks out the exact triggering commit
with a second full-depth checkout; `CI result` checks out only the triggering commit. Both actions use checkout-managed private
repository authentication and deliberately do not persist credentials. Before the gates, a
preflight checks that the repository is not shallow and that `refs/remotes/origin/main` resolves
to a commit. Local runs require a fresh base ref (the runner fetches it before the unattended
session). These statements describe the configured workflow, not the result of a hosted CI run.

## Supply-chain gate limits

The licence gate checks package and lockfile declarations, installed manifest consistency,
and per-artifact NOTICE metadata against an exact identifier allowlist. It cannot establish
whether licence declarations are true, what source was actually copied, or whether all
licensing obligations have been satisfied. The forbidden-source gate likewise checks
specific repository markers, not source originality or provenance.

The secret gate is an offline shape check, not a credential validator or proof of absence.
Its inputs are tracked and nonignored prospective files, the changed HEAD blobs relative
to the configured base, and intermediate changed blobs on the branch (including removed
files). It does not scan all refs, unreachable history, ignored untracked files, or external
stores. When the configured base is already HEAD (as on a main-branch push), that branch
history range is empty; the current-tree scan still runs. This is not a retrospective scan
of all main commits. Unknown binary content fails closed unless an exact approval exists.

The shape catalogue includes Bark `bk_` keys, key-like hex assignments, 32/64-byte arrays,
literal credential assignments with separator- or camelCase-prefixed names, credential-bearing
URLs, and short base58 values only in key-like contexts. Public program IDs, mints and explicitly
public key fields are not short base58 findings. Unlabelled 32-byte arrays, unassigned hex,
dynamic source expressions, obvious placeholders and malformed or split URLs
remain outside coverage; the
[secret-scan runbook](runbooks/secret-scan.md#covered-shapes-and-residual-limits) lists these
choices and their false-negative risks. The rules can miss credentials and can flag ordinary
data. A passing scan does not certify the repository or a deployment as secret-free.

Wave 3 prompt 56 exercises the actual gate commands in disposable synthetic directories:
consistent dependency metadata declaring GPL and a noncommercial NOTICE each fail the
licence policy; a prohibited prospective environment file and an inert key-shaped marker
removed before branch HEAD each fail the secret policy. Clean controls pass, and failure
diagnostics identify the policy violation rather than disclosing matching credential text.
The history test reads synthetic Git objects via Git itself, without any Git write command or
changes to the working repository's Git metadata. Additional secret-shape controls generate
fake keys, passwords, URLs and byte arrays at runtime, with negative controls for public and
non-literal data. No restricted code or real credential is used. These checks pin the named
rejection cases, not independent security or licence review.
