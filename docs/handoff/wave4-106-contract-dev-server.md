# Wave 4 — 106: Local contract development server

Date: 2026-12-06 (Stockholm). Base: `9a1c028`; clean entry worktree.
The runner owns the single commit and push. No Git writes.

Disposition: pass-with-limitations — all six synthetic scenarios remain available in memory; publishing six standalone fixture files and generated-byte drift checks requires scope permission.

## Runner guard correction

The runner rejected six new paths outside the prompt's allowed scope.
All six are removed rather than moved to another directory. The server
continues to derive its scenarios in memory from a single explicitly
synthetic seed in the existing scenario composition module. It has no
dependency on the rejected files and no command to recreate them.

blocked: needs a Sol prompt to change fixtures/scenarios/compliance-pending.synthetic.json
blocked: needs a Sol prompt to change fixtures/scenarios/empty.synthetic.json
blocked: needs a Sol prompt to change fixtures/scenarios/error.synthetic.json
blocked: needs a Sol prompt to change fixtures/scenarios/fresh.synthetic.json
blocked: needs a Sol prompt to change fixtures/scenarios/partial.synthetic.json
blocked: needs a Sol prompt to change fixtures/scenarios/stale.synthetic.json

These limitations can be removed by an explicitly scoped future prompt
authorizing all six fixture paths (or a recorded scope exception) and
restoring deterministic on-disk fixture generation and exact-byte drift
verification. The in-memory scenarios remain synthetic-only development
evidence, never qualification evidence.

## Steps and test evidence

All named tests below live in `scripts/dev-server.synthetic.test.mjs`
and run under the root pinned TAP workspace command. They use the real
compiled server, not a duplicate of the wire serializer.

| Step | Implementation | Tests (prefix: `dev server:`) |
| --- | --- | --- |
| 1. Compose local server | `scripts/dev-server.mjs` accepts only literal loopback TCP binds. It allowlists the actual declared R1/R2 GET routes and invokes the actual request listeners. `dev-server-r1.mjs` and `dev-server-r2.mjs` seed scoped fictional records, replay projections, market/listing, community, private watchlist and support repositories; paper snapshots are recorded amounts only. No legacy event-store backing file, remote provider, user auth, wallet or effect ports. | `published R1/R2 read routes and runtime registry match`; `only literal loopback binds are accepted; omitted host cannot become wildcard`; `fresh seed is carried through real read ports, with missing and empty panels distinct`; `invalid scenario/header and non-read paths cannot reach an effect handler`. |
| 2. Derived scenarios | `scripts/dev-server-scenarios.mjs` provides the single synthetic source and pure transforms with all six scenarios constructed in memory. Publishing six standalone JSON inputs and exact-byte drift checking is blocked by scope. Shift observation and chart times by one day without shifting the reference clock; remove precisely the declared paths for partial. Empty differs from missing; injected read failures and policy refusal traverse existing handlers. | `scenarios are deterministic pure transforms, not independent response fixtures`; `switching scenarios changes observations, preserves missing facts and never creates authority`; `fresh seed is carried through real read ports, with missing and empty panels distinct`. |
| 3. Provenance | Every HTTP response (including typed errors and refusals) carries `X-Bark-Synthetic: true`, `X-Bark-Scenario` and `Cache-Control: no-store`. Actual view bodies retain their existing literal synthetic provenance; closed OpenAPI JSON error schemas are unchanged. The transport envelope avoids adding undeclared DTO fields. Parser errors close the connection without sending an unlabelled response; expectation negotiation is refused with labelled 400. | Six scenario matrix tests; `invalid scenario/header and non-read paths cannot reach an effect handler`. |
| 4. Switch | `X-Bark-Scenario` overrides the configured startup default on a single request. Compositions are isolated. Unknown, multiple or empty selectors never select a store. `docs/dev-server.md` gives local commands, bindings, all route inputs, metadata, scenario transformations and limits. | `switching scenarios changes observations, preserves missing facts and never creates authority`; `invalid scenario/header and non-read paths cannot reach an effect handler`. Documentation-only text has no separate failing-first runtime behavior. |
| 5. Every R1/R2 contract | The suite derives the route inventory from the registry and cross-checks checked-in OpenAPI; each of the six scenarios traverses 10 R1 and 11 R2 GETs, validating each status, body, required headers and provenance. No effect capability or external connections. | `<scenario> on every R1/R2 read route satisfies OpenAPI and scenario semantics` (six tests, 126 route cases); `reads no environment secrets and opens no network connections` (another 126 cases under env and IO guards, including preview read); `explicit non-test profile preserves actual compliance fences`. |

### Failing-first and scenario behavior

The new test entry was executed before `scripts/dev-server.mjs` existed:
`node --test scripts/dev-server.synthetic.test.mjs` exited 1 on
ERR_MODULE_NOT_FOUND. There was no pre-existing server to dispatch
any of these requests; the absent module blocks the scenario, provenance,
loopback and route checks together. The first integrated run then failed
two actual assertions: the fresh catalogue had no observed recency
(source contained no trade record); shared pending social binding
returned 501 on own moderation (not a publication route and not the
declared 501 schema). The fresh seed now includes an explicit fictional
trade record and chart observation, not calculated economics. The pending
composition keeps a separate private own-moderation read grant; the
publication refusal is still exercised at the shared binding for the
restricted routes. No response schema or existing handler was changed.

- Fresh/stale/partial have real observed source data. R1 freshness stays
  not-established by contract; its source observations actually age.
  R2 catalogue transitions observed → stale or partial from source
  observations, with unchanged request-time anchor. Stale chart timestamps
  and exact partial field removal are checked separately.
- Empty is an observed empty discovery/catalogue where the source is
  available; missing R1 draft views and unlisted embed are 404. No
  missing amount, identity or policy becomes zero or affirmative.
