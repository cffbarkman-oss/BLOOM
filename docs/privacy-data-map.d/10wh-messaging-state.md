# 10wh-messaging-state: one validated state per expiry sweep

No new stored data. In `service.ts` the set of journal record ids that replay
already kept in a local variable is now a field of the same per-call replay
state, so an expiry record can be checked against it. The service also keeps
one true-or-false flag while a sweep runs, with no user data in it. The journal
records, their fields and the store group are unchanged.

| Store group(s) | Reviewed source | Storage-surface fingerprint |
| --- | --- | --- |
| `messaging-domain` | `packages/messaging/src/service.ts` | `500430a1d4936094-9434c2cd555b63b6-583f4c9f850f229e-bde5aa5f59070415` |
