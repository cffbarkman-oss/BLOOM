# 10wh-messaging-state: one validated state per expiry sweep

No new stored data. In `service.ts` the set of journal record ids that replay
already kept in a local variable is now a field of the same per-call replay
state, so an expiry record can be checked against it. The service also keeps
one true-or-false flag while a sweep runs, with no user data in it. The journal
records, their fields and the store group are unchanged.

| Store group(s) | Reviewed source | Storage-surface fingerprint |
| --- | --- | --- |
| `messaging-domain` | `packages/messaging/src/service.ts` | `8d57be9f2c3b7f8d-7dd46dfb6e6a8112-71e17614d44ac579-9d389f6356bf0ab0` |
