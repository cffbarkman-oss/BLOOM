# Handoff 05 — Projection and discovery

**Result: DONE — code written, tests passing.** This is an offline,
read-only synthetic-fixture scaffold, not an independent review or
production-ready system. It contains no transaction, money-moving
operation, fee/curve/fill/settlement/reconciliation computation, provider
client, or UI. The current branch
`build/recon-goal-loop-2026-12` was left unchanged; no branch switch,
creation, staging, commit or push was attempted. The unattended runner
owns commit/push.

## Steps completed (in prompt order)

1. **Scaffold:** created MIT `@bark/projection` with strict ESM and
   the `@bark/launch` compiler/manifest conventions. Added root build,
   clean, test and typecheck project references, local workspace
   dependencies, npm lockfile/link and generated package index. Smoke
   test resolves all reused primitives. All requested dependency
   packages, including project and lifecycle, already existed.
2. **Source:** defined `EventSource`, typed fixture payload and enriched
   `EventEnvelope` with explicit synthetic marker, project/chain/mint
   binding, program id, observation timestamp and commitment. Detached
   fixture replay validates the envelope and metadata. The file-store
   adapter only reads `FileEventStore.snapshot()`; no write from the
   projection, no provider client.
3. **Projection:** folds into a map keyed by stable `ProjectId`, with
   independent confirmed and finalized tracks, separately evidenced
   stage, curve id/state, pool id/state, venue program ids, migration
   time, holder reference, trade history, last observed trade activity
   and evidence references. Decoders select observed fields only; bigint
   amounts are preserved. Migration is an explicit observed curve/pool
   linkage, not an inferred lifecycle authorization or settlement.
   Account mints are checked against the project binding where present
   in the decoder; conflicting token/project and curve/pool attachments
   are refused. Every projected field carries observation state, source,
   observation time, commitment, coverage and evidence; fields within a
   decoded snapshot inherit the snapshot's evidence metadata.
4. **Gaps:** partitions by chain and commitment before `dedupe` (keep
   first per id); orders by slot/index with deterministic id tie-break.
   `slotGaps` and the existing backfill `missingSlotCount` helper
   describe inclusive unknown intervals only. No synthesized events,
   backfill requests, or coverage assertion from contiguous observation.
   Replays rebuild deterministically; repeated ids do not add history
   or evidence records.
5. **Discovery:** new (observed published/curve-trading),
   near-graduation (observed graduation-pending/migrating), graduated
   (explicit migration linkage), and unknown. Group, program-id
   attachment and chain filters, explicit commitment, sort descriptors
   and actual sort keys as data. Unknown values sort last with stable
   project-id tie-break. Uses `@bark/api` clamped limit and opaque
   id-cursor pagination over a fixed sorted fixture snapshot. Facts,
   interpretation and risk kept distinct; no activity-to-abandonment or
   missing-evidence-to-safety inference.
6. **Holders:** explicitly top-20 token-account RPC snapshot semantics;
   always truncated regardless of rows supplied or fraction of supply
   observed. Exact observed-supply numerator and supplied same-scope
   denominator in bigint base units, no fallback from missing supply.
   Zero/inconsistent denominator unavailable, missing denominator unknown.
   Refuses duplicates, malformed amounts and over-cap responses.
   Computes observation age only against an explicit read time, and
   stale/fresh interpretation only against a caller-provided freshness
   limit. No full distribution, concentration inference or safety
   assertion.
7. **Venues:** program-id-keyed registry data with pure existing decoder
   definitions for pump.fun, PumpSwap, Meteora DBC, DAMM v2 and Raydium
   LaunchLab. Registry entries may be added/dropped independently of
   fold code. Unsupported venue observations retain evidence and
   unavailable reason. Exposes pump.fun current-account created-at slot,
   tax-exempt creator, global Block 0 tax bps, minimum configurable
   creator fee bps, and TradeEvent Block 0 fee. Historical absent
   extension fields unavailable; explicit zero remains observed.
   No tax application. Prompt 00 did **not** decode DAMM v2's
   circuit-breaker bitmask, so DAMM v2 pause state is unavailable.
   The registry contract can report `swaps paused` or
   `swaps not paused` when a decoder has that evidence;
   neither a paused swap nor unknown state is a lock, honeypot or
   safe-exit label.
