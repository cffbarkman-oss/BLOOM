# @bark/bags

## Purpose

Decode observed Meteora DAMM v2 and dynamic bonding curve (DBC) account and instruction identities used by the bags.fm research surfaces.

## Public API

The [package manifest](package.json) identifies the [public source entry](src/index.ts).
`decodeDammV2Pool`, `decodeDbcVirtualPool`, `identifyMeteoraInstruction`, `decodeDbcMigration` and `decodeDammV2PoolInitialization` expose read decoders; malformed or ambiguous data is not trusted.

## Stability

Decoder/reference only. The checked MIT SDK IDLs have local provenance and notice records; their offsets and observed layouts are not evidence of deployed program parity or approval to import runtime SDKs, construct transactions or migrate.

Code written and tests passing are distinct from independent review and
production readiness.

## Frontier markers

Package-specific registered frontier item IDs: F15.
See the [Frontier TODO registry](../../docs/frontier-todos.md) for the exact source, test and fixture
sites and blocker questions, and the [frontier design index](../../docs/frontier/README.md) for acceptance limits.

## Tests

Pinned IDL offsets, synthetic account prefixes, read observations and migration/initialization identities.

From the repository root, with the locked development dependencies installed:

```sh
npm run build
node --test packages/bags/dist/test/*.test.js
```

## Further reading

- [Local IDL provenance and notice](idl/README.md)
- [venue decoders](../../docs/venue-decoders.md)
- [recorded fixtures](../../docs/recorded-fixtures.md)
- [frontier/meteora raydium transactions](../../docs/frontier/meteora-raydium-transactions.md)
