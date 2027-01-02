# Devnet transaction transport

`packages/frontier-localnet/src/devnet-tx-transport.ts` adds no storage surface.
The adapter supplies the endpoint's public genesis hash for each attempt.
Only the devnet check can release signed bytes to that adapter.
The copy covers only the caller's byte view.
The transport compares the first signature with the confirmation in memory.
Results contain only a status and, on refusal, a fixed reason.
Neither signed bytes nor provider diagnostics enter logs or persistent storage.
The transport has no access to signing keys.

The rows record the existing dependencies reviewed for this data flow.
The cluster guard and base58 codec retain their current `nonstore` fingerprints.
The new module has no storage signals or retention policy.

| Store group(s) | Reviewed source | Storage-surface fingerprint |
| --- | --- | --- |
| `nonstore` | `packages/frontier-gates/src/cluster.ts` | `943d984901d6d895-e7656b3db330ff6c-c68de7e233d5496b-bbfab656d1f22481` |
| `nonstore` | `packages/solana/src/base58.ts` | `1e0930a3dce76c7f-0230f8ef0b560676-e8e2970d0b680406-d5c7f8b2ffcc7930` |
