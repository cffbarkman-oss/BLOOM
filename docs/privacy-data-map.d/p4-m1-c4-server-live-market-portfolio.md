# p4-m1-c4-server-live-market-portfolio: hold recent live marketplace lists

One new in-memory map in `createMarketHandler` holds the newest lists that the live discovery route has served.
A client can then read every page of one list, and ask later what changed since. The index is a random id. The
value is the public marketplace rows of that list, and the ids of those that a page left out. A row has the
project id, name, symbol, token address, ranking inputs, listing decision and launch stage. Each fact has its
time and source. The route gives these rows to anyone already, which is why `market-data` still fits.

The map holds no account, API key, wallet of a user or cursor of a client. At most 32 lists stay, for all sort
orders together. The oldest goes first, and the rest go with the process. Nothing is written to disk. An older
list never shows a project again that has left the newest one. The live portfolio route keeps nothing between
two requests, so it adds no store.

| Store group(s) | Reviewed source | Storage-surface fingerprint |
| --- | --- | --- |
| `market-data, market-watchlists` | `packages/server/src/routes/market/http.ts` | `607f28ed38c2ae51-66850aed94e54c19-96ad0e4cf7e7e691-3cad45ca03785e75` |
