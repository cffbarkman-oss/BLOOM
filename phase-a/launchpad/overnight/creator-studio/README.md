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
