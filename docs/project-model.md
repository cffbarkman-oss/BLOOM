# Launchpad project model

`@bark/project` is the domain vocabulary, structural configuration validator and local
append-only persistence contract for a launchpad. It does not build transactions, compute
authoritative money amounts, execute launches or decide whether a launch is safe. All tests are
offline with synthetic project data. This is code written and tests passing, not independent
review or production readiness.

## Identity and observations

A `Project.id` is the stable project identity, chosen before a token or pool exists. The
`CanonicalTokenId` and `PoolId` each contain a chain identifier and an address; they are
attached as facts on later revisions of that same project, not as replacements for its id.
A chain identifier is an opaque namespace (include the network when identifying a chain);
no provider, address format, or production network is selected here. The project also carries a
creator id and template version, funding balance evidence, beneficiary instruction, claim receipt
reference and evidence references.

`Evidence<T>` makes three cases explicit:

| Status | Meaning |
| --- | --- |
| `unknown` | No observation established. |
| `unavailable` | Observation unavailable, with a reason. |
| `observed` | Explicit value and a reference (id, source, observation timestamp). |

An observed zero balance, an observed empty warnings list and an unknown balance/warnings list
are different facts. Creation defaults are *configuration requests*, never assertions about
actual on-chain authority, safety, balances, fees, LP custody, or migration. Observations are
not inferred from one another.

## Records and amounts

| Record | Purpose |
| --- | --- |
| `Creator` | Stable creator identity and wallet association evidence. |
| `PaperAccount`, `DemoAccount`, `LiveAccount`, `EventAccount` | Discriminated account types; event accounts also identify the event. The live type is only a data contract, not permission to trade. |
| `Order`, `Fill`, `Balance` | Order intent, observed fill and balance records; account references include mode (and event id where applicable). |
| `BeneficiaryInstruction`, `Obligation`, `Receipt` | Stored beneficiary intent/reference, obligation and receipt evidence; no entitlement, settlement or claim is calculated. |
| `Amount` | Exact `bigint` base units with an explicit `AssetIdentity` including decimals and chain; not a floating-point amount. |

Before token attachment the fixed supply uses a planned project-token identity, not a fabricated
mint. Known chain assets use an opaque chain asset id. This does not decide the quote asset or
integer representation at a provider boundary. Wallet associations are private unless expressly
marked public; `walletVisibility` returns private for omitted visibility. Repositories are internal
storage; they are not a public projection and must not be exposed as one. No key material is in
the account model. There is no wallet operation.

## Configuration

`quickPreset({ identity, fixedSupply })` returns a curve request with zero team and ecosystem
inventory allocation and creator buy off. The caller supplies identity and a positive fixed
supply; no default supply, quote asset, observed balance or fee amount is manufactured.
`validateProjectConfig(input, teamPolicy?)` validates the configuration data (the
`ProjectConfiguration` portion, not the surrounding persisted project metadata or generic
repository envelope). It returns path-specific issues and does not execute anything.

| Path | Required reference/evidence fields |
| --- | --- |
| `curve` | Quote reference, curve-state reference, eventual pool id, migration time, LP control. |
| `directPool` | Quote reference, pool id, LP control; curve-state and migration-time fields are not valid here. |

Each reference field must have an explicit evidence state, even when unknown at configuration
time. No quote, pool or migration is computed, and no provider-specific required parameters are
invented. Evidence timestamps in configuration are UTC ISO strings with milliseconds.

Identity, warnings, authority and fees are mandatory disclosure sections with literal
non-removable flags. The layout data can reorder sections or hide optional content/links only.
No executable layout instructions are accepted. Content, identity and disclosure text are
plain data; structural validation rejects markup, active URI schemes and script-like attributes.
It is not a general HTML sanitizer: any future display must keep these values as inert text.
Requests for creator mint or freeze authority other than `none` are rejected, independent of
any observations of existing authority. Fee disclosure records the sheet reference and description
as evidence; referral is from Bark's service contribution, not an extra trade take.

