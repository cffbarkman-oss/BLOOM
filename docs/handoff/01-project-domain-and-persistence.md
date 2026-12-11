# 01 — Project domain and persistence

**Date:** 2026-12-03. **Branch:** `build/recon-goal-loop-2026-12` (existing checkout).
**Reference baseline:** `23e37ada`, 1,071 passing tests. **Actual starting HEAD:**
`09f06b7` (prompt 00 committed by the runner), 35 workspaces and 1,087 registered tests
(1,085 passing, two pre-existing TODOs), verified before changing files.

**Status:** code written and tests passing. Neither independent review nor production
readiness is claimed. No live chain, provider or production database validation.

## Steps completed, in order

1. **Scaffold:** created `@bark/project` by following the MIT `@bark/launch` package and compiler
   manifest. Added build, clean, test and root typecheck references; installed the new workspace
   with `npm install --ignore-scripts`, updated the lockfile and regenerated the package index.
   Built with an empty export and a package-entry smoke test. No new runtime dependencies.
2. **Domain types:** separated stable project and creator ids from chain token/pool facts, template
   version, disclosure policy/observations, fixed supply shares, team schedule, funding balances,
   quote/curve/migration/LP evidence, beneficiary and claim references. Defined distinct paper,
   demo, live and event account types, asset-tagged bigint base units, and order, fill, balance,
   obligation and receipt records. Unknown/unavailable/observed states are explicit. No provider
   selection, financial calculation or wallet operation.
3. **Structural validation:** quick preset uses curve/zero team/zero ecosystem/creator buy off as
   explicit requests, not observed data. Required fields and non-removable flags for identity,
   warnings, authority and fees; layout data only, no active markup/script fields. Reject arbitrary
   creator mint/freeze authority, malformed amounts, invalid inventory shares, and missing or
   incompatible path fields. Curve requires curve-state and migration evidence; directPool
   requires pool, quote and LP-control evidence and excludes curve-only fields. References may
   be unknown before launch. Wallet visibility defaults to private. Tests cover accepted and
   rejected structures (four additional regression tests added alongside step 5).
4. **Vesting pilots:** added repository-level `config/team-vesting.json` with preferred (not final)
   pilots of 500 bps / 3-month cliff / 12-month linear, and 1,000 bps / 6-month cliff / 24-month
   linear. Team allocation is a share of fixed supply, not additional issuance. Positive team
   shares require explicit preferred-pilot config; validated integer percentages and matching
   schedule descriptors without computing token or unlock amounts. No pilot is treated as a
   final policy.
5. **Persistence:** defined `Repository<T>`, in-memory and local file-backed implementations
   with append-only revisions, optimistic expected versions, deterministic revision ids and
   injected clocks. Defensive snapshots, lossless tagged bigint codec, private new file mode,
   append-before-memory ordering and strict replay; malformed/torn/out-of-order history fails
   closed. A single shared contract helper runs on both repositories, including project identity
   across token attachment and graduation. Additional file tests cover byte-prefix preservation,
   reopen, corrupt and truncated files, revision tampering, and write failure. PostgreSQL-flavoured
   SQL migrations describe versioned domain record namespaces with uniqueness, predecessor FK and
   mutation guards; no SQL applied and no driver. The reference schema has not been exercised
   against a database. File store is local/single-writer only.
6. **Documentation:** wrote `docs/project-model.md` explaining the domain contract, configuration
   rules, preferred pilots, persistence semantics, evidence, privacy, scope and open decisions.

## Verification record

Each numbered step was followed by a successful `npm run build && npm test` before the next
step. Test-count prose/index were regenerated using `node scripts/index.mjs` when adding tests.

| Step | Build | Test registered | Pass | Fail | TODO |
| --- | --- | ---: | ---: | ---: | ---: |
| Baseline | pass (35 projects) | 1,087 | 1,085 | 0 | 2 |
| 1 | pass (36 projects) | 1,088 | 1,086 | 0 | 2 |
| 2 | pass | 1,088 | 1,086 | 0 | 2 |
| 3 | pass | 1,120 | 1,118 | 0 | 2 |
| 4 | pass | 1,126 | 1,124 | 0 | 2 |
| 5 | pass | 1,137 | 1,135 | 0 | 2 |
| 6 | pass | 1,137 | 1,135 | 0 | 2 |

