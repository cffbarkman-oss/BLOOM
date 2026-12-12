# Safe creator visual-studio preview

A minimal live project-page appearance editor: display identity, narrative, roadmap, links, draft announcement, safe optional section ordering/visibility, two fixed art presets and two layouts. Material disclosures, economics and permissions are not fields of the appearance schema. This is a synthetic local preview, not a token launch or publication flow.

The source/reuse decision was recorded in REUSE-RECORD.json before substantial implementation. It reuses the accepted core's fixture inputs and immutable digest/permission primitives, approved Obsidian & Champagne styles, owned orchard SVG and existing CDP/browser pattern. No framework, SDK, package, downloaded/generated artwork or unreviewed token mechanism is added.

```sh
node --test phase-a/launchpad/overnight/creator-studio/model.test.mjs
node phase-a/launchpad/overnight/creator-studio/server.mjs
node phase-a/launchpad/overnight/creator-studio/browser-check.mjs
```

The temporary service binds literal loopback, checks host/origin/token/body/schema boundaries, and has no publication or financial endpoint. It auto-closes after15minutes through the CLI. All preview requests are stateless. Invalid edits retain the last valid preview and block export; late preview and reset responses cannot overwrite newer accepted appearance. Reset fetch failures preserve the current form/view and block export until fresh validation. Undo stores only a small local appearance history. Refresh is not financial recovery and no account data is stored.

`appearance.mjs` is shared text-only validation. Optional sections are exactly narrative/roadmap/links/announcement in a safe unique permutation. Identity/material disclosures stay outside that reorder/toggle array. Art selects owned orchard or an escaped text lettermark, never a remote image URL. Text renders escaped; HTML-looking input remains literal. URLs are HTTPS reserved .example demonstrations, with credentials, nondefault ports, local/IP/real hosts, scripts and control URLs denied. Preview links do not navigate. This is a local fixture restriction, not a new production link-admission policy.

Export produces `BARK_APPEARANCE_EXPORT_NOT_LAUNCH_PLAN` with appearance and readonly context digests, network NONE/signing NONE/publication NONE. It contains no economic changes or executable transaction material. The editor's bounded text/array sizes and20-entry undo memory are harness limits, not product scope or customer-order caps.

Both contexts use the unchanged accepted fixtures. The historical curve fixture has zero deduction and literal800m/200m, explicitly not recalibrated Configuration A qualification. Direct funding remains separately3base/7quote synthetic input with no inherited25k invoice or curve graduation. The old mock lock flag is not Candidate A enforcement. Appearance edits are tested to leave each context's exact economics and permission object/digests unchanged; actual production configuration/providers/protections remain unqualified.

Eight model tests and13 browser groups cover strict schema, malicious text/links, presets, optional ordering/toggling without hidden disclosures, immutable context, late responses, undo/export, keyboard/AX names, responsive layout and neutral palette. New screenshots are in [previews](previews/index.html). The browser runner closes its server/browser/profile. Browser evidence is not native-device, screen-reader-user,16locale, operational or production acceptance. No participant metrics are passed by this prototype.

## N24: explicit durable appearance drafts

Default `startStudioHarness()` remains stateless. To opt into local appearance storage:

```sh
node phase-a/launchpad/overnight/creator-studio/server.mjs --directory /absolute/path/to/empty-or-compatible-appearance-study
node --test phase-a/launchpad/overnight/creator-studio/model.test.mjs phase-a/launchpad/overnight/creator-studio/draft-storage.test.mjs
node phase-a/launchpad/overnight/creator-studio/draft-check.mjs
```

The caller must select a dedicated absolute local directory. An explicitly invalid/missing/incompatible/corrupted initialized store does not become stateless or reset. The unchanged accepted journal handles durable records, exact request replay, recovery visibility and one-writer locking. Only validated appearance slots/revisions are stored, separately for curve and direct. Economic/permission source context, launch plans, signing, serialized transactions, credentials and unsupported secret fields are excluded. Use fictional display content only: the schema is not a detector for a secret hidden inside arbitrary narrative text.

**Save validated appearance** is deliberate; it does not replace current editor text after acknowledgement. An overwrite confirmation names the saved and candidate appearances. The card distinguishes acknowledged saved revision from unsaved edits, including edits made while a save is in flight. **Load saved appearance** confirms discarded edits, checks the selected saved revision, then revalidates the saved schema through the existing immutable preview before changing the editor. Both asynchronous phases are guarded. Saving/loading never changes financial inputs or publishes anything. Opening the editor does not automatically load persisted text over its default preview.

