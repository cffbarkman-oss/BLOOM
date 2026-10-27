# CP-C03 revision 1 — lease CP-C03-local-chart-clock-r1-01 generation 1

## Identity
- task_id: CP-C03, revision: 1
- lease: CP-C03-local-chart-clock-r1-01, generation 1
- coordinator: WORKING (owner-approved manual transport)
- workspace: /Users/charlesbarkman/Documents/Codex/BARK/claude-tasks/CP-C03/workspace
- branch: claude/cp-c03-clock
- local git baseline (unchanged, HEAD): 03121a5f68dfbe755da7cac8acceb11ca67618f3
  ("Exact selected-file CP-C03 source snapshot; not upstream history")
- source_commit (manifest + TASK.json, matching): 7eb09b90cc103bef7105cb10b02ab5648609e81c
- session/model: Claude Code CLI, model id `claude-sonnet-5`
- manifest verification: reused prior verified extraction/hashes per launcher note; no re-hash
  campaign performed. style.css hash reconfirmed unchanged against manifest below.

## Summary of change
Added a transient, per-mounted-chart UTC(default)/browser-local display-clock control to the
synthetic chart-study harness, reusing the existing Lightweight Charts 5.2.1
`localization.timeFormatter` / `timeScale.tickMarkFormatter` hooks and `Intl.DateTimeFormat`.
No second renderer/feed/math engine; no change to canonical UTC timestamps, bar order,
dataset identity/units/anchors/logical windows, drawings, economics, permissions, or saved
presentation/current-view (v1–v5) bytes.

- `phase-a/launchpad/overnight/chart-study/display-clock.mjs` (new): pure formatting module.
  - `detectLocalZone(ctor=Intl.DateTimeFormat)` — actual IANA zone via
    `Intl.DateTimeFormat().resolvedOptions().timeZone`, or `null` if Intl is unsupported /
    throws / reports no zone. Never guesses.
  - `resolveZone(mode, localZone)` — `{mode, zone, available, label}`; `local` mode is only
    ever `available` when a real IANA string was detected; otherwise explicit
    `"Local time unavailable"`, never a guessed offset.
  - `formatDisplayTime(seconds, mode, localZone, {dateTimeFormatCtor})` — full
    `YYYY-MM-DD HH:MM:SS <offset>` text for table/events/crosshair (`localization.timeFormatter`)
    use. Includes the actual per-instant UTC offset (via Intl `timeZoneName:'shortOffset'`), so
    two UTC instants that share a fall-back local wall-clock reading remain visibly distinct
    (`GMT-4` vs `GMT-5`). Nonfinite/non-number input → `"Invalid time"`; unavailable zone →
    `"Local time unavailable"`; a throwing formatter is caught the same way.
  - `formatTickMark(seconds, tickMarkType, mode, localZone, {dateTimeFormatCtor})` — short
    axis text for `timeScale.tickMarkFormatter`, granularity-aware (`Year`/`Month`/`DayOfMonth`/
    `Time`), same invalid/unavailable handling (`"Invalid"` / `"Unavailable"`).
  - `describeZone(mode, localZone)` — label text for UI chrome (zone tag/table heading).
- `phase-a/launchpad/overnight/chart-study/display-clock.test.mjs` (new): 10 executed
  `node --test` cases — UTC default, explicit non-UTC zone, DST fall-back fold (two distinct
  UTC instants sharing a local wall clock), DST spring-forward (skipped local hour never
  appears), invalid/nonfinite timestamps (`NaN`, `±Infinity`, string, `null`, `undefined`,
  plain object), unsupported/unavailable Intl (throwing constructor, zone-less
  `resolvedOptions()`, non-function value), an Intl that throws mid-format, mode validation,
  and tick-mark granularity. All 10 pass (see `cmd-log.txt`). No scratch/no-op assertions.
