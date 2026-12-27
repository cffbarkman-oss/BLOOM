# 10wh-market-index: reuse unchanged work in market search

All new state lives in process memory. It is derived from rows, inputs and listing revisions that the
host already holds, adds no new subject or field, and is never written to disk or logged. So the
groups and retention keys still fit. `data.ts` is unchanged, and no trade history is kept.

- `listing.ts` gains `checked`, a weak map from an immutable stored listing revision to the ID of the
  project it was checked for. It holds no copy of a record, and an entry goes away with its revision.
- `search.ts` can build an index that reuses documents of an earlier index (project ID, name, symbol,
  address and ranking inputs). Before, those were built and dropped on every search.
- `service.ts` keeps one such index, `view`, for the rows that were listed at the last search. New
  projection rows drop it. A delisted project is never served from it, because listing status is read
  on every search and again in full for each project shown; the next search drops that
  document, unless a search store serves the searches, in which case it stays in memory, unseen, until new
  projection rows arrive. The
  weak map `latest` keeps one number per row that was a search hit: its latest observation time.

| Store group(s) | Reviewed source | Storage-surface fingerprint |
| --- | --- | --- |
| `market-listings` | `packages/market/src/listing.ts` | `196150b66b6c0d06-8e3ad760e86e6d83-2f5782706139a26d-ea99fd996742fed3` |
| `market-search` | `packages/market/src/search.ts` | `9bbbf50e94c97678-e7b9cfe5df57d892-ad918ac6c93ee95c-8c3e7d5595502e68` |
| `market-data` | `packages/market/src/service.ts` | `e2443b33acae6eaf-b607062a56944463-e324c1d7ebf8db51-0e40e7974237918c` |
| `project, market-watchlists, market-listings, market-search, support` | `packages/project/src/repository.ts` | `bd83b75941c46553-675f406baa99b03c-29514c426dc841ba-329044a64355fe77` |
