# @bark/frontier-fees

## Purpose

This package exercises test-profile fee arithmetic, immutable transfer reviews and one-use consent reservations.

## Public API

The root exports the ConsentReservationStore type. Tests compose the internal pricing, review and reservation code.

### Refusal matrix

A grant authorizes one reviewed transfer in the test profile. The reservation request presents the stored grant ID, review digest, account, role and operation. Its command idempotency key identifies the attempt. The disclosure has its own reviewed idempotency key. A repeat of the identical committed command returns its original status.

| Bound field family | Fields checked before consumption |
| --- | --- |
| Transfer and identity | Quote ID, action, route kind and ID, payer, recipient, asset chain, asset ID and decimals, disclosure idempotency key |
| Amounts and retry budget | Minimum receipt, every total potential debit, maximum attempts and aggregate debit caps. Each amount includes units and full asset identity. |
| Fee waterfall | Service, creator, restricted support, venue/LP, provider, gas, bridge, spread/impact and financing. Each row binds payable amount and exact numerator and denominator. |
| Cost and reserve disclosure | Actual and potential costs, recoverable reserve, cancellation and recovery conditions. Optional gas, minimums, reserve recoverables and graduation funding, and all order-entry preview fields when supplied. |
| Pricing and destinations | Gross input, message fee, account reserve, recovery recipient, each fee recipient, separately disclosed residual |
| Schedule | Entire provisional sheet including labels, version, metadata, ordered stages and ordered category/basis-point rows. SHA-256 of canonical sheet JSON is included in the review. |
| Authority and validity | Account, role, operation, generation, sheet version, operation/evidence/sheet expiries, terms sheet expiry, quote expiry, quoted time and last valid block height |
| Environment and rules | Synthetic evidence flag, synthetic cluster, test profile, provisional fee-sheet status and unsupported-rules marker |
| Stored projections | Gross debits and caps by resource, issue time, final height, attempt count and earliest expiry. Reconstruction verifies these fields and the review digest. |
| Consumption fences | Grant availability and validity interval, operation/resource versions, trusted monotonic time, valid hash and height, current generation, live matrix and prior terms acceptance |

## Stability

The bound review uses SHA-256 over a domain-separated encoding with sorted record keys, ordered arrays and type-tagged scalars. The sheet hash uses the disclosure wire convention of decimal strings for bigints. Pre-binding grants can authenticate historical checkpoints. Fresh consent requires a bound review.

## Frontier markers

G3 is pending external reviewer. The qualification manifest lists the outstanding schema, fee sheet, native authority and database evidence. [F3 qualification](../../docs/frontier/F3-QUALIFICATION.json)

## Tests

After the workspace build, run `node --test packages/frontier-fees/dist/test/*.test.js scripts/frontier/store-durability.synthetic.test.mjs`.

The refusal test changes one field at a time in a populated transfer review. The A36 file-journal tests race two worker processes, restart after partial and published writes, and recover the clock watermark after a refusal. All balances and clocks are synthetic. Database selection and operational qualification remain open in the F3 qualification manifest.
