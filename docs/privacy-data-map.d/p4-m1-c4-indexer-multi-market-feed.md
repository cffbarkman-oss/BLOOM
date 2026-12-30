# p4-m1-c4-indexer-multi-market-feed: hold events while many live markets are ordered

`createEventMerge` in `indexer.ts` gives a multi-market feed two small collections in process memory. `lanes` maps the
address of a watched market to how far it is complete and to at most one batch of its events. `delivered` is a
`createSignatureWindow` that remembers the ids of delivered events, so a transaction in two markets is delivered once.

The rows hold public market addresses, slot numbers and decoded trades. An event id holds a transaction
signature. A signature can still lead to the wallet that signed it, as it does in the checkpoint that this group already
lists. So the group keeps its fields, its subjects and the same retention key.

There is one lane per watched market, and `maxMarkets` bounds those. `maxBufferedEvents` bounds the events in all batches.
A batch leaves when the host has committed it, or when its market is removed or the feed stops. `maxDelivered` bounds the
remembered ids, and the oldest leaves first. Nothing is written to disk, and all of it ends with the process.

The feed module `indexer-multi-market-feed.ts` has no store of its own. It keeps counters, timers and the newest slot of
each endpoint. The checkpoints stay in the stores of the host.

| Store group(s) | Reviewed source | Storage-surface fingerprint |
| --- | --- | --- |
| `indexer` | `packages/indexer/src/indexer.ts` | `7297f1852bd52717-87ca8f71b0730d21-b03a1445e999dec2-9e1b2092ade01a99` |
