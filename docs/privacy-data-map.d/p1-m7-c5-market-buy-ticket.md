# Devnet marketplace buy reviews

The execution group covers the user's in-memory quote and frozen preview.
The preview includes the request ID, mints, input and output amounts,
wallet requirement, slippage, zero Bark fee and expiry limits.
The unsigned ticket also records the check time and block height.

Cancellation or expiry prevents further tickets from that review.
The caller controls the lifetime of returned snapshots.
No new store, transmission or retention rule is introduced.
The storage fingerprint is unchanged.

| Store group(s) | Reviewed source | Storage-surface fingerprint |
| --- | --- | --- |
| `execution` | `packages/orderentry/src/entry.ts` | `19254ba67b300edf-85abe38bf5685f5a-fb78c48aa67a8fff-3a83ea15954f2ce7` |
