# 10wh-listings: keep the discovery facts of the event view up to date

The event view already kept one summary per mint (creator address, trade count, trade times and
sources) and dropped it on every accepted change. It now keeps the same facts in a
`TradeObservationIndex` and updates them when a change is accepted. The index lives in memory only
and goes with the view. All of it is derived from events the same view already retains, so this
source gets no new subject, field or file, and its groups and retention key still fit. The new file
that holds the index has its own row in the base map.

| Store group(s) | Reviewed source | Storage-surface fingerprint |
| --- | --- | --- |
| `runner-events` | `packages/runner/src/store.ts` | `f6531ecb292b6aa5-9b5b646f7c17eed1-aaf7c3a23f7db4ec-096816c293761374` |
