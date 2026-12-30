# p6-m7-c3-notify-preserve-read-notifications: keep read state over a restart

`NotificationEngine` changes one private in-memory field and adds three:

- `#seen` now keeps the user ID, event ID, category, subject ID and observation time of an event that was
  taken in for a user. Before, it kept only the first two, in its key. The entry leaves at the same time as before.
- `#seenByUser` is new. It maps a user ID to the keys of that user's entries in `#seen`. A key leaves with its entry.
- `#histories` is new. It maps a user ID to one time and one word that say how complete the loaded read
  history is. The map is emptied one retention period after the first clock of the process. `maxEntries` bounds it.
- `#startedAt` is new. It is the first clock of the process and says nothing about a person.

The local collections in `loadNotifications` last for one call. Nothing goes to disk or into a log.

`saveNotifications` returns one user's notices, event and subject IDs, delivery times and acknowledgement times
to the host. The `notifications` group already names all of these fields. No host in
this repository stores the result yet. A host that does so keeps it under the same retention key, and removes it when
the user's other notification data is removed. A loaded copy brings nothing back that has expired, and the access
checks for wallet and market notices apply to it at once. So the group, its fields and its retention key stay as they are.

The new file `packages/notify/src/preserve-read-notifications.ts` only checks and labels a copy. It has no storage signal.

| Store group(s) | Reviewed source | Storage-surface fingerprint |
| --- | --- | --- |
| `notifications` | `packages/notify/src/engine.ts` | `ca699c069d0987c0-d8622694910eac3f-8f591e70ebfdfdd2-2494d951901cc87a` |
