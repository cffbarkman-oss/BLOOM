# 10wh-ingest: rows that one page of the listing does not show

The fetcher keeps its last signature page (at most `limit` rows of signature, slot, time and error), listed rows
that wait for their turn (at most `maxUnresolved`, given up after 750 slots) and a count of the gap rows it
recorded for transactions it never saw. All stay in memory, for the same address and with the same meaning as the
pending and expired reads next to them, so the groups are unchanged. The gap rows go to the existing gap journal
and hold a slot and a reason, never a signature or an address.

| Store group(s) | Reviewed source | Storage-surface fingerprint |
| --- | --- | --- |
| `stream, indexer` | `packages/rpc/src/fetcher.ts` | `4b9cc902621294b6-bba9b1540e762e88-55936f5037a26576-a3e8444f4e76fa3e` |
