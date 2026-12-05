# The order store

The reconciler kept orders in memory, which is correct for a process and useless across a restart: an
order that existed five seconds ago would 404 after a deploy, and *"we lost your order"* is the worst
sentence a trading product can say.

~~~ts
new OrderReconciler({ persister: new FileOrderStore(path) })   // save on every transition
new FileOrderStore(path).get(requestId)                        // read after a restart
~~~

---

## Two decisions

1. **The whole file is rewritten on save.** Order counts are small, the file is the source of truth,
   and an append-only log would need a compaction story for an uncertain benefit. The write is
   **write-then-rename**, so a crash mid-write leaves the previous file intact.
2. **Bigints are strings on disk.** Block heights exceed 2^53 eventually, and a store that rounds
   them stores the wrong expiry.

---

## The route distinguishes three facts

| Status | Meaning |
| --- | --- |
| **501** | no order store is configured on this server |
| **404** | a store exists and has no such request id |
| **200** | the record, with its history and exact block height |

Collapsing the first two into 404 would send an operator looking for an order that was never
persisted, which is a different investigation from "the order is missing".

---

## What it does not do

- **No submission.** Nothing signs or sends; `POST /orders` is still 501. This closes the *read* half
  of order persistence and leaves the half that spends money untouched.
- **No compaction or retention.** The file grows with orders, and nothing prunes terminal ones.
- **No multi-writer safety.** Two processes writing the same file will lose updates; the store is
  single-writer like the event store.

---

## Tests

A reopened store restores duplicate protection and polling. Malformed files or rows set `complete` to false. The store preserves the original bytes and refuses writes, reconciliation and record lookups until repaired. Its size counts the rows it decoded. Tests cover these cases, bigint reload and isolated histories. The server suite checks
route outcomes and exact string encoding.
