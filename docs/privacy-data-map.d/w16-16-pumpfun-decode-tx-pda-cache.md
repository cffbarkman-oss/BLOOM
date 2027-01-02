# w16-16-pumpfun-decode-tx-pda-cache: remember derived bonding-curve addresses

`curveAddresses` in `decode-transaction.ts` is a private Map. It holds the pump.fun bonding-curve address of a token mint.
Both are public on-chain addresses in base58, and the curve address is computed from the mint.
No trader, creator, signature, slot, price or amount is kept, and nothing records which transaction asked.
At most 4,096 mints are kept. The least recently traded one is dropped first.
It is in memory only and goes with the process.
No stored field, file or subject is added. So the `indexer` group keeps its fields and its retention key.

| Store group(s) | Reviewed source | Storage-surface fingerprint |
| --- | --- | --- |
| `indexer` | `packages/pumpfun/src/decode-transaction.ts` | `00254e7a04e0cdb1-91c0a97d92ef6e6c-f5d101fb170c0c9b-491a3b0c06921c57` |
