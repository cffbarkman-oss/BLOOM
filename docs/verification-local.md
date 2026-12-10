# One command for the gate list, because the list drifted twice

Two consecutive rounds went red on `commands-doc --check`. Both times the local checklist was green:
it named fewer gates than CI. The check was right and the shortlist was wrong.

The four parallel CI jobs cover the complete local verification sequence on both Node 22
and Node 24. Run the same sequence in order locally:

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
gate for local iteration only. CI always runs the entire list.

The verification index expands the aggregate into its individual commands for the reference in
[verification.md](verification.md). Its check rejects a workflow with missing, duplicated, extra or
reordered run commands, a changed aggregate entry point, or an undocumented local gate. Selftest
exercises those drift guards. When adding a gate, change the runner and its verification metadata,
then regenerate with `node scripts/verify-index.mjs`.

The common locked install and build run in each job; no compiled output is shared. Typecheck,
workspace tests, system tests with E2E, and the full aggregate have independent job results.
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

After a locked install and build, run the full offline mutation catalogue:

```sh
BARK_GATE_MUTATIONS=1 node scripts/gate-mutations.mjs
BARK_GATE_MUTATIONS=1 node scripts/gate-mutations.mjs --gate "counts"
```

The full run is opt-in: it executes the aggregate's commands against clean and
mutated disposable copies, including complete test suites. The normal unit
suite runs three lightweight controls plus case-catalogue and verdict tests.
A nonzero process exit alone does not establish a catch. A passing clean
control, a completed mutated process, and its specific rejection diagnostic
are required. The validator preflight is advisory rather than a failure gate.
See [gate guarantees and mutation evidence](gates.md). Regenerate the gate
guide after a manifest or case change with `node scripts/gate-mutations.mjs --write-docs`.

## History and base ref

Each CI job explicitly fetches `refs/heads/main` with a full-depth checkout, then checks out the exact
triggering commit with a second full-depth checkout. Both actions use checkout-managed private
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
