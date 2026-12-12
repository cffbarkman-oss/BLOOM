# CP-C03 — lease CP-C03-local-chart-clock-r1-01 generation 1 — correction01 (task revision 2)

This report supersedes the top-level report for day-to-day status, but **candidate01's full
original evidence is preserved verbatim under `.claude-results/candidate01/`**
(`REPORT.md`, `cmd-log.txt`, `CP-C03-r1-01.patch`), per the correction instructions. Nothing in
candidate01 was deleted or rewritten.

## Identity
- task_id: CP-C03, task revision: 2 (correction01)
- lease: CP-C03-local-chart-clock-r1-01, generation 1 (same author, no reassignment)
- coordinator: WORKING (owner-approved manual transport)
- workspace: /Users/charlesbarkman/Documents/Codex/BARK/claude-tasks/CP-C03/workspace (unchanged)
- branch: claude/cp-c03-clock (unchanged)
- local git baseline (unchanged, HEAD): `03121a5f68dfbe755da7cac8acceb11ca67618f3`
  ("Exact selected-file CP-C03 source snapshot; not upstream history"). Nothing has ever been
  committed in this workspace (see "Local git baseline / commit status" below) — candidate01 and
  this correction are both still uncommitted working-tree changes against the same baseline, so
  the patch in this round is cumulative (candidate01 + correction01).
