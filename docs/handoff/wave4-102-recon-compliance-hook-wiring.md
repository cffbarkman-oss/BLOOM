# Wave 4 — 102: Direct recon compliance hook wiring

Date: 2026-12-06 (Stockholm). Starting HEAD `7b1bfbd`, clean at entry.
Runner owns the single commit and push; no Git writes were made.

Disposition: pass-with-limitations — The direct recon publication and privacy wiring is implemented and synthetic regressions pass; Q05 rules and independent G10 approval remain outstanding.

## Steps and evidence

1. **Inventory.** [Generated compliance hook sites](../compliance-hook-sites.md)
   records 121 runtime calls and maps all 40 effect/publication-tagged
   OpenAPI operation to its concrete handler or delegated hook. The
   original OpenAPI document failed the coverage check (missing tag).
   `scripts/compliance-sites.mjs --check` verifies the inventory without
   executing the reviewed source; its selftests reject stale renders,
   missing or unmapped routes, incorrect categories and unrelated or
   shadowed hook names. Source, test and gate mapping below.
2. **Hook wiring.** The Sol 60 evaluator is called with absent policy
   authority; no legal matrix is compiled or injected. The new
   `reconCompliance` result and `CompliancePendingError` (shared
   `FrontierPendingError` subtype, Q05) distinguish a restricted operation
   from an unrestricted read. In non-test profiles, the typed denial
   precedes listing transitions, publication and replay, promotional
   redisclosure, restricted indexing, privacy jobs and bundle access.
   HTTP uses the redacted `compliance-pending` error, status 501. A
   synthetic test profile preserves existing offline test mechanics only.
   Mixed search checks visibility before scores, totals, suggestions and
   paging; unclassified audience-facing content and unknown origin are
   withheld. Private owner records, already-recorded status/history,
   withdrawals and factual research reads preserve their existing grants.
   Launch/social notification source and engine intake, replay, stale inbox
   and disabled outbox reads now check the category; private neutral status
   notifications are retained and their ordinary acknowledgements unaffected.
   An absent actual partner framing host is not a publication capability;
   the conditional R2 embed preview denies outside test even with a
   synthetic host grant, while factual legacy charts are left unchanged.
   Holder- and tier-gated room publication and reads also check the hook,
   including the current room at HTTP replay. No caller-supplied
   classification or consent is treated as legal approval.
3. **Regression coverage.** All new runtime fixtures are synthetic,
   offline and non-qualifying. Tests cover `localnet`, `devnet`,
   unknown and production profiles (no network), the synthetic test
   path, retained rows, replay, and unaffected reads. A spawn probe
   verifies an ordinary unprofiled process denies. An explicitly
   non-test profile overrides the Node test-worker context.
4. **Gate.** `compliance-sites` and its selftests are in
   `scripts/check-all.mjs`, described in the verification manifest.
   The generated OpenAPI and client contract carry the tag and error
   vocabulary; the schema-change digest is recorded in
   [API changelog](../api-changelog.md). The gate is a static tripwire,
   not proof of runtime control flow, approval or policy completeness.
5. **No rule invented.** Q05 remains unanswered. No transaction,
   wallet, protected region, financial calculation, UI or frontier
   implementation is changed. The [counsel packet](../frontier/F14-COUNSEL-PACKET.md)
   records the addressed direct recon limitation; native delivery and
   independent G10 review remain outside this work. The absence of invented
   legal rules is a scope constraint, not an executable failing-first
   assertion; the Q05 guard and unconfigured-process tests cover the
   observable deny-by-default behavior.

## Tests and files

