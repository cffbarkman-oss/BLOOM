# b69-l5-02-projection-replay-keeps-source-time: replayed facts keep the time of their block

`LiveProjectionFeed` in `pipeline.ts` gains `replay` for stored events. It keeps the same trades and token
accounts as `observe`, in the same maps and under the same limits. Only the observation time differs: a
replayed trade has its block time instead of the time of the restart.

One field is new. `firstSeen` holds, by transaction signature, when the confirmed trades of a finalized
transaction were first seen. It has the event id, the mint and that time, but no wallet, amount or balance.
Its entries are deleted together with the signature in `finalized`, under the limits that were there before.

The other new helpers compare the times of records that the feed holds. What they make lives for one call
or replaces such a record with an equal one of an earlier time. It adds no log and no file, and a
restart still begins empty.

The `projection` group already names accounts, holders, signatures and balances, so it still fits.

| Store group(s) | Reviewed source | Storage-surface fingerprint |
| --- | --- | --- |
| `projection` | `packages/projection/src/pipeline.ts` | `38fe142e2c23aff2-bc0f4b42f67056f9-6e282ecb9ce13a8d-9e01937a693e485f` |
