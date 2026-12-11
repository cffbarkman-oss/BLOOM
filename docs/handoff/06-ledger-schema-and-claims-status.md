# 06 — Ledger schema and claims status

**Result: DONE — code written and tests passing (state 2 of 4).**
This is a record/storage/query scaffold. It is not independently reviewed
or production-ready. It does not calculate authoritative fee splits, holder
weights, carry, entitlement, eligibility, settlement, conversion, claim
charges, boosts or revenue. The current branch
`build/recon-goal-loop-2026-12` was left unchanged. The runner owns the commit
and push; no branch creation/switch, staging, commit or push was attempted.

## Steps completed (in prompt order)

1. **Scaffold:** MIT `@bark/ledger`, strict ESM, launch-style workspace
   package/tsconfig, root build/clean/test/typecheck wiring and npm lockfile.
   Type-only re-exports of `@bark/launch` ClaimLedger, FeeRoute, FeeBucket
   and existing rewards program types. No runtime invocation of those
   packages' monetary functions. Type-only devDependencies also permit
   reuse of `@bark/project` project/asset/evidence identities. Generated
   index and smoke test; all reused packages already existed.
2. **Types:** four opaque nominal readonly fund-class amount objects
   (UserFunds, RestrictedProgrammeFunds, BeneficiaryLiabilities,
   BarkOperatingMoney) with separate brands and asset/base-unit amounts.
   Used objects rather than branded bigint primitives to prohibit direct
   cross-class addition. Compile-time `// @ts-expect-error` assertions
   cover assignment, addition and missing brands. Added JournalEntry,
   Entitlement, AccrualPeriod, ClaimRequest, ClaimReceipt,
   BeneficiaryInstruction, SplitDirection and evidence/reference types.
   Carry is expressed in bigint millionths of a base unit; creator-share
   instruction fractions in millionths of a whole (milli-basis points).
   No carry, rounding or routing calculation.
3. **Reference SQL:** PostgreSQL-flavoured migrations for four append-only
   tables with primary keys, unique journal and receipt idempotency keys,
   exact decimal-text amount/carry columns, evidence data and triggers
   denying UPDATE, DELETE and TRUNCATE. Mutation privileges revoked
   from PUBLIC. Static declaration tests pass; the reference SQL has
   not been applied to a database and there is no DB adapter.
4. **Stores:** shared `LedgerStore`/`LedgerReadStore` contract, memory
   and single-writer file-backed JSONL implementations. Record-only
   append, exact replay no-op, conflicting per-kind ID or idempotency
   key rejected, detached snapshots, bigint round trips, strict shape
   checks, no update/delete/balance APIs. File reopen refuses malformed,
   torn, duplicate or invalid UTF-8 records rather than skipping them.
   Failed append poisons reads/writes until valid reopen; persists before
   advancing in-memory history. Both stores pass the same contract tests,
   with file restart and byte-preservation regressions. No production
   durability/concurrency promise or payment idempotency claim.
5. **Status:** injected read-only query exposes `claimStatus(projectId,
   beneficiary)` and a standalone helper. Selects only exact-scope journal
   facts and raw receipts in append order with their own evidence state.
   No matched record is unknown; failed read is unavailable; observed
   means presence of records, not verified underlying evidence or payout.
   Entitlement/period records never imply claimability. No sums or
   balance default. A supplied observed zero remains only the record's
   own amount.
6. **PREFERRED config:** 24-hour holder period, 7-day split-change
   notice, 30-day charity replacement, USD 5 threshold, 2% claim charge
   cap, boost cap lesser of USD 1,000 or 5% of eligible programme funds
   per project per 30 days. Exact USD cents and integer bps, marked
   PREFERRED, strict shape/range/unit validation only; no calculations.
7. **Fail-closed stubs:** accrue, settle, splitCreatorShare and
   holderWeights throw `NotImplementedError("TODO(frontier)")`; canClaim
   denies even with recorded facts and separate consent. Pay the owed
   asset, conversion disabled by default with separate consent shape.
   NativePayoutWithTopUpStrategy is interface-only Option 2 (TODO(Q03)).
   No campaign budget; explicit disabled zero funding source has no
   spending authority. Seven TODO tests name the requested invariants;
   they are not passing checks of financial correctness.
