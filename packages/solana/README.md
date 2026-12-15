# @bark/solana

## Purpose

Provide low-level Solana byte, address, denomination and read-transport primitives shared by adapters. See [denomination.md](../../docs/denomination.md).

## Public API

The package root resolves to the [public source index](src/index.ts). Representative exports: `ByteReader`, `PublicKey`, `decodeBase58`, `decodeTokenAccount`, `Denomination`, `SolanaRpc` and `LogsSubscriber`.

Account and message readers (pure functions over bytes the caller already holds; none of them reads the network, signs or sends):

| Module | Main exports | What a result means |
| --- | --- | --- |
| [token2022-extensions.ts](src/token2022-extensions.ts) | `readToken2022Mint`, `token2022TransferFeeAt`, `Token2022ExtensionError` | Base mint fields plus the TLV extensions. An extension absent from a successful read was checked and is not there; a refused read is unknown, never "no extensions". Undecoded extension types are listed raw. The caller checks the owner program and keeps the slot. |
| [metadata.ts](src/metadata.ts) | `findMetadataAddress`, `readTokenMetadata`, `readMintMetadata`, `MetadataReadError` | Metaplex `MetadataV1` prefix. A decoded name or symbol is the creator's claim, not a verified identity. |
| [lookup-table.ts](src/lookup-table.ts) | `readAddressLookupTable`, `readAddressLookupTableAccount`, `resolveMessageAccountKeys`, `AddressLookupTableReadError` | Address lookup tables and v0 message account keys. A missing table or an index beyond the snapshot gives `unknown` with every gap, never a partial key list. |
| [compute-budget.ts](src/compute-budget.ts) | `readComputeBudgetInstruction`, `summarizeComputeBudget`, `priorityFeeLamports`, `COMPUTE_BUDGET_PROGRAM_ID` | Compute Budget instructions and the priority fee they set, pinned to Agave v3.0.0 rules. An unknown discriminator is reported as unknown, never guessed. The fee is a network fee; Bark adds nothing to it. |

No export names clash, so the index re-exports every module with `export *`.

## Stability

Private 0.1.0 workspace; Infrastructure/reference primitives; exact integers and explicit denominations do not confer financial authority or live protocol qualification. Tests use local/injected transport. Code and tests do not establish independent review or production readiness.

## Frontier markers

Registered items: F16. Consult the [checked registry](../../docs/frontier-todos.md) for exact source/test sites and the [design index](../../docs/frontier/README.md) for unresolved qualifications.

## Tests

From the repository root, with the locked dev tools installed:

```sh
npm run build && node --test packages/solana/dist/test/*.test.js
```

Offline reference/synthetic tests, including any registered TODOs; no network or real keys required.
