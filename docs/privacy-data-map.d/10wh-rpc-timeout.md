# 10wh-rpc-timeout: spare reads and the one list that looks back after them

With `spareAfterMs` the fetcher keeps two slots, its last list length, a count and a flag. After a spare it can
also hold up to 1,000 unread signatures with their slots in memory until a poll reads them. They are for the same
address and have the same meaning as the existing queue of unread signatures, so the groups are unchanged. When the
extra list falls short, the existing gap journal gets one row without a signature or slot. Nothing new is stored.

| Store group(s) | Reviewed source | Storage-surface fingerprint |
| --- | --- | --- |
| `stream, indexer` | `packages/rpc/src/fetcher.ts` | `2e69852f524a6b6b-71123bbb6c2e83e9-6d343ff70b89dfd7-27999c345e7840e1` |
