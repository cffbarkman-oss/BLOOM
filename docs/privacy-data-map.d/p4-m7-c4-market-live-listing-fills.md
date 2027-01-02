# p4-m7-c4-market-live-listing-fills: live sell listings between two snapshots

`service.ts` gains `listingEvents`, one part per test network. It keeps confirmed sell-listing events until
the host's snapshot includes them. An event holds the listing id, the seller's public address,
the transaction signature with a position and a slot, and what changed: units sold, new terms, a new listing or
its removal. The buyer is never kept. Next to the events are only counts, slot numbers and one read time.

All of it lives in process memory only. Nothing is logged or written to disk. At most 10,000 events are held
per network. At that bound, Bark drops the events that the snapshot includes. If that makes no room, it
drops all of them and offers nothing until a newer snapshot. Everything goes away with the service.

The `market-data` group still fits. It already names wallet references, trade provenance and discovery
views. `market-live-listing-fills.ts` works on these events and keeps nothing itself.

| Store group(s) | Reviewed source | Storage-surface fingerprint |
| --- | --- | --- |
| `market-data` | `packages/market/src/service.ts` | `7f254a22c0027629-2511f42e07047283-fd433986facc5357-43fbb4a9ba1efec8` |
