# b68-l2-03-claim-readiness-launch-proof: counted accruals and the launch binding

`ClaimLedger` can now be bound to one launch. The binding holds its network, its launch
id and its mint, and a flag for synthetic evidence.

It also keeps one entry per counted accrual: bucket, transaction signature, event
position, slot and amount. That entry stops the same event from counting twice. Each
bucket has one small record with the oldest counted slot and the slot of its last full
read. It also says whether any amount came in without evidence.

This is accounting history of the fee owner that a policy already names. The existing
`launch-claims` group covers it: mint, entitlement and amount, signature and receipt,
claim status. Entries live in memory with the ledger. None is dropped, in line with
`retain-history`. The readiness view itself stores nothing.

| Store group(s) | Reviewed source | Storage-surface fingerprint |
| --- | --- | --- |
| `launch-claims` | `packages/launch/src/claims.ts` | `579b4d6d5690687a-fbda237e8d7daaa6-8c2716c7604de33f-dbdd765e6b43fbb1` |
