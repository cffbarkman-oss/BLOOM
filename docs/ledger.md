# Ledger record and claims-status contracts

`@bark/ledger` is a storage and disclosure scaffold for local/simulated data, not an
accounting, entitlement or payment engine. It records what an upstream producer
supplies. A stored record is not proof of completeness, authorization, correct
classification, sufficient funds or a completed payment. The package is at
the tests-passing stage only; no independent review or production readiness
is asserted.

## Records and units

The four nominal, readonly amount objects are `UserFunds`,
`RestrictedProgrammeFunds`, `BeneficiaryLiabilities`, and
`BarkOperatingMoney`. Each has its own opaque class brand, explicit asset
identity and bigint base units. Unlike branded bigint primitives, the objects
cannot be added directly or assigned across classes in TypeScript. There is
no cross-class arithmetic or constructor that confers financial authority.
Explicitly extracting a raw bigint is not a proof of compatible funds or assets.

| Record | Stored facts (not calculated) |
| --- | --- |
| `JournalEntry` | ID, project, debit and credit account IDs and fund classes, asset identity, exact bigint amount, idempotency key, beneficiary evidence and record evidence |
| `Entitlement` | ID, project, beneficiary, accrual period, owed asset and supplied bigint amount, carried fraction, evidence |
| `AccrualPeriod` | ID, project, supplied start/end UTC timestamps, evidence |
| `ClaimReceipt` | ID, project, beneficiary, claim request reference, reported payment asset and exact amount, idempotency key, evidence |
| `ClaimRequest` | Request ID/key, project, beneficiary/instruction, owed asset and requested amount, separate conversion consent evidence (shape only) |
| `BeneficiaryInstruction` | Project, beneficiary, owed asset, destination reference and evidence (shape only) |
| `SplitDirection` | Creator-share source, beneficiary instruction reference, supplied share in millionths of the creator share, evidence (shape only) |

All four stored record kinds carry a caller-supplied recorded timestamp.
Asset identity, project identity and evidence reference types come from
`@bark/project`. Asset identities distinguish project tokens from chain
assets; neither a matching display symbol nor a dollar-equivalent amount
makes two assets interchangeable. The amount is an integer in the specified
asset's base units. A carried fraction is a bigint count of **millionths of one
base unit**, allowing storage below one base unit. Split-share precision is
millionths of a whole (milli-basis points). These are representation choices,
not allocation, rounding, quantization, period-boundary or carry rules.
The store will not normalize or use amounts to infer a balance.

Evidence is explicit: `observed` with a reference, `unknown` without an
observation, or `unavailable` with a reason. Evidence is supplied rather than
verified by this package. Unknown is not zero, safe, settled, or false.
Synthetic records are marked `synthetic: true` and checked-in fixtures live
in files with `.synthetic.` in the name.

Existing `@bark/launch` `ClaimLedger`, `FeeRoute` and `FeeBucket` and
`@bark/rewards` program types are re-exported **as types only**. The existing
claim balance, route and rewards calculators are neither imported at runtime
nor invoked.

## Append-only storage

`LedgerStore` extends the read-only `LedgerReadStore`. It has two operations:

- `append(record)` records the supplied structurally valid record. It returns
  `"appended"` for a new record, `"duplicate"` for an exact replay of an
  existing record, and throws `RecordConflictError` for a different record
  reusing a record ID or idempotency key. Uniqueness is **table/kind local**,
  across projects within that kind; the same key in a journal entry and a
  receipt is not assumed to mean the records are equivalent.
- `records()` returns detached snapshots in append order. No update, delete,
  balance, aggregation, settlement, entitlement computation, or claim
  execution API exists.

`InMemoryLedgerStore` and `FileLedgerStore(path)` share a contract suite.
The file implementation is append-only UTF-8 JSONL, with decimal strings at
the explicit bigint positions, decoded back to bigints on reopen. It validates
record shape and evidence states, rejects malformed/torn/duplicate persisted
lines (no silent skipping), writes before updating memory, and refuses both
reads and writes after a failed file append until a valid reopen. Record
references are retained without an assumed insertion order or referential
settlement policy. Signed integers and supplied periods are stored as facts;
validation is about representation, not validity of economic events.

