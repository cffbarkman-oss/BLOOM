# b72-l3-02-projection-bounded-work-per-trade: the live feed finds its transactions by slot

`LiveProjectionFeed` in `pipeline.ts` gains two indexes and one list. They hold nothing that the feed did not hold
before. They only let it find a part of that without reading all of it.

- **`unfinalizedSlots`:** the signature of each copy in `unfinalized`, by its slot.
- **`finalizedSlots`:** the signature of each transaction in `finalized`, by its slot.
- **`order`:** the mints of `projects` in ascending order.

Signatures, slots and mints are public chain data. An index has no wallet, amount, balance or time. Each entry goes in
the same call as the record that it points to: when a transaction is finalized, rolled back, expired or over a limit, or
when a token leaves. So the limits that were there before also bound the indexes.

The other new collections live for one call. Nothing new is logged or written to disk, and a restart still begins empty.
The `projection` group already names signatures, so it still fits.

| Store group(s) | Reviewed source | Storage-surface fingerprint |
| --- | --- | --- |
| `projection` | `packages/projection/src/pipeline.ts` | `5b6dc9c8e7fe3ed7-edfe6f1402d74ca7-5d4fbd1b540c2928-585def4e51b8fad0` |
