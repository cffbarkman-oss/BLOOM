# p4-m1-c4-projection-live-trade-pipeline: live trades and holders in memory

`pipeline.ts` gains `LiveProjectionFeed`. For each devnet or localnet token it keeps the newest
trades, the token accounts seen in trade transactions with their owners and balances, and
the read model made from them. It also keeps confirmed transactions until they finalize,
the signatures of recently finalized ones, reported gaps and the subscribers. These are public
wallet addresses, account addresses, signatures and amounts from the chain.

All of it lives in process memory only. It is never logged or written to disk. Fixed limits
bound every collection, and a restart begins empty. To erase a record from a running feed, the host
makes a new feed and replays the store after the purge, as it already does for `ProjectionPipelineFeed`.

`holders.ts` gains maps and sets that put the changes of one account in order. Each lives for
one call. `projection-live-trade-pipeline.ts` holds types and pure functions and keeps nothing.

The `projection` group already names accounts, holders, signatures and balances, so it still fits.

| Store group(s) | Reviewed source | Storage-surface fingerprint |
| --- | --- | --- |
| `projection` | `packages/projection/src/holders.ts` | `b8e54d48ac1e51f5-418d964c3eb99647-855db85205abc8f3-fd2cc0b08ec1826c` |
| `projection` | `packages/projection/src/pipeline.ts` | `7f1108ac09897694-7fcc08b713474013-8d4367b9d354f930-4d40d6221409292c` |