This is a **single-writer** local store: no coordination across processes or
instances, external file mutation, database transactions, fsync guarantees,
tamper-proofing, migrations or recovery/repair procedures are implemented.
A successful append or uniqueness check cannot establish exactly-once
payment. Use one writer per file, with read operations through that same
instance. TODO(Q08): production datastore, transaction isolation, durability,
access controls, integrity, backups and audit/recovery policy.

`packages/ledger/migrations/001_records.sql` and `002_append_only.sql`
are PostgreSQL reference SQL: four append-only tables, primary keys,
unique journal/receipt idempotency keys, exact decimal-text amount and
carry columns, and triggers refusing UPDATE, DELETE and TRUNCATE. The
reference schema also revokes mutation privileges from PUBLIC. No SQL
adapter, database execution or deployment has been selected. The schema
declarations are checked statically in offline tests; live database
behavior and privileged administration are not verified. A production
adapter must preserve the domain validation and uniqueness contract.

## Read-only claim status

Inject a `LedgerReadStore`:

```ts
const query = createClaimStatusQuery(store);
const status = query.claimStatus(projectId, beneficiary);
```

The equivalent standalone function is
`claimStatus(store, projectId, beneficiary)`. Result states:

- `unknown`: no matching journal or receipt record. A journal with an
  unknown or unavailable beneficiary mapping is not matched to any person.
  A stored entitlement or accrual period alone does not establish claim
  status.
- `unavailable`: the store cannot supply records.
- `observed`: recorded presence, with the matching journal entries and raw
  receipts in append order. Each fact retains its own evidence state and
  asset identity; an observed zero in a supplied record remains that
  record's reported amount. This does **not** assert that the fact's
  underlying evidence is observed, a payment completed, or an entitlement
  exists. No claim balance, claimability, sum, conversion, charge, top-up or
  net entitlement is returned.

The query is read-only, scoped to exact project and beneficiary
identities, and returns detached data. No authorization or identity binding
is inferred. TODO(Q09): the source, coverage, confidence and freshness
policy for authoritative evidence.

## PREFERRED policy values (not final)

`config/ledger.json` contains the following planning values. The loader
checks the explicit PREFERRED marker, required fields, units and integer
ranges. There is no rate composition, timing enforcement, USD conversion,
threshold eligibility, charge or cap calculation.

| Setting | PREFERRED value |
| --- | --- |
| Holder accrual period | 24 hours |
| Split-change notice | 7 days |
| Charity replacement notice | 30 days |
| Claim threshold | USD 5 (500 cents) |
| Claim charge cap | 2% (200 bps) |
| Boost cap | Lesser of USD 1,000 (100,000 cents) or 5% (500 bps) of eligible programme funds, per project per 30 days |

Pay the asset owed; conversion needs a separate consent reference and
is off by default. No consent, funding, conversion or payment path is
implemented. Fallback Option 2 is an interface only:
`NativePayoutWithTopUpStrategy` describes a native payout plus exactly
funded top-up, without performing or validating either (TODO(Q03)).
There is no campaign budget. `NO_FUNDING_SOURCE` deliberately reports
disabled and zero available units in the requested asset because no
funding source is enabled, not because an external balance was inferred.
Unknown or unavailable availability in any future source is not zero
and cannot authorize a top-up.

## Fail-closed frontiers

`accrue`, `settle`, `splitCreatorShare`, and `holderWeights` throw
`FrontierPendingError` (legacy export: `NotImplementedError`) with item F5 and message `TODO(frontier: F5)` without calculating anything.
`canClaim` always denies, including when a receipt or consent is
recorded. This deliberate denial is not a statement about a user's
earned entitlement.

The following seven named rule tests remain TODO until authoritative
logic is written and independently reviewed:

1. Debits equal credits per asset.
2. No fund class goes negative.
3. Splits apply only to the creator's share.
4. A sale after accrual never reduces an earned entitlement.
5. Replaying a claim pays once.
6. No ledger operation touches protected LP principal.
7. Gross fees and restricted funds never count as operating revenue.

TODO(Q03): fee sheet and waterfall, eligibility, beneficiary routing,
fractional carry, charge/boost policy, exact funding of Option 2 and
native-versus-converted payouts. TODO(frontier: F5): authoritative holder
weighting, accrual, split and settlement machinery and the seven invariants.
TODO(Q01): provider/asset binding remains deferred. No LP principal
protection guarantee, no complete ledger or payout authority exists today.
No on-chain code, wallets, payments, UI, secrets, or external runtime
dependencies were added.
