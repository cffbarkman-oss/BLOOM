# 10wh-messaging-state: one validated state per expiry sweep

No new stored data. In `service.ts` the set of journal record ids that replay
already kept in a local variable is now a field of the same per-call replay
state, so an expiry record can be checked against it. The service also keeps
one true-or-false flag while a sweep runs, with no user data in it. The journal
records, their fields and the store group are unchanged.

| Store group(s) | Reviewed source | Storage-surface fingerprint |
| --- | --- | --- |
| `messaging-domain` | `packages/messaging/src/service.ts` | `2581f470e0f5d677-e2243dbeb80bb051-bed7ffa348b6e0b2-f2724892de68ff4a` |
