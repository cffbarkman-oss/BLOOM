# Persistence and repository parity (Q08 open)

**Reference only, not a database selection or migration rollout.** The local
stores integrated in waves 1 and 2 are the contract sources. The
[frontier decisions](frontier/decisions.json) still mark Q08 unanswered.
The [F5 store decision](frontier/claims-ledger.md) recommends a relational
ACID store before any payment activation, with serializable reservations,
unique effect IDs, durable outbox and audited roles; single-writer files and
memory are offline prototypes. [F4](frontier/reconciliation.md) and
[F9](frontier/wallet-signing.md) require substantially more than record
uniqueness to establish atomic authority and recovery. This pass adds no
driver, ORM, database host, Docker dependency, SQL adapter or effect path.

## Store map

All paths below are relative to `packages/<package>/` unless linked.
The SQL files are numbered independently per package; each is a standalone
reference migration for one repository/record family. Where historical
`migrations/` SQL exists (project, ledger, community, market), the new
`sql/` is an alternative reference, **not** an upgrade of or additional
migration to apply on top of those tables. The historical SQL remains
unchanged. S112 adds standalone candidate lint and reference inventory tests;
the ordered root baseline and runner are blocked by the change-scope guard.
See [recon SQL migration conventions](sql-migrations.md). Use no track in
production without Q08 and qualified migrations.

