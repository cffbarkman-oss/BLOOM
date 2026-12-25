# 10wh-messaging-state: one relationship answer per author within one list, one validated state per expiry sweep

No new stored data. `backend.ts` gains a map from peer id to that peer's
relationship with the reader (friends, others, blocked or unknown). It is made
inside one synchronous list or abuse check and dropped when that call returns,
so no answer is reused by a later call. In `service.ts` the set of journal
record ids that replay already kept in a local variable is now a field of the
same per-call replay state. The store groups are unchanged.

| Store group(s) | Reviewed source | Storage-surface fingerprint |
| --- | --- | --- |
| `messaging-domain, messaging-moderation` | `packages/messaging/src/backend.ts` | `f32605ee46a9cb28-c9990b0f854cdbf0-10ce8fe3eb9210b0-47b0197557024d2d` |
| `messaging-domain` | `packages/messaging/src/service.ts` | `aa173beacd287207-c753829cf23e597e-56ed5d7acf291b50-b36fd7b1ae4d04e4` |
