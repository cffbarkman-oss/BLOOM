# rev-bq-01: fresh review of bark-queue PR #1 (runner changes of 8 Dec)

| | |
| --- | --- |
| Repo | `cffbarkman-oss/bark-queue` (private) |
| PR | #1, `runner/2026-12-08-batch2` → `main` (draft), https://github.com/cffbarkman-oss/bark-queue/pull/1 |
| Reviewed head | `829f3ebe9282d761f8eec37a207c331f5a4899ce` |
| Compared with | `origin/main` = `3423c93fed5abfae0db969885b6fe21b3b1764c7` |
| Date | 2026-12-08, about 22:40 CET |
| Model | Claude Sonnet 5.5, fresh session (owner pick Q1) |

**Same-model AI review; not an independent or human audit.**

No earlier `rev-bq-01*.md` report existed under `bark-queue/reports/` when this review started, so this is a full review.

## Summary

**Verdict: do not merge as is.** Fix bq1-001, bq1-002, bq1-003 and bq1-004 first.

- The runner itself never merges, approves or closes a PR.
- A PR can still end up labelled `ready-to-merge` when it should not: a hand-set `on-hold` is overwritten, an old `cleared` or `owner-approved` marker outlives the review it was written for, or a quoted verdict line is read as a clean review.
- There are no tests in the repository, and the check this PR adds for `bark-queue` always fails.
- The PR branch is already checked out by the live runner, so these behaviours are live now. Holding the merge alone protects nothing.

"Introduced" below says whether this PR's diff creates the defect (**PR**) or it is already on `main` (**main**). Several defects on `main` are included because the checklist asks about the behaviour, not only the diff.

## Findings

All `file:line` citations are at `829f3eb`. "freq×sev" is frequency 1–10 × severity 1–10; below 5 is file-only (29 Oct rule). Probe ids (P1–P13) refer to the offline probes listed further down.

