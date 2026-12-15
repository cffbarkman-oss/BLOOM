# Affected-package selection (`scripts/affected.mjs`)

`node scripts/affected.mjs` says which entries of the root `test` script (the
`unit tests` gate, `npm test`) a branch can affect. It is **not wired into CI or
`check-all` yet**; ci-14 does that after ci-07/ci-08. Until then `npm test`
keeps running every entry, and nothing here changes what any gate accepts or
rejects.

```sh
node scripts/affected.mjs [--base <rev>] [--head <rev>] [--json] [--explain]
```

- `--base` defaults to `origin/main`, `--head` to `HEAD`. The changed paths are
  `git diff --name-only --no-renames <merge-base>..<head>`, so a rename counts
  on both sides and a deletion counts where the file was.
- Everything is read from Git objects of `<head>`, never from the working tree:
  uncommitted edits are not seen.
- `--json` prints `{mode, reason, workspaces, testGlobs}`. `mode` is `all` or
  `subset`. `testGlobs` is always a sub-list, in order, of the file entries of
  the head's root `test` script, so a selection can never name a file the full
  suite would not run. In `all` mode `testGlobs` is the whole list (or empty
  when the head itself could not be read); a caller runs the unchanged
  `npm test` then.
- Without `--json` it prints one line, `affected: ALL (<reason>)` or
  `affected: <n> workspaces, <m> test entries (changed: ...): <workspaces>`.
- `--explain` writes the node graph and the reason each global node is global
  to standard error.
- Exit code 0 whenever it answers (ALL included); 2 for bad arguments.

## When the answer is ALL

The script fails closed. The answer is ALL when:

- the head or base revision cannot be resolved, there is no merge base, or a
  Git read fails;
- nothing changed;
- any changed path lies outside a workspace directory (`packages/*` and
  `apps/*` with a `package.json`, the same list as `workspaceDirectories` in
  `scripts/counts.mjs`). That covers the root `package.json`,
  `package-lock.json`, root `tsconfig*.json`, `scripts/`, `.github/`, all of
  `docs/` including `docs/oracles/`, shared fixtures, `programs/`,
  `review-tests/` and anything else;
- the root `test` script is not a plain `node ... --test <entries>` command,
  or has an entry that is neither `<dir>/dist/test/*.test.js` (with a
  `package.json` in `<dir>`) nor an existing file under `scripts/`;
- a workspace `package.json` or `tsconfig.json` is not valid JSON, two
  projects share a name, or a tsconfig `references` entry points at something
  that is not a project;
- the selection would cover every entry anyway.

Dependency cycles need no special case: the closure is a graph walk, and all
members of a cycle reach each other, so they are selected together.

## What a change selects

Projects are the workspaces plus every other folder whose dist tests the root
script runs (today `docs/oracles/staged`). Each project is split into nodes:

| Node | What it is |
| --- | --- |
| `<dir>` | running the project's dist tests (one root test entry) |
| `<dir>#src` | everything in the project outside `test/` (src, test-kit, schemas, manifests) |
| `<dir>/test/<file>` | one file under `test/` |
| `<dir>#test` | all of `test/`, with what those files reach |
| `<dir>#test-files` | the bytes of `test/` only; changes whenever any file there changes |
| `scripts/<file>` | a root script, scanned only when something reaches it |

A changed path outside `test/` changes `<dir>#src`. A changed path under
`test/` changes that file's node and `<dir>#test-files`; a deleted or
renamed-away test file changes `<dir>#test`. The selection is every node that
reaches a changed node or a global node (reverse-transitive closure). A test
entry runs when its `<dir>` node or its script node is selected.

Edges come from the code. A runtime use of another workspace is found only
when the text names it in one of the shapes below, or is global (next
section); the limits section lists what this misses:

- `"@bark/<name>"` module specifiers (at the start of a string or after
  `node_modules/`) reach `<name>#src`;
- paths `packages/<name>/...`, `apps/<name>/...` and `../<name>/...` reach
  `#src` for `src/` and other non-test paths, the matching test file node for
  `test/<file>` or `dist/test/<file>`, and `#src` plus `#test-files` for a path
  that stops at the project or names `test/` as a whole (plus `#test` instead
  of `#test-files` when the same file imports by computed path);
