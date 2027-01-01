# p7-m1-c4-indexer-replay-gap-dedupe: a trade count that a replay cannot raise twice

`TradeCount` in `checkpoint.ts` is a second record beside the indexer checkpoint. The host
injects its store, or uses `FileTradeCountStore` in `checkpoint-file.ts`. That class keeps one
owner-only file. It writes it like the checkpoint file: a temp file first, then a rename.

The record holds the watched address, the network name, the number of trades and some slot
numbers. It also holds the event ids of the trades seen last, with their slots. An event id has
four parts: the transaction signature, the venue name, the kind and an ordinal. There is no
wallet address, price or amount in it. As in the checkpoint, a signature can lead to the wallet that signed it.

One bound covers the ids and the open gaps together, 10,000 by default. The id seen longest ago
leaves first. An id inside an open gap stays until a replay has closed that gap. The map and
the two sets in the code live for one call.

This is public chain data that the `indexer` group already covers with the same fields,
subjects and retention key. The module `replay-gap-dedupe.ts` has no store of its own. It keeps
the last record that it read or wrote in process memory.

| Store group(s) | Reviewed source | Storage-surface fingerprint |
| --- | --- | --- |
| `indexer` | `packages/indexer/src/checkpoint-file.ts` | `d9ba942ecc3b0142-6a3fe3e2a5261d4d-93ca72883700d822-ef6025a207f589a9` |
| `indexer` | `packages/indexer/src/checkpoint.ts` | `02190377be55b196-30f45fa7748e866c-3f25842724990a3d-b7cb8124a6228f2e` |
