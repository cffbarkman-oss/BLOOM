# Workspace imports must be declared dependencies

**Confidence:** OBSERVED (test output before and after).

## Why this exists

A pnpm/npm workspace hoists every package into a shared store, so a package can import a sibling it never
declares and still build locally. The failure appears later: a consumer installs one package alone, or the
hoisting rule changes, and the import is missing. Two such bugs were found by hand - the CLI importing
`@bark/venues` and later `@bark/alerts` - which is a pattern, not bad luck.

`packages/integration/test/packaging.test.ts` scans every package's `src/**/*.ts` for `from "@bark/..."` and
asserts each dependency is declared in that package's dependencies or devDependencies. It runs with the
system tests, so CI enforces it.

## What its first run found

| Package | Undeclared import |
| --- | --- |
| cli | @bark/chart |
| cli | @bark/runner |
| cli | @bark/eval |
| server | @bark/tokenpage |

All four are now declared. Together with the two found by hand earlier (`venues`, `alerts`), that is **six
undeclared workspace imports** in a repository whose tests were green throughout, which is exactly what a
hoisting workspace hides.

## Version agreement, added next

A second test closes the gap the first one named: every declared `@bark/*` dependency must name the version
the workspace actually holds, and an unknown dependency fails. It passes today because every package is at
`0.1.0` - which is exactly when such a check is cheap to add and easy to trust, rather than retrofitted after a
release where one package moved.

## Cycle detection, added next

A third test walks the runtime dependency graph with a depth-first search and fails on any cycle, printing
the path it found. The workspace currently has none, and the check asserts it saw at least thirty packages so
a broken scan cannot pass by finding nothing.

## Limits

The tests check declared-name coverage, exact version equality against the workspace, and cycles among runtime
dependencies. They say nothing about npm tags, published versions, or cycles introduced only through
devDependencies - which are real cycles for some toolchains and are deliberately out of scope here.