| Boundary / source | Regression test (file and name or focus) |
| --- | --- |
| `packages/compliance/src/recon.ts`, `privacy.ts` — shared predicate, worker create/run/replay/bundle and per-adapter rechecks | `packages/compliance/test/recon.synthetic.test.ts`: Q05 restricted categories in non-test profiles; unconfigured ordinary process; explicit F14 TODO. `recon-privacy.synthetic.test.ts`: direct worker refuses create, completed replay, run and bundle outside test; worker rechecks before purge after tombstone callback. Initial direct worker test failed on missing refusal. |
| `packages/market/src/listing-workflow.ts`, `listing.ts`, `service.ts`, `search.ts` — submission, admission, removal and appeal transitions, public notices, cache/index/read fencing | `packages/market/test/listing-workflow.synthetic.test.ts`: non-test listing workflow effects refuse Q05 without mutating retained synthetic history. `listing-visibility.synthetic.test.ts`: non-test legacy listing effects and stale market publication refuse Q05, not factual project reads. Both failed first. |
| `packages/community/src/posting.ts`, `queries.ts`, `social.ts`, `social-consent.ts`, `announcement-scheduler.ts` — posting and chat, replay, feeds, profiles/wallet display, promotional reuse, scheduler | `packages/community/test/compliance-hooks.synthetic.test.ts`: Q05 community post, chat, historical feed, social publication/edit/read, public profile/wallet association, journal callback and promotion denial; `announcement-scheduler.synthetic.test.ts`: Q05 scheduled publication. All nine new registrations demonstrated failing-first behavior. |
| `packages/search/src/search.ts`, `sources.ts` — classification of current indexed document, index write/refresh/read filter, stale audience, direct search privacy adapter | `packages/search/test/core.synthetic.test.ts`: non-test search blocks promotional and eligibility-restricted indexing and stale ranking/count/suggestions. `sources.synthetic.test.ts`: non-test source refresh and stale audience reads suppress Bark and unknown promotion, retain explicit external facts. `privacy-replay.synthetic.test.ts`: non-test direct search privacy adapter effects refuse before reading or mutating store state. All failed first. |
| `packages/messaging/src/gates.ts`, `service.ts` — holder/tier content and eligibility, active membership; withdrawal unaffected | `packages/messaging/test/domain.synthetic.test.ts`: gated room compliance denies synthetic holder or tier permission outside test without blocking withdrawal or groups; fails first, with callback recheck also covered. |
| `packages/notify/src/{engine,sources,index}.ts` — launch/social category intake, stale inbox/outbox and acknowledgement, neutral status preservation | `packages/notify/test/core.synthetic.test.ts`: non-test launch and social notification publication refuses new events and replays, hides retained rows before reads; `sources.synthetic.test.ts`: non-test notification source adapters refuse launch/social publication without denying neutral status observations. Both failed first. |
| `packages/server/src/routes/{listing,market,creator,privacy,social,search,r1,r2,notify}` — actual route composition and receipt replay, injected view sources, current search audience | Server synthetic tests: `listing-http` (listing HTTP compliance refuses submit, transitions, replay and public notice outside test profiles); `market-policy` (legacy market HTTP compliance refuses listing and replay before reservation or read ports); `creator-content-http` (scheduled publication HTTP compliance refuses both new publish and replay outside test profiles); `privacy-http` (privacy HTTP compliance refuses create, worker invocation, replay and export bundle outside test profiles); `social-http` (social HTTP compliance refuses publication, edit and receipt replay outside test profiles); `messaging-http` (gated room HTTP compliance refuses eligibility publication and receipt replays, not group reads or withdrawal); `r1-peripheral` (R1 community compliance refuses an injected publication read before querying); `r2-social` (R2 community compliance refuses publication and foreign profile reads, not owner reads); `r2-market` (R2 marketplace compliance refuses unapproved promotional catalogue without changing factual project reads); `search-http` (search HTTP compliance filters stale promotional candidates before counts, rankings and suggestions). Additional `r2-market` (R2 embed compliance refuses approved fixture framing preview before project access outside test) and `notify-http` (notification HTTP compliance withholds stale launch and social items before paging and acknowledgement). All twelve new HTTP regressions failed first. |
| `packages/api/src/{http,routes,wire}.ts`, `scripts/openapi.mjs`, generated client and OpenAPI, `scripts/compliance-sites.mjs` | `scripts/compliance-sites.synthetic.test.mjs`: actual import identity and alias, wrong/missing/shadowed/misplaced call, stale generated inventory and missing/new unmapped tag; old route contract failed coverage. Existing standalone client and system contract tests retained. |

