# 10wh-ingest-gaps: rows that one page of the listing does not show

The fetcher keeps its last signature page (at most `limit` rows of signature, slot, time and error) and a count
of the gap rows it recorded for transactions it never saw. Both stay in memory, for the same address and with the
same meaning as the pending and expired reads next to them, so the groups are unchanged. The gap rows go to the
existing gap journal and hold a slot and a reason, never a signature or an address. `read-plan.ts` holds
times only.

| Store group(s) | Reviewed source | Storage-surface fingerprint |
| --- | --- | --- |
| `stream, indexer` | `packages/rpc/src/fetcher.ts` | `2824d84a5f460f1f-6907ab5adb3ead7e-134303cb7ad2e6ed-a075268a7f1553c5` |
