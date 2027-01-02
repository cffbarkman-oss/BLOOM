# b69-l3-03-room-invite-consent: invites need consent and have a limit

`MessagingService` now reads two more facts from the journal records that it
already stores. It writes no new record kind and no new field.

- **Who blocked a request:** request id to the principal id in the `blocked`
  decision. It is the actor of that record. The service uses it
  to list a blocked request only for the person who blocked it.
- **Invite charges:** the time and the inviter of each recorded invite, in the
  existing list of charges. They feed the `inviteMax` budget. No invited person is
  copied there.
- **Relationship answers:** person id to the answer of the host about a block or a
  friendship. This map lives for one read, so one list asks about each person
  once. It replaces the yes or no map that the unread and digest reads had.

The first two belong to the replayed state. It stays in memory between calls, and a
replay of the journal rebuilds it. Both go away with the service. The store
group, its fields and its retention key still describe this data.

| Store group(s) | Reviewed source | Storage-surface fingerprint |
| --- | --- | --- |
| `messaging-domain` | `packages/messaging/src/service.ts` | `20bf18e673b9b2de-ad35700263b8e61e-a92a9e799efcbac8-07af1d10b454622b` |
