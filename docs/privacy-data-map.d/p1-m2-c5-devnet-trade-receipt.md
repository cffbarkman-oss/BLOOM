# Devnet marketplace receipt data

`packages/ledger/src/devnet-trade-receipt.ts` returns one frozen record to its caller.
The signature links the fill to a public devnet transaction.
The receipt also carries the cluster, slot and trade side.
Both mint addresses identify the assets behind the exact base-unit amounts.
The Bark rate and charge are both zero.
An unresolved or failed trade returns only its status.
Refusals use fixed codes without input values.

The caller controls the lifetime of the returned record.
This module sends, logs and stores nothing.
The reviewed ledger store below accepts only existing ledger record kinds.
The receipt never enters its memory log or file journal.
The storage fingerprint and retention policy remain unchanged.

| Store group(s) | Reviewed source | Storage-surface fingerprint |
| --- | --- | --- |
| `ledger` | `packages/ledger/src/store.ts` | `d5935b84221c3434-158ce395d86e9709-d286add97ecb0841-bbfc911ca0e770f3` |
