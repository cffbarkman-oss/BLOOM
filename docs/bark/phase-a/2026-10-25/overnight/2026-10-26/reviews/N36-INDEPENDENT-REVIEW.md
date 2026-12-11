# N36 independent drawing-duplication review

Accepted for the finite drawing-copy task at `ff58be4659d13fd694ec96898b77cf0937ea9d92`. No material finding in the reviewed scope. Inherited configuration was not changed; effective model/effort/speed is unobservable.

The small runtime change adds an explicitly named Duplicate button and a helper that copies the source under a fresh canonical ID, selects the copy, preserves its coordinates/type/text/tone/hidden state, and uses the existing undo/redo mechanism. Full current presentation validation occurs before the new state is returned and assigned. The copy creates no offset, order or other financial action. Existing source data, schema, byte limits, renderer, HTML/style and notices remain unchanged.

## Actual checks

- In a disposable exact checkout, the complete specified Node command passed 45 tests. The six new browser groups passed with actual Enter and trusted emulated touch, selected-copy focus, literal text, all supported types, edit/delete/undo/redo, Save/reload/export/import, byte-limit refusal and the held older import race. All three new desktop/390/320px captures were visually inspected.
- `drawings-browser-check.mjs` passed all 16 existing drawing/import/startup browser groups. Its output is preserved as an independent run, without refreshing original historical captures. The shared source/renderer/notice boundaries remain their earlier qualified scope.
- `n36-independent.mjs` adds 12 type/tone/hidden combinations with a different object initially selected. Copies keep every source field and a new ID; undo restores the prior selection/next ID, redo restores the copy, and import/export preserves it. Mutating the returned copy does not change its source, input or the newly recorded undo snapshot. Forty-nine rejection controls preserve input state.
- The independent byte-boundary test constructs a valid 65,403-byte legacy projection whose copied 301st row reaches exactly 65,536 bytes. That duplicate is accepted. Adding one byte to the otherwise valid original makes the same duplicate reject atomically, retaining all existing rows/history. This tests the boundary itself rather than only an already-full layout.
- Nine recorded source pins, two current runtime pins and all twelve candidate evidence pins were verified. The N35 source bridge checks its old runtime at the preserved Git base and the explicit N36 runtime override. Actually changing current presentation bytes causes both source-check layers to reject; after exact restoration both source tests pass.

Exact hashes and raw outputs are in `N36-INDEPENDENT-RECEIPT.json` and the adjacent artifacts. The independent script/result are hash-bound there. Work used disposable files and existing local Chromium/bundle only; temporary servers and profiles closed normally.

## Limits

This is local chart presentation behavior. It adds only the CH14 duplicate operation, not the rest of the drawing-management catalogue. Undo/redo already existed. Copying does not save automatically, publish, place/cancel an order or confer rights. Browser-emulated touch is not a physical device or participant test. No production, comprehensive accessibility, library redistribution, provider, financial or security qualification is added.