8. **Docs:** `docs/ledger.md` documents record types, representation,
   storage/SQL limits, query semantics, PREFERRED policy and deferred
   invariants. Updated generated package/test counts and state-of-project
   test summary. Final structural guard rejects negative-zero asset
   decimal metadata so file normalization cannot change record replay
   equality (covered by the shared suite).

## Verification record

Prompt baseline: commit `23e37ada`, **1,071 passing tests**. Actual
starting checkout: `5b1290a` (prompts 00–05 committed, 40 packages).
Before writing files, ran baseline build, full tests, system tests,
offline e2e and typecheck; all passed. Ran `npm run build && npm test`
after **each numbered step**, without moving to the next step until both
exited zero. Regenerated package index before each gate (twice for the
existing README-generator ordering behavior).

| Gate | Build | Registered tests | Pass | Fail | TODO |
| --- | --- | ---: | ---: | ---: | ---: |
| Actual baseline | PASS (40 projects) | 1,258 | 1,239 | 0 | 19 |
| 1 | PASS (41 projects) | 1,259 | 1,240 | 0 | 19 |
| 2 | PASS | 1,260 | 1,241 | 0 | 19 |
| 3 | PASS | 1,262 | 1,243 | 0 | 19 |
| 4 | PASS | 1,267 | 1,248 | 0 | 19 |
| 5 | PASS | 1,271 | 1,252 | 0 | 19 |
| 6 | PASS | 1,274 | 1,255 | 0 | 19 |
| 7 | PASS | 1,284 | 1,258 | 0 | 26 |
| 8 | PASS | 1,284 | 1,258 | 0 | 26 |
| Final | PASS | 1,284 | 1,258 | 0 | 26 |

| Command | Actual checkout baseline | Final |
| --- | --- | --- |
| `npm run build` | PASS, 40 package projects | PASS, 41 package projects |
| `npm test` | 1,258 registered / 1,239 pass / 19 TODO | 1,284 registered / 1,258 pass / 26 TODO |
| `npm run test:system` | 20/20 pass | 20/20 pass |
| `node scripts/e2e.mjs` | 18/18 offline steps | 18/18 offline steps |
| `npm run typecheck` | PASS, 40 referenced projects | PASS, 41 referenced projects |

`npm install --ignore-scripts` succeeded at scaffold; final
`npm install` also succeeded (npm reported zero vulnerabilities).
Dedicated compiled ledger suite: **26 registered, 19 pass, 7 TODO,
0 failures**. Store contract passes for both implementations. No removed
tests, skips or cancellations. All five final commands, generated index
check and `git diff --check` passed. No live e2e mode, RPC/backfill calls,
database deployment or chain transaction execution used.

## Licences and reuse choices

Before writing code, ran a bounded (under ten minutes) search of existing
repository packages and their manifests for reusable records, evidence,
append-only stores, claim/route and reward types. All inspected workspace
packages and the root licence are MIT (Copyright 2026 Bark).

- Reused MIT `@bark/launch` scaffold, ClaimLedger/FeeRoute/FeeBucket names
  and MIT `@bark/rewards` CashbackProgram, PreciseCashbackProgram,
  ReferralProgram and CreatorFeeSchedule **as types only**. The existing
  mutable ClaimLedger and reward calculations were unsuitable as storage
  or authoritative policy here and were neither copied nor invoked.
- Reused MIT `@bark/project` AssetIdentity, ProjectId, Evidence,
  EvidenceReference and Timestamp as types and its PostgreSQL
  append-only trigger/file-storage conventions. Its general repository
  supports multi-version records and has no independent idempotency-key
  uniqueness per record kind; using it as a runtime dependency would
  introduce a new runtime edge. The ledger's narrow four-record codec
  and store use Node built-ins instead, not a rewritten general
  repository or modified existing package.
- Evaluated MIT `@bark/runner` FileEventStore and `@bark/labels`
  FileLabelStore. These are domain-specific and can skip torn/malformed
  records, which is unsuitable for a strict ledger log; auth/execution
  stores include replacement paths. JSONL convention only; no runtime
  use or changes to those packages.
