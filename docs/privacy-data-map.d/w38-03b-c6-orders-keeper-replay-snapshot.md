# Keeper replay snapshot

A batch-local WeakMap pairs each caller object with a Map of the fields read from it.
Every field is read once, and a failed read is kept there too.
A Set records unreadable market field names.
All three collections stay in memory for one batch.
The execution group already covers order details and keeper state.
Retention and storage destinations remain unchanged.

| Store group(s) | Reviewed source | Storage-surface fingerprint |
| --- | --- | --- |
| `execution` | `packages/orders/src/keeper.ts` | `b7f33ec2b2f4d631-4764449880837d33-73cf7128bbf05bea-e0ac6bccb74f852d` |
