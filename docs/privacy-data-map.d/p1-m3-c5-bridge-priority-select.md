# Bridge quote selection on isolated test chains

`packages/quote/src/bridge-quote-select.ts` holds one request in memory while it runs.
The request links the user's two wallets to tokens, test networks, an amount and a floor.
Use synthetic data only. Keep requests, quotes and results out of logs.

Mayan Swift is asked first. The injected client gets the whole trade, both wallets included.
That client decides what Mayan itself receives. deBridge DLN gets its request only when Mayan was passed over.
So a usable Mayan quote means that deBridge never learns about the transfer.
Both transports belong to the host. The selector supplies no host name, credentials or retry.

The host's escrow review receives the checked Mayan quote. The account lookup receives
chain IDs and addresses. Neither finding is sent to a bridge.
The result holds the selected quote with its wallets, or no quote at all.
A skipped bridge is named with a fixed reason and a short code of Bark's own clients.
Results omit rejected quotes, provider messages, errors and abort reasons.

There is no persistence, cache or retention key. A late reply is never read.
The existing `FakeQuoteSource` map holds only scripted quote records.
The selector never writes to it. Its storage footprint remains unchanged.

| Store group(s) | Reviewed source | Storage-surface fingerprint |
| --- | --- | --- |
| `nonstore` | `packages/quote/src/interfaces.ts` | `1d39f0b466cb3075-6428e9231ca09da8-7f2e42c6260477f3-40a1566345b5e591` |
