# Keeper replay snapshot

A batch-local WeakMap pairs caller orders with their captured fields.
A Set records unreadable market field names.
Both collections stay in memory for one batch.
The execution group already covers order details and keeper state.
Retention and storage destinations remain unchanged.

| Store group(s) | Reviewed source | Storage-surface fingerprint |
| --- | --- | --- |
| `execution` | `packages/orders/src/keeper.ts` | `c86014630c549661-25a14c728c0cd860-91d712ea46374b3f-dcc40dfdb7776438` |
