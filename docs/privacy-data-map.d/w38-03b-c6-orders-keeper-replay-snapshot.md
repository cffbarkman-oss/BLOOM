# Keeper replay snapshot

A batch-local WeakMap pairs caller orders with their captured fields.
A second WeakMap holds shared nested fields and read failures.
A Set records unreadable market field names.
All three collections stay in memory for one batch.
The execution group already covers order details and keeper state.
Retention and storage destinations remain unchanged.

| Store group(s) | Reviewed source | Storage-surface fingerprint |
| --- | --- | --- |
| `execution` | `packages/orders/src/keeper.ts` | `84c29948288a213e-9d998a81b47795fe-28a676ee5ab6fc2c-aab2add30dfc2d23` |
