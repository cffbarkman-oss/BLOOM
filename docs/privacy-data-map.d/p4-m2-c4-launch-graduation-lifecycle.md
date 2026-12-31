# p4-m2-c4-launch-graduation-lifecycle: read one launch from the lifecycle log

`InMemoryEventLog` in `log.ts` gains a second Map. It lists the records of each launch by launch id, so that
a reader of one launch does not copy every other launch for each live event. It holds the same record objects
as the existing list and id Map, and it lives and ends with them. `FileEventLog` fills it when it opens its file.
Nothing new is written to disk, sent or logged, and no field is added to a record.

The new module `launch-graduation-lifecycle.ts` stores nothing itself. Its records name public devnet or
localnet accounts, transaction signatures and slots in the existing evidence ids. The `lifecycle` group already
covers evidence ids, sources and signatures, so its fields and retention key stay the same.

| Store group(s) | Reviewed source | Storage-surface fingerprint |
| --- | --- | --- |
| `lifecycle` | `packages/lifecycle/src/log.ts` | `68d464eee7073c08-ae58c9f7c71e469b-9def3154767811ad-faf11b7dddfd88f9` |
