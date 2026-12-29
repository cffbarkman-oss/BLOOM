# w16-04-notify-engine-cancel-and-inbox-index: index the notification inbox by owner

`NotificationEngine` gains three private in-memory fields. None of them holds new data about a person:

- `#inboxIdsByUser` maps a user ID to the IDs of that user's inbox rows. Both already stand in the
  inbox row itself. An ID leaves the index in the same step as its row, and a user without rows has
  no entry. So the index never outlives the notices it points to.
- `#recheckedIds` holds the IDs of wallet and market rows, whose access is checked again on every read.
- `#firstExpiry` is one time: the earliest expiry over all stores. Expired data still goes at the first
  call from then on.

Nothing is written to disk or logged. The subject, the fields and the retention key do not change.

| Store group(s) | Reviewed source | Storage-surface fingerprint |
| --- | --- | --- |
| `notifications` | `packages/notify/src/engine.ts` | `55e54aabbad226f5-4d7740c441fa34e5-518502bfef9fbdb6-d28062170cc572e8` |
