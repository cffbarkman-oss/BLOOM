# @bark/solana

## Purpose

Provide low-level Solana byte, address, denomination and read-transport primitives shared by adapters. See [denomination.md](../../docs/denomination.md).

It also holds two read-only readers for the devnet rehearsal.

## Public API

The package root resolves to the [public source index](src/index.ts). Representative exports: `ByteReader`, `PublicKey`, `decodeBase58`, `decodeTokenAccount`, `Denomination`, `SolanaRpc` and `LogsSubscriber`.

Account and message readers (pure functions over bytes the caller already holds; none of them reads the network, signs or sends):

| Module | Main exports | What a result means |
| --- | --- | --- |
| [token2022-extensions.ts](src/token2022-extensions.ts) | `readToken2022Mint`, `token2022TransferFeeAt`, `Token2022ExtensionError` | Base mint fields plus the TLV extensions. An extension absent from a successful read was checked and is not there; a refused read is unknown, never "no extensions". Undecoded extension types are listed raw. The caller checks the owner program and keeps the slot. |
| [metadata.ts](src/metadata.ts) | `findMetadataAddress`, `readTokenMetadata`, `readMintMetadata`, `MetadataReadError` | Metaplex `MetadataV1` prefix. A decoded name or symbol is the creator's claim, not a verified identity. |
| [lookup-table.ts](src/lookup-table.ts) | `readAddressLookupTable`, `readAddressLookupTableAccount`, `resolveMessageAccountKeys`, `AddressLookupTableReadError` | Address lookup tables and v0 message account keys. A missing table or an index beyond the snapshot gives `unknown` with every gap, never a partial key list. |
| [compute-budget.ts](src/compute-budget.ts) | `readComputeBudgetInstruction`, `summarizeComputeBudget`, `priorityFeeLamports`, `COMPUTE_BUDGET_PROGRAM_ID` | Compute Budget instructions and the priority fee they set, pinned to Agave v3.0.0 rules. An unknown discriminator is reported as unknown, never guessed. The fee is a network fee; Bark adds nothing to it. |

Readers for the [devnet rehearsal](../../docs/bark/backend/DEVNET-E2E-REHEARSAL.md), steps D9 and D11. Each calls only the read function the caller injects. The caller owns the transport, the endpoint and the cluster check. Neither one signs, sends or holds a key. Devnet and localnet only.

| Module | Main exports | What a result means |
| --- | --- | --- |
| [receipt-replay.ts](src/receipt-replay.ts) | `replayReceipts`, `RECEIPT_READ_CONFIG`, `ReceiptReplay`, `ReceiptRow` | Rehearsal step D9. Replays one wallet's lamport balance through the run's transactions, in order. Each transaction is read at finalized commitment. Each row holds lamport and token deltas, invoked programs and the Bark fee leg. `matched` means every check held. `unmatched` means the evidence contradicts the run. Examples: a balance gap or an operation out of order. A program outside the allowlist adds stop S2. A non-zero Bark fee leg adds stop S11. `unknown` means missing, unreadable, unfinalized or incomplete evidence. It is never matched. An unknown fact is `null`, never 0 or an empty list. A contradiction outranks missing evidence. The replay checks the balance chain, not completeness. Listing the wallet's signatures stays the caller's check. Signatures are not verified: the reply is the node's claim. The Bark fee leg sees only Bark-held balances. A fee a venue keeps until a later claim is not in it. |
| [outcome-observer.ts](src/outcome-observer.ts) | `observeOutcome`, `readBalanceSnapshot`, `OutcomeReadError`, `MAX_WATCHED_ACCOUNTS` | Rehearsal step D11. Collects the finalized expiry, status and balance proofs. It serves a transaction whose outcome was lost. The result is exactly what [`recoveryVerdict`](../../scripts/frontier/devnet-e2e-rehearsal.mjs) takes. The observer decides nothing. Expiry alone is never proof. An undefined field is a proof not established. It never means `null` (not found) or `false` (unchanged). A failed read rejects with the caller's own error. A malformed reply throws `OutcomeReadError`. Neither is ever read as "nothing there". It needs a recent-blockhash transaction, never a durable nonce. Take `readBalanceSnapshot` before signing. |

No export names clash. The index re-exports most modules with `export *`. The two rehearsal readers are exported by name instead. So a new helper in either one stays internal until the index lists it.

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
