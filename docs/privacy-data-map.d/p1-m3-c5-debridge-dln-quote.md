# DLN quote data on isolated test chains

`packages/quote/src/debridge-dln-quote.ts` holds one request in memory.
The GET query links two wallet addresses to tokens, chains and a proposed amount.
Use synthetic data only. Keep queries and responses out of logs.
The transport must enforce network isolation and reject redirects.
The adapter supplies no host, credentials or retry.

The trusted local lookup receives chain IDs and normalized addresses.
These include the escrow contract and any restricted destination taker.
The provider receives no account classifications or deployment pins.
The caller receives amounts, fees, recovery addresses and any taker restriction.
The adapter discards calldata and tracking data.
Error results omit rejected values, provider messages and caller abort reasons.

There is no persistence, cache or retention key.
The existing quote interface has a separate in-memory fixture map.
Only `FakeQuoteSource` owns that map. The DLN client never inserts quotes there.
The reviewed boundary and fingerprint remain unchanged.

| Store group(s) | Reviewed source | Storage-surface fingerprint |
| --- | --- | --- |
| `nonstore` | `packages/quote/src/interfaces.ts` | `1d39f0b466cb3075-6428e9231ca09da8-7f2e42c6260477f3-40a1566345b5e591` |
