# 10wh-ingest: rows that one page of the listing does not show

In memory, the fetcher keeps its last signature listing (at most `limit + 1` rows of signature, slot, time and error),
listed rows that wait for their turn (at most `maxUnresolved`, given up after 750 slots) and a count of the gap rows
it recorded for transactions it never saw. It also keeps the signature, slot and position of delivered transactions.
It keeps at most max(remember, maxUnresolved) of these, 5,000 by default. It keeps the listed row (signature, slot,
time and error) of each transaction that a listing calls reverted and that was not read, and whether it was delivered
like that, only as long as it knows that transaction for another reason given here. It keeps up to 5,000 slots,
without a signature, that have a delivered transaction of unknown position, or a listed one that it has forgotten. A
batch carries the signature lists of its slots until it is written. They can also name transactions of other addresses
in the same public block. The event store compares them with its own events and keeps none of them. It keeps the rows
that a cancelled poll had listed (at most 2,001), until a later poll has delivered them, keeps them for a retry or
reported them as lost. It keeps the signatures of those rows that the last look back has reported as lost (at most
1,000). The event store keeps the fetch gaps of its journal (source, signatures, slot and reason) and those that it
found in the pending marker of an earlier process. So each is written once, the journal gets at most 1,000 of them, and no slot takes
positions from a list that lacks a row which an earlier process was shown. The scheduler keeps a callback from
the last batch or the cancelled poll, for the losses and waiting rows that a stop still has to record. All of it is
for the same address and has the same meaning as the pending and expired reads next to it, so the groups are
unchanged.

`packages/rpc/src/block-read.ts` keeps nothing after a poll. Until the poll has used the block, it holds the signature and
the position of every transaction in it. In full it holds only those that have the watched address among their accounts, and those
that a listing for this address has already named. This replaces the older sentence about that file in the map. It stays `nonstore`.

The internal gap journal `<events>.history-gaps.jsonl` holds two kinds of fetch gaps. A named gap stores the
signature of its transaction, the slot and a reason. It stands for a read that failed or was given up, or for a delivered
transaction with cut logs or with trades that could not be read or priced. A gap for a stretch or for listed rows that
were never read stores a reason, a slot, which can be null, and the signatures of its lost rows in that slot, at most 100. With more
of them it stores none. Neither kind holds an address. The slots of waiting rows, and of
rows that a stopped poll had listed, go to the existing pending marker, with the same kind of list, until the rows are stored. The
next process moves what is left there to the journal. These are signatures of public transactions of the watched address, of the same kind
as those that the event file and the marker of an unwritten batch already hold. Public health shows only slots and counts, never a signature.

| Store group(s) | Reviewed source | Storage-surface fingerprint |
| --- | --- | --- |
| `stream, indexer` | `packages/rpc/src/fetcher.ts` | `40c3fa6c26bfb075-a07a8a1556ef4427-b25d100f7760efaf-d81b53455c73ce41` |
| `nonstore` | `packages/rpc/src/block-read.ts` | `77c71d0dc090fd3b-68009c0beb59d462-01d255705606f233-c1e3b473cf4191f4` |
| `runner-events` | `packages/runner/src/runner.ts` | `1def419a5bbaaa96-c5e4db193d75aca3-8fc2aa4ccefe2498-53d168e56118fcab` |
| `runner-events` | `packages/runner/src/store.ts` | `6edbffdf719d30c8-5e2eaf94bb9c1be3-1c167e5f674c211d-0bfea7a89267bc87` |