Additional files: `package.json`/TS references for pinned `@bark/compliance`.
The npm lockfile and package, architecture, count, verification, privacy
review and handoff inventories are refreshed.
Privacy inventory updates:
- `recon.ts`, `compliance-sites.mjs`: nonstore.
- `service.ts` (market): existing market-data group.
- `notify/http.ts`: existing notifications group.
- External recon runtime dependencies: none added.

No previous test was skipped, deleted or weakened. Existing test-profile
behavior and financial fail-closed defaults are unchanged. The old
unenforced paths were characterized by failing-first missing-exception,
unexpected success, leaked stale rank/count, invoked injected source or
incorrect HTTP error assertions. The new shared hook vocabulary is new
API surface; a failing-first compile test for that new symbol would only
measure missing exports, so the direct worker and path regressions test
observable prechange behavior instead.

## Remaining evidence

decision-needed: Q05 Which approved scoped matrix, eligibility evidence, publication copy/audience, retention/hold and revocation rules will counsel and Charlie authorize? Signed versioned counsel/owner scope, trusted evidence/clock/generation fencing and release review are needed before any non-test permit.

blocked: Independent G10 review and production qualification. An independent reviewer must verify the concrete call sites, current authority and negative traces; qualified actual scope/identity/retention and operational restore/processor evidence are unavailable. Synthetic permits do not qualify any customer, territory, market, or public message.

A16b direct recon wiring limitation addressed at code-written/tests-passing
level. F14 remains open; no original AUD finding or independent gate is
closed or downgraded, no Q05 approval selected, and native F10 delivery
remains outside S102. No devnet transaction evidence was sought.

## Verification

Baseline from A14c (`7b1bfbd`). All item commands use the built offline
compiled tests and pinned TAP reporter. Workspace totals include system
tests; gate selftests are separately counted.

| Suite | Before registered / pass / TODO / fail | After registered / pass / TODO / fail |
| --- | --- | --- |
| Workspace runtime | 3983 / 3849 / 134 / 0 | 4017 / 3882 / 135 / 0 |
| Compliance | 40 / 37 / 3 / 0 | 45 / 41 / 4 / 0 |
| Community | 154 / 147 / 7 / 0 | 163 / 156 / 7 / 0 |
| Market + search | 166 / 160 / 6 / 0 | 171 / 165 / 6 / 0 |
| Server | 317 / 303 / 14 / 0 | 329 / 315 / 14 / 0 |
| Messaging | 46 / 45 / 1 / 0 | 47 / 46 / 1 / 0 |
| Notifications | 43 / 38 / 5 / 0 | 45 / 40 / 5 / 0 |
| System | 76 / 76 / 0 / 0 | 76 / 76 / 0 / 0 |
| Compliance-sites gate selftests | 0 / 0 / 0 / 0 | 3 / 3 / 0 / 0 |

Exact runner command (fetch omitted per runner override):
```sh
npm ci && npm run build && npm run typecheck && npm test && npm run test:system && node scripts/e2e.mjs && npm run check
```

The preliminary full build, typecheck, 4,013 runtime registrations, 76
system tests and 19 E2E steps passed. Its gate run caught the then-new
notification workspace dependency before lockfile regeneration. The
next aggregate run passed 4,017 registrations and the system/E2E suites,
then found a standalone CLI-fixture process without a test profile. `scripts/cli-check.mjs` now
sets `BARK_FRONTIER_PROFILE=test` only for its fixture child processes
(old: inherited environment; new: explicit test profile). No assertion,
expected response, or production default changes. The manual synthetic
seed/harness documentation now names that test profile as well.


**Final full verification: exit 0.** Node 22.23.5. Clean install, build and
typecheck passed. Workspace: 4,017 registered, 3,882 passed, 135 TODO,
zero failed, skipped or cancelled. System: 76/76. Offline E2E: 19/19.
All 67 aggregate gates passed, including compliance-sites (40 tagged
operations, 121 runtime calls), protected regions, secret scan, lockfile,
privacy inventory, 108-mutation selftest, 83-case CLI harness, and OpenAPI
compatibility (169 routes). Focused compliance: 45 registered, 41 passed,
4 TODO, zero failed. `git diff --check` passed. The runner independently
re-verifies and commits the worktree.