| Package / store | SQL reference (in package `sql/`) | Mutation and identity contract | Current contract runs |
| --- | --- | --- | --- |
| [project](../packages/project) versioned repository (project and other typed record namespaces, including evidence records) | [0001_project.sql](../packages/project/sql/0001_project.sql) | Append-only revisions; repository + entity + version, revision ID and append position. Expected-version conflict, not same-input retry success. History by version; latest records in first-entity-insertion order. | Memory, file/reopen |
| [lifecycle](../packages/lifecycle) event log | [0001_lifecycle_log.sql](../packages/lifecycle/sql/0001_lifecycle_log.sql) | Append-only recorded observations, unique log + event ID and launch + idempotency key within log. Exact semantic replay returns existing row; changed input conflicts. | Memory, file/reopen |
| [projection](../packages/projection) pipeline state/checkpoints | [0001_projection_checkpoints.sql](../packages/projection/sql/0001_projection_checkpoints.sql) | Mutable whole-snapshot replacement, unique source/chain/commitment/event observations and source/chain/program checkpoints; ordered registry/windows/records. Checkpoints require backing finalized records. | Dev memory fixture, file/reopen |
| [ledger](../packages/ledger) journal, entitlements, periods, claim receipts | [0001_ledger_records.sql](../packages/ledger/sql/0001_ledger_records.sql) | Append-only recorded facts; ID and optional idempotency key unique **per kind per store**; global append order across kinds. Exact replay no-op, conflicting id/key rejected. No calculation or payout authority. | Memory, file/reopen |
| [community](../packages/community) announcement/chat/moderation journal | [0001_community_journal.sql](../packages/community/sql/0001_community_journal.sql) | Create-only record ID; service-scoped posting idempotency maps to stored ID; hide/reverse new actions. | Memory, file/reopen |
| Community preferences | [0002_preferences.sql](../packages/community/sql/0002_preferences.sql) | Append-only owner/target/kind revisions; same instruction no-op, disable/re-enable new revisions. Latest state is a mutable projection, not overwritten rows. | Memory, file/reopen |
| Community social profiles, wallets, relationships, posts | [0003_social_domain.sql](../packages/community/sql/0003_social_domain.sql) | Create-only event IDs; edits and changes append revisions. Scoped/private projection is not raw journal export. | Memory, file/reopen |
| Social moderation / audit | [0004_social_moderation.sql](../packages/community/sql/0004_social_moderation.sql) | Create-only scoped action IDs, reversals retained; hidden originals not public DTOs. | Memory, file/reopen |
| Social promotional consent | [0005_social_consent.sql](../packages/community/sql/0005_social_consent.sql) | Create-only instruction stream, revision-bound grant/revoke; exact current instruction replay no-op. No permission to publish. | Memory, file/reopen |
| [support](../packages/support) cases and correction/payment **records** | [0001_case_journal.sql](../packages/support/sql/0001_case_journal.sql) | Append-only case revisions, case-local entry identity, expected version; decisions/evidence/corrections retained. No payment approval/execution. | Memory, file/reopen |
| [evidence](../packages/evidence) bundles | [0001_evidence_snapshot.sql](../packages/evidence/sql/0001_evidence_snapshot.sql) | Existing `IntelReader`/bundle is a detached read snapshot, **not a repository**. Reference shape for an individual immutable captured receipt only, with proposed host-assigned receipt-local identity. Durable snapshot/replay/retention policy not selected; no store added. | Snapshot serialization contract; Q08/Q09 owned persistence TODO |
| [market](../packages/market) listing + listing audit | [0001_listing.sql](../packages/market/sql/0001_listing.sql) | Append-only project revisions, distinct review/delist records, terminal listing semantics. | Memory, file/reopen |
| Market search index | [0002_search.sql](../packages/market/sql/0002_search.sql) | Append-only derived snapshot revisions; equivalent rebuild no-op; missing is not empty. | Memory, file/reopen |
| Market private watchlists | [0003_private_watchlists.sql](../packages/market/sql/0003_private_watchlists.sql) | Append-only scoped revisions (mode/account/event/watchlist), duplicate add/remove no-op, empty existing list retained. | Memory, file/reopen |
| Market legacy watchlists | [0004_legacy_watchlists.sql](../packages/market/sql/0004_legacy_watchlists.sql) | Mutable, unscoped legacy map; set replaces and delete removes. Not a private watchlist adapter. | Memory; no file implementation |
| [paper](../packages/paper) simulated receipts | [0001_paper_receipts.sql](../packages/paper/sql/0001_paper_receipts.sql) | Append-only fictional allocation/order/fill/reset records; unique receipt, root creator, order/fill and filled-order identities. Rejections do not append; reset pair requires future atomic commit. | Memory; durable ledger TODO |
| [messaging](../packages/messaging) rooms, membership, requests, messages | [0001_messaging_domain.sql](../packages/messaging/sql/0001_messaging_domain.sql) | Create-only ordered domain event IDs; revisions and logical expiry retain earlier facts. | Memory, file/reopen |
| Messaging moderation and report/audit records | [0002_messaging_moderation.sql](../packages/messaging/sql/0002_messaging_moderation.sql) | Create-only moderation/audit event IDs, ordered reversals/report access; no copied message bodies in access audit. | Memory, file/reopen |
| [alerts](../packages/alerts) liquidity baselines | [0001_liquidity_state.sql](../packages/alerts/sql/0001_liquidity_state.sql) | Mutable checkpoint map scoped to state/mint; reset removes entry, missing observation preserves baseline; cooldown persists. | Memory snapshot, locked file/reopen |
| Alert rule and bounded dedupe windows | [0002_engine_state.sql](../packages/alerts/sql/0002_engine_state.sql) | Mutable in-process state; retained key uniqueness with LRU eviction, not permanent effect idempotency. | Memory; no durable engine adapter |
| Alert delivery log | [0003_delivery_log.sql](../packages/alerts/sql/0003_delivery_log.sql) | Append-only output with physical row identity. Equal calls append separate rows; no event receipt/retry dedupe key in current port. | Buffered writer, file writer; no network channels |
| [server](../packages/server) launchpad request reservation/result | [0001_launchpad_idempotency.sql](../packages/server/sql/0001_launchpad_idempotency.sql) | One append-only namespace reservation and at most one matching completion. Pending for any fingerprint until completion, changed fingerprint then conflicts; no timeout release or raw request storage. | Memory; durable reservation/result restart TODO |

Audit trails are already embedded in the lifecycle, case, listing,
community/social and messaging histories above. No separate authoritative
audit ledger is invented. Structured telemetry logs are redacted diagnostics
with injected sinks, not a repository or an effect/receipt log
([observability](observability.md)). Legacy runner event, gap and label stores
precede this wave-1/wave-2 domain inventory; this pass does not change them.
Protected identity, wallet, execution/order and frontier stores remain outside
this record-only pass; their required durability/authority decisions remain
in the frontier designs and existing [TODO registry](frontier-todos.md).

## Parity contract

Each mapped package has a development-only `test-kit/repository.ts`.
The explicit `@bark/<package>/test-kit` entrypoint exposes its contract(s);
production root exports/behavior are unchanged. Instantiate the kit with a
fresh empty implementation per test, and for durable implementations a new
handle to the same isolated namespace/file. For kits taking an `open`
factory, the first call creates the empty scope, and later calls recover
that scope. For kits with an explicit optional `reopen` factory, supply it
for durable implementations. Example (no SQL adapter is selected):

```ts
import { projectRepositoryContract } from "@bark/project/test-kit";

// The future adapter must supply the existing Repository port and contract
// clock, with a fresh scope each test and genuinely reopened durable state.
projectRepositoryContract({ open: openEmptyRepository, reopen: reopenSameRepository });
```

