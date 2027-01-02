# Devnet marketplace receipt review

No registered protected region changes. The approval table stays empty.

`packages/ledger/src/devnet-trade-receipt.ts` requires two observations.
The host supplies the result of `confirmDevnetSend` with its original cluster and signature.
The host also supplies independently observed fill amounts.
Both records must name devnet and agree on signature and slot.
Only a confirmed execution and a confirmed fill qualify.
Unknown outcomes stay unresolved. No result authorizes a retry.

Both legs require positive u64 base units and distinct mints.
The Bark rate and charge each require explicit zero.
The module checks identifier format and equality.
Genesis verification and fill reconciliation remain upstream responsibilities.
No signing, submission or ledger append occurs here.

`packages/ledger/test/devnet-trade-receipt.synthetic.test.ts` uses offline fixtures.
Independent money review and Charlie's sign-off remain pending.

| Region | New SHA-256 | Commit | Reason | Frontier review |
| --- | --- | --- | --- | --- |