- `phase-a/launchpad/overnight/chart-study/app.js`: imports the module; adds `localZone` /
  `clockMode` transient state (module-scope `let`, never written to `localStorage`, never part
  of `currentPresentation()`/`currentView`, so it resets to UTC on reload and is excluded from
  export/import/save-slot bytes); wires `clockText`/`clockTick` into the shared chart `options`
  object's `localization.timeFormatter` and `timeScale.tickMarkFormatter` (reused for all four
  chart instances — price, ROC, RSI, MACD — via the existing `...options` spread, so crosshair
  and axis text stay consistent across panes); replaces the old UTC-only `time()` helper (table
  rows, events list, summary line) with `clockText`, so table/events/crosshair/axis formatting
  is driven by one shared function; adds a `#display-clock` `<select>` change handler that
  disables switching to `local` when `resolveZone('local', localZone).available` is false,
  re-applies the (closure-stable) formatters via `applyOptions` to force an immediate repaint,
  updates the zone-label/table-heading chrome, and calls the existing `refresh(true)` path
  (preserving the current logical window, exactly like the other display-only controls) —
  deliberately *not* calling `invalidatePresentation()`, since the clock mode is not part of
  the presentation/current-view schema. Drawing-anchor inputs/outputs are untouched and remain
  explicitly UTC, per their existing labels and `EXPLICIT_UTC_ANCHOR_REQUIRED` validation.
- `phase-a/launchpad/overnight/chart-study/index.html`: adds the `Display clock` `<select>`
  (`UTC` / `Browser local`) and a `#display-clock-zone` status tag inside the existing
  `.controls` row (reuses existing `.controls label` / `.tag` styling, no new CSS needed);
  gives the OHLC table's first `<th>` an id (`#rows-time-heading`) so its text can switch
  between "UTC time" / "Local time".
- `phase-a/launchpad/overnight/chart-study/server.mjs`: the only change is the required fixed
  GET alias — one new entry, `['/display-clock.mjs','display-clock.mjs','text/javascript']`,
  in the existing static-file list. No request-policy/model/runtime-identity/source-guard
  change.
