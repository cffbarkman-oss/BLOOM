# 10wh-ingest: rows that one page of the listing does not show

The fetcher keeps its last signature listing (at most `limit + 1` rows of signature, slot, time and error), listed rows
that wait for their turn (at most `maxUnresolved`, given up after 750 slots) and a count of the gap rows it
recorded for transactions it never saw. While a row of a slot still waits, it also keeps the signatures and
positions that it already delivered from that slot. All stay in memory, for the same address and with the same meaning as the
pending and expired reads next to them, so the groups are unchanged. The gap rows go to the existing gap journal
and hold a slot and a reason, never a signature or an address. The slots of waiting rows go to the existing
pending marker, in the same form, until the rows are stored.

| Store group(s) | Reviewed source | Storage-surface fingerprint |
| --- | --- | --- |
| `stream, indexer` | `packages/rpc/src/fetcher.ts` | `86ac32091a448c00-919b5973ac956ea4-7ec6ad6f02911d97-508a41336728dfcf` |
