# N13 independent review corrections

26 October 2026. Narrow correction to frozen `cbd2b3b13ea153e8e6980d7ef72673464098c084`; original captures, implementer receipts and report remain unchanged.

The P2 delayed-import race now has a latest-intent fence. A held earlier `File.text()` completion cannot replace a newer import, explicit edit or browser restore. Editing controls/annotations, selection, chart interaction, restore/save and a newer import invalidate the older import. Stale errors cannot replace current feedback; stale imports never write browser saves. `whenSettled` follows the latest intent, and an older completion only clears the file input if that exact File is still selected.

The P3 large-price formatting issue now uses integer quotient/remainder formatting for both editor and object list. Canonical `9007199254739002` units display as `900719925473.9002` and remain exact after Update without editing. No arbitrary restriction was added to the already admitted safe-integer domain. Renderer coordinates remain display-number projections; canonical storage and editor labels remain integer-exact.

17 Node checks and 15 actual Chromium groups pass. The browser regression holds the older file read while a newer file, edit and restore each complete, then releases the older read and verifies the valid presentation/saved bytes remain. The exact large-price counterexample is exercised through the real editor/list and unchanged Update. No capture was refreshed during this correction. `chart-study/DRAWINGS-REVIEW-FIX.json` records source hashes, results and byte-identical frozen receipts/PNGs. Independent verification remains pending; N15 paused during the correction. No vendor, financial, dependency or authority changes.