| id | severity | freq×sev | file:line@829f3eb | issue | fix needed |
| --- | --- | --- | --- | --- | --- |
| bq1-001 | High | 4×7=28 | `bqueue.py:562,565-569,590-591,596-599` | PR. `merge_signal_for` never returns `on-hold`, but the sync removes every other status label. A hand-set `on-hold` on a queue PR is removed at the next sync; for a `done` item the PR is then labelled `ready-to-merge` and taken out of draft. `HOWTO.md:76` says `on-hold` means do not merge (P4). | Treat `on-hold` as sticky: if present, change neither labels nor draft state until it is removed by hand. |
| bq1-002 | High | 3×8=24 | `bqueue.py:571,581-583` | PR (markers) and main (`done`). Neither the markers nor the `done` status is tied to a commit. `pr_info` does not read the head SHA. A `cleared` or `owner-approved` file written for one review also forces `ready-to-merge` after a later run with `blocking=3` (P5). Commits pushed to a reviewed PR keep its green label. | Store the reviewed head SHA with the verdict and in each marker. Label `ready-to-merge` only while `headRefOid` matches. Delete or archive markers when an item runs again. |
| bq1-003 | High | 2×8=16 | `bqueue.py:433-436,523` | main. The verdict is the last match anywhere in the text. The item id is not checked, the line need not be last, and `owner-decision` is optional. A review that only quotes an earlier clean line and gives no verdict of its own parses as `(0,0,0)`, which is clean (P1, P2). `templates/review.md` requires an exact last line. | Match only the last non-empty line, require this item's id and all three counts, otherwise treat as unparsable. |
| bq1-004 | High | 3×6=18 | `bqueue.py:224-227,326-336` | main. The second regex in `is_limit_error` applies to successful output. A finished review that mentions "quota exceeded" is treated as a usage limit (P3): the result is discarded, the pool pauses (30 minutes if no reset time parses) and the call repeats, up to 8 times. For a Fable call it moves Fable work to Opus instead. Any generic 429 or "rate limit" error does the same, so the fallback is not limited to a Fable limit (owner 8 Dec 11:51). | Apply both patterns only when the call failed (non-zero exit, `is_error` or an API error field). Fall back to Opus only on a message that names a usage limit, not on a transient 429. |
| bq1-005 | High | 5×5=25 | `bqueue.py:496,514,526,745-748` | main. The review round is not persisted. After a restart an item starts again at round 0 with two new fix rounds, and earlier `reviews/<id>.roundN.md` files are overwritten. Live `logs/runner.log` shows six "fix round" starts for `rf-programs-wallet` between 7 Dec 22:30 and 8 Dec 13:06; some were interrupted. | Persist the round and verdicts. Already queued as `queue-02-persist-review-rounds`. |
| bq1-006 | Medium | 3×7=21 | `bqueue.py:438,444` | PR (widened list). `MONEY_RE` does not match `packages/txbuilder/`, `packages/solana/src/rpc.ts`, `packages/rpc/`, `packages/orderentry/`, `packages/simulate/`, `packages/venues/` or `packages/server/`, among others (P8). An OpenCode item on them gets Argon only unless another word in its areas or title matches. Which packages count as money or auth paths is this reviewer's judgement. Routing also reads declared areas and the title, never the actual diff. | Add the missing paths, with a table test over every `packages/*` name. Re-run routing on the changed files before the review. `queue-03` narrows matching to areas only, which would drop title matches; reconsider that. |
| bq1-007 | Medium | 3×6=18 | `bqueue.py:304-306,322,527-529` | main, made worse by the PR's second reviewer. During a Fable limit the call runs on Opus, but the PR comment header and the cost row still name Fable. A "Fable + Opus" pair can be two Opus reviews with nothing on the PR saying so. | Return the effective model from `run_agent` and use it in the header and the ledger. `queue-03` item 4 covers the ledger only, not the PR comment. |
| bq1-008 | Medium | 2×7=14 | `bqueue.py:449-454`; `settings.json:42-51`; `HOWTO.md:81` | PR. Every `second_review` entry maps to `opus`, so an Opus-implemented item that matches gets no second reviewer (P9), although `HOWTO.md:81` promises one from the other Claude model. Membership is a list of id globs; the `prot-*` and `rf-*` money items get one reviewer (whether the owner classes them as critical is **unverified**). | Choose "the other Claude model" in code rather than a fixed key, and mark criticality per item (a TSV column). |
| bq1-009 | Medium | 2×7=14 | `bqueue.py:540-542,567` | main logic, new label. With `blocking=0`, `residual-high>0` and `owner-decision>0` no fix round runs, although the template defines `residual-high` as fixable. The PR is labelled `needs-owner-decision`; an `owner-approved` marker would then make it `ready-to-merge` with the high findings still open. | Stop early only when both `blocking` and `residual-high` are 0. |
| bq1-010 | Medium | 1×9=9 | `guard/gh:5`; `bqueue.py:231-232,310-320` | main. Agent sessions can approve or merge. `gh pr review --approve`, `gh api -XPUT .../merge`, `--method=PUT` and `gh api ... -f event=APPROVE` all pass the guard's pattern match (checked with the final `exec` replaced by an echo). The Claude deny list has neither `gh pr review` nor `gh api`. The OpenCode reviewer is also not read-only. Whether branch protection would stop a merge is **unverified**. | Deny `gh pr review` and `gh api` for every role; give reviewers no write access. `queue-08` lists `gh api` but not `gh pr review` or reviewer read-only: add both. |
| bq1-011 | Medium | 1×9=9 | `bqueue.py:310-314` | main, now reaches the PR's markers. Claude implement and fix sessions get `--add-dir` on the live queue home with edits accepted, so a session can write `state/<id>/owner-approved`, `cleared` or `settings.json` (re-read every loop). Not observed. | Already queued as `queue-08` item 1. |
| bq1-012 | Medium | 3×5=15 | `bqueue.py:681`; `settings.json:30-32` | PR. `fold-*: ["*"]` ignores every open PR in the repo, including unrelated queue PRs on the same files (P12). Items running at the same moment are still serialised. This is wider than the 7 Dec 20:18 rule. | List the folded PR numbers instead of `"*"`. |
| bq1-013 | Medium | 4×4=16 | `bqueue.py:675,690-691` | main. A manual claim is honoured only through area overlap, never by item id, and research items skip claims entirely (P10, P11). The runner can redo an item another session has claimed (7 Dec 20:18 claim rule). | Skip any item whose id has a `claimed` or `running` row, before the research early return. |
| bq1-014 | Medium | 4×4=16 | `bqueue.py:759-761` | main. The unmerged-PR brake counts PRs only in repos that still have pending items, so open queue PRs elsewhere are not counted against the 25 limit. | Query every repo that has a queue PR. `queue-02` covers the unknown-list case, not this one. |
| bq1-015 | Medium | 10×5=50 | `repos.json:16-21` | PR. The new `bark-queue` check runs `tests/*.py`, but there is no `tests/` directory, so the check fails every time (output below). The PR body mentions a dry run of four routing cases that is not committed. | Commit tests for routing, verdict parsing and labels. Not a runtime defect, so not on the must-fix list, but add the tests with the must-fix changes. |
| bq1-016 | Low | 2×6=12 | `bqueue.py:366-368,408-410,700` | main. Neither adoption path checks the PR's base branch, and an existing worktree's checked-out branch silently replaces the item's branch. A PR for the same head into another base would be labelled from a review of a different diff. | Require the PR base and head to equal the item's base and branch; fail otherwise. |
| bq1-017 | Low | 2×3=6 | `bqueue.py:569,594-599,625-627` | main and PR. `gh pr ready` runs even if the label edit failed; `no-changes` with a PR shows `in-progress`; `unlabeled_prs` does not report PRs with two or more status labels and reads a `gh` error as "no PRs". | Return on a failed edit; report "not exactly one label" and `gh` errors. |
| bq1-018 | Low | 1×8=8 | `bqueue.py:236,324,415,530-531` | main. The Claude token is in the agent's environment, and agent text is logged and posted to the PR without a secret scan. No leak was observed. | Already queued as `queue-08` item 4. |
| bq1-019 | Low | 1×5=5 | `bqueue.py:677-681,684`; `settings.json:9-12,37-41` | main list; the PR adds a third repo. Ignore lists are bare PR numbers, so `bark-queue` #10 or #14 would be ignored (P13). | Key ignore lists by repo. |
| bq1-020 | Low | 8×2=16 | `HOWTO.md:3,25,38,65` | main and PR. The HOWTO still says xhigh (the 8 Dec decisions say high) and still points at `ci-01` for red gates, while `bqueue.py:725` now names #46. | Already queued as `queue-09` item 4. |
| bq1-021 | file-only | 1×4=4 | `bqueue.py:170,442-447` | main. An item written as `opencode:<model>` gets Opus as its only reviewer, no Argon (P7). | File only. |
| bq1-022 | file-only | 1×4=4 | `bqueue.py:122-126,671` | main. A dependency counts as merged whatever branch its PR merged into. | File only. |
| bq1-023 | file-only | 2×2=4 | `bqueue.py:519-524` | main. A review that fails or has no verdict is retried once automatically (owner Q3: no automatic retries). | File only. |
| bq1-024 | file-only | 4×1=4 | `.gitignore:14-15` | PR. The new ignore patterns do not untrack backup files already committed. A pattern scan of the tree at `829f3eb` found no credential shapes. | File only. |

