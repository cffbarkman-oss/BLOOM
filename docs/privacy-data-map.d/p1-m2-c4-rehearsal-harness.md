# Devnet rehearsal harness

`packages/frontier-e2e/src/devnet-rehearsal-harness.ts` returns a step record.
A step has an id, name, label, cluster, inputs digest, result and time.
The input bytes are hashed and never kept.
No address, balance, signature, key path or user field enters it.
The module keeps no state between calls. It writes no file and logs nothing.
A caller that saves a record chooses where.
Raw evidence stays outside every repository (8 Dec 2026, R6 to R11).

The new module has no storage surface, so the gate lists none for it.
The row below repeats the unchanged digest of the cluster fence it relies on.
That fence was read for this item. It reads one genesis hash and keeps nothing.

| Store group(s) | Reviewed source | Storage-surface fingerprint |
| --- | --- | --- |
| `nonstore` | `packages/frontier-gates/src/cluster.ts` | `943d984901d6d895-e7656b3db330ff6c-c68de7e233d5496b-bbfab656d1f22481` |
