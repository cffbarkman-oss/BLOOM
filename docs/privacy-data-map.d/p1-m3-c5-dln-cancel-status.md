# DLN order status on isolated test chains

`packages/quote/src/debridge-dln-status.ts` sends one order ID in a GET path.
That ID can link wallets, tokens and amounts across chains.
Use synthetic fixtures only. Keep paths and responses out of logs.
The injected transport must isolate the network and reject redirects.
The request sends no quote, wallet list or account classifications.

The host checks chain-specific accounts locally.
Claim readiness requires local evidence keyed by order ID.
The reader compares the source escrow and beneficiary in memory.
Known results contain the ID, status labels, cancellation eligibility and zero Bark fee.
Errors contain a fixed reason and no provider data.
Both paths omit wallets, proofs, raw responses and abort reasons.

There is no persistence or retention key.
The existing `FakeQuoteSource` map holds only scripted quote records.
Neither DLN reader writes to it. Its storage footprint remains unchanged.

| Store group(s) | Reviewed source | Storage-surface fingerprint |
| --- | --- | --- |
| `nonstore` | `packages/quote/src/interfaces.ts` | `1d39f0b466cb3075-6428e9231ca09da8-7f2e42c6260477f3-40a1566345b5e591` |