## Checklist coverage

1. **Reviews.** Combining is correct: any missing or failed verdict ends as `done-blocked` (`bqueue.py:534-535`), counts are summed across reviewers (`bqueue.py:536-538`) and all reviewers run again after each fix round (`bqueue.py:514-516`). OpenCode money items get Argon plus Opus when `MONEY_RE` matches (`bqueue.py:442-447`). Defects: bq1-003, 006, 007, 008, 009, 021.
2. **Labels.** No merge, approve or close call exists in `bqueue.py`: its `gh` calls are `pr list/view/create/comment/edit/ready`, `api` (a file list read, line 115) and `label create`. In code, un-drafting happens only for `done` or a marker (`bqueue.py:581-583,596`). Five labels are defined and the sync removes the other four (`bqueue.py:557-563,590-591`). Defects: bq1-001, 002, 003, 010, 011, 017.
3. **Overlap and depends.** A dependency must be `done` or `done-blocked` and its PR merged before the item starts (`bqueue.py:668-671`); running items in one repo cannot overlap by declared area (`bqueue.py:688-689`). `TERMINAL_OK` (`bqueue.py:16`) is safe with the merge check for items that have a PR. Overlap relies on declared areas; nothing compares the diff with them before pushing (the reviewer does, `templates/review.md` point 2). Defects: bq1-012, 013, 019, 022.
4. **`open_pr` fallback.** No cross-item adoption found for normal queue branches: the name contains the item id and `adopt_own_pr` uses a full match (`bqueue.py:362,700`). The residual risk is a shared `adopt` branch or a switched worktree: bq1-016. The fallback itself is already on `main`.
5. **Limits.** Retries are capped (`bqueue.py:300,340`; at most two review calls, line 519), pool pauses are time based and resume (`bqueue.py:217-220,773-774`; the live log shows repeated OpenCode pause and resume), and the Fable pause is separate from the Claude pool pause (`bqueue.py:329-332`). Defects: bq1-004, 005, 023.
6. **Secrets.** The Claude token is sourced from a file into the environment, not put on a command line (`bqueue.py:234-236`). The optional OpenCode key is sent as a header and not logged (`bqueue.py:184-191`). `.gitignore:2-6` excludes `logs/`, `state/`, `costs/`, `reviews/` and `reports/`. No defect found on those points; see bq1-018 and 024. Prompts, including review text, are passed as command-line arguments (`bqueue.py:312,318-319`), so they are visible in the process list on this server.
7. **Tests.** There are none: see below.

