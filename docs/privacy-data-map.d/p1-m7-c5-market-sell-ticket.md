# Devnet marketplace sell ticket

The host supplies the launchpad mint and the payment mint.
Request and quote identifiers can link these terms to a seller.
The review holds the quoted amounts, times and zero Bark fee.
Only the exact frozen preview can produce an unsigned ticket.
The host controls the lifetime of both objects.

The available balance is checked in memory during ticket preparation.
Neither the preview nor the ticket contains it.
Refusals return fixed codes. No wallet address or signature is required.
Nothing is logged, saved or sent.

The new module has no storage signals.
The row covers the existing preview check in order entry.
Its fingerprint is unchanged.
The ticket never calls order entry or starts signing.

| Store group(s) | Reviewed source | Storage-surface fingerprint |
| --- | --- | --- |
| `execution` | `packages/orderentry/src/entry.ts` | `19254ba67b300edf-85abe38bf5685f5a-fb78c48aa67a8fff-3a83ea15954f2ce7` |
