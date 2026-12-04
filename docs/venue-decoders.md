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

## Wave 3 offline source comparison (prompt 53)

The four retained Meteora JSON excerpts compare exactly (metadata,
discriminators, positional roles, argument declarations and complete recursive
type definitions) to the specified IDLs extracted from the two pinned MIT SDK
tarballs. The tarballs were recovered with `npm pack --offline --ignore-scripts`
on this workstation. Both manifest versions and licences, the retained MIT
notice, both pinned tarball SHA-512 integrities, and both raw IDL SHA-256
values matched. Reproduce with
`node scripts/verify-meteora-idls.mjs <local tarball directory>` (manual
offline check, not a cache-dependent CI test), then
`node scripts/meteora-offsets.mjs`.

The following byte-layout table is from the latter JSON field walk after
verifying its inputs against the original SDKs. Offsets are absolute from
the start of the account, including the eight-byte discriminator. Widths are storage widths, not
economic calculations. DBC field names below are under `pool_state`.

| DAMM v2 Pool field | Offset | Width (bytes) | DBC VirtualPool field | Offset | Width (bytes) |
| --- | ---: | ---: | --- | ---: | ---: |
| token_a_mint | 168 | 32 | config | 72 | 32 |
| token_b_mint | 200 | 32 | creator | 104 | 32 |
| token_a_vault | 232 | 32 | base_mint | 136 | 32 |
| token_b_vault | 264 | 32 | base_vault | 168 | 32 |
| liquidity | 360 | 16 | quote_vault | 200 | 32 |
| sqrt_price | 456 | 16 | base_reserve | 232 | 8 |
| pool_status | 481 | 1 | quote_reserve | 240 | 8 |
| creator | 648 | 32 | sqrt_price | 280 | 16 |
| token_a_amount | 680 | 8 | is_migrated | 305 | 1 |
| token_b_amount | 688 | 8 | migration_progress | 308 | 1 |
| layout_version | 696 | 1 | creator_base_fee | 352 | 8 |
| — | — | — | creator_quote_fee | 360 | 8 |

Full account sizes are 1112 and 424 bytes; the known decoded prefixes
end at 697 and 368 bytes respectively. The SDK IDL documents token amounts
only for DAMM layout v1; the projection exposes them as unavailable for v0
and unknown versions. The SDK's pool-wide status documentation does not
qualify swap state, risk, or exit eligibility.

The same field walk gives the following observed-instruction shape
constraints (length includes the discriminator; positions zero-based).
These are read-decoder checks, not transaction construction instructions.

| Observation | IDL prefix role count | Data length (bytes) | Curve role | Pool role | Native mint roles |
| --- | ---: | --- | ---: | ---: | --- |
| `migration_damm_v2` | 25 | 8 | 0 | 4 | 13, 14 |
| `initialize_pool` | 20 | 41, 49 | — | 6 | 8, 9 |
| `initialize_customizable_pool` | 19 | 107, 115, 139, 147 | — | 5 | 7, 8 |
| `initialize_pool_with_dynamic_config` | 21 | 107, 115, 139, 147 | — | 7 | 9, 10 |

The generated JSON also links all positional roles and argument option
branches to the verified source IDL. The decoder tests check these shapes,
including malformed observed prefixes.
The Raydium instruction decoders agree with the checked-in MIT-sourced
excerpts and notice at the documented revisions; this prompt did not
recover the original complete Raydium release files with the pinned
hashes offline. Independent source comparison for those instructions
is therefore **unverified-offline**, and both Raydium instruction and pool
account layouts are **unqualified** in this review. No source without
verified MIT/Apache provenance was used. None of these offline observations
establishes deployed-program ABI parity or authorizes any transaction.