| Command | Actual checkout baseline | Final |
| --- | --- | --- |
| `npm run build` | PASS, 35 packages | PASS, 36 packages |
| `npm test` | 1,087 registered / 1,085 pass / 2 TODO | 1,137 registered / 1,135 pass / 2 TODO |
| `npm run test:system` | 20/20 pass | 20/20 pass |
| `node scripts/e2e.mjs` | 18/18 offline steps | 18/18 offline steps |
| `npm run typecheck` | PASS, 35 projects | PASS, 36 projects |

The final chain build, full tests, system tests, offline e2e and typecheck exited zero.
Added 50 passing package tests (1 scaffold, 36 structural-validation, 6 vesting,
7 repository including one shared contract invocation per implementation).
No existing tests removed or skipped; zero failures, cancellations or skips; the two TODOs
are pre-existing. `node scripts/index.mjs --check` and `git diff --check` also passed.

## Licences and reuse choices

Before writing code, inspected the existing packages and their MIT manifests and root MIT licence
(Copyright 2026 Bark). The repository already supplies the needed patterns:

- Copied `@bark/launch` MIT package/tsconfig scaffold, not its fee or supply calculations.
- Reused the MIT `@bark/runner` `FileEventStore` pattern (JSONL append and reload; exact decimal
  bigint encoding). It is event/trade-specific, so the generic repository uses a collision-free
  tagged codec and strict replay instead of silently discarding a torn/malformed line. The
  existing store was not rewritten.
- Checked existing `@bark/solana`, `@bark/venues`, `@bark/tokenpage`, `@bark/execution`,
  `@bark/pnl` and `@bark/launch` contracts. Their identity/mode/amount fields are specific to
  wire, venue, trade or current launch logic; they do not supply the stable project identity or
  evidence semantics requested here. New domain-specific interfaces describe data only rather
  than copying or extending unrelated algorithms. Existing packages remain unchanged.
- Standard Node built-ins and the repo's existing TypeScript tooling (Apache-2.0) suffice.
  No third-party library, provider SDK, database package, or runtime dependency was added;
  no external source copied. All named repo packages were present.

## Open TODOs and conservative choices

| Question | Remaining decision |
| --- | --- |
| Q01 | `ProviderBinding` and `QuoteAsset` are intentionally empty interfaces with TODOs. Provider, quote asset and provider integer conventions undecided; no implicit SOL/lamport convention, quote or curve logic. |
| Q03 | `FeeSheet` is an empty interface; fees stored as evidence/reference/disclosure only. Referral comes from Bark's service contribution. The different extra trade take in `@bark/launch` was not imported or extended. |
| Q08 | Production DB and hosting undecided. SQL migrations are reference artifacts; actual deployment, access, recovery, transactional concurrency, domain/reference validation and database repository implementation remain unimplemented. |
| Unassigned (team pilots) | Preferred only; no final vesting policy chosen. Positive allocations must supply a matching preferred config. |
| Unassigned (provider-specific path fields) | Required structural references and disclosure states are defined; provider-specific requirements cannot be invented while Q01 is undecided. |

No authoritative fee, claim, curve, fill, settlement, reconciliation, transaction building,
signing, wallet, on-chain calls, liquidity or migration execution functionality was requested
or exposed. No such operations to stub; open decisions are interfaces only. No UI or server
routes changed. No real private keys, seed phrases or secrets used or added. All new fixtures
have `synthetic: true` and `.synthetic.` filenames; tests use local disposable files.

## Files changed

- Root workspace wiring: `package.json`, `package-lock.json`, `tsconfig.json`.
  npm also synchronized stale dependency edges for existing CLI, execution, integration and server
  manifests in the lockfile; no change to those manifests or new external dependencies.
  (The exact lockfile-only refresh is via npm.)
- New `packages/project/package.json`, `tsconfig.json`.
- New `packages/project/src/index.ts`, `types.ts`, `validate.ts`, `repository.ts`.
- New `packages/project/migrations/001_versioned_records.sql`, `002_append_only.sql`.
- New `packages/project/test/scaffold.test.ts`, `validate.test.ts`, `vesting.test.ts`,
  `repository.test.ts`; `fixtures/project.synthetic.ts`, `fixtures/repository.synthetic.ts`
  relative to that test directory.
- New `config/team-vesting.json`, `docs/project-model.md`.
- Generated counts/index: `README.md`, `docs/package-index.md`, `docs/architecture.md`,
  `docs/research/bark-map.md`, `docs/state-of-the-project.md`.
