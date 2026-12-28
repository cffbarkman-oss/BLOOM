# Order entry preview before signing

`OrderEntry` keeps one frozen preview alongside the user's quote in memory.
Its output amounts, lamport total, slippage and sentence derive from existing quote fields.
Cancellation, expiry and wallet decline clear both objects.
The execution group and its retention policy still apply.

The harness passes the same object between synthetic actions.
It adds no store and its storage fingerprint remains unchanged.

| Store group(s) | Reviewed source | Storage-surface fingerprint |
| --- | --- | --- |
| `execution` | `packages/orderentry/src/entry.ts` | `19254ba67b300edf-85abe38bf5685f5a-fb78c48aa67a8fff-3a83ea15954f2ce7` |
| `nonstore` | `packages/harness/src/service-actions.ts` | `0128310557e6bc2d-69b12da075d7dc19-7d2f84f955f50cd5-7f10ed6f26b5817b` |
