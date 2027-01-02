# w40-15-c3-notify-revocation-and-order-routing: revoke wallet access by its own index

`NotificationEngine` changes two private in-memory fields. Neither holds a new kind of data about a person:

- `#idsByAccess` replaces `#recheckedIds`. It maps a category, a user ID and a tracking record ID (or a
  market rule ID) to the IDs of the notices that need this access. All of them already stand in the notice
  itself. An entry leaves in the same step as its last notice.
- `#revokedWallets` is new. Each revoked pair of user ID and tracking record ID stays there with the engine
  clock at that time. The tracking record ID is opaque and never reused. No address, label or activity is kept.
  The pair keeps later notices of that wallet away. So it stays after the retention period has ended.
  `maxEntries` bounds the map. When it is full, a revocation older than the retention period makes room.

The local names `ids` and `oldest` point into these two maps for the length of one call. Nothing goes to disk
or into a log, and nothing outlives the process. The `notifications` group already names recipient IDs and
wallet access scope as its fields. A saved preference in that group has the same lifetime. The group, its
fields and its retention key therefore stay as they are.

| Store group(s) | Reviewed source | Storage-surface fingerprint |
| --- | --- | --- |
| `notifications` | `packages/notify/src/engine.ts` | `74f75c3861fc3a43-cdb8322fa0c2d8fe-19a5ccf32fdf283d-4d540c77c5afcff3` |
