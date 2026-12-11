# Recon SQL migration conventions (Q08 open)

**Standalone offline lint and reference inventory only.** No database engine,
driver, host, connection configuration or deployment is selected. Q08
remains unanswered in [the owner decision register](frontier/decisions.json).
The root migration baseline, runner implementation and runner tests are
deferred by the S112 scope guard. The committed package SQL references
remain unchanged. A passing lint is neither permission to execute DDL
nor evidence of operational qualification.

## Existing references and proposed baseline

The wave-3 [repository parity references](persistence.md) cover 22 package
SQL files and 28 logical tables across twelve recon packages. Their paths
and tables are independently pinned by S112 inventory tests. A future
authorized root baseline should copy their exact SQL bodies in sorted
source-path order, with a global four-digit sequence and lower snake-case
names. Each candidate migration must have these four header lines:

- `-- Purpose: ...` describes the intended schema change.
- `-- Reversible: no` declines an automatic down migration; a reversible
  migration must document the actual safe recovery procedure.
- `-- Down: ...` describes recovery without silently discarding history.
- `-- Source: packages/<package>/sql/<reference>.sql` names the wave-3
  SQL reference for a baseline file.

The proposed baseline would be an alternative to, **not a successor of**,
the eight older per-package `migrations/` files. Do not combine or
double-apply the tracks. Frontier schemas are separate.

The references use PostgreSQL-compatible DDL and PL/pgSQL denial triggers.
Driver neutrality would refer to the eventual runner interface, not full
SQL portability. An adapter must qualify its engine's transaction
boundaries, privileges and constraints. In particular, a privileged role
can bypass ordinary append-only constraints; role tests must verify actual
permissions. No executable down migrations are supplied.

## Offline checks

```sh
node --test --test-reporter=tap scripts/sql-migrations-inventory.synthetic.test.mjs scripts/sql-lint.synthetic.test.mjs
```

The aggregate `npm run check` runs these tests and the unchanged existing
`SQL migrations` gate. The latter checks package and legacy reference
tracks, append-only policy, and static literal repository mutations.

The standalone linter can check an explicitly supplied candidate directory:

```sh
node scripts/sql-lint.mjs --check <candidate-directory>
```

This is not a command to execute migrations. The argument must be provided;
missing or empty directories fail closed. There is no default directory,
and the aggregate does not claim to check the absent ordered baseline.
The linter checks candidate filename and header conventions, explicit
destructive-statement reason markers (`-- destructive: <reason>` directly
before the statement), primary keys, money-like encodings, required table
coverage and named indexes. These are static checks of a restricted SQL
convention, not a general parser or an execution or permission proof.
Synthetic fixtures are tagged `synthetic: true`. The reference inventory
test checks package source paths and table names, not candidate-file
bodies. Once the baseline is authorized, a separate exact-body parity
test must compare every root file to its source.

Base-unit fields use exact decimal text or integer-scale `NUMERIC`, never
binary floating point. Mandatory amount fields are non-null. Existing
ledger and paper record families are discriminated unions: ledger
`amount` and `carried_fraction_millionths`, and paper `base_units` and
`quote_units` are required only for kinds carrying those facts. For these
four fields the lint requires the exact existing kind-dependent
presence constraints and non-null discriminator. Blanket physical
`NOT NULL` would force invented amounts or change the schema. Optional
`alert_rule_state.min_quote_units` is configuration, not an observed
amount; only its exact nullable text declaration beside mandatory
`rule_json` configuration is accepted. SQL absence is not zero. The two
indicative alert USD display observations retain exact non-null
`NUMERIC`. Domain codecs and adapter parity remain necessary.

## Deferred driver-neutral runner contract

An eventual `MigrationRunner` port should expose an ordered applied
history and an operation to apply one migration and record its identity.
A future coordinator should verify the whole inventory before applying
anything. The complete filename and exact UTF-8 file-byte SHA-256
(including headers) should bind identity. Applied history must be the
entire ordered prefix with matching names and hashes. Unknown,
reordered, duplicate, gapped, malformed or drifted history must be
refused. Only the pending suffix may be applied; history should advance
by precisely one row per successful operation. An intact second run
should apply nothing. No automatic retry, down or rebaseline path.

For an eventual Q08 adapter:

- Acquire an exclusive lock for the full history-read and apply sequence.
- Persist identity and checksum atomically with each migration's DDL.
  Qualify the transaction boundary, including existing transaction
  wrappers, and refuse stale or conflicting history.
- Recover uncertain commits under the lock using durable state; never
  advance on an unknowable result. Keep an independently recoverable
  backup and forward recovery plan.
- After application, keep bytes and names immutable. Add consecutive
  migrations rather than rewrites; extend coverage tests and never
  override drifted checksums.
- Execute the [repository contract suites](persistence.md#parity-contract)
  against the selected isolated engine, including reopening, encoding,
  role enforcement, concurrent conflicts, rollback, crash/restart and
  backup/restore recovery. Verify DDL/history atomicity and engine
  compatibility independently.

The runner, fake, and build integration need an authorized Sol prompt
covering the root SQL paths. No operational or financial path is added.
Q05/Q06 retention/erasure, Q08 storage choice and related frontier
qualifications remain open.
