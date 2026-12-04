# Wave 3 — 55: registered HTTP route and client contract

Date: 2026-12-04

- Starting commit: `46581cb`, `build/wave3-2026-12`.
- Commit identity: `Prompt: wave3-55` (the runner owns the commit and push).
- Read the handoff index, wave2-18 and wave2-34, the route registry, HTTP
  dispatch/adapters, generated OpenAPI, compatibility gate and client.
  All new request fixtures are local synthetic data. No live listener,
  external provider, wallet/signing, financial implementation or new
  runtime dependency was added.

## Steps completed

1. **Registered-route properties.** Extended the existing in-process
   request-listener suite with fixed-seed fast-check properties for each
   of the 96 registered routes (57 GET, 39 POST). Each has a known-method
   example plus bounded variations of method, synthetic subject, query,
   normal header values, typed JSON values and present/absent idempotency
   keys. Assertions check observed status, documented media and schema,
   declared headers, no unexpected 5xx and no stack/host-path diagnostics.
   Deliberate 501 denials are not handler failures. An independent local
   clock window keeps unmatched requests from exhausting the fixture's
   shared quota between routes. Existing shared JSON decoder tests pin
   empty, truncated, malformed, exact-limit, oversized and invalid UTF-8
   streams; a new seeded nested-metadata property tests deep ordinary
   JSON within the 64 KiB budget. The decoder boundary is tested once,
   not duplicated for every route; this is bounded contract validation,
   not an arbitrary-target fuzzer, stress or resource-exhaustion test.
2. **Actual responses and standalone client.** Retained the successful
   seeded reads through the real listener and standalone client for all
   57 GET routes and draft creation. Added actual listener success and
   idempotency checks for all 35 nonfinancial administration/social/
   messaging POSTs. Observed responses are checked against the document's
   status, media and body schema. The standalone client suite samples
   every documented status/media pair (411 pairs across 58 forwarded
   operations), required and optional response headers, and rejection
   of undeclared statuses, malformed or wrong media/shape, and missing
   or invalid required headers. These are synthetic response fixtures;
   the generic documented defensive error statuses need not all occur
   for every route with valid local fixture data. All 35 excluded
   operations remain unavailable and all three local frontier operations
   remain non-forwarding.
3. **Scope and rate policy.** The independent policy matrix covers all
   96 routes, enumerating all eight legacy scope subsets, all sixteen
   launchpad grant subsets crossed with legacy scopes, and host principal/
   write binding combinations for social/messaging. It verifies the exact
   grants and rate declarations in OpenAPI, plus actual status, schema,
   media, the Bearer challenge and declared cache policy. 3,008 local
   matrix responses; 13,192 bounded in-process per-route budget responses
   check admitted requests, remaining/reset headers, typed 429 at
   exhaustion and reset at the declared window. This is a deterministic
   fake-clock policy test, not throughput or global-capacity qualification.
4. **Idempotency.** Draft and frontier replay now covered together with
   all 35 other idempotency-required POSTs. Repeating the same valid body
   gives the stored result, with no second storage completion in the new
   mutation tests; a different schema-valid body under the same key
   gives 409. Market admission only permits the empty object, so its
   independently valid distinct request is delist in the same namespace.
   Both messaging edit variants are checked. No durable or cross-process
   store claim is made.
5. **Financial denials.** Enumerate both registry-declared financial
   frontier stubs, consent and claims; each returns documented 501
   `frontier-pending`, replays the denial and refuses a changed reference
   with 409. The legacy `POST /orders` remains the documented server
   501 `not_implemented` (wave2-34 explicitly records the distinction);
   all three routes return the separate local client frontier denial
   without forwarding. No quote/claim/fee/settlement/transaction code
   was changed.
6. **Failing-first/fixes and regeneration.** An ordinary synthetic
   response carrying a valid generic error envelope but an undeclared
   HTTP status failed the added client contract test before the fix
   (11 registered, 7 pass, 3 TODO, 1 fail). Generated client metadata now
   includes per-operation response schemas/media and headers; the client
   validates these before exposing a typed error or success. The OpenAPI
   generator now describes existing `Cache-Control: no-store` guarantees
   for specialized adapters, admin metrics and successful health.
   History-window caching stays conditional. A new compatibility test
   first failed (2 pass, 1 fail) because removing a declared response
   header was not detected; comparison now checks case-insensitive
   response-header names, removal, required guarantees and value schema
   compatibility. An additive header is compatible. Regenerated OpenAPI
   and client from the registry; retained the wave3-54 earlier-baseline
   eligibility change digest acknowledgment in the API changelog. No
   server behavior or scope was changed to make the tests pass.

