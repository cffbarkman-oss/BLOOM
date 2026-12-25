# 10wh-torn-tail: writer recovery reuses the last replay of the same journal bytes

`FileEventStore` now keeps the last completed journal replay in memory: its event
view, the journal size and a SHA-256 of the journal. Normally this is the same view
the store already uses. While a full disk blocks recovery it is a second copy, which
can also hold journal rows not yet visible to readers. Nothing new is written to disk,
logged or returned. The replay is dropped when a row is indexed, when a refresh
rebuilds the view, or when recovery finds other bytes, so the `runner-events` group,
its fields and its retention key still fit.

| Store group(s) | Reviewed source | Storage-surface fingerprint |
| --- | --- | --- |
| `runner-events` | `packages/runner/src/store.ts` | `482c51c400133851-bb98a03f6d0836ea-a6df3c45cbe6ed30-00f390262006d371` |
