# PS10-P04 selected-project chart consumer

The existing pinned renderer now reads an explicitly selected synthetic project at `/project?context=<URL-encoded canonical V1 context request>`. Night Orchard and Lantern render their accepted, distinct projected OHLCV datasets. Orchard Echo remains missing; unsupported identities, missing/duplicate/malformed selectors and stale dataset revisions show unavailable without a Moss or zero-price fallback.

First observed work: **2026-10-26T17:14:56Z**, clean base `09fd25fbfa2074ae6f37e2435fcc11bc3d3fddcf`. WIP was preserved at `65af8c4` while the root-admitted P01 failed-pane correction was completed in its original worktree. The exact dependency correction `d695575cb5d0636063225552d2842f851e642094` was incorporated here as `00e9577`; its own original receipts remain unchanged. Final review-ready stamp/source/evidence hashes are in `RECEIPT.json`. Root owns canonical usage accounting; these timestamps are observed implementation boundaries, not measured inference usage/cost.

## Binding and reuse

- Accepted context contract `eb23f220c08e28c89364b3ffd33b768e10f07e81`, independently accepted at `e5b139afed0c7add668f71c8c0a4a6123c201875`, is unchanged. The consumer calls `decodeContextRequest`, `chartProjection` and `contextFingerprint`; no second source resolver, dataset generator or financial model was built.
- Before publishing the chart, the parent and fixed same-origin child independently resolve the canonical selector. Identity, instrument, dataset/revision, units, source, fixed generated timeline and visible plot bind together under the context digest. Old frames/facts are removed during pending selection; late earlier digest/child work cannot replace the latest context.
- The untimestamped fixed source anchor is separately labelled from the last generated close and its generated timestamp. Source price scale1,000,000 is losslessly projected into the existing chart scale10,000. Volume is invented whole selected-project base units. Actual mints, market cap, supply and live/history observations remain unavailable. No eligible order, quote, account, quantity, consent or permission travels in the URL.
- The reused renderer and original study/drawing math remain. The selected project supplies every bar; the old standalone launch/trade marker list is excluded because project event fixtures are missing. Statistical study values are display calculations, not signals or financial accounting.
- `/project-pane` alone is frameable by the same origin. `/project` alone may frame that fixed local child. Original `/`, V1 `/workspace`, V2 `/workspace-v2` and A–H fixed-pane routes retain their prior boundaries. Four explicit static module aliases serve the unchanged contract/facts/data/fingerprint modules; no proxy or provider endpoint exists.

## Local presentation scope

`project-reader.mjs` defines the exact `BARK_PROJECT_CHART_PRESENTATION_V1` envelope. Its binding contains instrument ID, dataset ID/revision, selection key, complete context digest and display scale. It wraps the existing v1–v4 validator; nested fields, drawing capacity and integer rules are unchanged. The additional bound-file byte allowance covers envelope overhead, not a customer limit or widened drawing field.

The key begins `bark.project-chart.presentation.v1:` followed by the encoded full binding. Original single-chart, named-layout, V1 and V2 keys are never read or written by project operations. No save loads automatically. Restore and supported bound-file import show the complete proposed controls/drawings/binding and require explicit apply. Cancel preserves the current view and bytes. Unbound Moss files and another instrument/revision/digest are refused. Save is explicit, compares its observed raw source, verifies readback, and reports may-have-written if confirmation fails; a verified reviewed reread is required before overwrite. No rollback, repair, key deletion or silent normalization of old saves occurs.

This is a **focused project chart**, with existing full chart tools and responsive display. It does not claim project-bound multi-pane device workspaces, direct named-library handoff, linked-symbol groups, comparison/fullscreen/sharing, live feeds, human screen-reader/native-device or complete WCAG acceptance. Original standalone1/2/4/8 and its per-device work remain available and are not relabelled as selected-project data.

## Requirement and evidence map

| Requirement | This implementation | Evidence / remaining boundary |
| --- | --- | --- |
| S05/S06 → S07 exact identity/source continuity | Strict canonical reader route; parent/child context binding; symbol duplicates cannot rename another instrument | Orchard/Lantern actual renderer assertions and Echo/unknown negative cases. Root injects discovery origin only after acceptance. |
| S07 source freshness/units/unknowns | Fixed authored seed and generated end close/timeline separately labelled; missing events/supply/market cap explicit | Actual rendered source text, exact first/last/volume comparisons; no live or historical-market claim. |
| CH01/CH05/CH06/CH14 presentation reuse | Existing candles, volume, interval/scale/studies, drawing/lock/history validator reused unchanged | Focused plot, drawing Save/review/Restore, cross-project rejection and maximal accepted-content boundary tests. |
| CH17/S07/S41 workspace preservation | Original standalone single/V1/V2 and named library untouched; separate project file/key | Actual original Save/named library and2/8 plot compatibility checks; project-bound multi-pane/advanced sharing remains a later gap. |
| Recovery/latest intent | Canonical identity generation, stale read rejection, changed-source/corruption/quota refusal and honest unknown write | Held digest/File.text, edited review, actual storage faults, verified reread; no new journal/account engine. |
| Responsive/keyboard accessibility | Native Enter navigation/focus, named frame/heading AX,320/390 reflow, actual narrow price canvases | Browser-emulated screenshots/AX only; not human AT, physical device, pilot or full WCAG conformance. |

## Checks and retained findings

**17 targeted Node checks pass**, plus a final source-only recheck after adding actual narrow-chart captures. **16 focused browser groups pass**:8 route/render/keyboard/reflow,6 race/storage and2 shared-runtime compatibility. `evidence/final/` contains final outputs and desktop/mobile reader plus actual narrow-chart captures. All final test/runtime/reuse hashes are in `SOURCE-INTEGRATION.json`; its verifier checks five untouched historical source overlays, current files, exact accepted contract pins and a negative source-corruption control.

The initial browser driver attempted frame `eval`, which CSP correctly blocked; only the driver was corrected. The initial storage-fault test patched the parent realm's Storage prototype, so it did not inject the child fault; the driver now targets the actual child realm. Neither failure justified weakening product CSP. An actual4px nested-frame annotation layout overflow was found and corrected with project-only min-width/grid wrapping. Original raw failures and first captures remain under `evidence/` and the WIP commit; final results are separate.

Manual inspection of the actual PNGs confirms the selected Obsidian/Champagne appearance and visible price chart. These are source/geometry/assertion checks plus manual screenshot review, not a pixel-diff visual regression award. No performance threshold, production quote/economics, provider partnership or release claim follows.

## Reproduce and integration

Use the existing explicitly supplied reviewed renderer path; missing or changed bundle bytes fail startup. No install/download is performed:

```sh
node phase-a/launchpad/overnight/chart-study/server.mjs --bundle /absolute/path/to/already-reviewed/lightweight-charts.standalone.production.js
```

Generate a canonical link with `projectRoute({network:'mock-solana',fixtureIdentity:'mock-orchard'})`, or use the reader's labelled local fixture navigation. Focused checks are `project-reader.test.mjs`, `project-server.test.mjs`, `project-browser-check.mjs`, `project-races-check.mjs` and `project-compatibility-check.mjs`; browser runners take that same bundle path.

Root must integrate the two P04 commits (WIP plus final freeze), excluding the already separately integrated P01 correction, and update the explicit active assembly/server source receipt. P04 acceptance remains conditional on P01 final independent acceptance and its own independent review. No launcher/index/interface/order/shared/context-contract files were changed. No new packages, renderer, account/journal, provider calls, spending, signing, financial stage, public publication, deployment or merge occurred.