- a string that starts with a project's folder name and goes on into it
  (`"frontier-solana/dist/src/pause.synthetic.js"`, as joined onto a parent
  path at run time) reaches that project the same way;
- a name cut short by a template or a concatenation (`"../frontier-" + name`)
  reaches every project whose name starts with it;
- `scripts/<path>` reaches that script, or every script under a folder or name
  prefix; relative paths inside scripts are resolved against the script;
- relative paths inside a project's own files are resolved to the matching
  test file or to `#src`, both from the source file and from its compiled copy
  under `dist/` (one level deeper), so `"../../test/x.json"` in
  `test/fixture.ts` reaches `test/x.json`;
- `package.json` fields other than the dependency maps (exports, imports, bin)
  are scanned the same way.

The declared graph (package.json dependency maps, tsconfig `references`) is
read and must resolve, but it is not used as edges by itself. With
`verbatimModuleSyntax` (tsconfig.base.json) the only imports the compiler
erases are whole `import type ...` / `export type ... from` statements, so a
dependency used only that way cannot change what a test runs. Build and
typecheck stay full in CI, so a type change that breaks a dependent still
fails there. Comments that start a line are not scanned; trailing comments
and string contents are.

A node is **global**, reaching every workspace, when its text walks or names
workspaces at run time: a bare `"packages"` or `"apps"` literal, a templated
`packages/${...}` or `../${...}` path, a parent path that a concatenation
completes (`"../../../" + module`), `packages/*`, an unnamed `"@bark/" + x`
specifier, or running `git`, `npm` or `npx`. Global nodes and everything that
reaches them are always selected. On 15 Dec 2026 (main at `16be9203`) that
floor is the tests of `cli` (its `src/operator-doctor.ts` runs git), `eval`,
`evidence`, `frontier-curve`, `frontier-gates`, `frontier-reconcile`,
`indexer`, `integration` and `pnl`, plus four root script tests
(`gate-mutations`, `slo`, `ops-status-metrics`,
`frontier/corpus-lane.recorded`): 13 of 84 entries. `--explain` names the
file and the text that makes each node global.

## Limits

The scan is textual. It cannot see a test that reaches another workspace
without naming it in one of the shapes above: for example a path assembled
from pieces that never spell `packages/`, `../<name>`, `<name>/...` or
`@bark/` and never concatenate onto a parent path, or a test file of another
project that reads its own sibling files by a computed name and is imported
from outside by file path. Over-matching only widens the selection; these
misses would narrow it. Two guards make up for them: main, nightly and full-ci
runs keep the full suite, so the merge commit is always fully tested, and the
trace check below ran against the current tree.

## Evidence (15 Dec 2026, main at `16be9203`)

See the ci-12 pull request body for the table over the last 20 merged queue
PRs (mode, workspaces, share of test files).

Trace check (fix round 1). `npm test` ran once with a preload that logged,
per Node process, every module loaded and every file path read under
`packages/`, `apps/` and `docs/oracles/` (child processes started with their
own `env` included). Each process was mapped to the root test entry that
started it. For every workspace file an entry touched outside its own
project, one probe commit changed that file (or added a file to that
project), and the script had to select the entry. 1,765 processes gave 1,040
probes.

- Before this round the script missed three of them: `frontier-curve`'s tests
  load `frontier-solana` and `frontier-ledger` modules through
  `"../../../" + module`, and `docs/oracles/staged` plus
  `scripts/frontier/store-durability` read
  `frontier-fees/test/fee-sheet.synthetic.json` through a fixture's
  `"../../test/..."` path, which is relative to its compiled copy. (That run was
  stopped after about 40% of the probes, so there may have been more.)
- With the concatenated-parent, folder-name and compiled-copy rules above,
  every one of the 1,015 file probes selects its entries. The other 25 are
  whole fixtures folders, read only by `gate-mutations` and
  `frontier/corpus-lane.recorded`, which are in the always-selected floor.
