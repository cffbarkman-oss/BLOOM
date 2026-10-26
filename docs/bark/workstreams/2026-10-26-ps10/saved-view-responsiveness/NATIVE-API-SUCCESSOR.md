# Potential P14 — cached native API assessment only

No runtime edits, experimental API execution or additional benchmark occurred. P12 owns the chart runtime lease; any later fixed-boundary implementation requires its release, explicit admission and independent review.

The cached, already admitted Lightweight Charts5.2.1 API documents `resize(width,height,forceRepaint?)` as an immediate resize when `forceRepaint` is true (`dist/typings.d.ts:1604–1616`). The exact cached development source at `dist/lightweight-charts.standalone.development.js:11172` returns immediately when width and height are unchanged, before inspecting `forceRepaint`. Therefore `resize(currentWidth,currentHeight,true)` is **not a supported drop-in flush** for the unchanged-size saved-view restore in P13. The public API also ignores external resize requests while auto-size is active (`:13564`); no new auto-size mode should be assumed.

Where dimensions genuinely change, the admitted force-repaint branch cancels/merges pending draw invalidations and draws synchronously. It does not traverse and copy a screenshot canvas. By comparison, `_internal_takeScreenshot` (`:11244`) draws pending invalidations, traverses the layout, allocates a canvas, then traverses/copies the image. This supports the existence of extra screenshot work, but does not measure its share of the424ms observed input delay or prove a safe replacement.

A size nudge to force the branch would change native geometry, logical spacing and resize events. It could recreate the exact-window/clamping/newer-input failures just closed in P10. No such workaround, private method, vendor patch or new API has been selected. Same-size forced resize can silently do nothing; actual-size forced resize may be useful only in an already necessary size transition, with a separately qualified fallback for unchanged sizes. There is no source-supported blanket replacement or established performance benefit yet.

If the coordinator admits a later comparison after P12 freeze/release, keep it bounded to the existing presentation transaction: genuine-size-change force repaint versus current native flushing, with exact readback, final-gutter rejection/full rollback and newer-input controls preserved. The unchanged-size case must still have a proven public flush strategy. Reuse the P13 timing control and source bindings; do not turn this note into a full renderer benchmark or claim a speedup from source inspection. If no safe useful candidate remains, retain the correct runtime and report that boundary.

Cached source provenance, read only:

| File under the existing `.package-review/lightweight-charts/package/` cache | SHA-256 |
| --- | --- |
| `dist/lightweight-charts.standalone.development.js` | `d7b74180a63bde3d282e78f8b0bee5a648a85777c21dfa8a5090593a6db8d84a` |
| `dist/typings.d.ts` | `e3d7cd2e718e92c4f61413f1b15aebb39f20c9e987a138b30e575c7843cc8c71` |
| Existing executed standalone production bundle | `e21cc5caa0226ef30bd8549c50b9ef926615f2a4ee6b4e486353477a55f598cf` |

This is local engineering evidence, not package adoption, new redistribution clearance, vendor selection or financial qualification.