- This handoff: `docs/handoff/01-project-domain-and-persistence.md`.

## STOP notes and runner handoff

No STOP condition. Two recoverable issues resolved before proceeding: step 1's first pretest
caught the README package table stale after regeneration also modified the test-count prose;
a second index generation repaired it and build/full test passed. Step 4's initial edit command
used the unavailable `python` executable, leaving a compiler argument mismatch; reran the edit
with `python3`, then build/full test passed. No command failed three times.

No staging, commit, push, or branch create/switch attempted; the runner will commit the working
tree on the current branch. All required verification commands passed.

## Harden notes (Codex, 2026-12-04)

Reviewed prompt 01's original diff (`09f06b7..5714e10`), subsequent commits through the
completed recon loop, and `cedb560..HEAD`. The package, vesting config and model document
had no subsequent edits. Entry counts at `08830e9`: 50 project tests, 1,550 workspace tests
(1,504 passing, 46 TODO).

**Tests added (26, all passing; 76 project tests total):**

- `packages/project/test/repository.test.ts` (8): bounded 36-case exact signed bigint and
  nested plain-data round trips across both stores and repeated replay; interleaved history,
  stale retry conflict details and unchanged file bytes, same-value current-version revision;
  unsupported values/versions and invalid clocks leave history intact; UTC calendar and
  fractional precision; malformed envelopes, tagged values, noncanonical decimals, invalid
  UTF-8 and missing newlines; an intervening append during the injected clock for each store;
  relative journal path stability across a working-directory change.
- `packages/project/test/validate.test.ts` (8): missing explicit fields; distinct evidence
  states including observed-empty warnings and no mutation; both paths and all LP-control
  forms; canonical calendar timestamps; strict boolean and text data; rejection of extra
  array metadata and unsupported properties that cannot be preserved by the repository.
- `packages/project/test/vesting.test.ts` (7): all 1,500 eligible integer pilot allocations
  at the combined 10,000 bps boundary and one bps beyond with explicitly valid policy;
  malformed allocations/durations and policy selection; exact bigint supply across 2^53
  and 256-bit boundaries (Number rejected); both asset variants, missing supply fields and
  canonical zero. The new exact-path checks avoid the old combined-allocation test's
  unrelated rejection for omission of a required pilot policy.
- `packages/project/test/types.test.ts` (3): public structural/repository exports, negative
  TypeScript checks for account-mode and event identity, bigint/asset/evidence/disclosure
  types, and storage of distinct unknown, observed-zero and unavailable balance revisions.

**Bugs fixed (new regressions failed before each fix):**

- `packages/project/src/repository.ts:157–160`: recheck the optimistic version after the
  injected clock returns, before persistence, so a same-instance intervening append is not
  followed by a duplicate revision.
- `packages/project/src/repository.ts:193–199`: resolve a relative journal path once at
  construction so later appends use the same file as replay.
- `packages/project/src/validate.ts:48–56,72–86,141–143,209–215`: validate plain enumerable
  record properties and dense arrays without extra metadata, consistent with the storage
  contract; previously some records passed structural validation but could not be stored.
- `packages/project/src/validate.ts:105–115`: reject negative zero for integer/literal
  supply fields, consistent with the repository's existing canonical number contract.

**Documented-only / still open:** no money-critical bug required implementation. Q01/Q03
provider/quote integer conventions and fee sheet remain undecided; team pilots are still
preferred only. Structural validation does not establish evidence truth or authorize launch.
The file repository is still local and single-writer: external changes, loss of complete
rows, multi-instance coordination, log authenticity and crash durability are not guaranteed.
Reference SQL was reviewed but not executed (no PostgreSQL runtime/driver); Q08 must establish
SQL/JS contract parity (including ID whitespace and deterministic revision IDs), transactions,
permissions, payload validation and recovery. No SQL or domain financial logic changed.

**Verification:** `node scripts/index.mjs` and `--check` passed, count prose refreshed.
`npm run build && npm test && npm run typecheck` passed: 1,576 registered, 1,530 passed,
46 unchanged TODO, zero failures/skips/cancellations (47 workspaces). `npm run test:system`
also passed 21/21. No existing tests weakened, dependencies added, secrets used or Git
writes attempted. No STOP condition.
