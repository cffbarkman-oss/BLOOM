# Plan: import bark-recon into BLOOM

| | |
| --- | --- |
| Date | 8 Dec 2026 (Europe/Stockholm) |
| Status | **proposal, needs Charlie's approval** |
| BLOOM `main` read | `c5fbbe117139f2be388a2d5ae5d68b4786c9ceaf` |
| bark-recon trunk read | `2cc46219354678694fbad83143844966465af205` (`origin/frontier/round3b-2026-12`) |
| Queue item | `import-01-recon-import-plan` |
| Scope | Planning document only. No import was done and no repository other than this file was changed. |

Owner decisions behind this plan: review and merge in bark-recon first, then consolidate into BLOOM (7 Dec 2026 16:14 and 16:44 #1); archive before closing anything (7 Dec 16:44 #4); new feature work goes to BLOOM after the import (7 Dec 23:15 Q6). This plan does not re-decide any of them.

Reading conventions. Paths marked **recon:** are in bark-recon at `2cc46219`. Paths marked **BLOOM:** are in this repository at `c5fbbe11`. "Rehearsed" means the result was observed in the throwaway clone described in section 6. "By reading" means it follows from the cited code and was not run.

Two terms are used throughout:

- **First-parent history** is the chain you get by always following a commit's first parent. For a GitHub merge commit, the first parent is the branch that was merged into and the second parent is the pull request.
- A **self row** is a row in recon: `docs/audit/protected-changes.md` whose Commit column says `self`. The protected-change gate resolves it to the commit that introduced the row (104 such rows today, plus 39 rows that name a commit hash).

## Summary

**Recommendation:** merge bark-recon at the BLOOM repository root, keeping its full history (option c), as one draft pull request that Charlie merges with "Create a merge commit".

It is the only option where every file keeps its path, so every historical lookup the gates make still finds its file. In the rehearsal it merged with one conflict (`.gitignore`), every BLOOM check that gives a valid result offline passed, and all seven commits that recon's gates pin by hash stayed reachable.

It is not a drop-in. The rehearsal found four things that must be fixed first (section 5, items R1 to R5):

1. The protected-change gate and the audit-status gate fail after any normal pull-request merge of the import, because they follow first-parent history and the recon history sits behind a second parent. A probe showed that teaching two lookups to cross a merge commit restores the exact pre-import result ("89 regions, 27 whole-path protections").
2. Three tree-wide recon gates fail on files BLOOM already holds (13, 424 and 148 output lines). They fail closed, which is the safe direction.
3. After the import, the commit-scope gate rejects ordinary BLOOM commit subjects such as `docs(...)`.
4. Recon's root `.gitattributes` would apply to one byte-pinned BLOOM evidence file.

Three findings affect bark-recon **today**, before any import:

- **Merge method for the review-fix pull requests.** Merging a pull request that adds self rows with "Create a merge commit" turns the protected-change gate red on the trunk. Rehearsed with #19 (`rf-ledger-curve`): merge commit fails, "Rebase and merge" and squash pass. See decision 4 in section 8.
- **The trunk tip is already red on one gate.** The CI workflow files select the netcup runner, but the checked-in workflow schema still expects `ubuntu-latest`, so the `verification index` gate cannot pass (rehearsed with the schema validator).
- **bark-recon #13 would collide with BLOOM's rules.** It adds root `AGENTS.md` and `CLAUDE.md`, which BLOOM already has and checks.

History-dependent gates found: **8 of the 80** gates in `npm run check`, plus one CI preflight step and one CLI runtime check (section 2).

Same-model AI review is not an independent audit. Nothing in this plan clears anything for mainnet or real funds.

## 1. Inventory of the bark-recon trunk

**Size and history.** 2,889 tracked files, 847 commits (720 on the first-parent chain, 4 merge commits). The local object store for all of bark-recon's branches is 12.7 MiB.

**Top-level layout** (file counts):

| Path | Files | What it is |
| --- | --- | --- |
| `packages/` | 1,724 | 69 npm workspace packages (`@bark/*`), including 13 `frontier-*` packages |
| `apps/` | 43 | one workspace, `apps/web` |
| `programs/` | 13 | three C programs for localnet: `bark-liquidity-controller`, `bark-settlement`, `bark-wallet-receipt` |
| `docs/` | 874 | handoffs (197), fixtures (174), audit registers (110), research, frontier, ADRs and about 160 single documents directly under `docs/` |
| `scripts/` | 206 | gate scripts and their self-tests (`.mjs`) |
| `config/`, `data/` | 14, 1 | policy and allowlist JSON, evaluation split ids |
| `.github/workflows/` | 2 | `ci.yml`, `ci-optional.yml` |
| Root files | 12 | `package.json`, `package-lock.json`, `tsconfig.json`, `tsconfig.base.json`, `README.md`, `LICENSE` (MIT), `.gitignore`, `.gitattributes`, `.editorconfig`, `.env.example`, `.nvmrc`, `labels.jsonl` |

**Workspaces.** recon: `package.json:11-14` declares `packages/*` and `apps/*`: 70 workspaces. The root package is private and named `bark-recon`.

**Toolchains.**

| Tool | Requirement | Source |
| --- | --- | --- |
| Node | `>=22.12 <25`; `.nvmrc` pins 22.23.5; CI runs Node 22 and 24 | recon: `package.json:8-10`, `.nvmrc`, `.github/workflows/ci.yml` |
| npm | workspaces, lockfile version 3, 155 locked entries | recon: `package-lock.json`; rehearsal output of `scripts/lockfile-check.mjs` |
| TypeScript | `^5.7.2`, built with `tsc -b`; the only other dev dependencies are `@types/node` and `fast-check` | recon: `package.json:36-40` |
| C for Solana SBF | platform-tools v1.57 `clang` and `ld.lld`, pinned by SHA-256, reproducible-build check | recon: `programs/bark-liquidity-controller/build.localnet.sh:5-12` |
| Rust, Cargo, Anchor | none. No `Cargo.toml`, `Anchor.toml` or `.rs` file exists in the tree | `git ls-tree` over the trunk |
| Local Solana validator | needed only by the manual localnet lane; the workflow does not install it | recon: `docs/ci.md:110` |

**CI workflows.**

- recon: `.github/workflows/ci.yml` runs on pushes to `main` and on pull requests (lines 3-6). Four jobs (`build`, `unit`, `system`, `gates`), each on Node 22 and 24, give eight check names: `build (22)`, `build (24)`, `unit (22)`, `unit (24)`, `system (22)`, `system (24)`, `gates (22)`, `gates (24)` (recon: `docs/ci.md:18-29`). Every job checks out `refs/heads/main` and then the event commit with full history, and refuses a shallow clone or a missing `origin/main` (lines 20-30).
- recon: `.github/workflows/ci-optional.yml` is manual only (`workflow_dispatch`), with three lanes: `localnet`, `capture`, `drift`.
- Both files run on `[self-hosted, linux, x64, netcup]` since bark-recon #16.

**What `npm run check` runs.** recon: `scripts/check-all.mjs:16-97` lists 80 gates, run in order, stopping at the first failure, with a summary written to `dist/gate-summary.json` (lines 99-171). The list includes the unit tests (`npm test`, line 73) and system tests (line 71). CI calls the same script from the `gates` job with `BARK_COMMIT_SCOPE_BASE` set to the pull request's base commit (recon: `ci.yml:127`).

The per-gate keep, change or drop list is the job of the sibling item `import-02-gate-inventory`. This plan covers only the gates that the import layout can break.

## 2. Gates that depend on git history or commit identity

### 2.1 The eight gates

Line numbers after the gate name are its entry in recon: `scripts/check-all.mjs`.

| Gate | What it needs from git | Where |
| --- | --- | --- |
| **protected-regions** (line 55) | A fixed baseline commit `245cc881…` that must be an ancestor of `HEAD` and must never change. Baseline digests are recomputed from the files **at that commit**. Explicit approval rows must name reachable commits. The "S85 migration" commit is found by a first-parent log of the registry file and its `Prompt: wave4-85` trailer. Self rows are resolved along first-parent history. | recon: `scripts/check-protected.mjs:22-23`, `:161-181`, `:218-236`, `:302-304`, `:331-352`, `:359-370`; `scripts/register-self-row.mjs:22-45` |
| **commit scope** (line 27) | Six pinned commits: the round-2 tip `d7704ce6…`, an accepted snapshot `54e95ed1…`, three accepted commits, and one further commit that predates the policy file. Files are read at those commits. Every non-merge commit between the base and `HEAD` that is not an ancestor of the round-2 tip must match a subject grammar. Changed paths come from `git diff-tree`. | recon: `scripts/check-commit-scope.mjs:22-30`, `:76-104`, `:206-210`, `:353-359`, `:388-399`, `:405`, `:413`, `:431`, `:450-452` |
| **audit-status** (line 56) | Cited commits must exist. Each `Prompt: wave3-NN` reference must match exactly one commit in `HEAD`'s history. Self rows use the same first-parent resolver as protected-regions. | recon: `scripts/audit-status.mjs:223-262`, `:311-328` |
| **handoff index** (line 50) | Reads the whole history of `HEAD` and indexes commits by subject. Validates skip commits against their exact parent. | recon: `scripts/handoff-index.mjs:29-31`, `:59-63`; `scripts/skip-record.mjs:194-219` |
| **frontier-status** (line 51) | Refuses a shallow clone, then reads the whole history of `HEAD` for `astra-…` subjects and trailers. | recon: `scripts/frontier-status.mjs:56-62`, `:103-105` |
| **secret scan** (line 32) | Scans every tracked file, plus every blob changed between the base ref and `HEAD`. | recon: `scripts/secret-scan.mjs:112-137`; `scripts/security-scan-io.mjs:63-96` |
| **OpenAPI contract** (line 80) | `git show <ref>:docs/openapi.json` at `HEAD`, at the base ref, at the event base and at `HEAD^`. | recon: `scripts/openapi.mjs:206-228` |
| **api-changelog** (line 84) | Reads `docs/openapi.json` at the base ref. | recon: `scripts/gen-api-changelog.mjs:276-292` |

Outside the aggregate:

- **CI history preflight.** Every CI job requires a full clone and a local `refs/remotes/origin/main` (recon: `ci.yml:30`, pinned by `scripts/ci-workflow-schema.mjs:95`).
- **`bark doctor`.** The operator CLI reports whether `origin/main` resolves (recon: `packages/cli/src/operator-doctor.ts:132-150`). This is a runtime check, not a gate.
- **Shared base ref.** The base defaults to `origin/main` and can be overridden with `BARK_BASE_REF` (recon: `scripts/base-ref.mjs:10-22`). In bark-recon today `origin/main` is an old branch, 345 commits behind the trunk. In BLOOM it would be the real trunk.

Seven further gates call git only to list tracked files, through `trackedPaths()` (recon: `scripts/security-scan-io.mjs:26-29`). They do not depend on history, but they do depend on what else is in the repository. That matters for option c (section 3).

### 2.2 What breaks under each layout option

The options are defined in section 3. Every column assumes the import lands as a GitHub merge commit with BLOOM `main` as first parent, which is the only shape a pull request can produce.

| Gate | (a) prefix, history kept | (b) prefix, no history | (c) root, history kept |
| --- | --- | --- | --- |
| protected-regions | **Fails.** The pinned commits are reachable, but files at old commits are not under the prefix, so the baseline digests, the S85 lookup and the self rows cannot be read. | **Fails at once:** "protected baseline commit is missing or unreachable" (`check-protected.mjs:360-363`), and 39 explicit rows name unreachable commits (`:302-304`). It can only pass by regenerating the baseline, which the gate's own header forbids (`:8-9`). | Pinned commits and old files resolve (rehearsed). **Fails** on the two first-parent lookups (rehearsed). Passes again with a merge-aware lookup (probe, section 6). |
| commit scope | **Fails**, and part of it **fails open**: `git diff-tree` prints paths from the repository root (`recon/packages/…`), which no longer match the scope patterns (`check-commit-scope.mjs:71-74`, `:111-117`), so protected-path edits would stop being noticed. | **Fails:** the round-2 tip is an unknown revision (`:398`) and the accepted snapshot cannot be read (`:405`). | The import itself **passes** (rehearsed, 120 commits checked). Afterwards every ordinary BLOOM commit is checked against the subject grammar: `docs(...)` fails, `fix(review-…)` passes (rehearsed). |
| audit-status | **Fails** (self rows; `HEAD:docs/handoff` is root-relative, `audit-status.mjs:256`). | **Fails:** cited commits and `Prompt:` trailers are gone. | **Fails** on self rows; passes with the merge-aware lookup (rehearsed). |
| handoff index, frontier-status | History is readable and no BLOOM commit matches their subject grammars (0 of 942, rehearsed), but the skip-record check reads a file at an old commit and would miss it (by reading `skip-record.mjs:198-205`). | **Fail:** the commits they index no longer exist. | Not affected by BLOOM history. frontier-status passed; handoff index gave the same result as the recon-only control (rehearsed). |
| secret scan | The tree part sees only the prefix; the history part sees the whole repository (by reading `security-scan-io.mjs:63-68`). | Same as (a). | The tree part also scans all BLOOM files and flags every binary one (by reading `secret-scan.mjs:102-109`). Not rehearsed; needs a build. |
| OpenAPI contract, api-changelog | `git show <ref>:docs/openapi.json` is root-relative, so the baseline is never found (by reading). | Same as (a). | On the import pull request only, the base (BLOOM `main`) has no `docs/openapi.json`, which both scripts treat as first adoption. api-changelog passed (rehearsed). |
| CI preflight and workflow schema | GitHub only runs workflows from the root `.github/workflows/`, but the schema gate reads `.github/workflows/ci.yml` relative to where it runs (recon: `scripts/verify-index.mjs:20-21`). The checked file would not be the file that runs. | Same as (a). | The two workflow files land at the same paths with no name clash. `origin/main` is BLOOM's trunk. |

Columns (a) and (b) are by reading; only option (c) was rehearsed. Two git behaviours explain column (a). Checked in this worktree from inside `docs/`: `git ls-tree` prints paths relative to the current directory, while `git diff-tree` prints them from the repository root and `git show HEAD:<path>` only accepts root-relative paths.

## 3. Layout options

### 3.1 The three options

**(a) Subtree merge under a prefix, history kept.** `git subtree add --prefix=recon <sha>` or the equivalent `git merge -s ours --allow-unrelated-histories` plus `git read-tree --prefix=recon/`.

- History: BLOOM gains one merge commit whose second parent is the recon tip. All 847 commits keep their hashes. A path-limited `git log recon/<file>` stops at the import, because older commits used un-prefixed paths.
- Good: BLOOM's root is untouched. No file collision. Recon's `.gitattributes`, `.gitignore` and MIT `LICENSE` apply only below `recon/`. The tree-wide gates see only recon files.
- Bad: every gate that reads a file at an old commit breaks (section 2.2), and one breakage fails open. Fixing it means making the money-path provenance code path-aware per revision, which is the largest and riskiest gate change of the three options. The code would then live under `recon/` for good, or need a second gate-breaking move later.

**(b) The same prefix without history.** One snapshot commit that records the source hash.

- History: none. `git blame` credits everything to the import commit. bark-recon would remain the only copy of the review trail.
- Good: simplest git operation, smallest repository.
- Bad: all eight history-dependent gates break, and the money-path ones can only be made green by regenerating the protected baseline and dropping 143 approval rows. That removes the evidence an outside audit will ask for (owner decision 7 Dec 2026 16:44 #2).

**(c) Root-level merge, history kept.** Recon's `packages/`, `apps/`, `programs/`, `config/`, `data/` sit beside BLOOM's `phase-a/`; `docs/`, `scripts/` and `.github/` are shared.

- History: one merge commit (two after GitHub's own merge commit), all hashes kept. Path-limited log and blame keep working because no path changes.
- Good: no historical lookup changes. Only one path exists on both sides (`.gitignore`); `docs/` and `scripts/` share no file name, also when compared case-insensitively. The schema-checked workflow files stay the files that run. It is the natural layout for the product: the backend packages at the root of the Bark repository.
- Bad: the first-parent problem (section 2.2). Tree-wide recon gates see BLOOM's files. Recon's root files start to apply to all of BLOOM: `.gitattributes`, the MIT `LICENSE`, a `README.md` titled "bark-recon", and a root `package.json` named `bark-recon`. `docs/` and `scripts/` become shared name spaces (BLOOM has 5,501 files under `docs/`, recon 874).

### 3.2 Effect on BLOOM's own gates

| BLOOM gate | How it works | (a) | (b) | (c) |
| --- | --- | --- | --- | --- |
| `scripts/check_bark_workflow.py` | Fixed paths under `docs/bark/` and pinned SHA-256 values (lines 8-10, 21-28, 132-136). No git history. | no effect | no effect | no effect (rehearsed: PASS) |
| `scripts/check-static.py` | Fixed files, including non-empty root `AGENTS.md` and `CLAUDE.md` (lines 5-20). | no effect | no effect | passes (rehearsed). bark-recon #13 must not bring its own root `AGENTS.md` / `CLAUDE.md`: BLOOM's rule files must win (`scripts/bark_rules_contract.py:57-80`). |
| Runtime-assembly manifests (`phase-a/launchpad/overnight/workspace-index/source-check.mjs`, `index.test.mjs:88`, `:98`) | `git show <pinned BLOOM commit>:<path>`. Needs BLOOM's commits and paths unchanged. | no effect | no effect | Commits and paths are unchanged. Recon's root `.gitattributes` (`* text=auto eol=lf`) would newly cover one byte-pinned file stored with CRLF line endings, `phase-a/launchpad/research/public-docs/raydium-upgrade-notice.txt` (pinned in `phase-a/launchpad/research/CAPSULE-SHA256.json:175`). A checkout leaves it unchanged, but `git add --renormalize` rewrites 199 lines (rehearsed). Needs a one-line guard (R5). |
| `scripts/restore_bark_source_objects.py` | Unpacks a pinned object pack into a new, separate store (lines 16-24, 32-47). | no effect | no effect | no effect (rehearsed: 94 objects restored) |
| `npm ci --prefix phase-a` and `npm test --prefix phase-a` | A separate npm root. | no effect | no effect | The new root `package.json` only lists `packages/*` and `apps/*`, so `phase-a` does not become a workspace (by reading; not rehearsed, needs network). |

### 3.3 Recommendation

**Option (c).** The reasons, in order of weight:

1. Its failures are loud. Everything that breaks under (c) turns a gate red. Under (a), part of the commit-scope gate silently stops matching protected paths.
2. It needs the smallest change to the money-path provenance code: two lookups learn to cross a merge commit. bark-recon needs that same change anyway for its own merge commits (section 6.3).
3. It leaves the code where the product will want it, so there is no second move.

What would change this recommendation: if Charlie or legal want recon's MIT licence and its "forbidden sources" rule kept to a clearly separate directory, or want BLOOM's root left untouched, choose (a) and budget for a path-aware redesign of the history gates under CRITICAL review. Option (b) is not recommended in any case.

## 4. CI and rulesets

### 4.1 Live settings read on 8 Dec 2026 (read-only GitHub API)

| Repository | Ruleset | Rules |
| --- | --- | --- |
| BLOOM | "Bark main protection (2026-12-07)", default branch, no bypass actors | no deletion; no non-fast-forward; pull request required (0 approvals; merge, squash and rebase all allowed); required checks `Bark workflow contract and handoff`, `Bark accepted runtime contracts`, `Static artifact integrity` |
| BLOOM | "Bark V2 migration tag ref freeze", all tags, no bypass actors | no tag can be created, changed or deleted |
| bark-recon | "Bark main protection (2026-12-07)", default branch (`main`) | same shape; required checks are the old `verify (20)`, `verify (22)`, `verify (24)` |

The eight recon check names are not required anywhere today: bark-recon's ruleset covers only its stale `main`, not the trunk branch.

### 4.2 Job mapping under option (c)

| Today | After the import | Name change |
| --- | --- | --- |
| BLOOM `quality.yml`: `Static artifact integrity` | unchanged | none |
| BLOOM `bark-workflow-v2.yml`: `Bark workflow contract and handoff`, `Bark accepted runtime contracts`, and the non-required legacy job | unchanged | none |
| recon `ci.yml`: `build`, `unit`, `system`, `gates` on Node 22 and 24 | the same file at the same path, now running in BLOOM | none. The job names are pinned by recon: `scripts/ci-workflow-schema.mjs:128-146`, so renaming them (for example to `recon build (22)`) would be a schema change. |
| recon `ci-optional.yml`: manual `localnet`, `capture`, `drift` | the same file; it becomes dispatchable because it is then on the default branch | none; stays manual and not required |

Points to know:

- Every BLOOM pull request would start 12 jobs on the netcup runners (8 recon, 4 BLOOM). Each recon job runs its own `npm ci` and build. Do not add path filters to required checks: a required check that never starts blocks the merge.
- Recon's jobs check out `refs/heads/main` as their base (recon: `ci.yml:22`). In BLOOM that is the trunk, which is what the gates assume.
- BLOOM pins `actions/checkout` to a commit hash (BLOOM: `.github/workflows/quality.yml:11`); recon uses the moving tag `@v4` (recon: `ci.yml:20`). Aligning them is a recon schema change and can wait.
- The schema mismatch (runner label) must be fixed in bark-recon before the import, or `gates (22)` and `gates (24)` arrive red (R4).

### 4.3 What Charlie changes in the BLOOM rulesets

Agents do not edit rulesets. In order:

1. **Before merging the import pull request:** nothing has to change. Merge it with **"Create a merge commit"**. Squash would turn it into option (b) by accident; rebase would rewrite all 847 hashes. Optionally restrict the ruleset's allowed merge methods to `merge` for that day.
2. **After the import is on `main` and the eight recon checks have been seen green there:** add `build (22)`, `build (24)`, `unit (22)`, `unit (24)`, `system (22)`, `system (24)`, `gates (22)`, `gates (24)` to the required checks of "Bark main protection (2026-12-07)". Keep the three existing ones.
3. **Archive ref:** tags are blocked, so use an archive **branch** as on 7 Dec (BLOOM: `docs/bark/context/ARCHIVE-SHAS.md`), or allow `archive/*` tags in the tag ruleset first.
4. **On rollback:** remove the eight added checks before or together with the revert, or every later pull request waits for checks that no longer run.

## 5. Order of work and preconditions

State as read on 8 Dec 2026, about 02:30. The live queue is `/home/bark/bark-context/QUEUE.md`.

**Step 0. Charlie decides** the items in section 8. Nothing below starts before that.

**Step 1. The six review-fix batches are merged in bark-recon.**

| Batch | Pull request | State when read |
| --- | --- | --- |
| `rf-venue-quotes` | #18 | open draft; adds 1 self row |
| `rf-ledger-curve` | #19 | open draft; adds 5 self rows |
| `rf-programs-wallet` | #20 | open draft; adds 9 self rows |
| `rf-execution` | #21 | open draft; its head fails protected-regions on its own (6 changed digests with no row), so it is not ready |
| `rf-lexical-filter` | none yet | implementing |
| `rf-messaging-gates` | none yet | queued |

Until R1 lands, merge any pull request that adds self rows with **"Rebase and merge"**, not "Create a merge commit" (section 6.3). Squash also passed for #19, but for a pull request with several commits GitHub's default squash subject is the pull request title (`queue: rf-…`), which the commit-scope grammar rejects (by reading recon: `check-commit-scope.mjs:84-104`); a squash is only safe if the subject is edited to the `fix(review-…): ` form.

**Step 2. Charlie folds or closes draft pull requests #11 and #12** (owner decision 7 Dec 23:15 Q2, revisit "once #11/#12 are decided"). Each has 15 commits that are not in the trunk. `gates-02` follows #11 (Q12).

**Step 3. The remaining open bark-recon pull requests are settled.**

- **#13** (root `AGENTS.md` / `CLAUDE.md` pointer): close without merging. BLOOM's own root rules apply after the import, and a merge would create two conflicts that BLOOM's files must win.
- **#14** (Claude review of round3b, 10 commits, documents only): merge before the freeze so the review record travels with the code. AGENTS.md requires delivered review documents to stay byte-for-byte.
- Queue pull requests (#22 to #25 when read, and any later ones): merge or close. Anything not merged before the freeze is re-opened against BLOOM afterwards.

**Step 4. The stacked history pull requests #1 to #10 are archived, then closed without merging** (7 Dec 16:44 #4).

| Pull request | Head branch | Is the head already inside the trunk? |
| --- | --- | --- |
| #1, #2, #3, #4, #5, #6, #8 | `build/recon-goal-loop`, `audit/security-bugs`, `docs/frontier-design`, `test/harden-loop`, `build/wave2`, `build/wave3`, `frontier/astra-2026-12-r2` | yes, nothing is lost by closing |
| #7 | `frontier/astra-2026-12` | no: 21 commits, superseded by the rebased round 2 |
| #9 | `frontier/round3-2026-12` | no: 4 commits, superseded by round3b |
| #10 | `frontier/round3b-2026-12` | it is the trunk itself |

Do not merge the stack down into bark-recon `main`. `main` is 345 commits behind the trunk and has 2 commits the trunk lacks (#15, the runner change that the trunk has through #16), so it cannot be fast-forwarded, and a merge commit there would break the first-parent lookups in the same way as the import does (by reading, section 2.1). The import source is the trunk branch tip, not bark-recon `main`. Create one archive branch per head first, including #7 and #9.

**Step 5. Gate readiness in bark-recon.** These are proposals for new queue items; none is authorised by this document. R1 to R4 are each their own pull request in bark-recon, so that they are reviewed under recon's own gates and mutation tests.

| Item | What | Why | Review class |
| --- | --- | --- | --- |
| R0 | Full dry run on a throwaway merge with `npm ci`, build and all 80 gates | This rehearsal ran 15 of the 80 gates one by one, without a build. The complete list of red gates is needed before designing R3. | STANDARD (report only) |
| R1 | Merge-aware lookups: the self-row resolver (recon: `scripts/register-self-row.mjs:22-45`) and the S85 lookup (recon: `scripts/check-protected.mjs:339-352`) continue into the single parent that carries the row or registry when the first parent lacks it | Needed for the import under any history-keeping option, and for bark-recon's own merge commits | CRITICAL (money-path guard) with Charlie's sign-off |
| R2 | A commit-scope rule for commits that are not Sol, Astra, runner or review commits, valid only when the commit touches no recon-owned or protected path | Otherwise every `docs(...)` or `feat(...)` commit in BLOOM turns `gates` red. Note that `review`, `fix(review-…)` and `ci` subjects skip all scope checks today (recon: `check-commit-scope.mjs:210`). | CRITICAL |
| R3 | One list of BLOOM-owned roots that the tree-wide gates skip: `trackedPaths()` (recon: `scripts/security-scan-io.mjs:26-29`, used by seven gates) and the `docs/` walk in recon: `scripts/urls-check.mjs:23-34` | test-reporter, forbidden-sources and urls fail on existing BLOOM files (section 6.2); the secret scan will flag BLOOM's binary files | STANDARD, plus Charlie's view on secret-scan coverage |
| R4 | Make recon: `scripts/ci-workflow-schema.mjs:119-125` and `:149-155` agree with the netcup runner labels in the workflow files | The trunk tip is red on `verification index` today | STANDARD |
| R5 | Root files: a `-text` rule for BLOOM's retained evidence (a small BLOOM pull request before the import), and the answers to decision 6 on `LICENSE`, `README.md` and the package name | Keeps the import pull request a pure merge | ROUTINE, after decision 6 |

Sibling queue items already planned: `import-02-gate-inventory`, `import-03-open-findings-register`, `decisions-01-question-answer-map`, `gates-01-decisions-register`, `gates-02-root-test-wiring`.

**Step 6. Freeze.** Charlie names the exact bark-recon commit to import. Nothing merges into the bark-recon trunk after that. Charlie creates the two archive branches (section 7.2). Before the freeze, the check in section 9 must show no BLOOM path under `apps/`, `programs/`, `packages/` or `docs/audit/`.

**Step 7. The import pull request (draft) in BLOOM.** A branch from current `main`, one `git merge --allow-unrelated-histories --no-ff <frozen sha>`, `.gitignore` resolved as the union of both files, and nothing else. Review means proving the merge is pure (section 7.1, checks 3 and 4), not re-reviewing 2,889 files that were already reviewed in bark-recon.

**Step 8. Acceptance and merge.** The checks in section 7.1 pass on the pull request head. Charlie merges with "Create a merge commit". The checks are run again on `main`, because the first-parent shape there differs from the pull request head.

**Step 9. Afterwards.** Charlie adds the eight required checks. T3 repoints the queue's bark-recon items to BLOOM and records dated updates for the context-pack rows that still describe bark-recon as a separate repository (the standing "Do not touch bark-recon" row; the 6 Dec #15 wording "frontier stays in bark-recon frontier packages"). The held items `recovery-01` and `devnet-02` become startable (7 Dec 23:15 Q6, Q7). bark-recon is archived per decision 9.

## 6. Rehearsal

### 6.1 What was done

Option (c) only, in a throwaway clone, on 8 Dec 2026. No `npm install`, no network, no push. The clone was deleted at the end; `/tmp/import-rehearsal-*` does not exist.

Two deviations from the item's example commands:

- The bark-recon checkout's local branch `frontier/round3b-2026-12` is stale at `74c3c9a5`, so the remote-tracking ref was fetched instead. It is the commit named in the header.
- The clone was placed one level down (`/tmp/import-rehearsal-1/repo`) so that a symlink to bark-recon's already installed `node_modules` could sit outside it. The gate scripts need the `typescript` package. Nothing was installed or written in either real checkout.

```
mkdir /tmp/import-rehearsal-1 && cd /tmp/import-rehearsal-1
git clone --no-local --branch queue/import-01-recon-import-plan-2026-12-08 /home/bark/code/BLOOM repo
cd repo && git checkout -b rehearsal-main                       # c5fbbe11
git fetch /home/bark/code/bark-recon \
  refs/remotes/origin/frontier/round3b-2026-12:refs/heads/recon-tip   # 2cc46219
git checkout -b import-rehearsal
git merge --allow-unrelated-histories --no-ff --no-commit recon-tip
#   CONFLICT (add/add): .gitignore        (the only conflict)
#   .gitignore := the 10 distinct lines of both files
git add .gitignore && git commit                                # "M"  = [c5fbbe11, 2cc46219]
git checkout rehearsal-main && git merge --no-ff import-rehearsal   # "M2" = [c5fbbe11, M]
ln -s /home/bark/code/bark-recon/node_modules /tmp/import-rehearsal-1/node_modules
git worktree add --detach ../recon-only recon-tip               # control: recon alone
git worktree add --detach ../bloom-only c5fbbe11                # control: BLOOM alone
git fetch /home/bark/code/bark-recon \
  refs/remotes/origin/fix/review-ledger-curve-2026-12-07:refs/heads/rf-ledger-curve   # 575b5d33, for section 6.3
#   ... gate runs below ...
rm -rf /tmp/import-rehearsal-1
```

`M` is what the import branch would contain. `M2` has the shape of both GitHub's "Create a merge commit" result and the merge ref that pull-request CI checks out.

### 6.2 Outcomes

**Git mechanics.**

| Check | Result |
| --- | --- |
| Conflicts | 1 (`.gitignore`, add/add) |
| Files after the merge | 10,074 (7,186 BLOOM + 2,889 recon - 1 shared) |
| Commits | 1,790 at `M` (942 BLOOM + 847 recon + 1) |
| Object store of the clone | 33,893 objects, 87.3 MiB packed (an upper bound: the clone carried every BLOOM branch) |
| BLOOM files changed by the merge | only `.gitignore` |
| Recon files changed by the merge | only `.gitignore` |
| Seven commits pinned by recon gates (`245cc881`, `d7704ce6`, `54e95ed1`, `a7b56bd7`, `8c9e3e76`, `1229fccc`, `51198775`) | all reachable from `M` |
| `git status` after the merge | clean |

**BLOOM gates at `M`.** `check_bark_workflow.py` PASS; `check-static.py` pass; the seven unit-test files of the "workflow contract" job (handoff, task records, review, scorecard, environments, rules contract, source history) all OK; `restore_bark_source_objects.py` restored 94 objects. The runtime-contract test `index.test.mjs` is **not evidence either way**: without `npm ci --prefix phase-a` it failed 11 of 13 tests in the BLOOM-only control too, with an identical pass/fail list in the merged tree. CI on the real pull request must confirm it.

**Recon gates, unmodified.**

| Gate | Recon alone (control) | At `M2` (after the import) |
| --- | --- | --- |
| protected-regions | ok: 89 regions, 27 whole-path protections | **FAIL:** "cannot identify S85 protected-region migration" (the same at `M`) |
| commit scope | ok (4 commits, base `74c3c9a5`) | ok (120 commits, base `c5fbbe11`) |
| audit-status | ok: 187 findings | **FAIL:** "self row has no unambiguous introducing change" |
| frontier-status | ok | ok |
| api-changelog | current | current |
| handoff index | "INDEX.md is stale" | the same message. Not caused by the import; cause not investigated. |
| test-reporter-pinned | ok | **FAIL:** 13 findings in BLOOM files, for example `phase-a/launchpad/ui/check.mjs:45` |
| forbidden sources | ok | **FAIL:** 424 output lines about BLOOM files, for example `phase-a/launchpad/research/verify_evidence.py:92` |
| urls | ok (106 hosts, 69 allowlisted) | **FAIL:** 148 output lines about hosts named in BLOOM documents, for example under `docs/recovery/` |
| frontier-boundary, frontier gates, recon-fence-sites, compliance-sites, lockfile | not run | ok |
| dependency-check | "84 licence findings need review" | the same message. Not caused by the import; cause not investigated. |
| licence-check, secret scan, OpenAPI contract and the rest (65 gates in all) | not run | **not rehearsed:** they need `npm ci` and a build |

**Why protected-regions fails.** From `M2`, the first-parent log of the registry file returns only the import merge, which has no `Prompt:` trailer; from the recon tip the same command returns the real S85 commit `2692baec` (recon: `check-protected.mjs:341-347`). The first-parent log of `protected-changes.md` returns 1 commit from `M2` and 47 from the recon tip (recon: `register-self-row.mjs:34`).

**Probe: can the gates resolve their commits again?** Two uncommitted, unreviewed changes were tried in the throwaway clone only:

- in the self-row resolver: when the introducing commit is a merge whose first parent lacks the row and exactly one other parent has it, continue the walk in that parent;
- in the S85 lookup: when the oldest first-parent change to the registry is a merge whose first parent has no registry and exactly one other parent has, continue there.

| State at `M2` | protected-regions | audit-status |
| --- | --- | --- |
| unmodified | FAIL (S85) | FAIL |
| S85 probe only | FAIL: 104 lines "self row has no unambiguous introducing change", one per self row | not run |
| both probes | **ok: 89 regions, 27 whole-path protections** (identical to recon alone) | **ok: 187 findings** |

So under option (c) the protected-change and commit-scope gates can still resolve every commit they need, provided the two lookups cross merge commits. The probe shows feasibility only. The real change (R1) needs its own design, negative tests and CRITICAL review.

**Other probes at `M2`.**

- An ordinary commit with subject `docs(import-01-recon-import-plan): …` fails commit scope: "invalid round3 subject/Prompt classification". The same commit with subject `fix(review-import-01): …` passes.
- The CRLF evidence file is unchanged after the merge and after `touch`; `git add --renormalize` on it stages a 199-line change.
- No BLOOM commit subject matches the history grammars of handoff index or frontier-status, and none has a `Prompt:` trailer.

### 6.3 A precondition check: merge commits in bark-recon itself

Because step 1 depends on it, #19 (`rf-ledger-curve`, head `575b5d33`, 4 commits, 5 self rows) was landed on the recon tip in the same clone in each of the ways GitHub offers, with unmodified gates except in the last row:

| How #19 lands | protected-regions |
| --- | --- |
| Pull request head on its own | ok |
| "Create a merge commit" | **FAIL:** "self row has no unambiguous introducing change" for each new row |
| Squash (subject kept in the `fix(review-…): ` form) | ok |
| "Rebase and merge" (4 commits on top) | ok |
| Merge commit, with the self-row probe | ok |

Cause: the merge commit is the first-parent commit that brings the row in, and one of its parents (the pull request head) already has the row, which the resolver rejects (recon: `register-self-row.mjs:42-43`). Merges #16 and #17 did not trip this because they added no self rows.

Also observed: the workflow schema validator reports "automatic CI schema mismatch in job build" and "optional CI schema mismatch in job localnet" for the trunk's own workflow files.

## 7. Acceptance criteria and rollback

### 7.1 Acceptance criteria for the real import

`RECON` is the frozen bark-recon commit, `PRE` is the BLOOM `main` commit the import branch is cut from, and `H` is the import pull request head. Run on `H`, and again on `main` after the merge.

| # | Command | Expected |
| --- | --- | --- |
| 1 | `git show -s --format=%P H` | exactly `PRE RECON` |
| 2 | `git merge-base --is-ancestor RECON H; git merge-base --is-ancestor PRE H` | both exit 0 |
| 3 | `git diff --name-status PRE H \| grep -v '^A'` | only `M .gitignore` |
| 4 | `git diff --name-status RECON H \| grep -v '^A'` | only `M .gitignore` |
| 5 | `git ls-files \| wc -l` | files at `PRE` + files at `RECON` - 1 |
| 6 | `git merge-base --is-ancestor <c> H` for the seven pinned commits in section 6.2 | all exit 0 |
| 7 | `git diff RECON H -- docs/audit/protected-regions.json docs/audit/protected-changes.md` | empty: no baseline or approval row was regenerated |
| 8 | BLOOM checks: `python3 scripts/check_bark_workflow.py`; the seven `python3 -m unittest discover -s tests -p 'test_bark_*.py'` runs of the workflow-contract job; `python3 scripts/check-static.py`; `npm ci --prefix phase-a && npm test --prefix phase-a`; the restore script followed by `index.test.mjs` | all pass, as in BLOOM: `.github/workflows/bark-workflow-v2.yml` and `quality.yml` |
| 9 | `node scripts/lockfile-check.mjs && npm ci && npm run build && npm run typecheck && npm test && npm run test:system && node scripts/e2e.mjs` on Node 22 and on Node 24 | all pass |
| 10 | `BARK_COMMIT_SCOPE_BASE=PRE npm run check` on Node 22 and on Node 24 | "all 80 gates ok" (or the gate count at `RECON`) |
| 11 | `node scripts/check-protected.mjs` | the same region and whole-path counts as at `RECON` alone |
| 12 | In a fresh clone of `H`: `git status --porcelain`, then `git add --renormalize . && git status --porcelain` | both empty |
| 13 | GitHub checks on the pull request | the three BLOOM required checks and the eight recon checks green on the current head |
| 14 | After the merge: `git show -s --format=%P main` | two parents, the second being `H`: a merge commit, not a squash |
| 15 | After the merge: checks 8 to 11 on `main` | pass |

Checks 9 to 11 cannot pass until R1 to R4 have landed in bark-recon and are part of `RECON`.

### 7.2 Rollback

Before the import, Charlie creates two archive branches (tags are blocked in BLOOM, section 4.1):

- BLOOM: `archive/bloom-pre-recon-import` at `PRE`. When this plan was written `main` was `c5fbbe117139f2be388a2d5ae5d68b4786c9ceaf`; the real value is recorded at the freeze.
- bark-recon: `archive/recon-import-source` at `RECON`.

If the import has to be undone after the merge:

1. Charlie removes the eight recon checks from the required list, if already added.
2. A draft pull request reverts the import merge: `git revert -m 1 <import merge on main>`.
3. Expected: BLOOM's three required checks are green, and `git diff archive/bloom-pre-recon-import HEAD` shows nothing except changes merged after the import.
4. The recon commits stay in BLOOM's history, but no file from them remains in the tree. That is harmless.
5. A later second attempt must first revert the revert; git will not merge the same history twice.

No force-push and no ruleset bypass is needed at any point. bark-recon stays untouched and un-archived until decision 9 is met, so the fallback is simply to keep working there.

## 8. Owner decisions needed

Each item gives the recommended default first.

1. **Layout.** Recommended: **(c) root-level merge.** Alternatives: (a) under a prefix such as `recon/`, at the cost of a path-aware redesign of the history gates; (b) snapshot, not recommended.
2. **History.** Recommended: **keep it**, and merge the import pull request with "Create a merge commit" only. Never squash or rebase that pull request.
3. **How the gates cross the import merge.** Recommended: **make the two lookups merge-aware (R1)**, as a CRITICAL change with Charlie's sign-off. Alternatives: a one-time owner fast-forward of `main` to a commit whose first parent is the recon history, which needs a temporary ruleset bypass (none exists today), cannot be checked by pull-request CI, and still leaves ordinary merge commits broken; or regenerating the protected baseline, which the gate forbids and which discards the approval trail.
4. **Merge method for bark-recon pull requests that add self rows, until R1 lands.** Recommended: **"Rebase and merge"** for #18, #19, #20 and the other review-fix batches. Not "Create a merge commit". Squash only with the subject edited to the `fix(review-…): ` form.
5. **CI and rulesets.** Recommended: keep BLOOM's three required checks; **add the eight recon checks as required only after they have been green on `main`**; no path filters on required checks; keep the recon job names. Open point for Charlie: whether 12 jobs per pull request is acceptable on the three netcup runners.
6. **Root files that start to apply to all of BLOOM.** Recommended: take recon's `README.md`, `package.json` and `LICENSE` unchanged in the import, and decide the wording afterwards in normal pull requests. Before the import: the `.gitattributes` guard for BLOOM's retained evidence (R5), and a confirmation from Charlie or legal that an MIT `LICENSE` at the root is acceptable next to BLOOM's retained third-party research excerpts (6 Dec #6 and #11, licence clearance). If that confirmation is not available, this is the strongest reason to choose layout (a).
7. **Commit subjects after the import (R2).** Recommended: **a new commit class that is valid only when no recon-owned or protected path is touched.** Alternative: keep using `fix(review-…)` subjects for everything, which also skips all scope checks.
8. **Open bark-recon pull requests.** Recommended: archive and close #1 to #10 without merging; do not move bark-recon `main`; close #13; merge #14 before the freeze; fold or close #11 and #12 as already planned.
9. **When bark-recon is archived.** Recommended: set it read-only on GitHub only when all four are true: the import is merged; the eight recon checks are green on BLOOM `main`; one later BLOOM pull request that changes a protected path has merged green, which proves the self-row flow in its new home; and every open bark-recon pull request is closed or re-opened in BLOOM. Never delete the repository or its branches.
10. **The frozen commit.** Charlie names the exact bark-recon commit to import after steps 1 to 5.

## 9. Until the import: no BLOOM paths under `apps/`, `programs/`, `packages/` or `docs/audit/`

Added 9 Dec 2026 (Europe/Stockholm) by queue item `import-plan-protected-roots-note`. Read for this section: bark-recon trunk `97d649754c0c274ac0699dd573d759128f35544d` (`origin/frontier/round3b-2026-12`, which contains #46 as `4b4a96fd`) and BLOOM `main` `2ec567a45e0d52dd804cae93a3126fb35618520d`. Paths marked **recon:** in this section are at `97d64975`, not at `2cc46219` as in the rest of the plan.

**The rule.** Until the import pull request is merged into BLOOM `main`, no BLOOM commit adds a file under `apps/`, `programs/`, `packages/` or `docs/audit/`. This covers every BLOOM branch that can reach `main` before the import. The import branch itself brings these folders only through the recon merge (step 7). Rests on: 8 Dec 11:27 (until the import, BLOOM only gets import planning and docs under `docs/bark/`), and I1 to I3 of 8 Dec 19:10 (root-level merge, history kept, merge-aware gate lookups instead of a bypass or a regenerated baseline).

**Why.** The second review of bark-recon #46 (`/home/bark/code/bark-queue/reports/2026-12-08/rev-46-gate-r1-second-review.md`, finding F8) found that the merge-aware protected-change gate passes the import only while BLOOM has no files there. In its synthetic import, one BLOOM file under `apps/web/` made the gate fail (its scenario C11). That failure is correct and fails closed, but it would block the import. This result is the reviewer's; it was not re-run for this section.

The gate is recon: `scripts/check-protected.mjs`. By reading:

- `apps/`, `programs/`, `packages/`. Whole folders are sealed by digest: eight folders under `packages/`, two single files there, the `packages/frontier-*` folders, `apps/web/` and `programs/bark-liquidity-controller/` (recon: `scripts/check-protected.mjs:26-38`). `requiredWholePaths` also adds a required scope for every folder found under `apps/`, `programs/` and `packages/frontier-*` (lines 42-50). A BLOOM file inside a sealed folder changes that folder's digest in the import merge, and no row records the new digest. A BLOOM file in a new folder there creates a required scope that has no region. Either way the gate fails. Not every folder under `packages/` is sealed; that a BLOOM file in an unsealed one also fails the gate is **unverified**. The rule still covers all of `packages/`, because recon's root `package.json` makes every folder there an npm workspace (section 1).
- `docs/audit/`. The registry `docs/audit/protected-regions.json` and the register `docs/audit/protected-changes.md` live there (recon: `scripts/check-protected.mjs:24-25`). The S85 lookup crosses the import merge only if the first parent (BLOOM) has no registry (line 363). The self-row resolver crosses it only if the first parent does not have the row (recon: `scripts/register-self-row.mjs:50`). Recon's own import test assumes that "No protected file, register or registry exists on either first parent" (recon: `scripts/check-protected.synthetic.test.mjs:572-575`). The rest of `docs/audit/` holds recon's other audit registers (section 1), so the whole folder stays recon-only, not just the two files. That a BLOOM file elsewhere in `docs/audit/` breaks a gate is **unverified**; the wider rule is a simple boundary, not a measured one.

**How to check.** In a BLOOM checkout:

```
git fetch origin main
git rev-parse origin/main
git ls-tree -r --name-only origin/main -- apps programs packages docs/audit
```

Expected: the last command prints nothing. Any line it prints is a BLOOM file that a small BLOOM pull request removes before the freeze. Run it at the freeze (step 6) and on the commit the import branch is cut from (`PRE`, section 7.1). Rests on: I10 (T3 proposes the trunk SHA once steps 1 to 5 are done; Charlie confirms it).

**Checked on 9 Dec 2026.** BLOOM `main` was `2ec567a45e0d52dd804cae93a3126fb35618520d`. The `git ls-tree` command above printed nothing. `git log --oneline origin/main -- apps programs packages docs/audit` also printed nothing, so no commit on BLOOM `main` has ever had such a path. This agrees with the reviewer's check of BLOOM `8d14842f`.

**What guards it today.** The queue runner holds any BLOOM item that has an area outside `docs/` (bark-queue: `bqueue.py:860` at `d8c3a019`). That covers `apps/`, `programs/` and `packages/`. It does not cover `docs/audit/`, which is under `docs/`. Nothing else stops a queue or by-hand docs change from adding a file there; the check above at the freeze would catch it before the import. See question 1 below.

**When it ends.** When the import pull request is merged into BLOOM `main` (step 8). From then on these folders hold recon's code and registers, and changes there follow recon's gates and the commit-scope rule like any other change. Rests on: 8 Dec 11:27 ("until the bark-recon → BLOOM import is done") and I7 (after the import, commit scope checks each pull request against its declared areas). If the import is rolled back (section 7.2), the import is no longer done, so the rule applies again until a later attempt merges.

### Questions for Charlie

1. **How `docs/audit/` is guarded in BLOOM until the import.** New: needs Charlie.
   - (a) **Recommended:** no new guard. The check above runs at the freeze; a stray file is removed by a small BLOOM docs pull request before the import. No BLOOM item planned today uses `docs/audit/`: BLOOM docs go under `docs/bark/` (8 Dec 11:27).
   - (b) The queue runner also holds BLOOM items whose areas include `docs/audit/` (one more condition next to `bqueue.py:860`, through a bark-queue draft pull request with a fresh review, per Q1 of 8 Dec 19:10). It does not cover by-hand changes.
   - (c) A BLOOM CI check that fails on any path under the four folders. It changes `.github/` in BLOOM, which the 8 Dec 11:27 rule keeps out of BLOOM before the import, so it needs its own exception.

Same-model review only; not an audit; nothing here is cleared for real funds.
