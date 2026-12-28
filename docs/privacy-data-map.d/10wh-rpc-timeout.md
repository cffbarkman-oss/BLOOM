# 10wh-rpc-timeout: spare reads and the one list that looks back after them

With `spareAfterMs` the fetcher keeps two slots, its last list length, a count, a flag, bounded in-memory
page-signature sets for recovery continuity, and a bounded set of signatures delivered during an active spare
episode so small caches do not duplicate rows on recovery. After a spare it can also hold up to 1,000 unread
recovery rows (`SignatureInfo`) in memory until polls read them. They are for the same address and have the
same meaning as the existing queue of unread signatures, so the groups are unchanged. When the extra list
falls short or overflows, the existing bounded gap journal gets one row without a signature or slot (sharing
the process-wide loss-row cap). Nothing new is stored on disk.

| Store group(s) | Reviewed source | Storage-surface fingerprint |
| --- | --- | --- |
| `stream, indexer` | `packages/rpc/src/fetcher.ts` | `f2cafce20d7f4027-f4d819a9229635a9-3327fb8801690ec6-41e8fd22f46f9375` |
