# 10wh-ingest-gaps: rows that one page of the listing does not show

The fetcher keeps its last signature listing (at most `limit + 1` rows of signature, slot, time and error),
the signature(s) dropped on the last overrun, and a count of the gap rows it recorded for transactions it
never saw. All stay in memory, for the same address and with the same meaning as the pending and expired
reads next to them, so the groups are unchanged. The gap rows go to the existing gap journal and hold a slot,
a reason and the signatures of the lost rows (see `10wh-ingest.md`), never an address. `read-plan.ts` holds times and pending wait callbacks only.

| Store group(s) | Reviewed source | Storage-surface fingerprint |
| --- | --- | --- |
| `stream, indexer` | `packages/rpc/src/fetcher.ts` | `794a88e60a284356-9be2948decb64efd-1182bb16c830ba74-5b952e4ebc9ec3b6` |
