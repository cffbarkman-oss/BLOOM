# Jupiter Router unsigned build inspection

The caller supplies a swap request and an untrusted build.
The payer and Bark fee destinations come from the host.
Public addresses can link an intended trade to a wallet.
Use synthetic inputs on localnet or devnet.

The checker compares a private copy against the request.
It reads instruction bytes and derives the user's token accounts.
Success returns the payer and frozen build to the caller.
Failures expose fixed reasons only. Decoder exceptions stay local.
The fee destination list stays out of the result.

No persistence, cache, logging, transport or telemetry is added.
The caller controls the lifetime of the returned copy.
There is no retention key or subject lookup.

The reviewed Solana helpers hold transient public keys, input bytes
and decoder errors. Their nonstore fingerprints remain unchanged.

| Store group(s) | Reviewed source | Storage-surface fingerprint |
| --- | --- | --- |
| `nonstore` | `packages/solana/src/base58.ts` | `1e0930a3dce76c7f-0230f8ef0b560676-e8e2970d0b680406-d5c7f8b2ffcc7930` |
| `nonstore` | `packages/solana/src/bytes.ts` | `ec5243b920b2fd09-e21ab579861fb7df-3b116965af0fd8b9-ceb4b79fca47d055` |
| `nonstore` | `packages/solana/src/pda.ts` | `d7fe10f64f06ce42-fe2697aad4e841b6-f7493caaa893a970-566bdb37b10c61ae` |
| `nonstore` | `packages/solana/src/public-key.ts` | `b0c82373dbc746a3-2748118364bdbde2-ba6d3c5d87dff626-e50b1f2395a1fd01` |
