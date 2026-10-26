# N39 named local chart layouts — implementer checkpoint

26 October 2026. Offline local prototype; independent review pending. Base: `cd2c842`.

Added only the CH17 saved-layout gap: independent named chart snapshots in a separate localStorage key. Save new, select, review load, rename, review replace and review delete use the existing v4 presentation validation. Confirmation binds the selected full entry/version, exact previously read library bytes and latest chart intent. Names remain text and duplicate names reject. No automatic named load, migration, background save, cloud identity or library import/export is added. Existing original-slot startup and explicit single-layout export/import behavior remain.

Corrupt, blocked and quota-failed storage retain the current chart. Failed reads never reset the library, and writes report success only after confirmation. Deleting an entry leaves the chart and original saved slot intact. Each snapshot is cloned and validated; annotation coordinates, locks, hidden copies and study controls retain their prior meanings. LocalStorage is not a transactional multi-tab database; no simultaneous-tab coordination guarantee is claimed.

Defensive harness limits are 12 entries, names of 1–60 UTF-16 code units and 1,000,000 serialized UTF-8 bytes. Existing presentation limits remain unchanged and twelve maximum-byte legacy test layouts fit. Browser storage quotas remain environmental. The library is origin-local; a different port requires the existing explicit per-layout export/import. These limits are not product/user-order caps.

[Source, runtime and validation records](../../../../../../phase-a/launchpad/overnight/chart-study/layout-library-2026-10-26/README.md) pin the baseline and current implementation separately. Historical N35/N36/N37 receipts remain unchanged; their source checks verify the historical admitted bytes and the new manifest verifies actual current files. Presentation, data, study calculations, renderer and notice bytes remain unchanged. The server adds only explicit same-origin routes for the two new local modules.

56 Node tests pass. Six actual Chromium groups cover two distinct saved layouts and explicit switching, cancellation, rename/replace/delete, same-origin reload, literal names, 320/390px and 60-character names, unchanged original-slot bytes, quota/security/corruption failure, same-version tampering and latest-intent/file-import races. A full maximum-size old layout restores without lost rows, locks or controls. Three new captures and all 16 existing drawing/browser regression results are retained separately. Keyboard selection and rename/delete focus are checked. Native-device, assistive-technology and production acceptance remain unqualified.

No package, provider, wallet, financial action, protected-project change, deployment or merge occurred. Additional authorized external spending is $0; exact existing compute cost is not observable. This candidate awaits the existing independent review and activates no further task or stage.

## Independent-review association correction

After a sequential writer replaces, renames or deletes a named entry, Refresh now clears any association whose saved version/name/content is no longer the same. A failed library read also clears the unverifiable label. The current chart stays unchanged, and only an explicit load associates a new snapshot. Own acknowledged rename keeps the correct new version. The prior false “matches saved snapshot” label is closed in separate evidence under `layout-library-2026-10-26/association-correction/`; original 3521ad8 receipts remain historical. Three focused browser groups, the unchanged reviewer script, 56 Node tests and the original six-group browser rerun pass. Independent closure remains pending.
