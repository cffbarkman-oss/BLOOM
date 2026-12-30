# Unsigned DLN order status and cancellation eligibility

[BRIDGE1 and BRIDGE2](../../bark/context/DECISIONS.md), 24 Dec 2026.
No registered protected region changes. The approval table is empty.

- `packages/quote/src/debridge-dln-status.ts` reads [one full order](https://docs.debridge.com/api-reference/dln/this-endpoint-returns-the-data-of-order).
  The compact status omits authority and beneficiary.
  The host pairs the observed creation ID with its quote.
  A quote tracking ID alone is insufficient.
  The reader checks the returned ID, both offers and wallet roles.
  It cannot independently verify chain finality or provider freshness.
- `packages/quote/src/debridge-dln-quote.ts` shares validation and the 1,500 ms deadline.
  The host supplies isolated transport and independent account evidence.
  Localnet uses 31337 and 31338. Devnet fixtures use 84532 and 97.
  The reader requires exact-transfer reserves and a refundable source deployment.
  The [source contract](https://github.com/debridge-finance/dln-contracts/blob/main/contracts/DLN/DlnSource.sol)
  deducts the protocol fee from the direct order's give amount.
  The gross refund includes that fee. Native fees stay separate.
  Bark charges zero bps.
- Only `Created` maps to `open` with `canCancelAndRecover` true.
  The [destination authority](https://docs.debridge.com/dln-details/integration-guidelines/order-creation/cancelling-order)
  must match the user's destination wallet.
  The source beneficiary must match the user's source wallet.
  Missing authority, a diverted refund or contradictory evidence yields `unknown`.
- The [DLN states](https://docs.debridge.com/dln-details/integration-guidelines/order-creation/order-tracking-api/order-states)
  `Fulfilled`, `SentUnlock` and `ClaimedUnlock` map to `fulfilled`.
  `OrderCancelled`, `SentOrderCancel` and `ClaimedOrderCancel` indicate cancellation.
  The result preserves the reported stage. Cancellation alone proves no receipt.
  Only `SentOrderCancel` can become `claimable-by-user`.
  The host must independently attest to a [confirmed, unclaimed message](https://docs.debridge.com/dmp-details/dev-guides/cross-chain-call-lifecycle).
  Its order, source chain, escrow and beneficiary must match.
  A claim never permits another cancellation.
- `packages/quote/test/debridge-dln-status.synthetic.test.ts` exercises offline fixtures.
  No cancel transaction, signature, submission, custody or live service is involved.
  Validator availability and provider terms remain open.
  Real funds require an outside audit and Charlie's approval.

| Region | New SHA-256 | Commit | Reason | Frontier review |
| --- | --- | --- | --- | --- |