8. **Tests and documentation:** synthetic pump curve -> PumpSwap and
   DBC -> DAMM v2 fixtures, bit-exact amount/Block 0 observations,
   identity continuity, idempotency, gap marking, commitment separation
   including FileEventStore serialization, truncated coverage,
   caller-controlled freshness, registry addition/removal, stable
   sort/pagination, rejection of malformed/conflicting observations,
   and distinct risk/observation semantics. A synthetic extra registry
   definition tests the paused state without claiming to decode the
   undocumented DAMM v2 bitmask. `docs/projection.md` documents the
   input, evidence, query and deferred policy contracts. Added
   interface-only `ProjectionPolicy`, `FieldObservationPolicy` and
   `ProjectionReadStore`. Final structural hardening made optional
   trade fields explicit unknown/observed wrappers and avoided copying
   the accumulating histories on every fold; added zero-valued Block 0
   and cross-chain gap regression tests.

## Verification record

Prompt specified baseline: commit `23e37ada`, **1,071 passing tests**.
The actual starting checkout was `bed2b99` (prompts 00–04 already
committed), with 39 package projects. Before changes ran baseline build,
test, system, offline e2e and typecheck; all passed. After **each
numbered step**, ran `npm run build && npm test` successfully before
moving to the next step. Generated package/test-count docs before the
test gate whenever registered counts changed.

| Step | Build | Registered tests | Pass | Fail | TODO |
| --- | --- | ---: | ---: | ---: | ---: |
| Actual baseline | PASS (39 packages) | 1,231 | 1,212 | 0 | 19 |
| 1 | PASS (40 packages) | 1,232 | 1,213 | 0 | 19 |
| 2 | PASS | 1,232 | 1,213 | 0 | 19 |
| 3 | PASS | 1,232 | 1,213 | 0 | 19 |
| 4 | PASS | 1,232 | 1,213 | 0 | 19 |
| 5 | PASS | 1,232 | 1,213 | 0 | 19 |
| 6 | PASS | 1,232 | 1,213 | 0 | 19 |
| 7 | PASS | 1,232 | 1,213 | 0 | 19 |
| 8 | PASS | 1,256 | 1,237 | 0 | 19 |
| Final (structural hardening) | PASS | 1,258 | 1,239 | 0 | 19 |

| Command | Actual checkout baseline | Final |
| --- | --- | --- |
| `npm run build` | PASS, 39 package projects | PASS, 40 package projects |
| `npm test` | 1,231 registered / 1,212 pass / 19 TODO | 1,258 registered / 1,239 pass / 19 TODO |
| `npm run test:system` | 20/20 pass | 20/20 pass |
| `node scripts/e2e.mjs` | 18/18 offline steps | 18/18 offline steps |
| `npm run typecheck` | PASS, 39 referenced package projects | PASS, 40 referenced package projects |

`npm install --ignore-scripts` succeeded at scaffold and after adding the
existing test-only Solana workspace dependency (zero vulnerabilities
reported by npm). Full final build/test/system/offline e2e/typecheck
chain exited zero. 27 new registered tests, all passing; no removed,
skipped or cancelled tests; the same 19 existing TODO tests remain.
Test count prose regenerated via `node scripts/index.mjs`, run twice
when the counts changed to avoid the known README-generator ordering
issue. The final package index, public package import and whitespace
checks also passed. No live e2e mode, RPC/backfill calls or chain
transaction execution used.

## Licences and reuse choices

Before writing code, performed a bounded search of the existing
repository packages (under ten minutes) for compatible event envelopes,
deduplication, backfill/coverage, persistence, decoders, project/lifecycle
types, holder snapshots and pagination. They provide the relevant
primitives; no external library is needed. Verified root MIT licence
(copyright 2026 Bark) and the existing workspace package manifests.

- MIT `@bark/launch` scaffold conventions.
- MIT `@bark/stream`: envelope, validation, dedupe, ordering, slot gaps
  and missing-slot backfill helper. MIT `@bark/runner`: FileEventStore
  read-only snapshot, existing serialization contract unchanged.
- MIT `@bark/project` and `@bark/lifecycle`: stable project/mint/pool
  identities, evidence reference/policy type and observed launch stage,
  as type-only workspace dependencies.