Memory and file use the **same** assertions: observable identity/order,
exact facts, detached inputs and reads, conflicts/no-ops as appropriate,
history retention, snapshot replacement when allowed, and fresh-handle
reopen for durable implementations. Tests remain offline with synthetic data,
deterministic clocks and temporary files. Existing file-only corruption and
poisoned-handle tests are retained; these kits do not replace them. Memory-only
ports have explicit Q08 TODOs rather than dummy durable adapters or tests
marked pass. Evidence's contract tests serialized snapshots, not SQL
persistence. Projection's dev-only memory implementation is not a new runtime
store. A future SQL implementation must run the full corresponding contract,
including the durable reopen cases, not just mimic a few queries. Current
ports are synchronous (except the alert wrappers); an async DB adapter/port
redesign requires a reviewed equivalent acceptance contract, not blocking
the process or quietly weakening the tests.

## SQL conventions and gate

- Plain reference DDL, PostgreSQL-compatible types, keys and transactions,
  no vendor extensions. The append-only protections use PostgreSQL's
  built-in PL/pgSQL trigger language. All tables have a primary key and
  explicit `-- append-only: <table>` or `-- mutable: <table>` policy.
  Append-only tables have explicit mutation revokes and denial triggers
  for row changes and truncation. Future applications must use separate
  non-owner non-DDL roles; PUBLIC revocation and triggers alone cannot
  protect against an owner/privileged administrator.
- Base units are exact decimal text (including nested domain-codec fields)
  or `NUMERIC(78,0)`, never binary floats or coerced JS numbers. Text is
  necessary where current bigint domains are unbounded. Asset identity,
  precision, canonical bigint spelling, tagged unknown/unavailable evidence,
  opaque strings (including Unicode and escape-preserving encoding), lexical
  timestamp spelling and append order are part of parity. SQL NULL is only
  absence as specified by the port; it must not imply a zero amount or safe
  state. Non-base-unit indicative values such as alert USD display observations
  and fractional seconds are not exact token amounts.
- Uniqueness reflects the actual domain identity, not a new idempotency policy.
  The adapter still compares validated semantic content and distinguishes
  exact replay from conflict, checks expected versions atomically and uses
  the append ordering rather than guessing order from clocks or generated
  IDs. Position allocation and transaction isolation are not implemented here.
- [SQL migration gate](../scripts/migrations-check.mjs) in `npm run check`
  checks both inventories, filenames, PKs, exact amount column types,
  append-only protection text and direct literal mutation statements in
  repository source (including common constant strings/templates). It rejects
  destructive migration statements; mutable tables can be replaced by their
  future repository code. It is a conservative text/AST linter for this
  repository convention, **not** a SQL parser, dynamic-query analysis or
  database test. Generated/dynamic SQL, role grants, query plans, data
  conversion and storage-engine guarantees must be independently exercised.

## Open choices (Q08 and dependent questions)

1. Canonical repository/integration rights, database/version, approved
   driver and its transitive licences, host/region, data ownership, access
   controls and operational responsibility remain unanswered. ACID
   relational is **preferred, not decided**; an event database would need
   equivalent multi-record transaction guarantees; local files remain
   single-writer reference fixtures.
2. Choose exact encodings, collation and identifier mapping, ordering and
   isolation (including conflicting writes from multiple processes), atomic
   version checks/reservations and restart semantics. Qualify migration
   compatibility, constraint behavior, torn-write/crash/failover/rollback
   and backup/restore monotonicity against real storage. Preserve the
   projection records-before-checkpoint two-save boundary; the store port
   accepts a valid whole-snapshot replacement, not autonomous finality.
3. Choose retention, access and legal erasure policy (Q05/Q06), private/public
   projections, redacted diagnostics, encryption and minimal private replay
   evidence. Append-only current journals do not decide legal retention.
   Evidence provider identity, freshness and receipt/replay policy (Q09)
   remain open; no durable evidence adapter is claimed. No real provider
   data, credentials or raw message exports are required by this pass.
4. Real effect admission, durable authority/physical-resource fence,
   reconciliation, reservations/outbox and payout roles require the frontier
   contracts, owner decisions and independent review. SQL uniqueness is
   not proof of settlement, payment, delivery, eligibility or permission.
   Paper is fictional; alert delivery output records send-call output, not
   proven external delivery. Do not substitute these schemas for F3–F10 or
   activate financial effects.

Code written, local tests passing, independent review and production readiness
are four distinct states. This pass establishes only local reference/parity
tests, not executed SQL parity or production readiness.