- declared starting point for this correction: the preserved candidate01 working tree (equivalent
  in content to WORKING's reviewed `74536f6d462695dc2ffc1ef15c4dee512bb3ba42`). I do not hold that
  hash as an actual git object in this local repository — it is WORKING's identifier for the
  exported candidate01 patch — so I am declaring the equivalence explicitly rather than asserting
  a commit I don't have.
- session/model: Claude Code CLI, model id `claude-sonnet-5` (same session continuing)

## What was corrected
Both findings from `.claude-results/correction01/FINDINGS.md` (exact cloud finding commit
`165afed0eb4976602f336d12023dd19651e07755`) are product defects in `app.js`'s wiring of the
`#display-clock` control, not in the pure `display-clock.mjs` formatter (which needed no change
and keeps its original SHA256). Both are now fixed in the same six-file scope.

### CP-C03-F01 — Local control reachable before chart objects exist
**Root cause (confirmed by direct source inspection):** in candidate01, the `#display-clock`
change listener was attached, and the control's `local` option was conditionally disabled,
*before* `const viewSource = await makeViewSource(source, project)`. The listener's body read
`[chart, mchart, rchart, dchart]`, all declared with `const` further down in the same module —
still below the `await`. If a user changed the select while that await was pending, the handler
ran, assigned `clockMode` (since that line came first), and then threw
`ReferenceError: Cannot access 'chart' before initialization` on the loop that applies the chart
options — exactly matching the finding's `app.js:25:215` trace and the resulting UTC-badge /
local-rows mismatch (the mutated `clockMode` survived the throw; `updateClockChrome()` and
`refresh()`, which run after the throwing line, never did).

**Fix applied (the "safely disabled early control" path FINDINGS.md explicitly endorses):**
- `index.html`: `<select id="display-clock">` now ships with the `disabled` attribute, so it is
  not natively interactive at all until JavaScript explicitly enables it.
- `app.js`: the `disabled=false` assignment and the single `change` listener registration were
  moved to immediately after the line that creates `dchart`/`histogram` — the last of the four
  chart instances — i.e. after all of `chart`, `mchart`, `rchart`, `dchart` are guaranteed to
  exist, in the same synchronous turn (no intervening `await`), so no user interaction can land
  in between. The local-option-availability check (`resolveZone('local', localZone).available`)
  and the clock-chrome initializer stay where they were (purely synchronous, chart-independent).

### CP-C03-F02 — Standalone event list didn't follow clock-mode switches
**Root cause (confirmed by direct source inspection):** `$('events').innerHTML = (project?[]:events)...`
was a one-time statement near the bottom of the module, outside `refresh()`. Every other
time-bearing surface (axis ticks, crosshair, OHLC table, zone badge) is recomputed inside
`refresh()`, which the clock-mode handler calls (`refresh(true)`) — but the event list wasn't,
so it kept showing whatever mode was active at page load.

**Fix applied:** the event-list render call was moved inside `refresh()` (right after
`mark.setMarkers(...)`, alongside the other per-refresh renders) and the old standalone
statement was deleted. It now reformats on every `refresh()` call — interval changes, study
toggles, and clock-mode switches alike — using the same `time()`/`clockText()` helper as the
table. Event identity/order/history and the grounded-project empty-list behavior
(`project ? [] : events`) are untouched; only display text can change.

## Focused regressions added to `display-clock.test.mjs`
Four new `node --test` cases were added (10 original pure-formatter tests are unchanged and
still pass), clearly scoped as **source-level/static checks, not an executed browser or a fake
DOM**:
1. `regression CP-C03-F01: display-clock control starts disabled in markup...` — asserts
   `index.html` still contains `<select id="display-clock" disabled>`.
2. `regression CP-C03-F01: the change listener is wired only after chart/mchart/rchart/dchart
   all exist` — asserts (by text position in `app.js`) that the enable/`addEventListener` lines
   come after all four `const ...=L.createChart(...)` declarations, and that there is exactly
   one such listener registration.
3. `regression CP-C03-F02: the standalone event list is rendered from inside refresh()...` —
   asserts there is exactly one `$('events').innerHTML=` call site in `app.js` and that it falls
   textually between `function refresh(preserveWindow=false){` and `function resize(){`.
4. `regression CP-C03-F02: grounded project mode keeps an empty event list...` — asserts that
   call site still reads `(project?[]:events)`, i.e. no fabricated/fallback event source.

These four tests directly encode the structural fix for each finding and will fail again if
either ordering regresses. They cannot, by themselves, certify runtime/browser/accessibility
behavior — that remains WORKING's source-bound actual-browser check and independent review, as
instructed.

## Commands run this round (exact; full raw output in `.claude-results/cmd-log.txt`)
```
node --test phase-a/launchpad/overnight/chart-study/display-clock.test.mjs   # exit 0, 14/14 pass (10 original + 4 new)
node --input-type=module --check < phase-a/launchpad/overnight/chart-study/app.js   # exit 0
node --check phase-a/launchpad/overnight/chart-study/server.mjs   # exit 0
GIT_CONFIG_GLOBAL=/dev/null git diff --check   # exit 0
node phase-a/launchpad/overnight/chart-study/server.mjs --bundle "$PWD/.task-readonly/lightweight-charts.standalone.production.js"
  -> printed: SYNTHETIC CHART STUDY http://127.0.0.1:57261
  -> curl-verified: GET / 200 and contains '<select id="display-clock" disabled>';
     GET /app.js contains the disabled=false enable line; GET /display-clock.mjs 200.
  -> server stopped by this session afterward (process killed, confirmed gone).
git add <the five files>   # exit 128, blocked by sandboxed .git boundary (see below)
```

### Browser verification caveat (unchanged from candidate01, restated honestly)
No browser-automation tool is installed in this sandbox and installing one is out of scope.
Verification this round is curl-based route/markup checks plus the source-level regression
tests above — not a rendered-DOM, crosshair, or accessibility check, and not a claim of
WORKING's actual-browser qualification. That remains required separately.

## Local git baseline / commit status
**Still blocked by the same sandboxed Git metadata protection as candidate01; still left
uncommitted, per "preserve the current ownership and permissions."** `git add` fails identically:
```
fatal: Unable to create '.../workspace/.git/index.lock': Operation not permitted
```
I did not attempt to work around this (no chmod/sudo/alternate index/disabling the sandbox).
Read-only `git diff`/`git status` continue to work and were used to build the patch below.

- HEAD (unchanged since candidate01): `03121a5f68dfbe755da7cac8acceb11ca67618f3`
- Cumulative patch against that baseline (candidate01 + correction01 combined, since nothing
  was ever committed in between): `.claude-results/CP-C03-r2-correction01.patch`
  - Built the same way as candidate01's patch: `git diff` for the three tracked files plus
    `git diff --no-index -- /dev/null <file>` for the two untracked new files — both read-only
    git operations that never touch `.git`.
  - Patch SHA256: `d08c0d02a7c52dc77bfb05c00127d349ab95d27f074ddee65ece8dc2d2b80435`
  - Candidate01's original patch remains unchanged at `.claude-results/candidate01/CP-C03-r1-01.patch`
    (sha256 `1050f482f985e041c99d29facaf39407b9eda7bde1717fe6bae46aa86f3d76e6`, unchanged).

### Full `git status --porcelain=v1 -b`
```
## claude/cp-c03-clock
 M phase-a/launchpad/overnight/chart-study/app.js
 M phase-a/launchpad/overnight/chart-study/index.html
 M phase-a/launchpad/overnight/chart-study/server.mjs
?? phase-a/launchpad/overnight/chart-study/display-clock.mjs
?? phase-a/launchpad/overnight/chart-study/display-clock.test.mjs
```
(`git diff --name-status` for the tracked subset: `M app.js`, `M index.html`, `M server.mjs` —
same three tracked files as candidate01; `server.mjs` itself has no additional change this round,
same content/hash as candidate01.)

### Changed/new file SHA256 (current working-tree content, after correction01)
| file | sha256 | changed this round? |
|---|---|---|
| app.js | `4a69f6242efd44d647bbbb7bf2438c14a4064e23a840190faf105059a38d2b1d` | yes (both fixes) |
| index.html | `135383736a1711c804d2e4dc09ff3d5f8b593670ce3174c2eda94336d6a5bca4` | yes (`disabled` attribute) |
| server.mjs | `45442c1e47a85abbaafe8778fc50936c669af0b02d4683055f4b590a6bffaeb6` | no (unchanged from candidate01; no new endpoint/policy needed) |
| display-clock.mjs | `fa20e32f6eba21f847611d32cc1c24cef216c0fa2e43127a7b7d365d14c3f667` | no (unchanged from candidate01; the pure formatter was never the bug) |
| display-clock.test.mjs | `32ebf4332516fb8c499c77d058947d94aad3905a309b9fedfb034ab333efccc2` | yes (4 focused regressions added) |
| style.css | `d215eff8dda8fa0bad91ead155a06ec1f2d18affa0ef29712e06819137210631` | no (still untouched; matches manifest) |

## Out-of-scope / unresolved findings
None found while applying this correction. The sandboxed `.git` write boundary is the same
procedural item already reported in candidate01, not a defect in the product change.

## Not claimed
This candidate is not acceptance. No claim of full native/accessibility/production
qualification; no claim of WORKING's cloud exact-candidate browser/AX/render/project/
multiview/saved-bytes/GET-only/cleanup verification or independent review — those remain
WORKING's, per the task's acceptance criteria. No successor task selected; file set not
expanded beyond the six exclusive paths (five touched across both rounds; `style.css`
confirmed untouched both rounds). Candidate01's evidence is preserved, not replaced.

Per the correction's closing instruction: the owner should say "CP-C03 done" in Bark · PROMPTS
once ready for WORKING to collect/publish this correction to the existing assigned PR12 branch.
