# A19 · Release-one launchpad screens

Date: 2026-12-04

**Disposition: STOP at R1-04 devnet buy. The consent read model is frontier-pending and no qualified F3 implementation supplies immutable bound terms and atomic consent consumption.**

## Scope and evidence

On base 7068cff the launchpad consent handler denies the request with HTTP 501.
A03 stopped at the atomic store contract. A04 lacks authoritative successor
protection evidence. A14 lacks qualified segregated backing. Showing unknown
values lets the fixture journeys continue through review, activity and support.
Opening a screen grants no authority. The loopback server and public Q13 entry
retain the A18 gates. Q01 through Q17 are unanswered.

The fixture journeys cover discovery by project ID, Studio preview, curve
intent, correction, receipt inspection, lifecycle, claims, account recovery
information, community and the support case trail. Navigation uses screen names
only. A refresh loses the project selection. Draft and intent quantities remain
base-unit strings. The review displays each waterfall category and missing
aggregate and per-leg terms. Browser users cannot sign, submit, retry, pay,
connect a wallet or enter recovery credentials.

- `apps/web/src/data.ts` supplies synthetic discovery rows for observed projection and attachment filters. A missing finalized snapshot remains unknown.
- `apps/web/src/app.tsx` and `screens.tsx` render the screens and retain the editor through correction.
- `apps/web/src/lifecycle.tsx` validates project-scoped synthetic history with the generated client. Stored actual stage, confirmation and finality remain separate.
- `apps/web/src/case-trail.tsx` provides receipt inquiry inspection and a transient case editor with fixed nonsecret summaries.
- `apps/web/src/read-status.tsx` supplies read-fault scenarios through the Preview details dialog. Scope denial clears the selection and editor.
- `apps/web/style.css` provides the narrow layout for forms and disclosure lists.
- `apps/web/test/screens.test.ts` asserts scoped denial, all nine mandatory fee rows and read-fault announcements.
- `apps/web/test/release.mjs` walks all ten screens in Chromium, checking access, disclosure, reflow, review correction and local-only reads.
- `apps/web/test/browser.mjs` verifies the A18 shell. Discovery screenshot digests reflect the new navigation and selectable identities.
- `scripts/frontier/r1-devnet-smoke.mjs` runs only under the devnet F12 flag. It validates the genesis hash and checks the actual client’s consent refusal with a transport that rejects dispatch. The runner reports zero devnet SOL. No wallet access, transaction signatures or explorer links.

## Verification

| Suite | Before registered / pass / TODO / fail | After registered / pass / TODO / fail |
| --- | --- | --- |
| Workspace runtime | 2,674 / 2,588 / 86 / 0 | 2,677 / 2,591 / 86 / 0 |
| System | 44 / 44 / 0 / 0 | 44 / 44 / 0 / 0 |

Focused commands are `npm run test:browser -w @bark/web` and
`BARK_FRONTIER_PROFILE=devnet BARK_FRONTIER_F12=devnet node scripts/frontier/r1-devnet-smoke.mjs`.
The A18 exact-display property uses seeds 20261203, 42 and 314159, 1,000
runs each. The ten compiled web tests and three separate Chromium tests passed.
A supplemental Chromium check asserted horizontal reflow and disclosure visibility
for all ten routes at all three densities and widths 320, 390, 768, 1024 and 1440
CSS pixels (150 combinations). Browser journeys are deterministic.

The full runner verification exited 0, including 19 end-to-end steps and all
46 repository checks. The flagged devnet smoke exited 0. Running the same
smoke without flags refused before RPC access.

## Threat model and review

Forged client intent, incomplete fee disclosures, a stale scope, or a displayed receipt
could be mistaken for spending authority. Inspect the correction path, source and
amount labels, both aggregate retry bounds, absence of an authorization path,
unknown payout rights, separate finality and reconciliation and visibility at
320 CSS pixels. The fixture CSP and absence of a signing or mutation adapter
confine this build. Actual authenticated scopes, policy decisions, observable
settlement, real review parity and ambiguous-effect recovery remain unqualified.

ASSUME-Q13-NIGHT-ORCHARD-DARK governs fixture presentation.
ASSUME-Q05-DENY-EFFECTFUL governs the flagged smoke. No A02–A14 effectful
flow was entered. G9 + G10 require independent disclosure/accessibility review,
counsel and Charlie. Manual AT, all-width and localization review, actual art
acceptance, and the full UI-SPEC state and fault matrix remain open. See
S01–S19 and UI-01–UI-32 for the full registers. Q08 scoped read models,
Q03 fee policy, Q02 signer and recovery, Q05 eligibility and privacy, Q06
support roles and Q13 device acceptance block production. F13 and G11 remain open.

The implemented fixtures cover local draft and case preparation, a reduced
read-only review, and historical receipt and lifecycle inspection. Persistent
draft saving, authenticated case creation, moderation and appeal decisions,
review-ready quotes, wallet recovery transitions, spendability and payout
states still require qualified adapters. The full acceptance matrix has not
passed. Synthetic examples are confined to the disconnected preview.

## STOP notes

Resume devnet buy only with a reviewed quote, scope and consent port, atomic
consumption, qualified signer and reconciliation evidence. Until then R1-04
renders the frontier-pending state and allows correction or receipt inspection.