- MIT `@bark/pumpfun`, `@bark/pumpswap`, `@bark/bags`,
  `@bark/venues`: reference program constants and current account/trade
  decoders, no copied decoder layouts or economic functions in runtime
  projection. Synthetic byte-layout fixtures are tests only. Existing
  Meteora MIT SDK-derived IDL notices in `packages/bags/idl/LICENSE`
  unchanged; no new SDK or code from restricted repositories copied.
- MIT `@bark/api`: paginate/clampLimit/Page. MIT
  `@bark/market-intel`: holder snapshot normalization, explicitly
  truncated. MIT `@bark/solana`: test-only synthetic public address
  encoding (arbitrary byte arrays, no key material).
- New source/tests/docs under repo MIT licence, exclusively Node
  built-ins and existing workspace packages. No third-party runtime
  dependency added, no proprietary/noncommercial/GPL code copied.

## Open TODOs and conservative choices

| Question | Remaining work / unresolved evidence |
| --- | --- |
| Q01 | Bark launch venue choice and provider binding. Registry entries are reference decoders only, not launch policy; `ProjectionPolicy.barkLaunchVenueProgramId` is just an evidence contract. |
| Q08 | Production datastore and consistency/snapshot/concurrency guarantees. `ProjectionReadStore` is interface-only. FileEventStore skips torn lines and dedupes by id; use distinct synthetic stores per chain/commitment. No completeness or reconstruction claim, no storage changes. |
| Q09 | Provider selection per field, freshness and confidence limits/scheme. `FieldObservationPolicy` is an interface only. Freshness threshold is an optional caller input, never a default. No quantitative near-graduation threshold or newness duration assumed; discovery grouping is observed-stage interpretation. No implicit confidence or safety classification. |
| TODO(frontier), no additional question number supplied | DAMM v2 circuit-breaker bitmask: prompt 00 lacked a documented layout in the MIT IDL, so unavailable; await documented decoder support. Existing frontier TODO/test in bags remains. No Block 0 tax calculation, fee application or other money-critical computation introduced. |

Other limits: the explicit fixture binding is not attestation of real
on-chain identity or authorizations. Pool existence, pump curve
completion and a DBC migration flag alone do not prove a linked
graduation or supply migration time. The historical v2 trade-tail
absence is tested; historical v1 TradeEvent decoding was not
revalidated or changed. Some legacy decoder fields have defaults when
absent; the projection selects known fields and surfaces the null
Block 0 extensions unavailable. No coverage guarantee before/after
an observed slot window or within slots. Separate confirmation/finality
tracks never fall back to one another. Pagination stability applies
within the same projection, filters and sort, not across moving ranks.
The existing API helper starts at page one on an unrecognized cursor.
A holder supply fraction is token-account balance coverage, not holder
count coverage or ownership concentration. Trade order uses chain
slot/index, not ingest time; last observed activity never implies
abandonment.

## Files changed

- Workspace wiring: `package.json`, `package-lock.json`, `tsconfig.json`.
- New `packages/projection/package.json`, `packages/projection/tsconfig.json`.
- New projection source: `src/index.ts`, `source.ts`,
  `observations.ts`, `accounts.ts`, `projection.ts`, `coverage.ts`,
  `discovery.ts`, `holders.ts`, `policy.ts` (relative to
  `packages/projection`; all are under `src`).
- New projection tests: `test/scaffold.test.ts`, `test/source.test.ts`,
  `test/projection.test.ts`, `test/discovery.test.ts`,
  `test/fixtures/replay.synthetic.ts`.
- New documentation: `docs/projection.md`, this handoff.
- Generated index/count updates: `README.md`, `docs/package-index.md`,
  `docs/architecture.md`, `docs/research/bark-map.md`,
  `docs/state-of-the-project.md` (also corrected passing-count prose
  and test command comment).

No existing package source, decoder byte layout, txbuilder, execution,
network client, wallet, UI, migration execution or settlement logic was
modified. No secrets, real keys or seed phrases used or added. All new
fixture records explicitly mark `"synthetic": true` in a `.synthetic.`
fixture file or in temporary `.synthetic.jsonl` fixture stores.

## STOP notes and runner handoff

No STOP condition. All eight numbered build/test gates passed; no
command reached three failures, no forbidden capability needed and no
missing required dependency. DAMM v2 circuit-breaker is a conditional
requirement; the unavailable state reflects the known missing decoder
support, not a guess or a blocker. Deferred provider, policy and
datastore choices remain undecided. Final verification passed; runner
may commit the working tree. This is the second completion state
(tests passing), not an independent review or production readiness.

