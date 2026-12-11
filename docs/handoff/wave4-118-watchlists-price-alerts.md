# Wave 4 — 118: Private watchlists and observed market threshold alerts

Date: 2026-12-06 (Stockholm). Starting HEAD `3766d76` (S117), clean at
entry. Read the handoff, frontier and open-audit registers; S70, S74 and
S117 records; the owner vision's observed data/alert boundary. Runner
owns the single commit and push. No Git writes, apps, programs, frontier
implementation, protected region, on-chain calls, funds, keys, signing,
execution effects or new external runtime dependencies.

Disposition: pass-with-limitations — synthetic private CRUD, closed-observation rules, source adapters and opt-in notification/webhook composition implemented; actual source qualification, privacy/disclosure and durability remain open.

## Steps and failing-first evidence

| Step | Implementation and files | Evidence |
| --- | --- | --- |
| 1. Private watchlist CRUD and limits, privacy | `packages/alerts/src/market-alerts.ts`: owner-partitioned bounded memory, finite owner/list/asset/rule limits, closed input and immutable output, fresh rule IDs on replacement, removal and tombstone invalidate previous occurrences. Actual S74 adapter registered as separate `market-alert-watchlists` group; scope-limited scalar rows, explicit retention facts, tombstone before purge, replay fence. | `packages/alerts/test/market-alerts.synthetic.test.ts`: “private watchlist CRUD isolates owners, bounds lists, and invalidates rule incarnations”; “replacing rules or deleting private data revokes old firings and blocks historical replay”; “S74 jobs export and purge the actual watchlist store only after explicit retention facts”; “trusted creation clock fences unseen closes before the rule incarnation”. First focused compilation failed TS2307 importing the absent core module. |
| 2. Observed closed bucket evaluation | Core exact ratio comparison across adjacent known closes; directional percent change from contiguous known nonzero baseline; once-per-freshness-episode stale notice from monotonic tick and prior known reading. Separate canonical asset, metric, source, unit, interval and commitment bindings. `packages/market/src/{alert-observations,service,index}.ts`: prompt-70 exact candle ratios and raw base volume; captured source-backed holder count and descriptive liquidity reading only in original sample bucket, no zero fill or USD conversion. | Core tests: “closed observations cross only adjacent known values with exact ratios”; “gaps, unknown readings, and out-of-order candle replay cannot fire a below rule”; “percent change uses exact window endpoints with contiguous known readings”; “stale clock: one alert per known reading; unknown initial data ignored”; “all metrics track exact separate source, asset, denomination and commitment identities”; “a known zero baseline does not define a percentage; decrease requires matching exact magnitude”; “invalid thresholds, spoofed provenance, unresolved and nonclosed readings are refused”. `packages/market/test/alert-observations.synthetic.test.ts`: “alert observations use exact finalized candle ratios, raw volume and explicit gaps”; “captured holder/liquidity readings require provenance and original bucket time”; “actual closed candle adapter drives informational crossing and never a gap or correction”; “source adapter denies observations in an explicit non-test profile”. Market failing-first TS2305/TS2339 from missing adapter export/method. |
| 3. Dedupe, cooldown, quiet hours and channels | Core accepts each close once; old or corrected buckets cannot emit again; suppressed crossings are consumed, not deferred. `packages/notify/src/{engine,types}.ts`: current private rule occurrence, per-channel opt-ins, existing notification scheduling and dedupe, in-app visibility, disabled email/push intents. `packages/webhooks/src/{service,types}.ts`: explicitly admitted S117 occurrence, no disabled outbox dispatch; separate marked envelope with authenticated fixed copy and link; current rule/owner access, permission, opt-in and quiet window rechecked for attempts, suppress quiet/digest intake. | Core “cooldown consumes suppressed crossings without deferring them”; `packages/notify/test/market-alert.synthetic.test.ts`: “S118 market notification without bound observation source stays unavailable”; “S118 quiet hours delay local notices, permanently suppress quiet webhook intake, and dedupe replay”; “S118 privacy tombstone withdraws visible and deferred notices and webhook permission”; “S118 non-test profiles refuse new market intake and hide retained notices”. `packages/webhooks/test/market-alert.synthetic.test.ts`: “S118 market webhook signs canonical observed source copy and isolates owner, replay, and rule namespace”; “S118 webhook opt-out and quiet intake cannot be replayed into delivery”; “S118 webhook retry checks quiet hours, current watchlist, consent, and host access”; “S118 webhook service without the notification binding or outside the test profile cannot publish”. Failing-first notification compile TS2322 (missing market-alert category). |
| 4. Neutral observed copy and source | Fixed threshold/stale/percentage observation message with canonical internal candle range or project/holders source, not an order suggestion; no caller-provided URL or action. Notification and webhook use retained source/link; webhook keeps legacy events unchanged. | Notify “S118 actual firing uses only canonical owner, observed copy, and source link”; webhook signature and isolation test above; integration “market alert notice links its observed candle through actual inbox contract and disappears on source tombstone” in `packages/integration/test/openapi-contract.synthetic.test.ts`. Same failing-first category compile. |
| 5. API/routes/docs | Five synthetic private list/get/create/replace/delete routes in `packages/api/src/{routes,wire-watchlists,wire,index,limit-policy}.ts`, `packages/server/src/routes/watchlists/http.ts`, server wiring; exact read credential, current owner, separate write grant and post-body recheck, no-store/no-referrer; no observation or dispatch endpoint. Generated OpenAPI/read client, route/surface inventories. [Backend documentation](../watchlists-price-alerts.md), [alerts](../alerts.md), [notifications](../notifications.md), [webhooks](../webhooks.md). | `packages/api/test/watchlists-contract.synthetic.test.ts`: “watchlist management routes are read-scope authenticated and declare closed wire contracts” (failed first on absent route). `packages/api-client/test/watchlists.synthetic.test.ts`: “watchlist wire distinguishes exact thresholds, metric units and closed condition variants”. `packages/server/test/watchlists-http.synthetic.test.ts`: “watchlist HTTP management is default off and needs separate owner and write grants”; “watchlist HTTP CRUD isolates owners, preserves exact observed thresholds and bounds lists”; “watchlist HTTP rejects unclosed metadata, unsupported rules and imprecise numbers before mutation”; “watchlist HTTP rechecks the current host grant after reading a body”; “watchlist HTTP non-test profiles refuse an already configured backend”. Integration “watchlist contract: observed rule metadata; read client excludes mutations”; “every watchlist route requires read, current owner and a separate watchlist write grant” in `openapi-contract` and `scope-rate-contract` synthetic tests; existing exhaustive route/limit checks expanded. |

