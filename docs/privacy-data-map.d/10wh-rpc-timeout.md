# 10wh-rpc-timeout: spare reads and the one list that looks back after them

With `spareAfterMs` the fetcher keeps two slots, the length of its last list and one count. After a spare it can
also hold up to 1,000 unread signatures with their slots in memory until a poll reads them. They are for the same
address and have the same meaning as the existing queue of unread signatures, so the groups are unchanged. When the
extra list falls short, the existing gap journal gets one row without a signature or slot. Nothing new is stored.

| Store group(s) | Reviewed source | Storage-surface fingerprint |
| --- | --- | --- |
| `stream, indexer` | `packages/rpc/src/fetcher.ts` | `15795e0cdf380c59-35190de83921bf19-93e97f04913fa2a9-6357000d15eea14b` |
