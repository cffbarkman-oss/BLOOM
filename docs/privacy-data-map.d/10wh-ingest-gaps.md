# 10wh-ingest-gaps: rows that one page of the listing does not show

The fetcher keeps its last signature listing (at most `limit + 1` rows of signature, slot, time and error),
the signature(s) dropped on the last overrun, and a count of the gap rows it recorded for transactions it
never saw. All stay in memory, for the same address and with the same meaning as the pending and expired
reads next to them, so the groups are unchanged. The gap rows go to the existing gap journal and hold a slot
and a reason, never a signature or an address. `read-plan.ts` holds times and pending wait callbacks only.

| Store group(s) | Reviewed source | Storage-surface fingerprint |
| --- | --- | --- |
| `stream, indexer` | `packages/rpc/src/fetcher.ts` | `3a5f31309ff1c580-42d9264fe6eec894-a176ce1f7778149b-d4fa2cba14a4d38f` |
