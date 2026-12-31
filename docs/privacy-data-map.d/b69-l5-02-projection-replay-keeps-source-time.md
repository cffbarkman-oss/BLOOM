# b69-l5-02-projection-replay-keeps-source-time: replayed facts keep the time of their block

`LiveProjectionFeed` in `pipeline.ts` gains `replay` for stored events. It keeps the same trades and token
accounts as `observe`, in the same maps and under the same limits. Only the observation time differs: a
replayed trade has its block time instead of the time of the restart.

Three helpers compare the times of records that the feed holds. What they make lives for one call
or replaces such a record with an equal one of an earlier time. No new field, log or file is added, and a
restart still begins empty.

The `projection` group already names accounts, holders, signatures and balances, so it still fits.

| Store group(s) | Reviewed source | Storage-surface fingerprint |
| --- | --- | --- |
| `projection` | `packages/projection/src/pipeline.ts` | `2855d2d1696bb87f-5acb942af5dedae0-12ccedfa6e4d5b47-ee918f29f7c42633` |
