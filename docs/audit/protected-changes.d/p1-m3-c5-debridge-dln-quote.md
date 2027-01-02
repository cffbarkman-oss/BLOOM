# Unsigned deBridge DLN quote review

[BRIDGE1 and BRIDGE2](../../bark/context/DECISIONS.md), 24 Dec 2026.
No registered protected region changes. The approval table is empty.

- `packages/quote/src/debridge-dln-quote.ts` makes one isolated GET with a
  1,500 ms deadline. The host supplies the transport and independent account evidence.
  The local EVM pair uses 31337 and 31338. Devnet fixtures use 84532 and 97.
  No public deployment on those chains is assumed.
- See deBridge's API Integration Guides, “Cross-Chain Order Creation” and “Response Example”.
  The GET response pairs estimates with unsigned orders.
  An estimate alone cannot establish the beneficiary.
  The client accepts only direct EVM `DlnSource.createSaltedOrder` calldata.
  It checks the complete ABI layout and discards the bytes.
  The quote discloses a restricted destination taker or `null`.
  The client rejects Bark-controlled takers and malformed restrictions.
  Forwarders, swaps, external calls, affiliate fees, permits and referrals fail closed.
- The cancellation authority must be the user's destination wallet.
  See “Cancelling an Order” in the same guide.
  The source wallet must receive the refund.
  Both wallets and the refundable deployment require independent chain-specific pins.
  No provider assertion establishes ownership. The host must attest to exact-transfer
  reserves of one denomination. Missing or conflicting evidence means unavailable.
- The source token refund includes the protocol fee. The fixed native fee returns separately.
  Solver margin and operating expenses reduce the filled output only.
  Adding them again would overstate recovery. Bark charges zero bps.
  The EVM gas estimate stays separate from the refundable fixed fee.
  The output must match any quoted amount without additional taker rewards.
  Cancellation gas and messaging costs are separate from the order refund.
- `packages/quote/test/debridge-dln-quote.synthetic.test.ts` exercises synthetic orders only.
  These checks establish indicative terms. They cannot verify deployment code,
  validator availability or an actual refund. BRIDGE1 leaves validator dependence open.
  Live use, signing, custody and submission remain outside scope.
  Provider terms and independent money review remain pending.
  Real funds require an external audit and Charlie's approval.

| Region | New SHA-256 | Commit | Reason | Frontier review |
| --- | --- | --- | --- | --- |
