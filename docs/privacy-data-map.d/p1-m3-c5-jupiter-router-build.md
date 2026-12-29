# Jupiter Router build data

`packages/pumpswap/src/jupiter-router-build.ts` is a stateless adapter.
The taker address can link a wallet to a proposed swap.
The injected transport receives that address, both mints, the amount
and optional slippage. The adapter fixes `transactionVersion` at `"0"`.
Use synthetic addresses only.
The adapter supplies no host and opens no network connection.

The caller receives the quote, account addresses and unsigned instructions.
The result includes lookup tables and blockhash metadata. These values live
in the call and its result. The adapter has no cache, log or retention
key. No subject lookup or erasure capability is implied.
Host storage and any future external disclosure need separate review.

## Transient wallet data

The new call path uses `PublicKey` for the taker, mints and instruction
addresses. Each instance holds a temporary byte array.
`Base58Error.input` can contain the entire rejected address.
The adapter discards decoder exceptions and returns fixed error codes.
The rows below record those reviewed `nonstore` boundaries.
Their fingerprints are unchanged. The adapter itself has no storage signals.

| Store group(s) | Reviewed source | Storage-surface fingerprint |
| --- | --- | --- |
| `nonstore` | `packages/solana/src/public-key.ts` | `b0c82373dbc746a3-2748118364bdbde2-ba6d3c5d87dff626-e50b1f2395a1fd01` |
| `nonstore` | `packages/solana/src/base58.ts` | `1e0930a3dce76c7f-0230f8ef0b560676-e8e2970d0b680406-d5c7f8b2ffcc7930` |
