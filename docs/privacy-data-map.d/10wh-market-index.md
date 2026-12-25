# 10wh-market-index: reuse unchanged work in market search and project reads

All new state lives in process memory. It is derived from rows, inputs and listing revisions that the
host already holds, adds no new subject or field, and is never written to disk or logged. So the
groups and retention keys still fit.

- `data.ts` stores nothing. The check and the copy are now two functions, and the copy builds its
  result in a local object that goes to the caller.
- `listing.ts` gains `checked`, a weak set of immutable stored listing revisions that passed the
  history check. It holds no copy of a record, and an entry goes away with its revision.
- `search.ts` can build an index that reuses documents of an earlier index (project ID, name, symbol,
  address and ranking inputs). Before, those were built and dropped on every search.
- `service.ts` keeps one such index, `view`, for the rows that were listed at the last search. New
  projection rows drop it. A delisted project is never served from it, because listing status is read
  on every request; the next search drops that document. Two weak maps keep a row's trade history
  (trade ID, time, sizes, price, side and pool) and its latest observation time until the row is
  replaced.

| Store group(s) | Reviewed source | Storage-surface fingerprint |
| --- | --- | --- |
| `market-data` | `packages/market/src/data.ts` | `175cd208171dccb9-6d37d45be45a12f3-55cd65dd86a56b00-aa22d7e83e9f2716` |
| `market-listings` | `packages/market/src/listing.ts` | `c8625a21ad4ddad4-c189a0be995ffbb9-dee3d240288b88a3-56941b9536764efd` |
| `market-search` | `packages/market/src/search.ts` | `d0b93c703f4649af-17126a19048e367a-c23485b010d0b07c-a0e553d8ecb9fb69` |
| `market-data` | `packages/market/src/service.ts` | `20b8e6ec7a454115-0501bad2469f7dd7-58df44ba6c5cf4df-21774bb6b428aae4` |