- `phase-a/launchpad/overnight/chart-study/style.css`: **not modified** (hash reconfirmed equal
  to the manifest's `d215eff8dda8fa0bad91ead155a06ec1f2d18affa0ef29712e06819137210631`); existing
  `.tag`/`.controls label` rules were sufficient.

## Acceptance-relevant behavior notes
- Default mode is UTC on every mount/reload; switching to local is purely in-memory per
  mounted chart and is never autosaved (not read/written by `localStorage`, not part of
  `presentation()`/`validatePresentation()`/`currentView()` schemas, not exported/imported).
- If `Intl.DateTimeFormat().resolvedOptions().timeZone` is unavailable/unsupported, the
  `local` option is disabled in the UI and the mode stays UTC; this is an explicit
  unknown/disabled state, never a guessed offset.
- DST folds are distinguished by rendering the actual per-instant UTC offset alongside the
  wall-clock text, so two different UTC instants that share a fall-back local wall-clock
  reading are never displayed as the same identity. Source bar order, logical windows and
  underlying UTC timestamps are never touched — only display text changes.
- Candles/OHLC price-view toggle, keyboard/reflow/accessibility behavior, drawing create/
  undo/redo/lock, saved-presentation import/export, and project-pane/device-pane paths are
  unchanged code paths (not edited).

## Commands run (exact, see `.claude-results/cmd-log.txt` for full captured output)
```
node --test phase-a/launchpad/overnight/chart-study/display-clock.test.mjs            # exit 0, 10/10 pass
node --input-type=module --check < phase-a/launchpad/overnight/chart-study/app.js     # exit 0
node --check phase-a/launchpad/overnight/chart-study/server.mjs                        # exit 0
GIT_CONFIG_GLOBAL=/dev/null git diff --check                                          # exit 0
node phase-a/launchpad/overnight/chart-study/server.mjs --bundle "$PWD/.task-readonly/lightweight-charts.standalone.production.js"
  -> printed: SYNTHETIC CHART STUDY http://127.0.0.1:54485
  -> curl-verified (loopback only): GET / 200, GET /app.js 200, GET /vendor.js 200,
     GET /display-clock.mjs 200 (text/javascript; byte-identical to the source file on disk),
     index.html contains #display-clock and #display-clock-zone.
  -> server stopped by this session afterward (process killed; verified gone).
```

### Browser verification caveat (explicit, not glossed over)
No browser-automation tool (e.g. Playwright/Puppeteer) is installed in this sandbox, and the
task scope forbids new installs/packages. I did not open an actual isolated browser context
against the loopback URL; verification of the running server was done with `curl` (route
status/content-type/content-identity checks) only, not a rendered-DOM/crosshair/visual check.
I am not claiming any browser-rendered, accessibility, or production qualification here —
per the task instructions, WORKING's cloud browser/history/source-guard checks and independent
review are the authoritative verification for that.

## Local git baseline / commit status
**Blocked by sandboxed Git metadata protection, left uncommitted as instructed.**
`git add`/`git commit` in this workspace fail because the sandbox's write allow-list does not
include this repository's `.git` directory:
```
fatal: Unable to create '.../workspace/.git/index.lock': Operation not permitted
```
This is the documented "protected Git metadata" boundary — I did not attempt to bypass it
(no chmod/sudo/alternate index/`--no-verify`/disabling the sandbox). All work is preserved,
uncommitted, in the working tree exactly as described below. `git diff`/`git status` (read-only)
work normally and were used to produce the patch and status below.

- HEAD (unchanged): `03121a5f68dfbe755da7cac8acceb11ca67618f3`
- Patch against that baseline: `.claude-results/CP-C03-r1-01.patch`
  (tracked-file diff via `git diff`, concatenated with `git diff --no-index -- /dev/null <file>`
  for the two new untracked files — both are read-only git operations that do not touch
  `.git`). Binary-capable (standard unified `git diff` format); no binary content was changed.
  - Patch SHA256: `1050f482f985e041c99d29facaf39407b9eda7bde1717fe6bae46aa86f3d76e6`

### Full `git status --porcelain=v1 -b`
```
## claude/cp-c03-clock
 M phase-a/launchpad/overnight/chart-study/app.js
 M phase-a/launchpad/overnight/chart-study/index.html
 M phase-a/launchpad/overnight/chart-study/server.mjs
?? phase-a/launchpad/overnight/chart-study/display-clock.mjs
?? phase-a/launchpad/overnight/chart-study/display-clock.test.mjs
```
(`git diff --name-status` for the tracked subset: `M app.js`, `M index.html`, `M server.mjs`.)

### Changed/new file SHA256 (current working-tree content)
| file | sha256 |
|---|---|
| app.js | `19ab37267be1f93acbd30dfbdb4619d680fecbb29c80a124dc92d909dd15f3bf` |
| index.html | `cf9354b7a9d325d2be942272fb8f96f96e04c1aeb814ffc05782163e2a6ac5f6` |
| server.mjs | `45442c1e47a85abbaafe8778fc50936c669af0b02d4683055f4b590a6bffaeb6` |
| display-clock.mjs (new) | `fa20e32f6eba21f847611d32cc1c24cef216c0fa2e43127a7b7d365d14c3f667` |
| display-clock.test.mjs (new) | `0051c6dda6acf39a0ad860037de3935bfa438269f76526617beb361028eb48a1` |
| style.css (unchanged, confirmed) | `d215eff8dda8fa0bad91ead155a06ec1f2d18affa0ef29712e06819137210631` (matches manifest) |

## Out-of-scope / unresolved findings
None material found while implementing. The one procedural item is the Git-metadata write
block above, which is expected per the task's own instructions and is not a defect in the
product change itself.

## Not claimed
This candidate is not acceptance. No claim of full native/accessibility/production
qualification, no claim of cloud-exact-candidate browser/AX/render/project/multiview/
saved-bytes/GET-only/cleanup verification — those remain WORKING's independent review per the
task's acceptance criteria. No successor task selected; no file set expanded beyond the six
exclusive paths (five touched, one — style.css — confirmed untouched).
