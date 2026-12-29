# w40-13: a backfill can append to its checkpoint instead of rewriting it

No new kind of data and no new place for it. The checkpoint still holds slot
ranges only: numbers of public blocks, no wallet, address, amount or signature.

- **`backfill-progress.ts`:** the class keeps its one field, the finished
  ranges. A finished range is now merged into that list in place. The new
  method `toJSONWith` returns the next checkpoint as a copy for the host. The
  method keeps nothing after it returns.
- **`backfill-run.ts`:** a host may supply `appendProgress`. It receives
  finished ranges one at a time. The host stores it next to the saved checkpoint,
  under the same retention key. The next whole save replaces the saved ranges
  and everything appended to them, so the appended part stays bounded.

Purging the checkpoint therefore has to cover both parts, as they are one
record. The store group, its fields and its retention key are unchanged.

| Store group(s) | Reviewed source | Storage-surface fingerprint |
| --- | --- | --- |
| `stream` | `packages/stream/src/backfill-progress.ts` | `b86734ff9f694ca0-95ec3fbfbe7551fa-5687c0eace78add7-5a620b8e904c78e3` |
| `stream` | `packages/stream/src/backfill-run.ts` | `5a5eadfd43a059f8-61a1add40fd8b1ec-9895ea4601873c57-d5d3bdbc49c93444` |
