# N39 P3 refreshed library leaves a stale active-snapshot claim

Candidate `3521ad8399b23d9b485070c5f04ea0b519b7962f`. `library-ui.js` refresh reads the new library but `status()` compares the current chart only to its previously captured active presentation. It does not reconcile the active name/identity/version with the freshly read entry.

Actual browser reproduction: save First at one-minute interval; use the real `libraryStore.write` API to sequentially replace its stored presentation with five minutes (entry version2); click Refresh library list. The current chart correctly stays one minute. The list correctly says First · version2. The status incorrectly remains “Current chart matches saved snapshot: First”. No simultaneous write is involved, so this is not a cross-tab transaction guarantee.

Preserve the current chart and explicit load requirement. Reconcile the status with refreshed entry/version/replacement/deletion, or explicitly identify a retained historical snapshot as superseded. A new active label must not silently imply the old chart equals the current saved entry.

Unchanged reproduction `n39-active-snapshot-repro.mjs` SHA-256 `85dfc9a7da3fed7e99f8e401456d9ecc7273effc719fceae50a65da99e082c83`; original output and exit1 assertion retained. The script uses a disposable chart harness and local browser only. Existing56Node and6new/16old browser groups pass; no data loss or financial effect is inferred. Independent acceptance remains pending the display-fidelity correction.