## Harden notes (Codex, 2026-12-04)

Reviewed prompt 05, implementation commit `5b1290a`, later history
through `cedb560` and hardening checkout `04e1b29`. No subsequent
commits changed the projection package itself; the later workspace
additions retained its build/test wiring.

**Tests added (32; all existing tests retained):**

- `packages/projection/test/source.test.ts` (8): sparse and non-array
  snapshots (including custom sources), malformed envelope/payload and
  retry rejection, detached nested holders, exact safe-integer slot
  bounds, exhaustive six-slot subset gap/count checks across chain and
  commitment partitions with retries, torn store lines remaining partial
  coverage and read-only.
- `packages/projection/test/projection.test.ts` (7): stable identity
  across chains/commitments, per-track curve and pool address/program
  consistency, chain-order activity despite nonmonotonic timestamps,
  exact zero and large bigint trades with independent optional evidence,
  unsupported venues/kinds and migration destinations retaining
  unavailable evidence, wrong-kind decoder rejection, detached replays.
- `packages/projection/test/discovery.test.ts` (7): seeded holder
  properties for exact sums/fractions, shared owners and inconsistent
  supply, malformed rows and numeric coercions, millisecond freshness
  boundaries, policy validation for empty results, complete 205-project
  cursor traversal with clamped limits and Unicode ids, malformed
  Unicode id rejection, explicit commitment and sort validation.
- `packages/projection/test/accounts.synthetic.test.ts` (10): DAMM
  untracked/unknown layouts versus exact tracked zero/u64 amounts;
  required decoder prefixes, truncations and discriminators; mint
  mismatches; exact Pump v2 quote/token observations and zero Block 0
  fee; legacy v1 and partial v2 tail fail-closed behavior; historical
  curve extension absence; detached registry definitions.

**Bugs fixed (new regressions failed before the fixes):**

- `packages/projection/src/source.ts:44–47,93–100`,
  `src/projection.ts:188–190`, `src/coverage.ts:32–35`: require actual
  event arrays and validate sparse/malformed entries before folding or
  direct coverage preparation (including retries). The fold now uses
  the same validation in `prepareReplay` instead of validating twice.
- `packages/projection/src/source.ts:45–46`: refuse project ids that
  cannot round-trip through the existing UTF-8 pagination cursor.
- `packages/projection/src/discovery.ts:107–110`: validate caller
  freshness parameters even on an empty projection.
- `packages/projection/src/accounts.ts:24–27,110–118`: the pinned MIT
  DAMM v2 IDL documents tracked token amounts only for layout version 1.
  Mark v0 and undocumented-version amounts unavailable (null plus
  status/reason) rather than exposing raw bytes as balances; v1 amounts
  remain exact observed bigints. No decoder layout or economic change.

**Documented-only / still open:** the upstream historical Pump TradeEvent
v1 decoder's declared body length is 161 bytes, but its common read plus
two u64 fields requires 169 (`packages/pumpfun/src/events.ts:21,95–108,
151–152`). New test pins fail-closed rejection rather than fabricated
trade observations. The shared upstream boolean reader accepts any
nonzero byte as true (`packages/solana/src/bytes.ts:102–104`); decoder
canonicality remains out of scope. The inherited FileEventStore
deserializer can lose precision on malformed numeric JSON amounts before
conversion to bigint (`packages/runner/src/store.ts:43–55`); the
projection cannot recover the original spelling after that conversion.
No upstream decoder or persistence logic was changed. Q01 venue binding,
Q08 store consistency/serialization, Q09 providers/freshness/confidence,
and the DAMM pause-state frontier TODO remain open; no new policy
defaults or safety/exit claims.

**Verification:** refreshed the package index/counts with
`node scripts/index.mjs` (twice), updated passing-count prose, and passed
the index check. `npm run build && npm test && npm run typecheck` passed
across 47 packages: 1,689 registered (up from 1,657), 1,643 passing, 46
unchanged TODO, zero failures/skips/cancellations. Projection tests rose
from 27 to 59. No integration/API/system test changes; system tests are
included in the full suite. No dependencies, secrets, Git writes or
money-moving logic; no existing test weakened. No STOP condition.
