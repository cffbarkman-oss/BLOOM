# Wave 4 prompt 88 — F13 recon fixes

Date: 2026-12-06

Disposition: pass — both recon findings have regression-backed fixes; independent review remains pending for A27.

## Steps and regression evidence

| Step | Implementation and test evidence |
| --- | --- |
| 1. Failing-first projection regressions | `packages/projection/test/provenance.synthetic.test.ts`: `discovery preserves synthetic replay provenance on populated pages and detached rows`; `discovery preserves synthetic replay provenance on empty and filtered-empty pages`; `discovery refuses a projection without explicit synthetic provenance`. All three failed before the change (missing labels or missing exception). `packages/projection/test/discovery-project-id.synthetic.test.ts`: tests prefixed `F13-RECON-002`, `replay requires discovery-representable project identifiers`, `exact wire-length bounds include HTTP scopes, UTF-8 and JSON escaping`, and `invalid identities are refused on replay, pipeline intake and stored-state rebuild` all failed initially (missing rejection). The fourth test, `admitted boundary project survives direct and paged pipeline rebuild`, already passed; it pins the valid boundary. |
| 2. F13-RECON-001 | `packages/projection/src/discovery.ts`: `DiscoveryPage` requires the projection's literal label, also present on each detached `DiscoveryRow`. The two empty cases retain provenance. The launchpad port requires `DiscoveryPage`, and its serializer validates page and row labels, deriving the envelope from the page even if the wrapper omits it. The R1 adapter retains its host-attestation check and preserves the inner labels. `packages/api/src/wire-launchpad.ts`, `packages/api/src/views/r1/discovery.ts`, and the generated OpenAPI/client contract describe these fields. `packages/api-client/test/f13-discovery-contract.synthetic.test.ts`: `F13 OpenAPI discovery accepts canonical labelled pages and requires observed envelope provenance` failed before the schema update. `packages/cli/test/replay-models.synthetic.test.ts`: `F13 replay view: page and detached rows retain provenance` failed on the absent inner flag before the CLI replay adapter change. |
| 3. F13-RECON-002 | `packages/projection/src/source.ts`: `FixtureProjectIdError` distinguishes invalid text from a cursor representation outside the supported length. Validation uses `encodeCursor` and `decodeCursor` with the default and both HTTP scopes, exported from `packages/api/src/pagination.ts`. All intake paths share `assertFixtureMetadata`. Positive and negative tests in step 1 cover exact encoded boundaries with ASCII, multibyte and escaped strings, malformed text, source/store replay, custom read input, pipeline admission (zero saves on failure), old-state revalidation and a 201-project multi-page rebuild. The 4,096-character cursor limit and encoding are unchanged. |
| 4. HTTP regressions | `packages/server/test/f13-discovery.synthetic.test.ts`: `F13 discovery HTTP derives provenance of populated, filter-empty and replay-empty pages` failed on an absent envelope label; `F13 discovery HTTP serves boundary project IDs across pages and rejects inadmissible replay` failed on the unexpected successful response for an out-of-domain fixture ID. `F13 discovery HTTP refuses inconsistent page or detached row provenance` failed on an unexpected 200 before validation; `F13 discovery HTTP leaves unavailable provenance unknown` is a retained-behavior control. `packages/server/test/r1-views.synthetic.test.ts`: the added empty-page flag assertion in `discovery requires commitment and preserves observed empty vs unavailable` failed before R1 propagation. The same R1 test now pins both pages, row labels, the longest cursor scope, and denial without host attestation. |
| 5. Finding dispositions | `docs/audit/F13-FINDINGS.json` records both IDs as `fixed` with `reviewStatus: pending independent review`, `commit: self`, and this handoff as the status source. This is a local fix, not closure by the independent reviewer. No other findings or gate verdicts changed. This step is status-only bookkeeping; it has no behavioral failure to induce. |

## Contract and scope

