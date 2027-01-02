# p5-m2-c4-launch-claim-readiness-view: recorded claim payments

`ClaimLedger` now keeps one entry per released claim. It holds the amount. A proven
payment adds its network, signature and slot. A set of the recorded signatures stops
one transaction from proving two claims.

This is payment history of the fee owner that a policy already names. The existing
`launch-claims` group covers it: entitlement and amount, signature and receipt,
claim status. Entries live in memory with the ledger. None is dropped, in line with
`retain-history`. The readiness view itself stores nothing.

| Store group(s) | Reviewed source | Storage-surface fingerprint |
| --- | --- | --- |
| `launch-claims` | `packages/launch/src/claims.ts` | `bf3cd8ee685f1ed6-e465bbef72e5ffbc-dd210842d32c5ba1-4bfd7afc194fe9d9` |
