# Commit scope by queue item areas (gate 11)

Owner picks I7 and A7 (8 Dec 2026). Script: `scripts/check-commit-scope.mjs`. Tests:
`scripts/check-commit-scope.synthetic.test.mjs`. A green gate is never an approval.

## What is checked

Queue items commit with subjects that name the item:

- `fix(review-<id>): ...`
- `ci(<id>): ...`
- `review(<id>): ...`

For every such commit in the checked range (`base..HEAD`), the gate reads `<id>` from the subject,
looks the item up in the areas file and checks every path the commit changes. A path passes when it
equals one of the item's areas, or starts with an area that ends in `/` (a directory). The commit
fails when:

- a changed path is outside the item's areas (the error names the path and the item);
- the item id is not in the areas file;
- the subject names no item (for example a bare `ci: ...`);
- the item's areas in the file are malformed (for example a glob such as `docs/*.md`).

An item whose areas are `-` declares no areas, so every path it changes fails.

## Trunk boundary (owner pick P3)

Owner pick P3 (9 Dec 2026) pins one trunk commit, the same way `ROUND2` pins the round-3 start:

`AREAS_TRUNK_BOUNDARY = 4965d034b4962757ecf31c0f18ccea4a72919fbf`

This is the head of `frontier/round3b-2026-12` when gate-11c was implemented (9 Dec 2026, the last
gate-11b commit, "list the lane-grammar bypass as an open gap"). It was chosen because it is the
newest trunk commit at that time, so every commit already on the trunk is covered. Those commits
include ones made under waivers (N1, N2, A6), with a bare `ci:` subject (`6d2147e6`), or naming an
item that is no longer in the queue files (`ea295206`, `fix(review-commit-scope)`). Without the
boundary they fail this gate whenever a CI range includes them: a push to `main`, a trunk-to-`main`
PR, or the BLOOM import PR.

- A commit reachable from the boundary (the boundary itself included) is not checked against the
  areas file. Only the areas check is skipped. Lane, runner and skip commits keep all their other
  checks, and gate 39 still checks protected rows.
- Every commit not reachable from the boundary is checked exactly as before.
- No environment variable, flag or file moves the boundary. The command line takes only `--base`
  and `--head`. Changing it is a code change, so it needs review and Charlie's merge.
- The gate always reads the boundary commit, in CI and outside it. If the boundary object is
  missing (for example in a shallow clone), the gate fails. It never exempts everything or checks
  nothing.
- A boundary that is not in the head's history exempts only the history the two share, so an old PR
  branch that does not contain the boundary keeps its own commits checked.

Check on 9 Dec 2026 with the runner's areas file and `--base origin/main` (`09031a4f`): before this
change the trunk failed on `ea295206` and `6d2147e6`; after it, the gate passes.

## Input

`BARK_COMMIT_SCOPE_AREAS_FILE`: an absolute path outside the candidate worktree, the same rule as
`BARK_COMMIT_SCOPE_AUTHORIZATION_FILE`. A path inside the checkout, a relative path, or a symlink into
the checkout is refused. The PR under check therefore cannot edit its own areas.

The file is the queue runner's TSV: a header line starting with `#` that names an `id` and an `areas`
column (other columns are ignored, so `queue.tsv` itself also parses), then one row per item with
comma-separated areas. Later lines starting with `#` are skipped. A missing column, a row without an
id or areas cell, or a duplicate id fails the whole file.

- **In CI** (`GITHUB_ACTIONS` set): when the variable is unset, the gate reads the same TSV from the
  remote-tracking ref `refs/remotes/origin/queue-areas`, file `commit-scope-areas.tsv`: the queue runner
  publishes its copy to that branch because CI runs on GitHub-hosted runners (ci-20, 15 Dec 2026), which cannot
  read the server. The ref comes from the checkout's fetch, not from the pull request's tree. A missing ref,
  file or unreadable text fails the gate. It never falls back to "not
  checked". The CI workflow already passes the PR base as `BARK_COMMIT_SCOPE_BASE`, so only the PR's
  own commits are in range.
- **Outside CI**, with the variable unset, the gate keeps its earlier behaviour (review, review-fix
  and `ci` commits are not checked against areas) and prints one notice line. The runner's file is
  not read by default here, because the local default base (`origin/main`) puts many pre-queue
  commits in range. To check locally, set the variable and pass the PR base with `--base`.

## What is not changed

