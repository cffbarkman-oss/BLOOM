# Wave 4 — 123: Server internationalisation (English and Swedish)

Date: 2026-12-07 (Stockholm). Starting HEAD `4aea512` (S122); clean at
entry. Read the handoff, frontier and audit registers, and the S116, S118
and S122 handoffs. The runner owns the commit and push.

Disposition: pass-with-limitations — catalogue-backed public HTTP errors, local notification/email intent copy and alert renderers are tested; protected Telegram execution replies remain unchanged.

## Steps and regression evidence

| Step | Implementation and tests |
| --- | --- |
| 1. Message IDs, ICU-lite, Intl and bigint display | New zero-dependency `packages/i18n/src/{catalogues,locale,message,format,index}.ts`. New `packages/i18n/test/i18n.test.ts`: “ICU-lite interpolation does not interpret inserted values as templates”; “ICU-lite exact and cardinal plural cases support bigint and localized number signs”; “ICU-lite rejects malformed syntax and missing or unexpected parameters”; “amount rendering preserves bigint base units and explicit denomination”. The test project initially failed to compile (missing module); all four pass against the new implementation. Fixed-scale display never converts the amount to a floating point number, infers precision, rounds or values assets. |
| 2. Catalogues and gate | `packages/i18n/locales/{en,sv}.json`: 199 matched IDs (149 HTTP/API, 34 alerts, 16 notification). `scripts/i18n-check.mjs --check` inventories literal runtime calls using the TypeScript AST, excluding tests/comments; validates both locales' IDs, draft status, syntax, formatter and plural-branch placeholder contracts. New “catalogue gate refuses missing, unused and inconsistent placeholders” test and `scripts/i18n-check.synthetic.test.mjs`: “i18n scan: runtime literals count; comments and unrelated calls do not”, “i18n scan: dynamic IDs and aliases through values fail closed”, “i18n inventory: the actual source and both catalogues agree”. The gate selftest initially failed (module absent). Gate and selftests wired into `npm run check`; entirely offline. |
| 3. Negotiation | `locale.ts`: stored supported preference, weighted regional Accept-Language ranges, then English; malformed/unsupported ranges and q=0 handled explicitly. “locale negotiation: preference, weighted regional header, then English”; “locale context remains isolated across asynchronous work” (initial compile failure, now pass). `packages/server/src/server.ts` optionally accepts a trusted host preference resolver; request-scoped async context isolates HTTP errors. `packages/server/test/i18n-http.synthetic.test.ts`: “trusted host preference first; unavailable preference falls back to the header”; “interleaved awaited adapter failures are localized and redact private diagnostics”. New HTTP regression initially returned only English and lacked Content-Language. No new identity, preference store or grant. |
| 4a. HTTP/API errors | `packages/api/src/http.ts` and `packages/server/src/server.ts`, `routes/*/http.ts`, `routes/intel/read.ts`, `routes/launchpad/frontier.ts`, new `localized-error.ts`: fixed display text uses IDs. Existing code/status/request-id contracts, auth, body limits and fail-closed denials unchanged. Error responses append Accept-Language to Vary, carry Content-Language and remain no-store. Parser-level errors without a trusted request use English. Idempotency entries retain the canonical English response; only exact known public denial text is rendered on replay, without another effect. Listing replay retains its existing fresh correlation ID contract. Tests in `i18n-http.synthetic.test.ts`: “localized HTTP errors keep code, status, request id, default English and cache isolation”; “specialized HTTP request failures honor per-request locale” (both failed against the baseline); “localized frontier denial replays the canonical English record without changing status, id or effects”; “market idempotent missing record replays locale independently and never repeats review”. Existing launchpad and market synthetic request helpers accept an optional header for these regressions. |
| 4b. Notifications and email intents | `packages/notify/src/engine.ts` renders the closed title/body rule table for each admitted recipient via an optional trusted host preference resolver. Existing public English rule table, wire shape, privacy checks, dedupe and disabled external intents remain intact. `packages/notify/test/i18n.synthetic.test.ts`: “English notification catalogue preserves all existing status copy exactly”; “recipient locale: isolated notification fanout, disabled email, no ambient locale”; “a recipient's changed locale applies to new notices only”. `market-alert.synthetic.test.ts`: “market notification uses recipient-local copy of only the current qualified firing”. Old compiled code failed support and market Swedish expectations; new tests pass. The support template-ID intent carries no rendered email copy; authored messaging text is not a translation template. |
| 4c. Alert messages | `packages/alerts/src/{delivery,engine,graduation-delivery,spread-delivery,liquidity-drop,sentiment-alert,market-alerts,telegram-commands}.ts` and `packages/venues/src/{launch-graduation,spread-alert}.ts`: explicit locale at the render boundary; no decision, amount-comparison, occurrence-identity or effect change. Tests added in the corresponding alert/venue suites: “delivery locale preserves exact base units and the existing English message”; “graduation delivery translates the wrapper but interpolates caller text opaquely”; “liquidity alert localizes the observed text only”; “market fire localization requires the same current occurrence and preserves its English identity”; “sentiment alert translation preserves observations and English plural wording”; “spread delivery can render Swedish without changing the signal”; “Telegram validation localizes errors without changing recognition or accepting malformed arguments”; “graduation observation text localizes exact raw lamports and distinguishes eligibility”; “spread observation text is localized without altering threshold crossing”. All nine failed against baseline compiled code and pass now. Protected Telegram flow integration is a registered F16 TODO below. |
| 5. Swedish draft | Every Swedish string inherits the catalogue's explicit `"machine-draft": true` marker. Gate rejects a missing/false marker or placeholder drift. Core tests and all localized HTTP, notification and alert regressions exercise both locales. The marker check is new; it could not have passed before Swedish catalogue support existed. Swedish is not human-reviewed or production-qualified. |

