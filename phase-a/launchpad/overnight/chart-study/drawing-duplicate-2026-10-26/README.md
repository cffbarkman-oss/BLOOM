# N36 — duplicate a drawing

One CH14 drawing-management addition: **Duplicate** creates a new selected ID with the same canonical anchors, text, type, tone and hidden state. It does not offset time/price. The original is unchanged, and the copy can be edited independently. The object tree reports the source/new IDs and exact-coordinate behavior, provides an individually named keyboard/touch button and focuses the selected copy.

`duplicateDrawing(state, id, controls, bounds)` clones the accepted drawing state, reuses canonical drawing validation and the existing undo/redo history, then validates the complete current presentation before returning it. Stale IDs, ID exhaustion and existing byte/object bounds reject without changing the input, saved bytes or history. No persistent field/version/cap was added. The existing 1,000-row structural limit is unchanged; an exact maximum-byte 300-row fixture is separately tested. These are local harness bounds, not customer limits.

Both shape/text and hidden drawings are preserved. Only explicit Save changes browser storage. Ordinary existing presentation JSON carries copied rows through reload/export/import. Duplication invalidates an older pending file import; late file completion cannot remove a newly acknowledged copy.

```sh
node --test phase-a/launchpad/overnight/chart-study/*.test.mjs phase-a/launchpad/overnight/chart-study/bands-macd-2026-10-26/*.test.mjs phase-a/launchpad/overnight/chart-study/drawing-duplicate-2026-10-26/*.test.mjs
node phase-a/launchpad/overnight/chart-study/drawing-duplicate-2026-10-26/browser-check.mjs /absolute/path/to/already-admitted/lightweight-charts.standalone.production.js
```

45 Node tests and six actual Chromium groups pass, including trusted browser-emulated touch at 390px, keyboard focus, 320px reflow, hidden/text/line copies, edit/delete/undo/redo, storage/export/import, exact-byte refusal and held import. Three new captures are retained separately. Native device/assistive technology and production acceptance are not established.

`SOURCE-RECORD.json` preserves pre-edit sources and CH14 at the exact base. `INTEGRATION.json` binds the new app and presentation runtime; the prior N35/alignment receipts remain unchanged and are verified at their recorded commits. No new packages, external calls, renderer bytes, prices, orders, economics or financial authority are involved.