## Expectation and scope records

No tests removed, skipped or weakened. The existing API exact budget inventory
adds five rows (two GET 120/60 and three POST 20/60). System GET seed inventory
gains two cases; POST gating and all-route seeded schema/quota tests include the
configured synthetic watchlist host; exact scope classification adds only the
five new routes. All existing route checks retained. The notify preference
matrix previously treated wallet-activity as explicitly source-bound and
default off; now applies the same zero-notice/zero-intent assertions to
market-alert, with the original enabled-category and 18-outbox assertions
unchanged. The fixed-copy generic-event test previously expected all seven
rules; now expects all seven original rules and explicitly asserts the eighth,
market-alert, is absent when no actual firing is bound. Actual firing tests
exercise the added category. The wire response extends the closed inbox enum
and link pattern: [API changelog](../api-changelog.md) binds reviewed digest
pairs and client migration; other existing contracts unchanged. The generic client contract sample helper
now recognizes the extended inbox link pattern and still supplies a nonempty
legacy project-view example; its every-operation and named-GET assertions
are unchanged. No modified financial behavior or qualification assertion.

Internal workspace references updated in alerts, market, server, integration
and lockfile; no external runtime dependency. Registered new store group in
`packages/compliance/src/privacy-inventory.ts`, relevant reviewed storage
fingerprints in the privacy map, and an explicit Q05 decision-needed
retention-policy fixture row (null period), not a chosen retention period.
Generated package/count, licence, dependency, route/OpenAPI/client, review
surface, compliance-site, frontier TODO, audit and handoff registers refreshed.

## Limitations and open IDs