- No external package required; strictly no new runtime dependencies
  (ledger manifest dependencies is empty). Local type-only devDependencies,
  Node built-ins and repo MIT-licensed new source/tests/docs. Root MIT
  notice retained. No third-party, noncommercial, GPL, proprietary,
  leaked or restricted SDK code copied.

## Open TODOs and conservative choices

| Question | Remaining work (not implemented) |
| --- | --- |
| Q03 | Authoritative fee sheet and waterfall, creator-share split destinations/eligibility, rounding/carry, holder accrual terms, notice/charity replacement, native-vs-converted payout consent, charge/threshold/boost enforcement, exact funding of fallback Option 2. PREFERRED settings and shape only. No campaign budget, explicit disabled source, no implicit funding. |
| Q08 | Production datastore, per-record/claim transaction isolation, concurrency, cross-instance uniqueness, durability/fsync, audit/tamper-resistance, permission and role controls, recovery/backup and SQL adapter/testing. File store requires one writer and no out-of-band file mutation. |
| Q09 | Evidence sources, completeness, freshness/confidence and binding policy. Claim status is recorded presence only; unknown beneficiary mapping is not a match. It is not attestation or authorization. |
| Q01 | Provider and asset identity binding; existing domain type used without assuming a quote/settlement provider or currency. |
| TODO(frontier), no additional question number supplied | Authoritative implementations of accrue, settle, splitCreatorShare, holderWeights, canClaim and all seven rule tests below. |

The seven deferred rules are: debits equal credits per asset; no fund class
goes negative; splits apply only to the creator's share; a sale after
accrual never reduces an earned entitlement; replaying a claim pays once;
no ledger operation touches protected LP principal; gross fees and
restricted funds never count as operating revenue.

Record IDs and idempotency keys are table/kind-scoped like the reference
SQL. No global or cross-table idempotency/settlement policy assumed.
References may be supplied out of order; the store does not invent
missing references, validate economic correctness or enforce business
period length. Claims status includes raw receipt facts but no entitlement
records or authoritative claim status/authorization. Explicitly observed
zero is retained; no record is unknown. Zero funding is a deliberate
disabled policy exception, never an inferred external balance.
The finer-than-bps representation is not a final precision or rounding
decision. No independent review, production readiness, solvency,
settlement or LP-principal protection guarantee is made.

## Files changed

- Workspace wiring: `package.json`, `package-lock.json`, `tsconfig.json`.
- New package: `packages/ledger/package.json`, `tsconfig.json`.
- Source (under `packages/ledger/src`): `index.ts`, `types.ts`,
  `codec.ts`, `store.ts`, `status.ts`, `config.ts`, `stubs.ts`.
- Migrations (under `packages/ledger/migrations`):
  `001_records.sql`, `002_append_only.sql`.
- Tests (under `packages/ledger/test`): `scaffold.test.ts`,
  `types.test.ts`, `schema.test.ts`, `store.test.ts`,
  `status.test.ts`, `config.test.ts`, `stubs.test.ts`,
  `fixtures/records.synthetic.ts`.
- Preferred planning configuration: `config/ledger.json`.
- Documentation: `docs/ledger.md`, this handoff.
- Generated index/test-count updates: `README.md`, `docs/package-index.md`,
  `docs/architecture.md`, `docs/research/bark-map.md`,
  `docs/state-of-the-project.md` (also updated passing/TODO prose).

No existing package source, on-chain code, wallet, payments, UI or
money-critical implementation touched. No real private keys, seed phrases,
secrets or mainnet transactions created, handled or used. New record
fixtures explicitly mark `synthetic: true` in a `.synthetic.` fixture file;
temporary file-backed fixture logs are named `ledger.synthetic.jsonl`.

## STOP notes and runner handoff

No STOP condition: all eight required gates and final verification passed
on the first attempt; no missing required package, contradictory
requirement or forbidden capability needed. The unresolved policy,
datastore and evidence choices above remain deferred, not guessed.
Handoff is ready for the unattended runner to commit the working tree.
Only state 2 (tests passing) has been reached.