Stale global/slot save versions and stale load revisions reject. Exact retries return their historical acknowledgement separately from current saved state; they never roll the latest saved appearance backward. Unknown write responses retain the same request for explicit reconciliation. No fresh save/load can bypass it. Malformed/older/conflicting metadata or a storage-mode change cannot reset known saved state; operations stay unavailable until a valid current read. Invalid load bodies cannot replace the editor. Late save/load/reset/export/initial/preview responses are fenced against newer intent; save acknowledgements can update saved metadata while leaving newer text visibly unsaved.

`GET /api/drafts` reports opt-in status/current saved slots; local token/origin-protected POST `/api/drafts/save` writes appearance only, and `/api/drafts/load` reads a specified current saved revision without creating a record. A stale save/load returns409 with current saved information. An uncertain/unavailable journal returns503, not a conclusive rejected-write assumption. No reset/delete/publication or launch-plan storage endpoint exists. Default initial/preview/export response shapes stay compatible; no directory is created in stateless mode. Caller launchers were not edited.

New evidence is isolated in `draft-evidence/`: pre-code source receipt, exact runtime integration hashes, fifteen actual-browser groups, three desktop/mobile captures and a gallery. Existing N11/N18 source/history/captures are preserved. The imported N11 `appearance.mjs` and `model.mjs` remain byte-identical; N18's actual runtime pins remain current checks. Its earlier copied server/app/style pattern pins resolve at their original base rather than rewriting old hashes (the identical compatibility correction was also integrated with N18's later reflow fix).

Validation covers eight new storage tests, eight existing schema/model compatibility tests and nine N18 model/HTTP compatibility tests. Browser cases include both paths, repeated saves/restart, stale/duplicate/unknown requests, malformed metadata/load bodies, late save/load/reset and final load-preview responses, keyboard confirmation/focus, stateless default, 390px save/load and320px maximum-valid name confirmation. Native devices, actual users, locales, production persistence/security and financial qualification remain unrun/unqualified. This is private local prototype storage, not secret custody or an implemented launch backend.

## N28: inspect and re-import an appearance-only export

Use the native local file control to inspect an existing `BARK_APPEARANCE_EXPORT_NOT_LAUNCH_PLAN`, `schemaVersion:1` export. Import requires exact fields, network/signing/publication NONE, the current curve/direct path and matching read-only economic/permission fingerprints. It cannot choose a context, launch plan, recipient or authority. The unchanged appearance validator admits text-only appearance data; extra financial/permission fields and unsupported unsafe links/sections reject.

A source filename and exact current/proposed differences appear before consent. A filename proves no author identity or authority. Explicit application changes only the preview; Undo restores its previous appearance. Persistence still requires the separate N24 Save. Import never calls the save endpoint or creates a journal event. Invalid/canceled/stale files leave the old valid preview and saved slots untouched. No raw-file upload endpoint exists: reading/parsing is local; only normalized schema content is sent to the existing loopback preview route.

The 64KiB local file bound accommodates the complete supported maximum schema, including maximally escaped UTF16 text. The local preview body allowance is64KiB too, so those valid values are not rejected by the former16KiB transport bound. These are harness resource bounds, not new product entitlements. Malformed/oversized files and unknown versions reject with a plain actionable explanation. Existing legacy out-of-schema canonical URLs are not silently imported or shortened.

Every producer is fenced: file text read, inspection preview and final application preview, plus new file, edit, path or cancellation intent. A delayed earlier file cannot replace a newer review/source; a delayed application cannot replace a newer editor. A final substituted appearance is rejected against the reviewed candidate. Applying retains the existing full context/disclosure objects rather than installing context from file or response. All five disclosures remain unchanged; HTML-shaped text stays escaped. No provider, image fetch, script execution, launch, signing or publication follows.

The separate exporter-boundary addendum in `export-boundary-2026-10-26/` preserves old acknowledged journal replay while refusing new files that cannot roundtrip under the existing validator. It changes only `exportAppearance()` and has its own current model/hash compatibility receipt; original N11/N18/N24 acceptance is not extended by implication. The validator and N24 storage modules are byte-identical. N18's startup selector validates the addendum and still rejects corrupted current model/validator bytes.

```sh
node --test phase-a/launchpad/overnight/creator-studio/import-contract.test.mjs
node phase-a/launchpad/overnight/creator-studio/import-check.mjs
```

Six new contract tests cover both paths, maximum fields/serialization, strict schema/context rejection and stale review. Eleven real-browser groups cover actual current exports/native file input, keyboard review/apply/Undo, Cancel, safe text, invalid files, delayed native read/new file/edit/path, delayed inspection/application responses, failure/substitution and desktop/390/320px views. Tests hash the saved journal before/after imports; only their one separate deliberate test Save changes it. New captures/results/source pins live in `import-evidence/`, preserving prior captures/receipts. `import-evidence/INTEGRATION.json` separates the new exporter addendum from unchanged runtime/source context. Actual native devices, languages, participants and production acceptance remain unrun/unqualified.
