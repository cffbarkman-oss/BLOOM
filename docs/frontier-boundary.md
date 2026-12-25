# Recon / frontier package boundary

The recon tree owns interfaces, evidence contracts and fail-closed stubs.
The Astra workstream on the shared round-3 branch owns implementations in
`packages/frontier-*`, program crates in `programs/*` and application
composition in `apps/*`. Sol and Astra alternate runner-owned prompt commits
on this history (continued on `frontier/round3b-2026-12`). This makes
dependency inversion explicit: an implementation consumes the recon
contract, not the other way around. See the
[design index and shared seams](frontier/README.md) and the
[frontier TODO registry](frontier-todos.md). The
[architecture diagram and ADR index](architecture.md) distinguish
dependency direction, edit scope, runtime fences and review gates.
See [ADR 0005](adr/0005-frontier-package-boundary.md) for the original boundary.

## Source imports

`node scripts/check-frontier-boundary.mjs` runs in `npm run check` as
`frontier-boundary` and checks these directions:

| Importing workspace | Allowed target | Forbidden target |
| --- | --- | --- |
| Recon (`packages/*` other than `frontier-*`) | Other registered recon packages, including the `@bark/frontier` interface package; explicitly classified test tooling in owning tests | Any frontier implementation, app or unclassified local module |
| Frontier implementation (`packages/frontier-*`) | Recon public index, other registered implementation packages | Recon private modules, non-index subpaths and tests; unclassified local modules |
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

Recon and frontier targets must have a registered workspace owner; an import or export of
an unclassified repository-local module is refused at the importing file.
This includes ordinary TypeScript aliases resolving outside the workspace
layout, and explicit relative/file paths. Existing recon tests for
`packages/eval`, `packages/projection`, `packages/runner` and `packages/harness`
respectively exercise `scripts/eval-holdout.mjs`, `scripts/record-rpc.mjs`,
`scripts/serve-args.mjs` and `scripts/seed.mjs`. These exact tools are classified as recon-owned
for import checks, scanned in their own right and directly importable only
by the named workspace's tests. A directory-wide exemption would not preserve this
boundary. Literal import.meta.url imports in compiled TypeScript tests are
checked against the configured emitted module location, so these existing
test references are checked rather than silently lost during source scanning.
The dependency and licence gates continue to govern installed non-workspace
dependencies.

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

Local runs should set the base explicitly. Until the import, `origin/main`
is not an ancestor of the trunk `frontier/round3b-2026-12`, so the default
range covers trunk commits that are not this branch's. Use
`BARK_COMMIT_SCOPE_BASE=origin/frontier/round3b-2026-12`. The runbook
[base ref and trunk](runbooks/base-ref.md) gives the commands, the commit
subjects this gate accepts and how the queue's areas file is used.

The check uses read-only Git history, real `Prompt` trailers parsed by
Git, and each commit's parent edges, not the staged changes or net branch
diff. The historical wave-3 rule is unchanged: commits with a `wave3-`
trailer must preserve the original coarse whole-path protections and all
named protected regions. Round-2 integration is not retrospectively
classified using the new policy.

## Commit scope (round 3)

[ADR 0011](adr/0011-per-package-protected-regions.md) extends the earlier
function-scoped protection decision with per-package seals and independent
runner authorization. [ADR 0009](adr/0009-self-referencing-registers.md)
describes stable introducing-commit references; [ADR 0012](adr/0012-skip-records.md)
preserves unsuccessful attempts separately from handoffs.

Commits after the round-2 tip `d7704ce` in the checked range must have a
recognized subject and consistent single Prompt trailer (runner status
commits may omit the trailer). A missing, conflicting or duplicate
author-prompt trailer fails. For example, a Sol subject with an Astra
trailer is not an Astra commit. A body line is not a trailer. These are
metadata consistency checks, not cryptographic authentication of who
authored a commit; the runner's independent path authorization remains
necessary.

| Commit family | Permitted paths |
| --- | --- |
| `wave4-NN(slug)` | Recon / documentation / tooling, outside every protected whole path or changed named region; never frontier implementations, programs or apps unless exactly excepted. |
| `astra-ID(slug)` | Frontier implementation packages, programs, apps, `docs/**`, frontier scripts, root files and CI workflows. A recon file must be explicitly excepted and cite a registered AUD ID. |
| `r2-rebase(*)`, `r3-runner(*)` | Exact generated register paths (including generated count/table-bearing docs), not arbitrary docs, approval sources, tooling or package code. |

The [commit-scope exception list](audit/commit-scope.json) records only
explicit prompt permissions. Add a row to `allow` for each named file,
not a glob, directory, or package-wide exemption. For Sol, use
`{ "prompt": "wave4-NN", "path": "<exact file>", "reason": "<named step>" }`.
For an Astra recon fix use
`{ "prompt": "astra-ID", "path": "<exact file>", "auditId": "AUD-NNN" }`.
A06c and A07c record rows for their actual touched recon files; a general
audit assignment is not a blanket package exception. The S84 mutation
harness reporter exception is already recorded. The candidate's policy is
only a declaration, not authority. The checker compares every declaration
to a separately authorized exact row (including its reason or audit ID),
and checks each used exception against the independently authorized
introducing commit or single parent. The pre-S99 runner-accepted snapshot
`54e95ed11e30a563a6ce60605e7137b3b504d014` supplies the historical rows
for S84, A06c and A07c, bound to each original accepted commit. Repeating
their prompt on a later commit cannot reuse that grant.

