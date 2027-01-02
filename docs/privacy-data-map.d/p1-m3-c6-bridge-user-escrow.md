# Unsigned bridge escrow records on test networks

`packages/quote/src/bridge-user-escrow.ts` checks one order in memory.
The order ID links both wallets and networks.
They include token addresses, amounts, refund rights and any deadline.
DLN includes the maker nonce and net give amount.
It also names the escrow and any restricted taker.
The result includes the observation times, state and possible recovery action.

The host supplies the original quote and its latest record.
It reviews wallet control and recovery rights locally.
The DLN account and claim checks also run locally.
The returned record omits raw replies, claim evidence and receipts.
Treat records as sensitive. Use synthetic fixtures and keep records out of logs.

This function makes no network requests and retains nothing between calls.
Any host storage needs its own retention review.
The existing `FakeQuoteSource` map still holds only scripted quotes.
No escrow data enters it. Its reviewed footprint is unchanged.

| Store group(s) | Reviewed source | Storage-surface fingerprint |
| --- | --- | --- |
| `nonstore` | `packages/quote/src/interfaces.ts` | `1d39f0b466cb3075-6428e9231ca09da8-7f2e42c6260477f3-40a1566345b5e591` |
