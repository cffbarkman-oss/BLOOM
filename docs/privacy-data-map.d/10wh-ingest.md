# 10wh-ingest: rows that one page of the listing does not show

In memory, the fetcher keeps its last signature listing (at most `limit + 1` rows of signature, slot, time and
error), listed rows that wait for their turn (at most `maxUnresolved`, given up after 750 slots) and a count of the
gap rows it recorded for transactions it never saw. It also keeps the signature, slot and position of
delivered transactions. It keeps at most max(remember, maxUnresolved) of these, 5,000 by default. The runner
keeps at most 999 recorded signatures and a row count per store, so that one process writes a signature once and adds
at most 1,000 rows. The scheduler keeps a callback from the last batch, for the losses and waiting rows that a stop
still has to record. All of it is for the same address and has the same meaning as the pending and expired reads next
to it, so the groups are unchanged.

The internal gap journal `<events>.history-gaps.jsonl` holds two kinds of fetch gaps. A named gap stores the
signature of its transaction, the slot and a reason. It stands for a read that failed or was given up, or for a delivered
transaction with cut logs or with trades that could not be read or priced. A gap for transactions that were never
seen stores only a reason and a slot, which can be null. Neither kind holds an address. The slots of waiting rows go
to the existing pending marker, without a signature, until the rows are stored. Public health shows only slots and
counts, never a signature.

| Store group(s) | Reviewed source | Storage-surface fingerprint |
| --- | --- | --- |
| `stream, indexer` | `packages/rpc/src/fetcher.ts` | `06c474ec23c82f06-ea0f4db5c57319c3-5d9b29f5df654262-f678f39519362b7c` |
| `runner-events` | `packages/runner/src/runner.ts` | `2be5873b01b3a17a-9447c0f44afb1f33-d1f94ce24459972b-4b22023437c46d34` |
