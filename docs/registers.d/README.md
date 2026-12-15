# Package register fragments

One generated file per workspace package or app, named by its directory:
`packages/solana` has `solana.json`, `apps/web` has `web.json`. Each fragment
holds that package's generated facts: its row in the README package table,
its row in [docs/package-index.md](../package-index.md), its declared test
count and its package-index section. `node scripts/index.mjs` writes them from
the package source. Do not edit them by hand.

The aggregate registers are renderings of the fragments:

- the README package table (`<!-- packages:start -->` ... `<!-- packages:end -->`)
  and the README test count;
- docs/package-index.md;
- the package and test counts in docs/architecture.md,
  docs/state-of-the-project.md and docs/research/bark-map.md.

Before this rule, every pull request that added a test edited the same few
lines of those five files, so any two such pull requests conflicted. Now a
pull request writes only its own packages' fragments. Two pull requests on
different packages touch different files and merge in either order. Two on
the same package already meet in that package's source.

## Rule for pull requests

1. Change the package source and tests.
2. Run `node scripts/index.mjs`. On a pull request branch it writes only the
   fragments (and the other generated counts, such as findings or routes,
   which stay as before). Commit the changed `docs/registers.d/*.json` files.
3. Do not commit the aggregates' package-derived parts. Leave them as on main
   even when they are out of date.

On a pull request the index and counts gates check that every fragment equals
the source, that every package with a manifest has one, and that nothing else
sits in this directory. They do not require the aggregates to be current, and
they fail if the pull request changes an aggregate's package-derived part; the
message names the fragment to update instead. The one exception is a pure
refresh pull request (below). Hand-written prose in those files and the
counts that do not come from packages are checked as before.

## Rule on main

On main, both gates require the aggregates to equal the rendering, exactly as
before; nothing is loosened. After merges the aggregates are therefore stale
until a refresh lands:

```sh
node scripts/registers-refresh.mjs --check   # exit 1 when an aggregate is stale
node scripts/registers-refresh.mjs           # render the aggregates from the fragments
```

The refresh is a normal docs queue item: on a branch from main, run the
script, commit only its output as `ci(docs-registers-refresh): ...`, and open
a pull request. A pull request that changes nothing but the five aggregate
files and leaves them exactly current passes the pull request checks. No one
pushes to main directly. A post-merge workflow may take this over later.

## Which mode runs

`scripts/counts.mjs` (`registersMode`) decides:

- `--mode=pr` or `--mode=main` on `index.mjs` or `counts.mjs` wins.
- A named branch other than `main` is pull request mode; branch `main` is
  main mode.
- A detached commit (CI checks out the event commit) is main mode when it is
  already on the trunk (`BARK_BASE_REF`, default `origin/main`), as on a push
  to main or a manual or scheduled run of main, and pull request mode when it
  is not, as for a pull request's merge commit.
- No readable Git state, or no trunk ref, is main mode, the strict default.

Pull request mode compares against the merge base with
`BARK_COMMIT_SCOPE_BASE`, `BARK_BASE_REF` or `origin/main` (in that order).
`node scripts/index.mjs --mode=main` writes the aggregates on any branch, for
example to preview them; do not commit that output on a pull request.
