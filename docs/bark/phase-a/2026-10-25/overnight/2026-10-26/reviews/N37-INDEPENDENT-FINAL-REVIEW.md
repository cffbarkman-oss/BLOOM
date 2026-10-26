# N37 independent edit-lock review

Accepted for the bounded visual-edit-lock task at `82fc201411af99c920927ab6e51578769d74fc9f`, incorporating `5957f00c254f8f5d5abb4549edca2437522c9c41`. The P3 in `N37-INITIAL-FINDING.md` is closed. No remaining material finding in the reviewed scope. Settings are inherited unchanged; effective model/effort/speed is unobservable.

## Focus correction

The unchanged native-keyboard reproduction now exits 0. Selecting locked drawing-1 focuses its enabled Unlock control in the same row, retains the locked selection and disabled editor, and the next Tab reaches Duplicate. The original BODY-focus failure remains preserved. Unlocked selection still focuses the editor. The new visibility focus branch targets the replacement Show/Hide control after rerender.

Reproduction SHA-256: `b8b0638d40fb1f707540c3e875b27bbc92ebb745efcfe838ae49539d127f373f`. Final output: `b2eb27285a8f39755975924a2dcb9459b7a7f36e97f5b3e583719a59df31b042`.

## Actual validation

- The full specified final Node suite passed 50 tests.
- Three focused browser groups passed: locked/unlocked native keyboard selection; lock and visibility focus; held prior import cannot replace later selection/focus.
- The unchanged original N37 browser source passed all six groups from a disposable sibling directory, preserving the original artifacts. These include forced DOM edit/delete attempts rejected by the model, trusted emulated-touch unlock, hidden/copied locks, explicit Save/reload/export/import and old maximal layouts. The original 16 drawing/import/startup browser groups also passed on the initial N37 candidate; the focus correction leaves their model/schema code unchanged.
- All three original captures were visually inspected. Regenerated copies after correction are byte-identical; the additional 320px focused Unlock capture was inspected separately.
- `n37-independent.mjs` tested 12 type/tone/hidden variants and 123 refusals. Locked type, geometry, text/style edits and deletion reject atomically. Hide, duplicate and explicit unlock remain allowed; duplicate preserves the lock, and history/import roundtrips preserve the intended state. Undoing an unlock restores the lock without changing the source object.
- Ten independent capacity cases compare the original parser from Git with v4: exact v1/v2/v3 maximum-content layouts, true/false lock serialization, and actual row counts 0/1/2/300/400. A valid 400-row layout is admitted; 300 is a tested fixture size, not a new object cap. Raw v4 allowance is enforced as 65,591 plus 15 bytes per actual row, and all stripped legacy-content guards remain. Exceeding each tested raw allowance rejects; booleans and legacy schemas remain strict.

The independent model/capacity script is `ac14ab25fbfdf22dd8bff67ffd28dcd75f5d2e6c1106f913c82a1500e5b6d70e`, result `87e39130e065e705d6f4db81fb933a829a498895b6733ffe6a91a44342a61c67`. Its tested presentation/model bytes are unchanged in the focus correction. `N37-FINAL-RECEIPT.json` binds the exact outputs.

Nine original source pins, the initial current entries and twelve original evidence pins were checked. The focus correction's twelve evidence pins and explicit current app override were checked independently. Model/schema, data/study math, server, HTML and CSS remain byte-identical to the original N37 candidate. An actual corrected-app mutation fails all three N35/N36/N37 source layers; exact restoration makes them pass. Old receipts remain historical and are checked at their original Git objects.

## Limits

The lock is a local editing convenience. It does not prevent explicit unlock, history navigation or reviewed layout replacement, and is not security, custody, financial protection or immutable rights. This accepts neither a general locking system nor production/native-device/assistive-technology qualification. No new library, provider, order, money movement or permission is introduced. Tests used disposable local files and temporary loopback Chromium only, with no external calls or installations.
