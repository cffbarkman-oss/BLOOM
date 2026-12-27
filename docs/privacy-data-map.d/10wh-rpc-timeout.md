# 10wh-rpc-timeout: spare reads and the one list that looks back after them

With `spareAfterMs` the fetcher keeps two slots, its last list length, a count and a flag. After a spare it can
also hold up to 1,000 unread signatures with their slots in memory until a poll reads them. They are for the same
address and have the same meaning as the existing queue of unread signatures, so the groups are unchanged. When the
extra list falls short, the existing gap journal gets one row without a signature or slot. Nothing new is stored.

| Store group(s) | Reviewed source | Storage-surface fingerprint |
| --- | --- | --- |
| `stream, indexer` | `packages/rpc/src/fetcher.ts` | `c6a99bd5db9cf84d-185430f8e9e5617f-9d55e1c43e53169f-4255815b4f5e4d8b` |
