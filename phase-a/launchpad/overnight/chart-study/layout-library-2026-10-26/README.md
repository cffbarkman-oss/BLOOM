# N39 — named local chart layouts

This adds an origin-local named snapshot library using the existing chart presentation validator. It does not add a cloud account, chart engine, financial state or library-file format. The original single-save key and existing per-layout export/import remain unchanged. Named entries never load automatically; the prior original-slot startup behavior is preserved.

Save new records a deep independent current presentation. Names are NFC-normalized and trimmed, 1–60 UTF-16 code units, with controls rejected; case-insensitive duplicate names reject and point to explicit replacement. Names are rendered as text. Select identifies the entry without loading it. Review load/replace/delete requires an explicit confirmation; load warns that current chart/editor changes will be replaced. Rename preserves its snapshot, and deletion does not clear the current chart or original slot.

Entries have stable IDs and monotonically advanced versions; library mutations check both the observed serialized library and full selected entry identity. Confirmation also checks current chart intent. A changed entry, newer local edit or earlier delayed import cannot silently win. Reads validate every entry. Invalid/unavailable storage is never reset automatically. Native localStorage writes are confirmed before a success message; quota failures leave existing bytes intact. This local prototype does not claim transactional coordination across simultaneous independent browser tabs.

The isolated key is `bark.local-chart.named-presentations.v1`. Local defensive limits are 12 entries, 60-character names and 1,000,000 UTF-8 serialized bytes, with the existing exact per-presentation limits retained. These are harness resource bounds, not customer entitlements. Twelve maximum-byte legacy test layouts fit the library envelope; actual browser quotas may still reject writes. There is no background autosave or automatic migration. A new server port is a new origin; use the existing single-layout export/import for portability.

## Validation

56 Node tests pass, including independent snapshot, strict schema/name/version/identity rejection, accessor safety, corruption/quota/stale storage and 12 maximum-size entries. Six actual Chromium groups verify two distinct layouts, explicit switches and cancel, literal names, rename/replace/delete focus, same-origin reload without named autoload, original-slot byte preservation, quota and blocked storage, tampered same-version identity, older file and newer edit races, 60-character name reflow at 320/390px and real maximum-size layout restoration. Three new captures are retained; existing drawing regressions are recorded separately.

```sh
node --test phase-a/launchpad/overnight/chart-study/*.test.mjs phase-a/launchpad/overnight/chart-study/{bands-macd,drawing-duplicate,drawing-lock,layout-library}-2026-10-26/*.test.mjs
node phase-a/launchpad/overnight/chart-study/layout-library-2026-10-26/browser-check.mjs /absolute/path/to/admitted/renderer.js
```

The source receipt fixes the original base. Historical source checks continue verifying their admitted bytes, while `INTEGRATION.json` verifies actual current files; no old hash was overwritten to imply unchanged runtime. Exact existing renderer/notice obligations remain. No new package/provider call, spending, production release or native-device acceptance occurred. Independent review is pending.
