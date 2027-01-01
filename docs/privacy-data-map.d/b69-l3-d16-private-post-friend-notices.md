# b69-l3-d16-private-post-friend-notices: hide notices of private posts and limit repeated friend requests

`NotificationEngine` keeps no new kind of data about a person:

- `#requestsByPair` holds event IDs of friend requests that gave a notice, by recipient ID and requester ID. The
  replay entry of each request (`#seen`) already has all three IDs. An event ID leaves the index together with that
  entry, so nothing about a request outlives its retention period.
- `eventId` on inbox and outbox rows repeats the event ID that the replay entry of the same notice already has.
- `#requestLimit` holds the two configured numbers of the host. They concern no person.
- `#canSee` is the host's own lookup. The engine asks it when a user reads the inbox or acknowledges a notice, and when
  the host lists the outbox. It never stores an answer, so the engine keeps no list of private posts.

The local names `requested`, `rules` and `rows` last only for one call. A saved copy keeps its fields and its version.
In `sources.ts` the storage surface is unchanged.

Nothing goes to disk or into a log, and nothing outlives the process. The `notifications` group already names recipient
IDs and subject IDs as its fields. The group, its fields and its retention key therefore stay as they are.

| Store group(s) | Reviewed source | Storage-surface fingerprint |
| --- | --- | --- |
| `notifications` | `packages/notify/src/engine.ts` | `d2c0d1b4a638b72f-c35e04d7cae22b2c-24cc2f67fe52677e-96a9566a90aeba1b` |
