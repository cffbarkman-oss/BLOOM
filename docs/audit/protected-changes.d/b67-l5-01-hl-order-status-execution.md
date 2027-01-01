# Protected source changes: b67-l5-01-hl-order-status-execution

The reader sends a public account address with an order ID, a client order ID or a start time.
It asks only the testnet `/info` endpoint. Nothing is signed or sent as an order.
It logs nothing and keeps no data, so the privacy inventory has no storage fingerprint for it.

## What `sz` means

The venue documentation does not define `sz` in this reply.
These facts come from anonymous reads of public testnet accounts on 1 January 2027.
Each order was compared with the sum of its own fills.

| Order | Compared | Fills equal `origSz - sz` | Result |
| --- | --- | --- | --- |
| cancelled, partly filled, not reduce-only | 155 | 155 | `partial` |
| filled, nothing left, not reduce-only | 6,290 | 6,290 | `full` |
| reduce-only, with a smaller `sz` | 1,866 | 1,865 | `unknown` |

- The venue cuts a reduce-only order to the position. Its `sz` then shrinks although nothing was filled. A second sample had three more such orders.
- An open order keeps the `sz` of its placement. For three of them the open order list showed less left. An unchanged `sz` is therefore `unknown`.
- The venue also reports `filled` with a remainder after a partly filled IOC order. That stays `contradictory-fill`.
- Another account's ID gave `unknownOid` in both lookup forms.
- Accounts reuse client order IDs. The venue then answers for the newest order.

## What a fill read can claim

The venue keeps only the newest 10,000 or so fills of an account.
It answers an older interval with an empty list, which looks like no trading.
So the reader claims only the interval that its page proves.
It leaves out the newest ten seconds, because new fills are listed late.

The venue converts small spot balances itself. It lists each conversion with trade ID 0.
Such a row is valid and counts as unmatched. On 1 January 2027, 3 of 59 testnet accounts had seven of them.

| Region | New SHA-256 | Commit | Reason | Frontier review |
| --- | --- | --- | --- | --- |
| whole:packages/embedded/ | f7546cd0d83d22ad5659d11177310fb4e1d37027d5a6d404213ba8c536312ecd | self | Show the executed part of a Hyperliquid testnet order, or that it is unknown. Add lookup by client order ID. Add a fill read that names its covered interval. Read only. | frontier review: pending |