New exceptions require the runner to supply an independent manifest via
`BARK_COMMIT_SCOPE_AUTHORIZATION_FILE`. This is an absolute filename
outside the judged worktree, controlled by the runner (see the
[runner protocol](runbooks/runner-commit-protocol.md)). With no manifest,
only the pinned historical grants are available. A candidate declaration,
a digest approval, and each matching external grant are independent
requirements; none substitutes for the others. A later record does not
authorize an earlier edit. Running this gate against candidate-authored
checker code alone is not an authentication mechanism; the runner must
control the verifier and the external input.

The [protected inventory](audit/protected-regions.json) now has one
whole-path seal per frontier package, program crate and app, in addition
to the existing recon seals and named regions. Future new implementation
roots must be registered from the original baseline, not from their new
contents. A changed protected region must have its own exact
[approval row](audit/protected-changes.md) with `self`, introduced in
the same commit by the authorized prompt. A file that touches both a
named region and a protected package needs both approvals if both change.
An unapproved earlier edit is a violation even if another commit reverts
it. All parent edges matter, including merge parents; missing or ambiguous
selectors and unreadable inputs fail closed.

The [prompt 40 integrity gate](handoff/wave3-40-protected-regions.md)
continues to check the worktree, including prospective nonignored files.
The original baseline and named selectors remain unchanged. Historical
coarse approval rows are preserved in the migration record and mapped
to actual package-specific introducing changes; they do not grant new
permission. Passing either gate supplies change-provenance evidence only,
not independent review or permission for a money-moving path.

## Owner decisions

[ADR 0010](adr/0010-recon-owner-decision-fence.md) records the round-3 denial
contract. The recon-owned `@bark/frontier` exports `FrontierGate` and
`OwnerDecision` types. The [decision register](frontier/decisions.json)
still contains Q01–Q17 and N1–N9 as unanswered runtime metadata with
unknown (`null`) source and date. This is not a claim about the separate
owner process decisions below. `OwnerQuestionN` is the separate N-question union used alongside
the existing Q-only `FrontierQuestion` at the recon fence; the pinned
frontier assumption seam is unchanged. An answered record must have an explicit source,
date and unique `decisionId` in the register; `isAnswered` reports
recorded status only, not release authorization.

Recon packages can use the public interface
`requireOwnerDecision(question, site, expectedDecisionId?)` from
`@bark/frontier` without importing `@bark/frontier-gates`. The build
copies the checked-in register into the compiled package; the
`recon-decisions` gate checks exact copy equality. All unanswered or
unavailable/invalid decisions throw `FrontierPendingError` carrying
the question and the site (no inferred F-item). No profile or environment
variable releases the fence. An answered row still denies unless the
caller pins its expected decision ID; pinning is necessary, not sufficient,
and the current fence denies even a match pending independent G6 review
and explicit implementation authorization. Recon does not implement
decision contents or use assumptions; these remain frontier concerns.
The owner approved N8 and N9 on 5 December 2026, as recorded in the
[assumption register](frontier/ASSUMPTIONS.md). N8 permits independent
test-only checking by a different model, never production imports;
N9 permits the AUD-044 unattributed label with high severity and
unsellable status retained. Q01–Q17 and N1–N7 remain unanswered.
Neither decision releases the runtime fence. Review process and limits
are in [ADR 0014](adr/0014-author-split-reviews.md).

The offline `recon-fence-sites` gate checks the generated
[call-site register](frontier/recon-fences.md), including prospective
sources. Regenerate it with `node scripts/recon-fence-sites.mjs --write`
when adding a fence. S86 installed no protected runtime calls; subsequent A06c and A07c
integrations are recorded under their audit and path authorization.
Use the generated inventory for current call sites.
No default is promoted to an owner answer, and no pending stub or TODO
is discharged by adding the API.

## Evidence lanes and review

[ADR 0013](adr/0013-recorded-corpus-lane.md) keeps recorded third-party
devnet observations separate from synthetic/localnet tests and
Bark-controlled qualification. No mainnet or funded action is authorized.
See [recorded corpus](recorded-corpus.md) for the partial external hold
and missing native comparisons.

The [runner protocol](runbooks/runner-commit-protocol.md) and
[CI policy](ci.md) describe the offline checks and manual optional lanes.
[Gate status](frontier/GATES.md), [review findings](audit/R3-OPEN.md)
and [frontier status](frontier/STATUS.md) remain separate from CI evidence.

## Verification

```sh
node --test scripts/check-frontier-boundary.synthetic.test.mjs scripts/check-commit-scope.synthetic.test.mjs
node --test scripts/supply-chain.test.mjs scripts/sbom.test.mjs
```

The tests use offline synthetic package trees, commit-parent records and temporary synthetic
Git repositories; they create no actual frontier implementation and write
no Git state in this worktree. They cover permitted public imports, prohibited dependency
directions and internal imports, unclassified local module refusal and restricted
test tooling, commit trailer consistency, per-parent scope checks, exact path/audit
exceptions, commit-bound approvals, runner register restrictions, isolated
external closure and licence checks. The
[verification index](verification.md) lists the aggregate gates.
Code written and tests passing are distinct from independent review and
production readiness. All existing frontier implementation, owner
decision, and independent review blockers remain in force.
