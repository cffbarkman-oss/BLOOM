# N02 — durable mock creator and trader workspace

26 October 2026. Implemented only in `phase-a/launchpad/overnight/interface/`; previous accepted UI/core and screenshots remain unchanged. New bounded overnight authority, no Q1–Q6 or live financial integration.

The workspace reuses accepted creator session/fee code, approved Obsidian & Champagne styling, orchard asset and native CDP test harness. It integrates the journal candidate `0e96cc218e9146303cf21aa1f19f845c7a30bb0e` through its generic versioned reducer API. No new packages or services were installed. Protocol/source investigations were not repeated.

Implemented: editable curve/direct creator draft and review, explicit consent and scripted lifecycle with unknown reconciliation; local persistent state across page reload and server restart; a two-project synthetic discovery/buy/sell lane with exact integer balances, provisional fee previews and reserved pending amounts; expiry and changed-form confirmation guards; activity/receipt/export; explicit archive only after all pending outcomes are resolved. Original state is not silently overwritten on a corrupt journal or unavailable harness.

Verification performed:

- `node --test phase-a/launchpad/overnight/interface/*.test.mjs`: 11 tests passed. Covers deterministic buy/sell accounting, stale/expired/tampered requests, reservation/reconciliation, origin/token/body bounds, concurrent HTTP requests, restart, duplicate request replay, archive and corrupt-log refusal.
- `node phase-a/launchpad/overnight/interface/check.mjs --capture`: 10 actual Chromium groups passed at 1440×1000 and 390×844. Forms/consent/edit invalidation, real reload, unknown-state blocking, mobile reconciliation, Escape cancellation, archive gating, keyboard focus, server restart, no horizontal overflow and literal-loopback network boundary were exercised. Seven new screenshots are stored under `interface/previews/`; no accepted historical artifact was updated.
- Desktop creator draft/direct review and mobile pending/receipt captures were visually inspected for readable disclosures, visible status/actions and preserved identity. Source CSS's old mobile fixed-header padding was explicitly overridden for the new shell.

Root source review identified that an archive-only pending snapshot would be inaccessible to reconciliation; archive is now blocked until both creator and trader pending outcomes are resolved. Static-file startup failures close the journal and clean only temporary storage owned by the harness. A form-edit check invalidates old review consent rather than leaving an outdated confirmation active.

Limitations: fixed synthetic prices and balances, no partial fills/conditioned orders/chart engine, no live discovery, wallet/AI/distribution adapter or actual payment. The historical creator fixture's zero migration deduction and 10% test cashback are disclosed; the new trader illustration uses Rookie 5% service-fee cashback. Neither is a production price or qualified economic configuration. Journal hashes are integrity checks, not protection against a malicious filesystem owner. Current schema/defaults are pinned by journal initial-state integrity; future schema changes need an explicit compatible migration or distinct study version, never an automatic reset.

Independent acceptance is pending. Commands above establish implementer evidence only; they do not certify complete first-release coverage, security, accessibility or production performance.

## Delayed-response correction before acceptance

Root reproduced a real browser race in the initial candidate: a second quote review rebuilt an enabled consent while its HTTP response was pending. The browser runner could consume it before the latest render, then lose the confirmation. The candidate is not accepted on those initial passing sessions.

The correction disables transient consent and trade-form controls while saving, adds an explicit `whenSettled` contract with an outer interaction counter for creator save→validate, and keeps error completion/focus deterministic. New browser cases deliberately hold the validation and quote-review responses; they prove no premature settlement or enabled stale consent. Error handling is also checked.

After the correction, 11 Node tests and 13 browser groups pass. The browser groups passed in three fresh sessions (one recaptured, two read-only repeats); no sleep is used as a correctness condition. Seven captures and their hashes are refreshed only in the new overnight namespace. Independent review remains pending.

## Archive dialog accessibility correction

Independent review found the native dialog had no accessible name. The archive dialog now binds its visible title and explanation through aria-labelledby/aria-describedby. A real Chromium accessibility-tree assertion checks role dialog / name Archive this study? while open, alongside existing focus/Escape/confirm checks. 11 Node and 14 browser groups pass after this correction, including a fresh repeat. This is a targeted accessibility fix, not WCAG or whole-product certification.
