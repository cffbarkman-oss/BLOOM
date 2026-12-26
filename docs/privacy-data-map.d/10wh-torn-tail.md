# 10wh-torn-tail: writer recovery keeps a view that still matches the journal

`FileEventStore` now remembers the size and SHA-256 of the journal bytes that built
its current view, and whether they ended in an unfinished row. It keeps no event rows
beyond the view it already had, and writes, logs and returns nothing new. The note is
dropped when a row is indexed or a refresh rebuilds the view, so the `runner-events`
group, its fields and its retention key still fit.

| Store group(s) | Reviewed source | Storage-surface fingerprint |
| --- | --- | --- |
| `runner-events` | `packages/runner/src/store.ts` | `747fbb409b4a8cc7-5fd1eb0e2d0734ba-f2090fce53c0fccc-131f376799814e0e` |
