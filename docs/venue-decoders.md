# Venue read-only decoder inventory and migration identity

Scope: observation of public layouts, not the construction or execution of
instructions. A decoder result is not confirmation of transaction success,
settlement, liquidity protection, authority, or lifecycle finality.

## Inventory at the start of wave2-26

| Module | Existing decoded observations | Missing before this prompt |
| --- | --- | --- |
| [launch-graduation](../packages/venues/src/launch-graduation.ts) | LaunchLab funding progress and eligibility bands from real quote and fundraising target; crossing the target is not migration. | Explicit source-to-successor pool identity. |
| [Raydium LaunchLab](../packages/venues/src/raydium-launchlab.ts) | 429-byte PoolState: status byte, supply, virtual and real reserves, target, base/quote mints and vaults, creator. | Migration-to-CPMM instruction identity. |
| [Raydium CPMM](../packages/venues/src/raydium-cpmm.ts) | 637-byte PoolState: config, creator, ordered token mints/vaults, LP mint and supply, status and creator fee fields. | Initialization observation linking a pool to its ordered mints. |
| [Meteora DBC](../packages/bags/src/index.ts) | VirtualPool 424-byte layout (known prefix accepted): config, creator, base mint/vault, quote vault, reserves, sqrt price, migrated flag, raw migration progress and creator fee fields. | Explicit migration identity; the migrated flag cannot name the successor pool. |
| [Meteora DAMM v2](../packages/bags/src/index.ts) | Pool 1112-byte layout (known prefix accepted): ordered token mints/vaults, liquidity, sqrt price, creator and amount/layout fields. | Initialization observation, and documented pool_status read state. Circuit-breaker bitmask absent from the pinned IDL. |

Existing account decoding and the explicit synthetic migration envelope in
[@bark/projection](projection.md) are separate from raw instruction evidence.
The pinned [Meteora account layout provenance](../packages/bags/idl/README.md)
is MIT, not the Meteora program repository. No Raydium GPL SDK is used.

## New read-only instruction identity decoders

Each consumes the program id, observed slot/signature, raw data bytes and
an already resolved positional account list. Only identity fields and a
pinned layoutVersion are returned; no amounts, fees, balances, instruction
building, signing or transaction submission. Unknown programs,
discriminators, malformed/truncated data/account lists and unrecognized data
tails produce typed `unsupported`, rather than a guessed identity.

| Decoder | Supported route or initialization | Layout source |
| --- | --- | --- |
| `decodeDbcMigration` | DBC migration to DAMM v2 (not DAMM v1 or metadata creation) | MIT DBC SDK 2.0.1, IDL 0.2.2 |
| `decodeDammV2PoolInitialization` | DAMM v2 pool initialization variants in pinned IDL | MIT CP-AMM SDK 1.5.1, IDL 0.2.5 |
| `decodeLaunchLabMigration` | LaunchLab migration to CPMM (not AMM v4) | MIT official Raydium versioned LaunchLab IDL |
| `decodeCpmmPoolInitialization` | CPMM pool initialization variants in pinned IDL | MIT official Raydium versioned CPMM IDL |

Read the [Meteora IDL provenance](../packages/bags/idl/README.md)
and [Raydium IDL provenance](../packages/venues/idl/README.md) for immutable
source revisions, dates, hashes and notices. Only declarative layout excerpts
are retained; no SDK runtime or SDK implementation is imported. Synthetic
fixtures are deliberately not captured transactions, and they cannot
qualify deployed program parity. Native pool mint order is explicitly
labelled and does not determine the project's base/quote orientation.

## Projection identity and pause read state

The [projection contract](projection.md) uses these decoders only within
its synthetic replay boundary. Each commitment independently retains
migration observations and pool links, with explicit evidence.
An observed pool stays unlinked without matching route, curve account,
pool address and mint-pair evidence. Initializer observations must share the
migration slot and signature; pool account evidence must be at or after that
slot. No inference from funding progress,
a native migrated flag or pool existence alone; competing destinations
remain unresolved. The legacy pre-normalized synthetic migration observation
is still distinguishable from decoded instruction evidence.

The DAMM v2 Pool account now exposes the IDL's documented generic
`pool_status` (0 enabled, 1 disabled), with unsupported bytes/layouts
explicitly labelled, rather than treating unknown as enabled. The
circuit-breaker bitmask remains undocumented in the pinned IDL:
[frontier F15](frontier/README.md#f15-small-boundary-items). This field
does not supply action availability, risk, lock or exit evidence. No
[F6 transaction path](frontier/meteora-raydium-transactions.md) or
[F8 migration execution](frontier/migration.md) is enabled.