This is read-only observed data and private configuration in synthetic
process memory, not real data acquisition/qualification or production readiness.
The fixture store is not the legacy market project's private watchlist store;
no migration or account linkage is inferred. Synthetic records cannot count
as qualification evidence. External email/push intents remain disabled.

decision-needed: Q05 What approved data processing, retention, private export/deletion, copy, consent, source-view and destination disclosure scope applies? Removal requires owner/counsel-approved scope, independently reviewed G10 evidence, qualified all-instance privacy adapters and recipient/source authorization. Non-test entry points stay fail-closed. No real erasure or external receiver-copy deletion is asserted.

decision-needed: Q08 Which durable store, clock, idempotent CRUD/retry/replay and restore fencing policy is approved? Removal requires qualified persisted owner bindings, monotonic watermarks, rule/incarnation and occurrence state, atomic deletion/recovery, multi-process delivery claims and receiver dedupe. Bounded process memory and synthetic results do not establish durable exactly-once delivery.

decision-needed: Q09 Which observed market providers, denomination, source coverage, completeness, freshness and candle-close watermark/revision policy apply? Removal requires qualified source provenance and explicit complete/freshness contract, including actual holder-count and liquidity reading captures, source/destination access and late-data decisions. Missing/incomparable readings remain unknown, never zero. No real polling or backfilled fire is enabled.

blocked: Actual external email/push delivery is not available in the existing notification backend. Removal needs approved Q05/Q08 transport and consent/destination resolution, current access, delivery/retry and independent evidence. The S117 explicitly bound synthetic webhook path is separate and exercised; disabled outbox intents are never dispatched.

No audit or frontier ID assigned for closure. F14 remains open with a new
registered TODO test. Earlier audit findings, frontier gates, and owner
Q/N dispositions remain unchanged. Code written and tests passing are not
independent review or production-ready.

## Verification

Baseline from S117: 4,220 workspace registrations, 4,081 pass, 139 TODO,
0 fail; 82 system tests, 19 offline E2E steps, 73 aggregate gates.

Focused checks: API/client/server 7/7 pass, OpenAPI/scope integration 38/38
pass; all previously existing assertions retained as above. Alerts core
focused suite: 121 registered / 119 pass / 2 TODO / 0 fail. Final
market-adapter and exhaustive client sample slice: 9/9 passing. Notification
and webhook focused suites: 83 registered / 77 pass / 6 TODO / 0 fail;
new notification system inbox/client test 1/1. No opt-in command needed.
Prose and three added test titles were punctuated after the shape-only
secret scan flagged mnemonic-length ordinary text; no scanner or assertion
changed.

Exact runner command (fetch omitted per runner override):

```sh
npm ci && npm run build && npm run typecheck && npm test && npm run test:system && node scripts/e2e.mjs && npm run check
```

First full attempt: install/build/typecheck passed; runtime registered 4,257
tests (4,115 pass, 140 TODO, 2 fail). Both failures were in the existing
standalone client exhaustive example generator, which had no sample for
the new inbox URL pattern. Expanded the helper without changing its
nonempty sample or schema/forwarding assertions, then rebuilt and verified
the focused client and market test slice (9/9). Repeated the exact full
command.

| Suite | Before registered / pass / TODO / fail | After registered / pass / TODO / fail |
| --- | --- | --- |
| Workspace runtime | 4220 / 4081 / 139 / 0 | 4257 / 4117 / 140 / 0 |
| System (included in workspace) | 82 / 82 / 0 / 0 | 85 / 85 / 0 / 0 |
| Offline E2E | 19/19 | 19/19 |
| Aggregate gates | 73/73 | 73/73 |

**Final full verification: exit 0.** The second exact command passed locked
install, build, typecheck, all 4,257 runtime registrations (4,117 pass,
140 TODO, zero failures, skips or cancellations), 85 system tests,
19 offline E2E steps and all 73 aggregate gates. The net addition is
37 registrations: 36 passing tests and one F14 TODO. The aggregate gates
include independent reruns of workspace/system tests, commit-scope,
protected-region, secret-shape, privacy-inventory (42 store groups),
compliance-site, audit-regression, OpenAPI compatibility (180 routes) and
generated-register checks. No opt-in network or localnet run was needed.
Runner independently re-verifies and owns the single commit/push.
