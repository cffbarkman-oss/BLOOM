# b73-l1-08-projection-keeps-trade-lists: a token keeps its finalized trades in order

`LiveProjectionFeed` in `pipeline.ts` holds no new kind of data, and nothing about anybody new. A token's finalized
trades move from a plain Map into the class `FinalizedTrades`. Its fields are:

- **`byId`:** the trades by id. This is the Map that the token had before.
- **`ordered`:** the same records once more, in replay order. A new trade goes to its own place, so nothing is sorted again.
- **`shown`:** what the last read model showed of them: facts, references and unreadable trades. They are public chain facts,
  and the model itself holds the same objects. Every change to a trade clears this field.

One method changes the first two together. So a trade that `maxTradesPerToken` drops leaves both at once. A token that
leaves the feed takes all three along. The limits that were there before also bound the new fields.

As before, the view of a trade keeps the time of its sighting in ISO form. No other memory of times was added.
The other new lists live for one call. Nothing new is logged or written to disk, and a restart still begins empty.
`projection-live-trade-pipeline.ts` still holds types and pure functions and keeps nothing.

The `projection` group already names trade provenance, so it still fits.

| Store group(s) | Reviewed source | Storage-surface fingerprint |
| --- | --- | --- |
| `projection` | `packages/projection/src/pipeline.ts` | `ad754180abc65951-c33b6532f9960616-93347d966dd297ef-eb793cd36ba8dfd6` |
