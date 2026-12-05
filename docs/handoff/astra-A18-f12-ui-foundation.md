# A18 · Night Orchard web foundation

Date: 2026-12-04

Disposition: pass — Build the UI foundation in apps/web: Night Orchard design tokens, accessible com

Private fixture preview on runner base c639c14. Start with `npm run build` and
`npm run preview -w @bark/web`, then open the printed loopback address.

## Scope and dependencies

The owner vision §10 selects Obsidian & Champagne, dark surfaces and Balanced
first-use density. The exact CSS swatches, local system typography, breakpoints
and the React build are prototype choices under ASSUME-Q13-NIGHT-ORCHARD-DARK.
Q08 leaves production stack and hosting open. The React build uses esbuild-wasm. The public entry requires the Q13 decision.

- `apps/web/style.css` owns the color, spacing, typography, focus, density and motion tokens.
- `src/components.tsx` contains named controls, read states and the panel error boundary.
- `src/app.tsx` keeps access, warnings and fee disclosures above optional content, renders project identity and provenance, and stores only the density override.
- `src/data.ts` exercises the existing OpenAPI-generated request and response validators for discovery using a private GET-only in-memory fixture transport. The runner tree lacks both Sol 61/62 screen DTOs and their versioned routes. Actual R1/R2 API integration awaits those contracts. The fixture preview has no external data connection.
- `src/index.ts` and `src/preview.ts` separate the decision-gated public entry from the assumption-gated loopback preview. The preview serves three named assets and sets a restrictive content security policy.
- Root manifests, project references, package indexes, count documents, dependency and licence inventory, protected-change and handoff registers include the new workspace.

## Threat model and invariants

A mismatched mode, missing synthetic label, malformed read, hidden warning or
rounded display could misrepresent authority or value. Browser profile or density
changes must preserve disclosures. The shell has no wallet, mutation transport,
financial calculator, retry worker or external assets. Confirmed observations keep
their stated commitment. Missing freshness and coverage remain visible.
The amount component prints supplied decimal text with asset identity. A pending
F3 field renders its dependency and has no numeric fallback.

`apps/web/test/foundation.test.ts` exercises the closed entry and preview gate,
OpenAPI errors and binding, named states, semantic color pairs and exact display.
The display property uses seeds 20261203, 42 and 314159 with 1,000 cases each.
`apps/web/test/browser.mjs` uses Chromium's accessibility tree, control names and
target measurements, keyboard traversal, native modal dismissal and focus return,
tab selection, empty search and persisted density. It checks reflow at 320, 390
and 1440 CSS pixels and compares full-page screenshots at 390 and 1440.
The browser test writes PNGs to `apps/web/dist` and compares their SHA-256 digests
with the checked-in rendering manifest in `apps/web/fixtures`.

## Verification

| Suite | Before registered / pass / TODO / fail | After registered / pass / TODO / fail |
| --- | --- | --- |
| Workspace runtime | 2,667 / 2,581 / 86 / 0 | 2,674 / 2,588 / 86 / 0 |
| System | 44 / 44 / 0 / 0 | 44 / 44 / 0 / 0 |

Focused commands are `node --test apps/web/dist/test/*.test.js` and
`npm run test:browser -w @bark/web`. Provision the pinned Chromium headless
shell with `npx playwright-core install chromium --only-shell` before the
offline browser suite. Pixel comparisons use Linux Chromium 141.0.7390.37 and
DejaVu fonts as recorded in the snapshot manifest. On the minimal runner,
Debian browser libraries and DejaVu fonts were extracted outside the repository
and selected with LD_LIBRARY_PATH and FONTCONFIG_FILE.

The full runner verification exited 0, including 19 offline end-to-end steps and
all 46 repository checks. All seven foundation tests and the separate Chromium
fixture suite passed. No independent review has been performed.

## Gate and open items

G9 is pending a different reviewer. Review WCAG 2.2 AA contrast (1.4.3/1.4.11),
reflow (1.4.10), keyboard and focus (2.1.1/2.1.2/2.4.3/2.4.7/2.4.11), target size
(2.5.8), semantics and announcements (4.1.2/4.1.3). Inspect the named dialogs,
tab states and all disclosures at each density. Human screen-reader, zoom,
forced-colors, translation, device and broader design-matrix qualification remain
open. These fixture tests cover foundation components only.

UI-01 through UI-32 remain open within their feature scopes in the [F12 register](../frontier/ui.md).
Q13 art, typography and device acceptance, Q08 integration, the missing screen
contracts, F3 disclosure qualification, F14 scoped approval, G9 and the release
reviews block production. Devnet transaction evidence is unavailable. The runner
reported zero devnet SOL and the fixture preview issued no transaction, so there
are no signatures or explorer links. No amount required client-side calculation.

## STOP notes

None. The synthetic read path consumes supplied values only.

The recon solution inventory test enumerates `packages/*`. The root typecheck
therefore builds both that solution and the independent app project explicitly.
The documentation inventory regression test now verifies every package and app.
