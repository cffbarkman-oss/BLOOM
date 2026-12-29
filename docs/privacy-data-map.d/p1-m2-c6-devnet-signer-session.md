# Devnet signer session

`packages/frontier-wallet/src/devnet-signer-session.ts` holds one preview in memory.
It copies the transaction message, including public addresses and lamports.
The session drops that reference when signing starts.
Only the active call keeps the message, blockhash and network fee.
The injected fee reader receives a copy of the unsigned message.
The caller supplies the signing capability for that call.
The wallet retains its own key material.
Only a verified signature leaves the session on success.
Errors omit provider details. Nothing is logged, persisted or broadcast.

The new module adds no storage surface.
The row records the unchanged signer boundary reviewed here.
The devnet payer matches the public pin in `keys.ts`.
The session never opens a key file or invokes the CLI.
Offline tests use a separate synthetic payer.

| Store group(s) | Reviewed source | Storage-surface fingerprint |
| --- | --- | --- |
| `nonstore` | `packages/frontier-gates/src/keys.ts` | `d416c956d93328a3-d4e6d5ff963bb0ac-e6bc81c258456a98-040ce67465dc236b` |
