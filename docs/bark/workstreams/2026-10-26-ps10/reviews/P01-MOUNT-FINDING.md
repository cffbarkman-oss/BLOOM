# PS10-P01 initial independent finding [not accepted]

Candidate: `96ac348d4415be917931950e287160dc57fb024f`. Review first tool: 2026-10-26T17:21:53.274983Z; resumed tool17:35:32Z. Independent finite nonfinancial product review; settings effective model/effort/speed unobservable, unchanged.

**P2: one failed fixed-pane request poisons retained workspace Save and retry.**

Starting with a valid fresh two-pane workspace, fail exactly the first `/pane-c` request with native CDP `Fetch.failRequest`, then restore transport. Expanding to four panes refuses, but the opaque Chrome error iframe remains in the controller's `frames` map. `pane(id)` reads its inaccessible child Window without a guard. Capture/snapshot, Save and a subsequent four-pane retry continue to throw `SecurityError`; the previously valid visible A/B views remain but cannot be saved without reloading. V1/V2 bytes remain unwritten, so this is a recovery/availability defect, not a false saved ACK or financial action.

Source: `workspace-v2.js` line10 (`pane`), `ensurePane` failure cleanup, and callers `capture`/`claimMounted`/`applyState`. Clean up failed mounts and their map/assignment ownership, refuse inaccessible bridges safely, preserve prior valid profiles, and permit an explicit subsequent retry without duplicate frame IDs or reload. Do not silently substitute another presentation or overwrite stored bytes.

Reproduce: `node p01-failed-mount-retry.mjs EXACT_EXPORT ADMITTED_BUNDLE [PNG]`. It imports `p01-failing-browser.mjs`, an exact copy of the already admitted browser helper except an explicit counter/fail-once hook on the valid fixed `/pane-c` request. No product URLs/source/timers or external requests change. The hook is asserted to have fired once. Original result exits1 at the expected recovery assertion, with first/Save/retry snapshots all reporting SecurityError, no V2 write, and the stale C iframe retained. Files `P01-MOUNT-FAILURE.json/.txt/.png` preserve output.

Repro SHA256 `dac94c4b950a79d30bdbe65cf169c1927c4cbc13db41a5b0a04a973c4511b9dc`; transport helper SHA256 `222208c7dacaf247c65840cef8d06f08a121717d4bbf20a567b232c19186c7fc`.

Completed checks retained:11 Node checks pass in `P01-NODE-INITIAL.txt`. Other browser/evidence/adversarial checks continue. No candidate acceptance yet. Earlier files explicitly named INITIAL preserve driver development: an Object.defineProperty serialization driver error and an unknown-route exploratory opaque-frame reproduction, neither counted as the valid fixed-route regression. The intermediate native Network.blockedURLs experiment did not block a request and was not counted as a passed fault test.