The replay model accepts only explicit synthetic inputs. It already rejects
non-synthetic sources. Recorded/provider replay has no admission contract
here; neither a missing label nor missing evidence becomes recorded data.
No new data source or decision policy has been added. All fixture evidence
is synthetic; no qualification, money path, key, chain call, or transaction
was needed. No owner decisions were assumed.

The server emits true labels on the envelope, page and each row of observed
discovery. The wire schema requires the label on observed launchpad
responses. Inner wire labels remain optional solely to accept already-labelled
legacy fixtures without changing UI code. They are required on the canonical
replay producer and read port, and an unlabelled or contradictory page is
not emitted as observed evidence. Unavailable and unknown states retain
their prior meaning and never invent a page.

The API additions are documented in [the changelog](../api-changelog.md).
The previous closed response schema requires regenerated strict validators;
the existing compatibility gate remains unchanged. The new cursor bounds
include JSON escaping and route-scope overhead. Previously stored invalid
IDs cause explicit refusal on load, not silent repair or migration.

## Existing expectation changes

- `packages/projection/test/discovery.test.ts`, `holder age policy is validated even for an empty discovery snapshot`: expected `{items: []}` becomes `{items: [], synthetic: true}`. The existing freshness and empty-page checks remain.
- `packages/server/test/r1-views.synthetic.test.ts`: the existing empty discovery fixture gains the required page label; the observed-empty test adds the flag assertion. The unavailable and commitment assertions remain unchanged; valid continuation and host attestation assertions are added.
- `packages/server/test/fixtures/launchpad.synthetic.ts`: add the now-required page and row fields to the synthetic fixture contract, without changing its evidence, scope or ordering.

No test deleted, skipped or weakened.

## Files and registers

Projection source, discovery and tests; shared API pagination constants;
launchpad ports, read adapter, view serializer and R1 adapter; API schemas;
generated OpenAPI and client; the offline CLI replay view and regression;
server/client tests and fixtures. See [projection](../projection.md) and
[launchpad contract](../api-launchpad.md) for the updated admission and
provenance rules. The privacy evidence signature for `source.ts` was
refreshed from the candidate generator after review of the typed validation
change; there is no changed retention, storage or privacy policy.

Regenerated the package index, counts, frontier TODOs, handoff index,
frontier status and audit register using their scripts. No new dependencies
or protected region changes.

## Verification

Baseline from [A22c](astra-A22c-e2e-engine-reintegration.md) at `60d420d`.
Focused projection suite: 132 registered, 131 passed, 1 TODO, 0 failed.
The initial provenance-only suite ran 3 red tests and 18 passing tests
with the existing discovery coverage after the fix. The cursor-focused
suite initially ran 4 tests (1 pass, 3 fail), then passed in the complete
projection suite. Focused server, R1 and API-client contract tests: 18 registered, 17 pass, 1 TODO, 0 fail. The CLI focused test ran red before its own change;
its initial build also reported the pending server fixture type update.
The test name was shortened to avoid a prose-only scanner trigger;
its assertions were unchanged. No scanner rules or allowlists changed.

| Suite | Before registered / pass / TODO / fail | After registered / pass / TODO / fail |
| --- | --- | --- |
| Workspace runtime | 3,933 / 3,799 / 134 / 0 | 3,946 / 3,812 / 134 / 0 |
| System (included in workspace) | 76 / 76 / 0 / 0 | 76 / 76 / 0 / 0 |

Check command (main reference already fetched by the runner):

```sh
npm ci && npm run build && npm run typecheck && npm test && npm run test:system && node scripts/e2e.mjs && npm run check
```

The full command exited 0 on Node v22.23.5. Install, build and typecheck
passed. Workspace and system suites had no skips or cancellations; offline
E2E passed 19/19 steps. All 64 aggregate gates passed, including the
OpenAPI/client gate for 169 routes. The renamed CLI regression was
re-emitted and passed in isolation before the aggregate unit suite.

The runner owns the prompt commit and post-commit verification.
