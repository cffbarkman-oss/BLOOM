# w40-09-c4-indexer-gap-recovery-and-health: open holes below the cursor

The checkpoint audit gains `HoleStore`, an interface that the host implements and injects.
It holds the open holes. Each one is a slot and a transaction signature, nothing else. The
host adds a hole when a batch skips one transaction below its own cursor slot. A recovery removes
it after the host's callback has processed that whole slot.

The other new sets and the map live only for one recovery call. They hold the same
slots and signatures. The module itself still opens no file and no network connection.

This is pending fetch state over public chain data. The `indexer` group already covers it,
with the same fields and retention key. The checkpoint text itself has no new field.

| Store group(s) | Reviewed source | Storage-surface fingerprint |
| --- | --- | --- |
| `indexer` | `packages/indexer/src/checkpoint-gap-audit.ts` | `da799fa43c28fb81-4d0620b99801756d-31373bc999496cdf-e80163a495ed0c4c` |
