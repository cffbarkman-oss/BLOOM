# @bark/frontier-fees

## Purpose

Exercises synthetic fee arithmetic, immutable reviews and single-use reservations against shared payer funds. All grants, balances, receipts and clocks are test fixtures.

## Public API

The root exposes the ConsentReservationStore type. Loading its runtime entry requires the Q03 decision. Tests compose the internal waterfall, review and serializable in-memory store directly. The SQL reference describes the transaction and affected-row obligations for a future adapter.

## Stability

Test profile only. Production durability and isolation await Q08. F3 has no signer, transport, selected driver or approved fee sheet.

## Frontier markers

G3 remains open. See the [F3 design](../../frontier/fees-and-consent.md) and [A03b handoff](../../handoff/astra-A03b-f3-atomic-consent-store.md).

## Tests

Run `node --test packages/frontier-fees/dist/test/*.test.js` after the workspace build. A driver implementer can supply fresh isolated clients and a committed-record counter to `runStoreContract` in the synthetic store contract kit.
