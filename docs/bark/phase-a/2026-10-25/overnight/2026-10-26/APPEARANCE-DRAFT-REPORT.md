# N24 durable safe appearance drafts

26 October 2026. New bounded offline window only; $0 additional authorized spending. Candidate prepared for existing independent review. No launch plan, economic/permission input, account, secret custody, financial stage or publication is activated.

The existing creator visual editor now supports deliberate appearance save/load when its caller supplies a dedicated absolute local directory. Default no-directory mode stays stateless with compatible initial/preview/export response shapes. Saved appearance is separate per curve/direct context and visibly distinct from newer unsaved editor text. Opening/restarting the editor does not silently load or reset a saved draft. Caller launchers were not edited.

## Reuse and immutable integration

The [pre-code source receipt](../../../../../../phase-a/launchpad/overnight/creator-studio/draft-evidence/REUSE-RECORD.json) pins base `6e519ec2f95236e3fac30f1b4752212e4908b319`. The [integration receipt](../../../../../../phase-a/launchpad/overnight/creator-studio/draft-evidence/INTEGRATION.json) binds current changed files and verifies imported `appearance.mjs` and `model.mjs` remain **byte-identical**. Their full schema, historical curve/direct economics, permissions, material disclosures and source digests are unchanged. The accepted journal is reused without runtime changes. No framework, database, provider, package or new art was adopted.

N11/N18 historical receipts/hashes and captures remain intact. N18's actual runtime appearance/model imports still verify retained current bytes. Its old copied studio server/app/style source references now resolve original-base Git blobs rather than falsely expecting mutable pattern files to remain current; the identical compatibility hunk was also integrated in the accepted N18 reflow correction. This task does not rewrite old receipt hashes or promote finite model evidence into production proof.

Only validated appearance fields, the selected context key and revision metadata enter the journal. No economic/permission context, launch plan, serialized transaction, signing permission, token/credential or unsupported secret field is stored. Fictional content is required: no claim is made to recognize a secret hidden in arbitrary free text. The store's initial schema and accepted replay bind its type; missing acknowledged data, torn/corrupt or incompatible journals fail closed without replacement.

## Save/load and race behavior

Saves use global and per-context optimistic versions plus stable request IDs. An overwrite confirmation identifies saved/candidate text. Stale saves reject without changing saved or local data. Exact retries return the original acknowledgement separately from the current saved state, preserving later revisions. Unknown responses retain the identical request for deliberate recheck; unavailable/uncertain journal errors are503 and never assumed conclusive non-save.

Save acknowledgement never replaces editor text. A delayed acknowledgement can update saved metadata while a newer edit remains explicitly unsaved. Metadata normalizes through the unchanged validator so canonical journal key order cannot create false differences. Known saved versions are monotonic; older/conflicting snapshots, invalid shape and mode changes cannot reset storage knowledge. Failed reads block storage operations while retaining existing editor/cache, rather than inferring a missing draft.

Loading is explicit, confirms replacing edits and checks the current saved revision. The response must match saved metadata. Its validated appearance is then passed through the unchanged preview endpoint; response-supplied financial context is not installed. Both read and final preview phases are generation guarded. Late load/reset/preview/initial/export responses cannot replace a newer local intent. Disclosures and economic/permission source objects remain unchanged. No load creates a save event.

## Validation

`node --test .../creator-studio/model.test.mjs .../creator-studio/draft-storage.test.mjs`: **16 passed** (8 existing schema/model compatibility and8 new persistence tests). They cover separate paths, repeated save/restart, exact retry/current-state separation, stale save/slot/load, strict schema/accessor/secret-field rejection without log changes, missing/torn/altered/incompatible store preservation, default stateless compatibility, invalid explicit path and live uncertain-write503 behavior. The underlying financial qualification/model suites were not rerun.

`node --test .../creation-assistance-study/model.test.mjs`: **9 passed**, preserving both-path immutable runtime compatibility and historical pattern-source pins.

`node .../creator-studio/draft-check.mjs`: **15 actual-browser groups passed**. Coverage includes keyboard save and named overwrite confirmation/cancellation; deliberate read-only load; separate paths/restart; unsaved-versus-saved status; held save/load/reset and final loaded-preview responses; stale other-client save/load; exact request recovery after lost acknowledgement while newer saved/local states exist; malformed/older/conflicting metadata; invalid load body; stateless default; desktop/390px appearance save/load and320px maximum-valid name confirmation. [Results/capture hashes](../../../../../../phase-a/launchpad/overnight/creator-studio/draft-evidence/BROWSER-RESULTS.json); [visually inspected new captures](../../../../../../phase-a/launchpad/overnight/creator-studio/draft-evidence/index.html). Disclosures remain5; green/external requests/runtime exceptions are absent. Only intended stale save/load409 network errors occurred. Test cleanup closes browser/profile, both harness modes and temporary appearance directory.

## Limits and next action

This is single-writer local prototype appearance persistence, inheriting the accepted journal's scope/limits. It is not a production database, backup/financial-recovery system, real user-record store or secret vault. Actual devices, locales, participant gates, production security and financial mechanism qualification remain unrun/unqualified. No provider/chain call, signing, hiring, spending, deployment, merge or public release occurred.

Next action is independent review of this frozen integration. Explicit storage is not enabled in caller launchers automatically, and no later import/implementation task follows from this report.
