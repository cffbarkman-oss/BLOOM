# 10wh-ingest: rows that one page of the listing does not show

The fetcher keeps its last signature listing (at most `limit + 1` rows of signature, slot, time and error), listed rows
that wait for their turn (at most `maxUnresolved`, given up after 750 slots) and a count of the gap rows it
recorded for transactions it never saw. In catch-up mode, it also keeps the signatures and
positions of at most max(remember, maxUnresolved) recently delivered transactions (remember is 5,000 by default).
The runner keeps only a bounded count per store of partially unreadable decoded transactions, to limit the gap journal. All stay in memory, for the same address and with the same meaning as the
pending and expired reads next to them, so the groups are unchanged. The gap rows go to the existing gap journal
and hold a slot and a reason, never a signature or an address. The slots of waiting rows go to the existing
pending marker, in the same form, until the rows are stored.

| Store group(s) | Reviewed source | Storage-surface fingerprint |
| --- | --- | --- |
| `stream, indexer` | `packages/rpc/src/fetcher.ts` | `9e7c9e00f8736e8b-f31fd9fdebf5132d-255aea46b0d93cbb-2e8704edfd56f377` |
| `runner-events` | `packages/runner/src/runner.ts` | `02341d511ce2a7cb-32976abf6de2fd9b-ed3a8f235cbf159d-31c1aaf3a24b1f7f` |
