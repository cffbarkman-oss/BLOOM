# Wave 3 — 49: Harden ledger and launchpad API

Date: 2026-12-04

Starting commit `5e2a7dc` on `build/wave3-2026-12`, clean at entry.
Runner owns the single commit and push (`Prompt: wave3-49`); no Git
writes. This pass is limited to record storage, validation, API
contracts and denial behavior. It does not implement any financial effect.

## 1. Inventory and baseline

Reviewed [wave1-06](06-ledger-schema-and-claims-status.md),
[wave1-07](07-api-scaffolding.md), [harden-05](05-projection-and-discovery.md#harden-notes-codex-2026-12-04),
[wave2-14](wave2-14-integrate-wave1-and-audit.md) (waiver of the
remaining harden loop), and [wave2-23](wave2-23-harden-gap-sweep.md)
(store and parser sweep). The latter is not a substitute for the
per-package property and route-contract coverage.

Runtime export inventory, including directly exercised internal helpers:

| Surface | Contract |
| --- | --- |
| Ledger `store` | `InMemoryLedgerStore`, `FileLedgerStore`, `RecordConflictError`: validated append, detached reads, exact replay, kind-local ID/key uniqueness. |
| Ledger `codec`, `integer-json` | `parseRecord`, `encodeRecord`, `decodeRecord`, `parseIntegerJson`: four record shapes, exact integer metadata and bigint-string serialization. |
| Ledger `config`, `status` | `LedgerConfigError`, `parseLedgerConfig`, `loadLedgerConfig`, `claimStatus`, `createClaimStatusQuery`: planning configuration and presence/unknown/unavailable observations, not eligibility. |
| Ledger `stubs`, `harness` | `accrue`, `settle`, `splitCreatorShare`, `holderWeights`, `canClaim`, `NotImplementedError`, payout defaults and `NO_FUNDING_SOURCE`; `runLedgerProperties` is a separate synthetic harness with no authoritative implementation. |
| API `routes`, `launchpad` | `ROUTES` and grouped route tables including `LAUNCHPAD_ROUTES`, `matchRoute`, `LAUNCHPAD_MODES`, `IDEMPOTENCY_KEY_HEADER`; launchpad policy and wire evidence/amount definitions. |
| API `pagination`, `http` | `encodeCursor`, `decodeCursor`, `paginate`, `clampLimit`, limit constants, `apiError`, `mapRequestError`, `rateLimitHeaders`, `consume`, `isExhausted`; wire-schema exports describe data rather than performing domain validation. |
| Server launchpad `body`, `draft`, `frontier` | `readBody`, `parseDraftInput`, `createDraft`, `frontierPending`, `validateFrontierBody`; no effect port. |
| Server launchpad `identity`, `idempotency`, `http` | `KeyIdentityProvider`, `InMemoryIdempotencyStore`, `fingerprint`, `namespace`, `createLaunchpadHandler`; explicit account/grant binding and local reservation/replay state. |
| Server launchpad `read`, `view`, `ports` | `readLaunchpad`, `safeView`, `LaunchpadViewError`, `LaunchpadInputError`; account-scoped reads and allowlisted evidence views. Ports and the remaining exports are TypeScript contracts. |

The existing compiled tests were run with Node 22's experimental test coverage:

```sh
node --test --experimental-test-coverage packages/ledger/dist/test/*.test.js packages/api/dist/test/*.test.js packages/server/dist/test/launchpad*.test.js
```

Baseline: 99 registered / 87 pass / 12 TODO / 0 fail in those three
focused suites combined. Per-file line/branch percentages below are
from compiled JS, not a count of tested semantic invariants. The
untested branch locations were reported in those compiled files.

| Module | Line % | Branch % | Uncovered compiled lines |
| --- | ---: | ---: | --- |
| Ledger codec | 95.60 | 86.59 | 5–6, 39–40, 73, 107, 149 |
| Ledger status | 100 | 88.89 | Branch gaps only |
| Ledger store | 100 | 97.37 | Branch gaps only |
| API pagination | 100 | 94.44 | Branch gaps only |
| Server launchpad body | 93.75 | 81.25 | 29–31 |
| Server launchpad draft | 95.45 | 78.26 | 18–19 |
| Server launchpad frontier | 100 | 91.67 | Branch gaps only |
| Server launchpad HTTP | 100 | 97.75 | Branch gaps only |
| Server launchpad identity | 100 | 80.00 | Branch gaps only |
| Server launchpad idempotency | 100 | 88.46 | Branch gaps only |
| Server launchpad read | 90.24 | 65.85 | 3–5, 9–10, 16–17, 79 |
| Server launchpad view | 92.31 | 74.68 | 4–6, 42, 50–51, 55, 93–94, 107–108, 125–126, 167–169, 198, 215–217, 232–233 |

Ledger config, integer-json, harness, stubs and API route/HTTP/wire
modules had 100% baseline reported line/branch coverage. This does not
establish coverage over their input domains. Unrelated legacy server
routes are excluded from this launchpad harden pass.

## 2–4. Property, adversarial validation and fail-closed tests

The runtime additions are 40 registered tests. Of these, 33 are seeded
fast-check properties: 12 ledger properties at 200 runs each, 11 API
properties at 250 runs each, and 10 server properties at 250 runs each.
Seeds are fixed in source; fast-check includes the seed and shrink path
in its failure diagnostics. No random or live service dependence.

- **Ledger:** seeds 20261249–20261260. Exercise all four record kinds
  per generated set, both asset shapes, evidence variants, exact signed
  raw bigint facts, detached decoding, closed-field and type validation,
  integer JSON and planning-config load/parse. Test exact-scope status
  selection without deriving eligibility, preserving append order even
  when supplied timestamps do not agree with that order. Check distinct
  opaque Unicode identifiers and large labels with no normalization.
  Each of the four effect stubs separately checks typed F5 pending
  errors; generated claim requests cover each claim-status variant and
  deny throughout. The disabled funding source stays disabled.
- **API:** seeds 4901–4904 and 4911–4917. Test the declarative wire
  constructors and the three evidence variants; exact decimal-string
  representation; parameter matching and round-trip Unicode identities;
  cursor canonicality, bounds, malformed values, scope and exclusive
  pagination over unique-position snapshots, including earlier inserts;
  limits, response envelopes and clock-relative rate-window transitions.
  Independently compare all nine launchpad paths to the route table,
  wire descriptors and generated OpenAPI, including mode, grants,
  idempotency requirement, success response and 501-only financial
  response schemas.
- **Server:** seeds 490701–490710. Directly inject readable byte streams,
  local identities, read/draft ports, idempotency storage and rate
  windows into the launchpad handler without a listener or transport.
  Cover draft shape and exact unit metadata, Unicode chunk splits,
  malformed, oversized and truncated JSON, invalid UTF-8, optional
  frontier-reference validation, fingerprint and account namespace
  invariants, model-based reservation/completion with detached replay,
  synthetic credential expiry and binding snapshots, discovery/receipt
  query decoding and missing-evidence view shapes. See the matrix below.

The final focused coverage runs measured codec line/branch coverage
99.37%/97.80%, ledger status 100%/100%, ledger store 100%/97.37%, and
all API source line/branch/function coverage at 100%. Server launchpad
body branch coverage increased to 89.47%, draft/frontier/identity/read
branches to 100%, idempotency to 96.67%, and HTTP to 97.78%. Remaining
branch gaps include trusted injected response shapes and observed
view variants (view is 92.31% line, 74.68% branch); the existing
observed-view tests are retained. These metrics describe execution
coverage only, not correctness proofs or coverage of every possible
value. The scaffold harness's existing synthetic witness checks are
retained, not substituted for real ledger logic.

## 5. HB findings and audit disposition

No production defect requiring a source change was identified in
these ordinary contract/property checks; no new HB ID or failing-first
fix commit is claimed. No audit disposition changed. The original
regression map and source commits remain authoritative. The following
are already-fixed behaviors with overlapping new contract evidence,
not newly closed findings:

| ID | Status | Additional evidence or scope | Original recorded fix |
| --- | --- | --- | --- |
| AUD-003 | Fixed | Ledger append and restart invariants; analogous store contract, not a new fix in the original event/label stores. | `f428ee2` |
| AUD-004 | Fixed | Ledger torn final lines refused, bytes preserved; analogous contract. | `ab87cfb` |
| AUD-063 | Fixed | Replay/restart and duplicate invariants; analogous ledger contract. | `d008e1b` |
| AUD-081 | Fixed | Detached ledger records and snapshots; analogous ownership contract. | `8536837` |
| AUD-156 | Fixed | Ledger detached reads and durable replay facts; analogous ownership contract. | `de8cb41` |
| AUD-026 | Fixed | Pure rate-window clock properties, independent launchpad admission cases. Existing server budget policy unchanged. | `267080a` |
| AUD-083 | Fixed | Pure route matching contract; original request exception boundary unchanged. | `7498586` |
| AUD-084 | Fixed | Stable public error mappings, typed denial envelopes. | `7498586` |
| AUD-092 | Fixed | Seeded cursor parsing and bounded traversal; existing stale-cursor semantics preserved. | `7498586` |
| AUD-186 | Fixed | Launchpad unauthorized domains tested at handler level; shared HTTP Bearer challenge test retained. | `Prompt: wave3-43` |

All other audit IDs are outside this pass; no inherited F16/F17
status was reopened, closed or changed. See [audit catalog](../audit/findings.json),
[FIX-STATUS](../audit/FIX-STATUS.md), [WAVE2-STATUS](../audit/WAVE2-STATUS.md)
and [OPEN](../audit/OPEN.md).

## 6. Ledger durability and API scope matrix

Both ledger stores match an independent first-occurrence append model:
exact replays do not add rows, incompatible same-kind IDs and receipt/
journal keys are rejected, and snapshots do not alias inputs. The file
suite reopens generated logs, verifies unchanged bytes on replay,
interrupts the final row at generated positions and checks refusal
without byte repair. A queued-caller test uses only one synchronous
file-store owner. The two reference SQL declarations are checked for
transaction boundaries, non-destructive ordering, per-table IDs,
mutation revocation/triggers, and exact amount/metadata fields. File
schema replay uses the existing record schema; SQL has no runtime
adapter, and no database migration was executed. No claim of multi-owner
or cross-process durability, actual SQL replay, crash atomicity or
financial idempotency is made.

The independent server table checks each route with all 16 subsets of
the four launchpad grants plus absent binding, in each of the four
account modes: 9 × 17 × 4 = 612 cases. The synthetic identity record
also has legacy read/trade/admin scopes, which do not supply launchpad
grants. Absent binding is 401, missing required grant is 403, and both
produce zero port calls. The matching grant admits the following
contract responses; the fixture reads are missing-observation envelopes,
not fabricated values.

| Method | Launchpad route suffix | Required grant | Admitted status |
| --- | --- | --- | ---: |
| POST | `/projects` | `launchpad:draft` | 201 |
| GET | `/projects/:projectId` | `launchpad:read` | 200 |
| GET | `/projects/:projectId/quote` | `launchpad:read` | 200 |
| GET | `/projects/:projectId/lifecycle` | `launchpad:read` | 200 |
| GET | `/discovery` | `launchpad:read` | 200 |
| GET | `/projects/:projectId/claim-status` | `launchpad:read` | 200 |
| GET | `/projects/:projectId/receipts` | `launchpad:read` | 200 |
| POST | `/projects/:projectId/consent` | `launchpad:consent` | 501 `frontier-pending` |
| POST | `/projects/:projectId/claims` | `launchpad:claim` | 501 `frontier-pending` |

Both 501 cases have no effect port or success response. Authenticated
mode and no-store are checked per case. Existing HTTP integration,
replay, uncertainty, scope, secret-field, mode and serialization tests
remain unchanged.

## Files changed

- `packages/ledger/test/properties.synthetic.test.ts` (14 new tests),
  `packages/ledger/test/schema.test.ts` (one added test).
- `packages/api/test/launchpad-hardening.synthetic.test.ts` (six),
  `packages/api/test/transport-properties.synthetic.test.ts` (seven).
- `packages/server/test/launchpad-hardening.synthetic.test.ts` (12).
- Generated index and source-declaration counts: `README.md`,
  `docs/architecture.md`, `docs/claims.md`, `docs/package-index.md`,
  `docs/research/bark-map.md`, `docs/state-of-the-project.md`.
- This handoff and generated `docs/handoff/INDEX.md`.

No production or protected source, migration SQL, existing test
assertion, runtime dependency, or audit catalog change. New fixtures
are inline synthetic test data or existing synthetic fixture helpers;
temporary files use the `.synthetic.` convention and record markers
where the closed schema permits them.

## STOP notes and open boundaries

No STOP condition. The existing [frontier TODO registry](../frontier-todos.md)
is unchanged, including [F3 fee/consent policy](../frontier/fees-and-consent.md),
[F4 reconciliation](../frontier/reconciliation.md),
[F5 authoritative claims ledger](../frontier/claims-ledger.md), and
[F9 wallet authority](../frontier/wallet-signing.md). All existing
frontier markers and TODO tests stay active. Q08 production datastore,
atomic reservation across processes, and real SQL migration/replay
remain explicitly outside the scaffold, not inferred from an in-memory
or single-owner JSONL test. No frontier behavior was required to add
these tests. All data are offline; no real credentials, signing,
transaction construction or financial computation.

## Verification

| Suite | Before registered / pass / TODO / fail | After registered / pass / TODO / fail |
| --- | --- | --- |
| Workspace runtime | 2,712 / 2,643 / 69 / 0 | 2,752 / 2,683 / 69 / 0 |
| Ledger focused | 40 / 32 / 8 / 0 | 55 / 47 / 8 / 0 |
| API focused | 30 / 30 / 0 / 0 | 43 / 43 / 0 / 0 |
| Server launchpad focused | 29 / 25 / 4 / 0 | 41 / 37 / 4 / 0 |
| System (included in workspace) | 44 / 44 / 0 / 0 | 44 / 44 / 0 / 0 |
| Offline E2E | 19/19 | 19/19 |
| Aggregate gates | 47/47 | 47/47 |

Workspace baseline is the verified prompt 48 handoff. The exact runner
command (runner-owned fetch omitted):

```sh
npm ci && npm run build && npm run typecheck && npm test && npm run test:system && node scripts/e2e.mjs && npm run check
```

**Final full verification: exit 0.** Node v22.23.5 / npm 10.9.9.
Locked install, build, typecheck, the workspace and system runtime
suites, all 19 offline E2E steps, and all 47 aggregate gates passed.
The generated source-declaration counts are 2,728 (distinct from runtime
registrations); the checked handoff index records runtime counts.
The existing frontier boundary and registry (162 markers), protected-region
checks (89 region hashes, 12 whole-path protections), audit regression
map and OpenAPI compatibility gates all passed unchanged. No audit
or frontier data was modified. The claims table's test counts were
regenerated during verification. Initial validation found false positives
in four new test titles and one frontier-marker message assertion.
Those titles and the assertion were clarified. The handoff prose also
needed a clarification after the runner's secret-scan failure.
The scanner, registry and existing tests were not changed.

This reaches state 2 of 4: code written and tests passing, not
independent review or production readiness.
