# b69-l3-d04-social-notice-share: limit social notices and hide those of blocked actors

`NotificationEngine` changes how its private in-memory stores count. It keeps no new kind of data about a person:

- `NoticeStore` replaces the plain Map of six stores. It counts the social entries of its store, in total and per
  actor. The actor ID is the subject ID that each of these entries already had. A count leaves together with the last
  entry of that actor, so nothing about an actor outlives the notices.
- `actorId` on social entries repeats that same subject ID. A dedupe window now holds this ID next to its key and its end.
- `#share` holds the two configured limits. They are numbers of the host and concern no person.
- `#hasBlocked` is the host's own lookup. The engine asks it when a user reads the inbox or acknowledges a notice.
  It never stores an answer, so the engine keeps no list of blocks.

The local names `byActor`, `blocks`, `due` and `rows` last only for one call. A saved copy keeps its fields and its version.

In `sources.ts`, `unshared` holds the version numbers of a single post for one call. It holds no text and no identifier.

Nothing goes to disk or into a log, and nothing outlives the process. The `notifications` group already names recipient
IDs and subject IDs as its fields. The group, its fields and its retention key therefore stay as they are.

| Store group(s) | Reviewed source | Storage-surface fingerprint |
| --- | --- | --- |
| `notifications` | `packages/notify/src/engine.ts` | `6c0cb03e17fdb8e7-104eb67f9ba5e34a-8d3d7e5a902ef37a-25aa64ae6d7d0707` |
| `notifications` | `packages/notify/src/sources.ts` | `2a4ea57462c70f01-cf9e1606765c12d6-ca388db98a10093c-92f4594a421415bc` |