English wording is retained for the migrated copy. Internal operator
diagnostics, machine codes/enums, risk and reason classifiers used as
control data, authored text, and untrusted provider messages are not
translated. Locale parameters are not authorization inputs. An unknown
locale or unavailable preference falls back to English; recipient delivery
never inherits another request's locale. Existing per-recipient localized
notices are immutable; a preference change affects new notices only.

## Limitations and open IDs

blocked: F16 — protected Telegram execution-flow replies/host binding cannot be migrated here. Removal requires explicit protected-surface authorization, a trusted locale-to-recipient binding, review of the exact confirmation/refusal text, and tests proving unchanged command decisions and fail-closed behavior. Parser source marker and `packages/alerts/test/telegram-commands.test.ts` F16 TODO registered; protected caller still defaults to English.

Email and push transport remain disabled: localized disabled intents are
not delivery evidence. No email identity, destination, provider or sender
is configured. Existing F14/Q05/Q08 requirements for actual delivery,
copy/audience approval, retention and revocation remain open; this prompt
does not enable or qualify them. Swedish draft copy requires a human
editorial review before production use. No owner question answered or
audit/frontier ID closed; all earlier gates remain unchanged.
No devnet transaction evidence is needed.

## Files and registers

New i18n workspace: manifest, tsconfig, README, source, two catalogues,
test; internal dependency edges in api, server, notify, alerts and venues
manifests and tsconfig references. No external runtime dependencies.
Root build/clean/test and project references, refreshed npm lockfile,
offline catalogue gate and its selftests. Updated usage docs in
`docs/http-hardening.md`, `docs/notifications.md` and
`docs/alerts-delivery.md`. Reviewed privacy-map fingerprints: static
catalogue/interpolation/negotiation helpers and read-only gate are nonstores,
notification locale resolver adds no durable state.
Regenerated package/index/count, architecture, verification, review-surface,
frontier and compliance registers. No apps, frontier implementation,
program or protected region changed. No previous test assertion removed,
skipped or weakened; all changes are additions or compatible fixture
parameters. No networked or slow opt-in command applies.

## Verification

Baseline from S122. Exact runner command (read-only Git override omits fetch):

```sh
npm ci && npm run build && npm run typecheck && npm test && npm run test:system && node scripts/e2e.mjs && npm run check
```

| Suite | Before registered / pass / TODO / fail | After registered / pass / TODO / fail |
| --- | --- | --- |
| Workspace runtime | 4360 / 4214 / 146 / 0 | 4387 / 4240 / 147 / 0 |
| System (included in workspace) | 90 / 90 / 0 / 0 | 90 / 90 / 0 / 0 |
| Offline E2E | 19/19 | 19/19 |
| Aggregate gates | 73/73 | 75/75 |

Focused: i18n 7/7 passing; alert+venue 321 registered, 317 pass, 4 TODO;
notify 55 registered, 50 pass, 5 TODO; server/API 514 registered,
482 pass, 32 TODO with the first five HTTP tests, then all six HTTP
regressions passed. Catalogue gate and three gate selftests green.
Protected-region and commit-scope preflight passed. Full command
verification is recorded below.

First full command: install, build, typecheck, workspace/system tests and
19 E2E steps passed. The aggregate stopped on the licence inventory.
Regenerated `docs/licences.md` using `node scripts/licence-check.mjs`;
the licence, lockfile and SBOM checks pass. Two new test titles were
punctuated to avoid prose-only seed-shape false positives in a preflight
scan. No assertions, scan policy or allowlists changed.

**Final full verification: exit 0.** Node v22.23.5. The second exact
command completed the locked install, build, typecheck, workspace suite
(4,387 registrations; 4,240 pass; 147 TODO; 0 fail, skip or cancellation),
90/90 system tests, 19/19 offline E2E steps and 75/75 aggregate gates.
The 199-message gate, secret scan, protected-region and commit-scope
checks passed. No independent review or deployment approval is implied.
Post-commit verification belongs to the runner.
