# Base ref and trunk for local gate runs

The trunk of this repository is `frontier/round3b-2026-12` (remote
`origin/frontier/round3b-2026-12`). `origin/main` is not an ancestor of
the trunk until the import, so a range that starts at `origin/main` also
covers trunk commits that are not yours. Gates that take a base read
`BARK_COMMIT_SCOPE_BASE` or `BARK_BASE_REF`, and their defaults are
`origin/main`. Set the base explicitly for local runs. CI already passes
the pull request base to the commit-scope gate.

This runbook applies to `bark-recon` until the import. After the import
the combined repository has its own trunk, and this page needs revisiting.

## Prepare

Commit your work first. The commit-scope gate reads committed history
between the base and `HEAD`, not the index or the working tree.

```sh
git fetch origin frontier/round3b-2026-12
git fetch origin main        # default base of the secret scan and the changelog check
npm run build                # the OpenAPI checks import the built packages
```

Set the base on each command, as shown below. Do not `export` the
variables in your shell: `BARK_BASE_REF` also moves the secret scan and
the changelog check, which should stay on `origin/main`.

## Commands

```sh
# All gates in order, with commit scope measured from the trunk
BARK_COMMIT_SCOPE_BASE=origin/frontier/round3b-2026-12 npm run check

# Commit scope alone, without item areas (prints a notice that areas are not checked)
BARK_COMMIT_SCOPE_BASE=origin/frontier/round3b-2026-12 \
  node scripts/check-commit-scope.mjs

# Commit scope alone, with the queue's areas file: the only local run that checks item areas as CI does
BARK_COMMIT_SCOPE_BASE=origin/frontier/round3b-2026-12 \
  BARK_COMMIT_SCOPE_AREAS_FILE=/srv/bark-queue/commit-scope-areas.tsv \
  node scripts/check-commit-scope.mjs

# OpenAPI compatibility against the trunk, as CI compares a pull request to its base
BARK_BASE_REF=origin/frontier/round3b-2026-12 node scripts/openapi.mjs --check

# API changelog: CI's base, unchanged
BARK_BASE_REF=origin/main node scripts/gen-api-changelog.mjs --check

# Secret scan: CI's base, unchanged (see the secret-scan runbook before narrowing it)
node scripts/secret-scan.mjs --check
```

`npm run check` (check-all) stops at the first red gate and runs nothing
after it. Commit scope runs before protected-regions, so the first command
covers it. On the trunk, protected-regions is red until its known line is
cleared (PR #52), so that run never reaches audit-status or the gates after
it. While it is red, also run the later gates on their own. `--from
audit-status` starts at audit-status, so it skips the gates before it,
which the first run already covered up to protected-regions:

```sh
BARK_COMMIT_SCOPE_BASE=origin/frontier/round3b-2026-12 node scripts/check-all.mjs --from audit-status
```

Without `BARK_COMMIT_SCOPE_AREAS_FILE` the commit-scope gate prints a
notice that item areas are not checked. Outside CI, it checks them only
when you name the runner's copy of the areas file, which must be an
absolute path outside the worktree. On the queue host that copy is
`/srv/bark-queue/commit-scope-areas.tsv` (see [CI](../ci.md)).

Without `BARK_COMMIT_SCOPE_AUTHORIZATION_FILE`, only the historical
exceptions pinned in the checker apply, and a new scope exception fails.
That is expected. No workflow in this repo sets this variable, so a new
scope exception also fails in CI. Only the runner's own pre- and
post-commit checks pass an authorization manifest; see the
[runner commit protocol](runner-commit-protocol.md).

## Refresh the API changelog after a contract change

Use this only when `docs/openapi.json` changes. Run it in the
worktree after the contract change is committed or staged.

```sh
npm run build
node scripts/openapi.mjs --write               # docs/openapi.json and the generated client
node scripts/gen-api-docs.mjs --write          # API reference follows the contract
BARK_BASE_REF=origin/main node scripts/gen-api-changelog.mjs --write
BARK_BASE_REF=origin/frontier/round3b-2026-12 node scripts/openapi.mjs --check
node scripts/gen-api-client.mjs --check && node scripts/gen-api-docs.mjs --check && node scripts/openapi.mjs --check
BARK_BASE_REF=origin/main node scripts/gen-api-changelog.mjs --check
```

- The `origin/main` lines are deliberate. CI runs the changelog check
  against `origin/main`, so the block it expects is `absent -> <digest>`.
  A block written against the trunk is not the one CI expects, and CI
  fails on it.
- If the trunk check reports breaking changes, it prints the line to
  add, `- Contract: <old digest> -> <new digest>`. Copy that line into
  `docs/api-changelog.md` by hand after you have reviewed the change.
- Never edit or delete an existing generated block. Its body digest is
  verified.
- A regeneration can also change other generated inventories. If a
  gate reports one as stale, follow that gate's message; do not edit the
  inventory by hand.

## Commit subjects that commit scope accepts

The gate classifies only commits that are not reachable from the
round-2 tip `d7704ce`. Among those, these hand-written subjects are
accepted. The first three also check the commit's changed paths against
the first parent, as described in the next section.

| Subject | Use | Item named |
| --- | --- | --- |
| `review(<id>): <text>` | Review report | `<id>` |
| `fix(review-<id>): <text>` | Fix made in response to a review | `<id>` (lowercase letters, digits and hyphens) |
| `ci(<id>): <text>` | CI, workflow or docs change owned by a queue item | `<id>` |

- A bare `ci: <text>` subject (no parentheses) is not in the table. It is
  accepted only when no areas file is in use. Once one is in use, which is
  always the case in CI, the gate rejects it because it names no queue
  item. Use `ci(<id>): <text>` instead.
- A merge commit (two or more parents, including GitHub's pull request
  merge commit) is not classified by this rule.
- Any other subject fails classification. For example `docs(<id>): …`
  is rejected: a docs-only change for a queue item uses `ci(<id>): …`.
- The `wave4-`, `astra-`, `r2-rebase` and `r3-runner` forms belong to the
  runner's commits, which carry a `Prompt` trailer. Do not write them by
  hand.
- The `review`, `fix` and `ci` forms are checked for paths only. Protected
  regions are checked by the protected-regions gate, not by this rule.

## How the queue's areas file is used

The queue runner writes one tab-separated file with a header naming the
`id` and `areas` columns. Each row is one item. Its `areas` cell lists
comma-separated paths; a trailing `/` marks a directory, and `-` means
none. A malformed header, row or duplicate `id` fails the whole file. An
item whose own areas are malformed fails every commit that names it.

For each `review(<id>)`, `fix(review-<id>)` and `ci(<id>)` commit, the
gate requires every path the commit changes to fall inside that item's
areas:

- an item missing from the file fails;
- a `ci:` subject, which names no item, fails once an areas file is in use;
- in CI, a missing or unreadable file fails the gate.

The runner, not the pull request, writes the file, so a pull request
cannot widen its own scope. Two queue items never run on the same files
at once, and a dated waiver adds only its exact paths to that item's row.

## Related

- [Frontier boundary](../frontier-boundary.md) points here from its
  commit-scope section.
- [Verification index](../verification.md) lists the gates.
- [Secret-scan runbook](secret-scan.md) explains why that scan keeps
  its base.
- [Verification (local)](../verification-local.md) gives the local
  sequence.
