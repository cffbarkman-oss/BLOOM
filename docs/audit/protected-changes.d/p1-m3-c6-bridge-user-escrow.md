# User recovery of unfilled bridge orders

[BRIDGE1 and BRIDGE2](../../bark/context/DECISIONS.md), 24 December 2026.
No registered protected region changes. The approval table is empty.

`recordBridgeUserEscrow` in `packages/quote/src/bridge-user-escrow.ts` checks the selected quote.
The selector still prefers Mayan Swift, then deBridge DLN.
Each result is unsigned. Bark charges zero bps.
No transaction, lock, custody, release or provider request occurs here.

## Trust boundary

- Supply the original user's wallets and independently bound test order ID.
  A quote tracking ID alone is insufficient.
  The host must verify test deployment, wallet control and exclusive recovery on every call.
  A different refund token or unresolved validator requirement fails this review.
  Missing authority and Bark control both refuse the record.
- Keep the latest record per order and serialize updates.
  Use `previous: "new"` only at first issuance, with a null reading.
  An evicted or missing record cannot establish a fresh start.
  A null result refuses the input. Suppress any earlier offer.
- Updates require fresh evidence for that funded order.
  The host verifies chain facts, time and final receipts.
  Quotes expire after 30 seconds or at the Swift deadline, whichever comes first.
  Readings expire after 60 seconds, as in the bridge embed.
  Discard superseded snapshots immediately. Unknown outcomes require separate reconciliation.

## Recovery evidence

- Swift refunds the source wallet after the last fillable second.
  Solana routes require the Mayan client's existing `checkBridgeTrade` validator.
  It rejects malformed public keys and off-curve wallets.
  On EVM, Swift rounds down to at most eight decimals.
  Reject stored amounts that exceed `uint64`.
  Both reported costs come off the stored amount in base units.
  The clock alone cannot prove an unfilled order.
- `debridge-dln-quote.ts` supplies the shared data checks.
  `debridge-dln-status.ts` shares its full order decoder with the record.
  The host independently verifies the maker nonce alongside the order ID.
  Each reading must match the nonce and original net give amount.
  Only the destination wallet can cancel an open DLN order.
  The original source wallet receives the gross input and fixed native fee separately.
  Only `SentOrderCancel` with a confirmed unspent claim offers `claim`.
  Without that proof, `SentOrderCancel` stays `submitted` with no action.
  An outstanding claim contradicts an open, filled or refunded order.
  Such conflicts yield `unknown` with no action.
- For either provider, `refunded` requires an exact final source credit.
  A provider status alone cannot prove receipt.
  An unknown status never advances to a refund.
- `packages/quote/test/bridge-user-escrow.synthetic.test.ts` exercises both paths offline.
  Only test networks are in scope. Provider terms remain open.
  Real funds require an outside audit and Charlie's approval.

| Region | New SHA-256 | Commit | Reason | Frontier review |
| --- | --- | --- | --- | --- |
