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
pull request changes neither the aggregates nor the fragments.

## Rule for pull requests

1. Change the package source and tests.
2. Do not commit `docs/registers.d/*.json` or the aggregates' package-derived
   parts. Leave both as they are on main, even when they are stale there.

On a pull request the index and counts gates compute the fragments in memory
and never read the committed ones. They fail if the pull request changes an
aggregate's package-derived part. The one exception is a pure refresh pull
request (below). Hand-written prose in those files is free to change, and the
counts that do not come from packages are checked as before.

## Rule on main

After merges, the fragments and aggregates stay stale until a refresh lands.
A CI push to main and the nightly CI run report that drift as a
`registers-drift notice` and pass. A manual dispatch, a local run on main,
`--mode=main` and `registers-refresh.mjs --check` stay strict:

```sh
node scripts/registers-refresh.mjs --check   # exit 1 when a fragment or aggregate is stale
node scripts/registers-refresh.mjs           # write both from the package sources
```

The refresh is a normal docs queue item: on a branch from main, run the
script, commit only its output as `ci(docs-registers-refresh): ...` (without
`[skip ci]`, or the required checks never run), and open a pull request. The
pull request gates pass when it changes only package fragments and the five
aggregate files, and leaves the aggregates exactly current. If main gains a
test before the checks run, run the script again and commit its output. No one
pushes to main directly.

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
