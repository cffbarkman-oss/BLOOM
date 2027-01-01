# Bridge quote selection: Mayan Swift before deBridge DLN

[BRIDGE1 and BRIDGE2](../../bark/context/DECISIONS.md), 24 Dec 2026.
No registered protected region changes. The approval table is empty.

- `packages/quote/src/bridge-quote-select.ts` asks Mayan Swift first. It asks deBridge DLN only when
  Mayan gave no usable quote in time, or a quote without proven recovery.
  The order is the owner's. No code compares the amounts of the two bridges.
- Both asks come from one checked copy of the request. So both are for the same transfer.
  The selector checks the returned Mayan trade field by field. The DLN client binds its own request.
  The user's floor applies to both. The DLN client has no floor, so the selector adds it.
- A Mayan quote proves no refund. The host must report `user-recoverable` for exactly that quote.
  Every other finding, a failed review included, skips the quote.
  A refund cost that Mayan did not report also skips it. An unknown cost is not zero.
  BRIDGE1 leaves validator signatures and refunds in another token open. The host reports both as unknown.
- Through the host's lookup, the DLN client already proves the escrow, both wallets and the full refund.
  The selector holds the request's decimals to the same evidence.
- One time budget covers both asks. At most half of it, and never more than 1,500 ms, is kept back for deBridge.
  The limit holds when a client ignores its signal. The result is frozen, and a late reply is never read.
- `packages/quote/src/debridge-dln-quote.ts` now shares its time limit with the selector.
  Its behaviour is unchanged.
- Only test networks have an entry. Every mainnet is refused before any bridge is asked.
  A Mayan quote names no network, so the host must ask a test deployment.
- Bark charges zero bps. A Mayan quote with another Bark fee is refused.
- `packages/quote/test/bridge-quote-select.synthetic.test.ts` runs both real clients on synthetic replies.
  It compiles the Mayan client from `packages/venues`, which stays unchanged.
  No live service, signature, submission or custody is involved.
  Nothing calls the selector yet. No package entry point exports it.
  Provider terms remain open. Real funds require an outside audit and Charlie's approval.

| Region | New SHA-256 | Commit | Reason | Frontier review |
| --- | --- | --- | --- | --- |
