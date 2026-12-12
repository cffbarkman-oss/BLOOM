# Explicit saved horizontal views

PS10-P10 adds an opt-in **Saved current views** shelf to the existing single chart, selected-project chart and V2 workspace. Use the nearby “Save / review the current horizontal view” link. Saving or replacing captures the present window; loading requires selection, review and confirmation. It never automatically restores on reload.

The unchanged default presentation parser still admits only v1–v4 controls/drawings. Existing single, project, named-v1, V1-workspace and V2-workspace keys keep those formats and their legacy Fit behavior. Explicitly loading an original workspace leaves current-view mode. No bytes are migrated, rewritten or reset.

The new `BARK_CURRENT_CHART_VIEW_V1` envelope contains:

- `kind`: single or workspace; unchanged validated v4 presentation or full V2 workspace in `content`.
- `source`: standalone-fixture versus project-dataset, exact identity, SHA-256 of actual generated integer bars, source time domain/count and display scale. Project identity reuses the existing instrument/dataset/revision/selection/context digest binding; unbound Moss is explicitly different.
- `windows`: an interval-bound finite native logical `from`/`to` window, or explicit Fit. All eight desktop and two mobile slots remain in workspace snapshots, including hidden slots. Slots not observed with a qualified window explicitly use Fit.

One existing named-library CRUD/store/review engine serves both formats. Its default options retain v1/`presentation`/the original key. The explicit adapter uses library version2/`view`/a source-and-kind-specific `bark.current-chart-views.v1:` key. Existing 12-entry/1,000,000-byte shelf bounds apply, independent of unchanged per-presentation bounds. The derived view envelope adds 8,192 bytes to the original single or ten-slot maximum. There is no aggregate library import/export or automatic cross-origin portability in this slice.

Windows are presentation information, without account, instrument substitution, prices, orders or permissions. Unsupported intervals, source/domain/digest mismatch, extra/accessor/symbol fields and nonfinite/invalid windows reject. The renderer’s actual current width and native spacing/edge constraints must represent a window exactly; no silent clamping or truncation is accepted. This can require a wider chart or another view. No persisted vertical/manual price-axis range is added.

`app.js` checks a whole view before changing controls, applies it synchronously, then flushes pending native range invalidation using the already pinned renderer’s public `takeScreenshot()`; the canvas is discarded without download. Pinned development source `_internal_takeScreenshot` draws pending invalidations before reading the canvas. The same native flush runs immediately before explicit current-view Save/Replace so an earlier queued zoom is part of the captured window. Ordinary status reads do not flush. No delayed range-restoration callback remains. Actual held-frame load→newer trusted wheel tests qualify this use; it is not inferred from the renderer source alone. Ordinary manual controls/Fit/interval/load behavior and math remain separate.

Workspace opt-in saves capture all ten slots. After an acknowledged current-view save or explicit view load, count/device switches preserve qualified cached windows; never-observed slots retain Fit. Failed frame mounting or source/context supersession does not autoload an older proposal. Current-view shelf actions claim mounted pane generations, invalidating older file reads. Storage confirmation failure is “may have written,” disables replacement, and requires refresh plus reviewed load of valid saved contents before another write. Quota/corrupt/source mismatch retains the current chart; no fallback to a different source is used.

This implements horizontal saved-view semantics only. Linked-symbol groups, comparison/sharing, vertical-axis viewport persistence, cloud synchronization, native-device/human-assistive acceptance and full CH17/S41 completion remain open.
