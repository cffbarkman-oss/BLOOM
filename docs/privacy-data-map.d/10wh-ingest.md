# 10wh-ingest: rows that one page of the listing does not show

In memory, the fetcher keeps its last signature listing (at most `limit + 1` rows of signature, slot, time and
error), listed rows that wait for their turn (at most `maxUnresolved`, given up after 750 slots) and a count of the
gap rows it recorded for transactions it never saw. It also keeps the signature, slot and position of
delivered transactions. It keeps at most max(remember, maxUnresolved) of these, 5,000 by default. It keeps up to 5,000 slots,
without a signature, that have a delivered transaction of unknown position. It keeps the rows
that a cancelled poll had listed (at most 2,001), until a later poll has delivered them, keeps them for a retry or reported
them as lost. It keeps the signatures of the rows that the last look back reported as lost (at most 1,000). The event store
keeps the names (source, signature and slot) of the fetch gaps in its journal and their number, so that each is written once
and the journal gets at most 1,000 of them. The scheduler keeps a callback from the last batch or the cancelled poll, for
the losses and waiting rows that a stop still has to record. All of it is for the same address and has the same meaning as
the pending and expired reads next to it, so the groups are unchanged.

The internal gap journal `<events>.history-gaps.jsonl` holds two kinds of fetch gaps. A named gap stores the
signature of its transaction, the slot and a reason. It stands for a read that failed or was given up, or for a delivered
transaction with cut logs or with trades that could not be read or priced. A gap for transactions that were never
seen stores only a reason and a slot, which can be null. Neither kind holds an address. The slots of waiting rows, and of
rows that a stopped poll had listed, go to the existing pending marker, without a signature, until the rows are stored. The
next process moves what is left there to the journal. Public health shows only slots and counts, never a signature.

| Store group(s) | Reviewed source | Storage-surface fingerprint |
| --- | --- | --- |
| `stream, indexer` | `packages/rpc/src/fetcher.ts` | `79500fe16775d5ee-9dd40706c1b9d109-3a74afe5786c7b09-27c575c8bd580855` |
| `runner-events` | `packages/runner/src/runner.ts` | `7f83722613d4ebbb-cc4310f7b6ab693b-1ff635521f720d7e-310d22669c2b5fa0` |
| `runner-events` | `packages/runner/src/store.ts` | `9fd56b82f0fe6410-73a546bbd8df605d-94e16952f8130a52-b61571518bc02b9c` |