### Preferred team vesting pilots

The repository-level `config/team-vesting.json` records **preferred, not final** pilots.
The shares are integer basis points of fixed supply (1 bps = 0.01%):

| Percentage cap | Cliff | Linear period |
| --- | --- | --- |
| 500 bps (5%) | 3 months | 12 months |
| 1,000 bps (10%) | 6 months | 24 months |

Team inventory is deducted from the fixed supply, not additionally minted. Store only shares and
schedule descriptions; neither token allocation nor unlock amounts/times are calculated. The
validator checks percentage bounds and that inventory shares fit within the fixed supply.
For a positive team allocation, the caller must explicitly pass the preferred pilot config;
the validator checks the schedule against a supplied preferred pilot and its cap. It does not
silently select a production vesting policy. Quick's zero allocation needs no pilot.

## Persistence

One `Repository<T>` namespace stores a record type with a caller-supplied stable nonempty
`id`. Both `InMemoryRepository` and `FileRepository` implement the same contract:

- `append(value, 0)` creates version 1. `append(value, currentVersion)` adds a new revision.
  Stale versions or creation at an existing id fail with `VersionConflictError`.
- Each revision has a deterministic `revisionId = JSON.stringify([id, version])`, an injected
  UTC ISO clock timestamp (`recordedAt`), and a snapshot value. No randomness or chain calls.
- `get(id)` returns the latest revision or undefined for an absent entity; `history(id)` is
  oldest first; `all()` is the latest revision of each id in first-insertion order.
- Deep copies prevent accidental mutation of history via caller input or returned records.
  Neither implementation offers deletion or in-place update. Both accept the same plain
  data (objects, arrays, strings, booleans, null, finite numbers and bigints); unsupported values
  are rejected. Domain configuration validation is separate from the generic persistence layer.

The file store follows the existing MIT `@bark/runner` `FileEventStore` JSONL append/replay
pattern. The envelope contains id, version, revision id, recorded-at timestamp and encoded
value. The lossless codec uses tagged arrays: `["bigint","123"]` encodes exact decimal bigint,
`["array",[...]]` encodes arrays, and `["object",[[key,encodedValue],...]]` encodes objects.
This disambiguates genuine bigint amounts from decimal strings and ordinary arrays/objects.
Numbers are not used for base-unit amounts. Replay checks envelope, id, revision continuity
and value encoding without generating new timestamps. Malformed or incomplete logs fail closed;
an append error does not advance memory and disables subsequent writes on that instance.
New files are created with owner-only permissions where supported. Do not share a file among
multiple writer instances or processes; this local store is not a durable production database,
access-control system or recovery mechanism.

The plain PostgreSQL-flavoured migrations in `packages/project/migrations/` describe a reference
schema with independent record-kind namespaces (including separate account modes), stable entity
ids, contiguous version references, unique revision ids, stored timestamps and lossless JSONB
payloads. The second migration denies row mutation and truncate. Migrations are SQL artifacts,
not applied by this package; there is no driver. A future implementation must preserve codec and
repository semantics, validate domain payloads and references, implement appropriate concurrency
and permissions, and satisfy the same contract suite.

## Explicit decisions left open

- **TODO(Q01):** `ProviderBinding` and `QuoteAsset` are deliberately empty interfaces.
  Provider, quote asset and provider integer conventions remain undecided; there is no provider
  implementation or provider-specific quote/curve validation.
- **TODO(Q03):** `FeeSheet` is an empty placeholder. Fee sheet, fee rates, service contribution
  and allocation rules are unresolved. No fee math; `@bark/launch`'s existing extra-referral-take
  model is not extended or imported.
- **TODO(Q08):** production database, hosting, permissions, concurrency and durability decisions
  remain open. No database driver or deployment.

The package deliberately does not expose money-computing or executing operations: no authoritative
fee, claim, curve, fill, settlement, reconciliation, signing, wallets, liquidity or migration
execution. The existing lower-level packages were not changed.