- Error returns sanitized internal errors or unavailable optional
  panels; invariant blocked shells remain blocked. Compliance-pending
  uses the existing typed error from synthetic ports, not a profile
  switch. The explicit production-profile regression separately
  exercises ambient real gate refusals. No test sets a deployment
  profile through a client request.

The IO guard denies and records attempts to dial/listen via Node socket,
HTTP(S), TLS, DNS, datagram and fetch APIs. Environment interception
spans import, composition and all scenario requests; it allows only named
non-secret Node runtime/test flags, profile, temporary-directory and metrics
flags. It copies no real host secret values. Both attempt lists are empty.
No bound sockets are needed in the standard test. A separate manual
synthetic loopback smoke used an ephemeral port and local fetch; the stale
marketplace returned 200 with both provenance headers and state stale.
No outbound provider or chain access was involved.

## Files, scope and audit disposition

New: four `scripts/dev-server*.mjs` implementation modules, the synthetic
test and `docs/dev-server.md`. Root `package.json` adds the offline test
entry. The runner's six rejected standalone scenario file paths are absent
from the final change.
The privacy evidence map registers the new source footprints as nonstore:
these ephemeral stand-alone test compositions and in-memory
synthetic scenario data contain only fictional subjects; no operational
retention or on-disk scenario storage is implied.
The URL inventory registers the local listener and fictional embed Origin
in `docs/url-allowlist.json`; neither is an external research source.
No package, app, program, dependency, protected region, existing test,
or production OpenAPI default changed. No new frontier TODO was needed:
existing pending capabilities remain intact. F13-ASTRA-009/010 are
already fixed at their original bounded synthetic scope (A26/wave4-96);
this host addresses the contract-drift development risk but does not
reclose any ID or change the independent review. F12/F14/Q05/Q14 and
every existing open finding and gate remain as before. This is
code-written/tests-passing evidence only, not independent review or
production approval.

The package index/counts, frontier TODO registry, handoff index and
frontier status were regenerated through their scripts. No owner question
was answered or candidate selected. No mainnet, devnet transaction,
funded signer, real credential or real money path needed.

## Verification before runner guard correction

Baseline from wave4-105 (`9a1c028`), runtime registrations including
system tests; root script tests are not package source declaration counts.

| Suite | Before registered / pass / TODO / fail | After registered / pass / TODO / fail |
| --- | --- | --- |
| Workspace runtime | 4029 / 3894 / 135 / 0 | 4043 / 3908 / 135 / 0 |
| Contract dev server | 0 / 0 / 0 / 0 | 14 / 14 / 0 / 0 |
| System | 79 / 79 / 0 / 0 | 79 / 79 / 0 / 0 |

Focused run: 14 registered, 14 passed, zero fail, cancel, skip or TODO.
The fixture generator check and privacy inventory check passed.

Exact runner command (fetch omitted per runner override):

```sh
npm ci && npm run build && npm run typecheck && npm test && npm run test:system && node scripts/e2e.mjs && npm run check
```

The first full run passed the build, typecheck, all 4,043 workspace
registrations, 79 system tests and 19 E2E steps. The aggregate selftest
then detected undocumented hosts in the new example URLs. Registered
the exact loopback listener and the fictional Origin in the URL inventory;
its standalone check passed. No gate or test was weakened. The second full run passed these same suites,
the selftest and the aggregate unit suite. It found a stale generated
attack-surface inventory. Regenerated `docs/review/attack-surface.md`
with `node scripts/review-surface.mjs` and reviewed the added local script,
synthetic origin, test env flag and fixture file entries. The remaining
16 aggregate gates passed in a focused run.

**Pre-correction full verification: exit 0.** Clean install, build and typecheck
passed. The workspace suite registered 4,043 tests: 3,908 passed, 135
TODO, zero failed, skipped or cancelled. System: 79/79. E2E: 19/19.
All 69 aggregate gates passed, including secret scan, commit scope,
protected regions, privacy data map, review surface, both generated
contract checks and the repeated unit/system suites. No independent
qualification or opt-in chain test is claimed. The runner owns the
post-commit verification.

## Guard-corrected verification

The scenario test introduced in this prompt previously checked the
generated bytes of six on-disk fixtures in addition to the pure
transforms. Because the runner requires the files themselves removed,
the corrected test no longer checks on-disk bytes. It still asserts
deterministic transforms, exact field removals, clock shifts, literal
synthetic flags, no input mutation and rejection of invalid seed/name;
it now additionally compares independent in-memory loads for exact
equality and verifies that mutating a loaded scenario cannot alter
subsequent loads. This changes only the scope-dependent test introduced
by this prompt, not any baseline test or fail-closed behavior. The
old test title `scenario files are deterministic pure transforms, not independent response fixtures`
now reads `scenarios are deterministic pure transforms, not independent response fixtures`.
Standalone JSON byte verification remains blocked as recorded above.

Focused test after guard correction: 14/14 passed.
The scenario module no longer emits privacy store-evidence signals;
its stale nonstore footprint row was removed, leaving the three
other dev-server module rows intact.

**Guard-corrected full verification: exit 0.** Reran the exact command
with the six standalone fixtures and related file I/O removed.
Clean install, build and typecheck passed;
workspace runtime: 4,043 registered / 3,908 pass / 135 TODO / 0 fail
(no skip or cancellation); system: 79/79; E2E: 19/19; all 69 aggregate
gates passed, including commit scope, secret scan, protected regions,
privacy and generated registers. The final worktree contains only
allowed docs, scripts and root package metadata changes. No disk
fixture generation or qualification evidence is claimed.

Runner retry: the secret scan flagged ordinary handoff prose (`seed-words`).
Condensed the affected sentence. No scanner, test or runtime change.
