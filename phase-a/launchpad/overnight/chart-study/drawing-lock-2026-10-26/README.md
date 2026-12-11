# N37 — chart drawing edit locks

This is a persistent **drawing editing convenience**, not authentication, protected liquidity, security or a lock on funds. Explicitly importing a reviewed layout replaces the current presentation under the existing flow, including its edit locks.

Lock drawing edits / Unlock drawing edits has an individually named button and pressed state. Locked drawings refuse geometry, text/tone/type edits and deletion in the model; the UI disables those operations too. Viewing and hiding remain available. A duplicate retains its lock and explains that the copy must be unlocked before editing. Undo/redo includes lock changes in the existing drawing history only.

## Layout v4 and exact capacity

V4 adds one required boolean `locked` to each drawing. New drawings and all valid old v1/v2/v3 layouts default to false. The original row fields, values and controls survive. Legacy versions cannot smuggle in lock fields; v4 rejects absent/nonboolean/extra fields.

`,"locked":false` is exactly 15 bytes (true is 14). Original limits remain v1 65,536, v2 65,560, v3 65,591 bytes. V4's raw absolute envelope is 65,591 + 15 × the existing 1,000-row structural bound = 80,591 bytes. Both raw and canonical per-file checks further constrain the allowance to 65,591 + 15 × actual row count. Removing lock fields must still pass the original v1/v2/v3 content guards; the new allowance cannot become extra text/anchors or new rows beyond those guards. An exact maximum-byte 300-row old fixture becomes 70,091 bytes, retaining every field plus false locks. This is a byte-limit fixture, not a new 300-row cap. Old raw format limits remain unchanged.

Original saved bytes are not rewritten on load. Explicit Save writes v4; export/import keeps locks. Hidden state, duplicate independence and financial/study data remain unchanged. Current `INTEGRATION.json` binds the v4 runtime and records historical/current compatibility-test pins without replacing N35/N36 receipts.

## Validation

50 Node tests cover forced model edits/deletes, malformed locks, hide/copy/unlock/history, all legacy versions at exact maxima, new overhead and stripped-content limits. Six actual Chromium groups cover native keyboard locking, forced disabled-control bypass refusal, trusted emulated-touch unlocking, copy state, save/reload/export/import, pending-file rejection and actual maximum-size v1/v2/v3 files. Three captures include 390/320px. Existing drawing regressions are retained separately; no old captures are refreshed.

```sh
node --test phase-a/launchpad/overnight/chart-study/*.test.mjs phase-a/launchpad/overnight/chart-study/{bands-macd,drawing-duplicate,drawing-lock}-2026-10-26/*.test.mjs
node phase-a/launchpad/overnight/chart-study/drawing-lock-2026-10-26/browser-check.mjs /absolute/path/to/admitted/renderer.js
```

The exact previously admitted renderer is required; no download/install is performed. Browser emulation is not physical-device, assistive-technology or production qualification. Independent review remains pending.