## Audit disposition

This prompt does not close or reopen an audit finding. The following
prior findings have additional contract evidence; the audit entries,
status rows and matching read-only history were consulted. Other audit
dispositions are unchanged.

| Audit ID | Disposition | Existing fix / added evidence |
| --- | --- | --- |
| AUD-026 | Fixed (unchanged) | `267080a`; exact route windows and scope matrix, no process-capacity claim. |
| AUD-083 | Fixed (unchanged) | `7498586`; ordinary request dispatch contract; no exploit reproduction. |
| AUD-084 | Fixed (unchanged) | `7498586`; public typed errors and private-diagnostic exclusions. |
| AUD-092 | Fixed (unchanged) | `7498586`; existing cursor properties and typed response validation retained. |
| AUD-186 | Fixed (unchanged) | `Prompt: wave3-43`; documented Bearer challenge validated on actual 401s and by the client. |

## Files changed

- `packages/integration/test/{openapi-contract,post-contract,scope-rate-contract}.synthetic.test.ts`
- `packages/server/test/launchpad-hardening.synthetic.test.ts`
- `packages/api/test/openapi-compat.synthetic.test.ts`
- `packages/api-client/src/{index,generated}.ts`,
  `packages/api-client/test/{client,response-contract}.synthetic.test.ts`,
  `packages/api-client/README.md`
- `scripts/{openapi,openapi-compat}.mjs`, `docs/openapi.json`,
  `docs/api-changelog.md`
- Regenerated `README.md`, `docs/{architecture,claims,package-index,state-of-the-project}.md`,
  `docs/research/bark-map.md`, and `docs/handoff/INDEX.md`; this handoff.

Existing expectation changes: none. Two synthetic client response fixtures
now include the actual server's no-store header so their existing success
and malformed-body assertions continue to exercise their intended paths.
No tests were removed, skipped or weakened. A scope test title was
shortened to avoid a seed-word false positive; assertions and scanner
unchanged.

## STOP notes and open frontiers

None. No undocumented intended behavior needed to be guessed, no protected
path or region was edited, and no new F16 deferral was needed. Existing
fail-closed F3/F5/F9 markers and TODO tests remain:
[server frontier stubs](../../packages/server/src/routes/launchpad/frontier.ts),
[client local denial](../../packages/api-client/src/index.ts),
[client TODO tests](../../packages/api-client/test/client.synthetic.test.ts),
[frontier registry](../frontier-todos.md). Q02 host identity and Q08
durable/atomic idempotency remain unqualified; F17 KEEP remains untouched.
Code written and tests passing do not establish independent review
or production readiness.

## Verification

Baseline from prompt 54's successful verification. All prior TODOs remain.

| Suite | Before registered / pass / TODO / fail | After registered / pass / TODO / fail |
| --- | --- | --- |
| Workspace runtime | 2,988 / 2,919 / 69 / 0 | 3,003 / 2,934 / 69 / 0 |
| System (included in workspace) | 45 / 45 / 0 / 0 | 55 / 55 / 0 / 0 |
| Offline E2E | 19/19 | 19/19 |
| Aggregate gates | 47/47 | 47/47 |

Targeted API: 44 / 44 / 0 / 0; server: 202 / 197 / 5 / 0;
standalone client: 11 / 8 / 3 / 0. The new POST suite 4/4 and scope/rate
suite 5/5 passed their targeted runs. The initial route property run
exposed shared unmatched fixture quota across routes; independent clock
windows corrected the test setup, not the server.

Exact runner command (fetch omitted per runner override):
```sh
npm ci && npm run build && npm run typecheck && npm test && npm run test:system && node scripts/e2e.mjs && npm run check
```

**Final full verification: exit 0.** Node v22.23.5 / npm 10.9.9.
Observed workspace and system counts match the table, with zero skips
or cancellations. All 19 E2E steps and all 47 aggregate gates passed,
including protected regions, frontier boundaries and TODO registry
(163 markers), audit regression map, handoff index, secret scan and
OpenAPI compatibility. No hosted CI or independent review claimed.
