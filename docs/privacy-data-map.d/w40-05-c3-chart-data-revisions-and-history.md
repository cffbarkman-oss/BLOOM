# w40-05-c3-chart-data-revisions-and-history: corrected trades by id

`correctTrades` merges late, corrected and dropped trades into a trade history. It builds one map from
trade id to trade and one set of the ids that a correction holds. Both live for one call. The source
still opens no store.

The caller supplies the trade id, a public event id. The other fields are the price, the time and
the sizes that the module already read. They name no wallet and no user. So the source stays `nonstore`.

| Store group(s) | Reviewed source | Storage-surface fingerprint |
| --- | --- | --- |
| `nonstore` | `packages/chart/src/candles.ts` | `815254ceeaf9347d-28afa979fc13b46b-d00c548708325c58-b50021e2367ca06d` |
