# Devnet confirmation of a submitted transaction

`packages/frontier-settlement/src/devnet-send-confirm.ts` adds no persistent state.
The caller supplies the cluster label, public transaction ID and transport.
The cluster check reads the genesis hash first.
Only a devnet match permits the finalized receipt lookup.
That lookup discloses the transaction ID to the configured provider.
The receipt can include public addresses, balances and program logs.
It stays in memory for this call.

The result carries the outcome and forbids retries.
A known outcome includes the slot.
An unknown outcome carries a fixed warning.
No provider text, endpoint or signature appears in the result.
The check never logs or stores the receipt.

The rows cover the unchanged cluster guard and RPC client.
Both remain nonstores. The client exists for one check with retries disabled.

| Store group(s) | Reviewed source | Storage-surface fingerprint |
| --- | --- | --- |
| `nonstore` | `packages/frontier-gates/src/cluster.ts` | `943d984901d6d895-e7656b3db330ff6c-c68de7e233d5496b-bbfab656d1f22481` |
| `nonstore` | `packages/solana/src/rpc.ts` | `c652563ade81e7b5-e8c928c2f40b01f5-8ffd0ece08e98c10-c63a5d1a53399db2` |