- Lane commits (`wave4-NN`, `astra-ANN`, `r2-rebase`, `r3-runner`) keep the lane grammar and its
  scope exceptions. `docs/audit/commit-scope.json` is frozen. This applies to every lane-style
  commit, new ones included, not only historical ones: lane commits are never checked against the
  areas file, even when it is given (see remaining gap 2).
- Merge commits stay exempt, with or without an areas file.
- Protected-path rows ("a protected edit arrives with its row") stay in gate 39
  (`scripts/check-protected.mjs`). This gate does not duplicate them.

## Accepted round-4 lane exceptions (owner pick A3)

Three round-4 Astra commits on `frontier/round4-astra-2026-12` (lanes A65, A66 and A68) add nine
rows to `docs/audit/commit-scope.json` for money-path files outside their lanes' folders. Under owner
pick A3 (8 Dec 2026 23:10) the script accepts exactly these nine rows, each bound to the full hash of
the commit that introduced it (`ACCEPTED_ROUND4_EXCEPTIONS` in the script, with lane, subject and
reason). There is no pattern and no range. A tenth row, or the same row on any other commit, still
fails with "lacks independent runner authorization" or "not bound to the independently authorized
commit". The protected-path rows for these files are still checked separately.

| Lane | Commit | Path | Audit ID |
| --- | --- | --- | --- |
| astra-A66 | `9ae671c234e5f8f347b5e241b92f4f48369ef8ed` | `packages/launch/src/fees.ts` | AUD-050 |
| astra-A66 | `9ae671c234e5f8f347b5e241b92f4f48369ef8ed` | `packages/launch/src/config.ts` | AUD-105 |
| astra-A66 | `9ae671c234e5f8f347b5e241b92f4f48369ef8ed` | `packages/launch/test/launch.test.ts` | AUD-050 |
| astra-A65 | `722db1f3251bb5ebddacc9fb380318ac8572efcb` | `packages/execution/src/order-state.ts` | AUD-006 |
| astra-A65 | `722db1f3251bb5ebddacc9fb380318ac8572efcb` | `packages/execution/test/order-state.test.ts` | AUD-006 |
| astra-A68 | `76141e2f48130a81baf1a9294490dc4544eb8875` | `packages/execution/src/copy-trade.ts` | AUD-041 |
| astra-A68 | `76141e2f48130a81baf1a9294490dc4544eb8875` | `packages/execution/test/copy-trade.test.ts` | AUD-041 |
| astra-A68 | `76141e2f48130a81baf1a9294490dc4544eb8875` | `packages/execution/src/sniper.ts` | AUD-042 |
| astra-A68 | `76141e2f48130a81baf1a9294490dc4544eb8875` | `packages/execution/test/sniper.test.ts` | AUD-042 |

## Remaining gaps (open)

1. **A commit can name another item.** The gate trusts the subject for which item a commit belongs
   to, so a commit could name another listed item and use that item's areas. Closing this needs the
   runner to pass the PR's own item id, which is a further input.
2. **Lane-style subjects skip the areas check.** A new commit with a lane subject (for example
   `astra-A70(...)` or `wave4-12(...)`) and a matching `Prompt:` trailer is checked only under the
   lane rules, never against the areas file. So a queue PR could avoid the I7 areas check by writing
   lane-style subjects. The lane rules still limit the paths: for `astra-ANN` they allow `docs/`,
   `scripts/frontier-*`, `.github/workflows/`, root files and the implementation paths (`packages/frontier-*/`, `programs/`, `apps/`).
   Protected-path rows are still checked by gate 39. A later fix could accept lane commits only as
   ancestors of pinned round-4 lane heads.
3. **Gate-forced edits outside the areas.** Some gates force a regenerated line in a document outside
   an item's areas (for example `docs/frontier-todos.md` or `docs/audit/protected-changes.md`). On
   the trunk, two `fix(review-rf-venue-quotes)` commits did this. Such a commit now fails unless the
   item's areas list the file, so an owner waiver like N2 or A6 has to reach the runner's areas file.
   Commits reachable from the P3 trunk boundary are no longer area-checked; later waivers still
   need their paths in the areas file.
4. **The areas are read at check time.** If an item's areas change, or it leaves the queue files,
   after its commits were made, the current file decides.
5. **The file is trusted as written.** Whoever can edit the queue files on the server sets the areas.
6. **Unique merge resolutions** are not checked (the existing merge exemption).
