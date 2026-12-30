# p2-m2-c3-replay-capture-records: compare repeated events of every kind

In `packages/eval/src/dataset.ts`, `readStoredMints` keeps a map of the trades it has seen, to find
contradictory copies. That map is now called `seenEvents` and also holds launches, graduations,
liquidity changes, settlements and fee claims. Its key is the event kind and the event id. Its value is
the event line that the caller already read from its own store file.

The map lives in memory for one call. It is never returned, logged or written. The `capture` verdict in the
results holds a status, two line counts, a flag and a cause with a line number, but no file content.
The `eval-cache` group still fits. It covers label and dataset inputs with token identifiers.
Its retention key and purge rule stay the same.

| Store group(s) | Reviewed source | Storage-surface fingerprint |
| --- | --- | --- |
| `eval-cache` | `packages/eval/src/dataset.ts` | `588e7f91b0ba838e-0d04fb88877c454b-d217f1762c5d2bc9-c3723f11a3b1f6cd` |
