# p2-m1-c4-indexer-live-devnet: remember signatures while a live devnet feed runs

`createSignatureWindow` in `indexer.ts` gives a live feed three small collections in process memory. `waiting` maps an
announced signature to its slot, to the number of listings that lacked it and to whether a gap has reported it. `settled`
maps a delivered signature to its slot. `strikes` counts the failed reads of a signature.

The rows hold public transaction signatures, slot numbers, counters and that one flag. They hold no wallet address,
amount, transaction body or log text. A signature can still lead to the wallet that signed it, as it does in the
checkpoint that this group already lists. So the group keeps its fields, its subjects and the same retention key.

`waiting` is bounded by `maxWaiting`. The other two are bounded by `maxSettled`, and the oldest settled row leaves first.
A row in `waiting` leaves when its transaction is delivered, when a direct read has settled the question, or when an
earlier run is known to have covered it. Nothing is written to disk, and all of it ends with the process.

The feed module `indexer-live-devnet.ts` has no store of its own. It keeps its phase, its counters and the last
checkpoint that it read from or wrote to the store of the host. The hook `onDecodeFailure` in `indexer.ts` keeps nothing.

| Store group(s) | Reviewed source | Storage-surface fingerprint |
| --- | --- | --- |
| `indexer` | `packages/indexer/src/indexer.ts` | `ede34bc517c874e0-fdb97b2854af1483-bd221784d3fcb10c-25950b49f2384a15` |
