# @bark/frontier-fees

## Purpose

Exercises synthetic fee arithmetic, immutable reviews and single-use reservations against shared payer funds. All grants, balances, receipts and clocks are test fixtures.

## Public API

The root exposes the ConsentReservationStore type. Loading its runtime entry requires the Q03 decision. Tests compose the internal waterfall, review and serializable in-memory store directly. The SQL reference describes the transaction and affected-row obligations for a future adapter.

Under the test profile, `outcome` reports each branch's gross debits by source and its net receipts by destination. Positive forecast expense lines carry a `basis` of `debit` for charges paid by a source or `proceeds` for amounts withheld at a receipt destination. The resource identifies the applicable source or destination and asset. Recoverable reserves retain their recovery authority. The forecast's incurred list is empty.

In the full Table C create-account branch, payer X debits 1,000 and sponsor G debits 40. Recipient R receives 1,995 Y after withholding 5 Y. Expenses are 8 X, 10 G and 5 Y. The remaining 30 G is recoverable. The SQL template and in-process consent store still require independent lifecycle, isolation and recovery evidence under Q08.

## Stability

Test profile only. Production durability and isolation await Q08. F3 has no signer, transport, selected driver or approved fee sheet.

## Frontier markers

G3 remains open. See the [F3 design](../../frontier/fees-and-consent.md) and [A03b handoff](../../handoff/astra-A03b-f3-atomic-consent-store.md).

## Tests

Run `node --test packages/frontier-fees/dist/test/*.test.js` after the workspace build. A driver implementer can supply fresh isolated clients and a committed-record counter to `runStoreContract` in the synthetic store contract kit.