The TSVs were checked only as the runner parses them: 108 queued and 2 held rows at `829f3eb`, no duplicate ids, every model resolves. `parse_tsv` silently drops columns past the eleventh (`bqueue.py:54-55`).

## Test output

Run in a `git archive` copy of `829f3eb`:

```
$ python3 -m py_compile bqueue.py && for t in tests/*.py; do python3 "$t"; done
python3: can't open file '<scratch>/head/tests/*.py': [Errno 2] No such file or directory
exit=2
```

`py_compile` passed. The `repos.json` form of the command (`python3 -I ... || exit 1`) prints the same error and exits 1.

Behaviours from checklist items 1–6 with no committed test: all of them. That includes reviewer routing and the second reviewer, verdict parsing and combining, label and draft transitions and both markers, overlap and ignore lists, dependency gating, both PR adoption paths, limit detection, the Fable fallback, pool pauses, retry caps and `.gitignore` coverage.

### Offline probes

Written for this review, not committed. They import the head copy of `bqueue.py` with a scratch `BQ_HOME` and `BQ_QUEUE_MD`, with `gh` and `subprocess` stubbed.

| probe | input | result |
| --- | --- | --- |
| P1 | quoted `REVIEW other-item blocking=0 residual-high=0`, then "could not finish" | `(0, 0, 0)` |
| P2 | `owner-decision=none`, followed by more text | `(0, 0, 0)` |
| P3 | successful review mentioning "quota exceeded" | treated as a limit |
| P4 | `done` item whose PR carries `on-hold` | `ready-to-merge` added, `on-hold` removed, `gh pr ready` |
| P5 | old `cleared` marker, new `done-blocked` with `blocking=3` | `ready-to-merge`, `gh pr ready` |
| P7 | `opencode:<model>` wallet item | reviewers: Opus only |
| P8 | `MONEY_RE` over package paths | listed paths not matched |
| P9 | Opus item matching `exec-*` | one reviewer |
| P10, P11 | item id claimed in the Claims table | not held back |
| P12 | `fold-*` item against an open PR on the same file | not held back |
| P13 | `bark-queue` PR #14 on the same file | not held back |

(P6 only confirmed the `no-changes` label in bq1-017.)

## Working copy versus PR head

At 22:38 CET `/home/bark/code/bark-queue` was on `runner/2026-12-08-batch2` at `829f3eb` with a clean `git status`: **no uncommitted tracked changes**. Ignored backup files (`bqueue.py.bak-*` and similar) are present; they were not reviewed.

## Live-state observations

- `gate-r1-merge-aware-provenance` (bark-recon #46) and `fold-12-astra-round4` (#12) have one review log each (`logs/<id>/review0.json`, no `-r2`) although both now match `second_review`. The likely reason is that the setting arrived after they ran (**unverified**). A second review is queued for #46 (`rev-46-gate-r1-second-review`). Check that #12 has had its second review before approving it.
- This item was still `queued` in the runner while this report was written. Because of bq1-013 the manual claim does not stop the runner from running it again.

## Verdict

**Not safe to merge as is.** Must fix:

1. bq1-001: keep `on-hold`.
2. bq1-002: bind `ready-to-merge` and both markers to the reviewed head SHA.
3. bq1-003: strict verdict line.
4. bq1-004: limit detection only on failed calls.

Add tests for these four and for reviewer routing in the same change (bq1-015). bq1-006 to bq1-009 and bq1-012 are the next most useful.

Until then: before merging a `ready-to-merge` PR, check that no commit is newer than its last review comment.

## Suggested next steps

Proposals only; nothing was queued.

| proposed item | covers | tier | note |
| --- | --- | --- | --- |
| `queue-10-merge-signal-safety` | bq1-001, 002, 003, 017 and their tests | opus | Run before the other runner items; all edit `bqueue.py`. |
| `queue-11-limit-detection` | bq1-004 | opus | With tests. |
| `queue-12-review-routing` | bq1-006, 007, 008, 009, 021 | opus | Or fold into `queue-03`, which is currently on the `simple` tier. |
| `queue-13-claims-and-overlap` | bq1-012, 013, 014, 016, 019 | opus | |
| amend `queue-08` | add `gh pr review` to the deny list and make reviewers read-only (bq1-010) | - | `queue-08` already covers bq1-011 and 018. |
| `queue-02`, `queue-09` | bq1-005, 020 | - | Already queued. |
