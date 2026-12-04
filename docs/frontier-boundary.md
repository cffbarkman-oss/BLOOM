# Recon / frontier package boundary

The recon tree owns interfaces, evidence contracts and fail-closed stubs.
The separate `frontier/astra-2026-12` workstream owns implementations in
`packages/frontier-*` and application composition in `apps/*`. This makes
dependency inversion explicit: an implementation consumes the recon
contract, not the other way around. See the
[design index and shared seams](frontier/README.md) and the
[frontier TODO registry](frontier-todos.md).

## Source imports

`node scripts/check-frontier-boundary.mjs` runs in `npm run check` as
`frontier-boundary` and checks these directions:

| Importing workspace | Allowed target | Forbidden target |
| --- | --- | --- |
| Recon (`packages/*` other than `frontier-*`) | Other recon packages, including the `@bark/frontier` interface package | Any frontier implementation or app |
| Frontier implementation (`packages/frontier-*`) | Recon public index, other implementation packages | Recon private modules, non-index subpaths and tests |
| App (`apps/*`) | Composition of interfaces and implementations | Not independently restricted by this source gate |

A frontier package uses recon's package name, where the manifest's root
entry really maps to its `src/index.ts` and corresponding compiled
index artifacts. Explicit imports of that same public source/compiled index
are supported; a nested/private index, a separately exported harness
subpath, or a CLI-only entry is not the public index. A package's
availability or type-only use does not waive the direction rule.

The scanner uses the existing TypeScript development dependency to parse
tracked and prospective nonignored TS/JS sources, including test sources.
It checks static imports and exports, type imports, literal dynamic imports
and require calls, triple-slash references, relative/file paths, literal
module-relative URL imports and ordinary configured TypeScript module
resolution. Recon dependencies in manifests (including dev, peer and
optional fields) are also checked. Failures identify the file and offending
reference. The scanner does not execute module code.

This is a static package-boundary check, not a runtime module sandbox or
general program analysis. Arbitrary runtime-computed targets are not
resolved by the scanner. Review new dynamic loading and build tooling for
the same boundary; a clean scan is not evidence that unknown targets are
safe. Generated/ignored outputs are not independently scanned as source.

## Dependency and licence rules

Root and recon manifests retain the zero-third-party-runtime-dependency
rule, the reviewed development-tool inventory and pinned local workspace
versions. There is no allowance for recon to depend on an implementation
or an app, even as a dev dependency.

The workspace inventory supports the existing `packages/*` layout and
its extension with `apps/*`. Register app manifests in the root workspace
list before adding app dependencies. Implementation and app dependencies
can be external only within their isolated dependency closure. The
dependency gate follows physical lockfile locations (hoisted and nested
dependencies); an unrelated external entry does not become exempt simply
because an app or implementation exists. Shared recon development tools
still require recon justifications.

The existing [licence gate](licences.md) applies the same exact SPDX
allow-list and manifest/lock/installation checks to the entire install,
including the implementation and app closures. It requires per-artifact
NOTICE records for vendored artifacts in both workspace trees. The
canonical registry, integrity and workspace-link checks still apply;
bundled dependencies remain prohibited. The generated
[development inventory](dev-dependencies.md) describes recon tools, the
licence inventory describes the complete installed hierarchy, and the
[SBOM](sbom.md) includes registered app workspaces.

## Commit scope (wave 3)

```sh
node scripts/check-commit-scope.mjs
node scripts/check-commit-scope.mjs --base origin/main --head HEAD
```

The first command defaults to the `origin/main..HEAD` history range.
Base selection is explicit `--base`, then `BARK_COMMIT_SCOPE_BASE`, then
`BARK_BASE_REF`, then `origin/main`. CI supplies the pull request base
SHA or the previous pushed SHA for its aggregate run (so a push whose
remote-tracking ref already equals HEAD is not an empty range).

The check uses read-only Git history and real `Prompt` trailers, not
subjects, staged changes or the net branch diff. Every commit whose
Prompt value begins with `wave3-` must preserve all whole-path protections
and named regions in the committed head
[protected inventory](audit/protected-regions.json). It compares against
each parent, including merge parents, retaining the existing region
selection and CRLF normalization rules. Missing or ambiguous selectors,
unreadable inputs, protected path additions/deletions and region text
changes fail. A later revert does not excuse a prohibited earlier change.

The [prompt 40 integrity gate](handoff/wave3-40-protected-regions.md)
continues to check the current worktree, including prospective changes.
Its whole-path seals (including implementation packages and apps) and
[review record](audit/protected-changes.md) are unchanged. This prompt
does not grant approval to change those seals: authorized frontier-branch
integration must address the applicable protected-region review process
separately. Passing the import/licence gates on a synthetic frontier tree
is not permission for wave 3 to write implementation files.

## Owner decisions

The recon-owned `@bark/frontier` exports `FrontierGate` and
`OwnerDecision` types. The [decision register](frontier/decisions.json)
initially records Q01–Q17 as unanswered with unknown (`null`) source
and date. An answered record has an explicit source and date; the
`isAnswered` predicate reports recorded status only. It neither validates
the answer nor evaluates an implementation or release gate. No default
is promoted to an owner answer, and no pending stub or TODO is discharged.

## Verification

```sh
node --test scripts/check-frontier-boundary.synthetic.test.mjs scripts/check-commit-scope.synthetic.test.mjs
node --test scripts/supply-chain.test.mjs scripts/sbom.test.mjs
```

The tests use offline synthetic package trees and synthetic commit-parent
records; they create no actual frontier implementation and write no Git
state. They cover permitted public imports, prohibited dependency
directions and internal imports, commit trailer filtering, per-parent
scope checks, isolated external closure and licence checks. The
[verification index](verification.md) lists the aggregate gates.
Code written and tests passing are distinct from independent review and
production readiness. All existing frontier implementation, owner
decision, and independent review blockers remain in force.
