# 10wh-index-memory: share repeated addresses and index small mints on first read

The event store gains `texts`: at most 65,536 mint, pool, quote mint and trader addresses of rows it
has read or appended, so that rows with the same address refer to one copy. The table is cleared when
it is full. The event view gains `tradeRewrites`: per mint, how often a retained trade was changed by a
compatible replay. Its `readHistory` now holds the per-mint indexes of
`packages/runner/src/mint-history.ts`, which the base map registers. All of it is memory only and
derived from rows the store already retains, so it adds no new subject, field or file. It goes with
the store or its view and is never written to disk or logged.

| Store group(s) | Reviewed source | Storage-surface fingerprint |
| --- | --- | --- |
| `runner-events` | `packages/runner/src/store.ts` | `8d4aad75909ce392-22fc0b9e5d87cc93-7a50b8313841cbf3-6828d481da4202ab` |
