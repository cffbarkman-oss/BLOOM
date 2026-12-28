# perf-messaging-kept-state: validated messages stay in memory between calls

`MessagingService` no longer replays the whole journal on every call. It keeps
one validated state and exactly the journal records that the state was built
from. So validated rooms, memberships, requests, conversations, messages, edit
history and abuse evidence now stay in process memory between calls.

This adds no new data and no new store. The in-memory journal of the same
process already holds the same records, also when the journal is a file. The
kept copy costs about 1.5 MB per 1,000 messages.

- **Expiry:** an expired message loses its content in the kept state, as before
  in every replay. Its original text remains in the kept records, as it does in
  the journal. Erasure from both is still open under TODO(Q05).
- **Lifetime:** the copy lives as long as the service object. It is never
  written anywhere. It sits in a private `#` field, so a logged or serialized
  service does not show it.
- **Currency:** on every call the repository must first confirm the kept
  records and name the ones that came after. Without that, nothing is kept.
  Both this call and the next one then read the whole journal again.

One more set lives only while a single replay runs. It holds references to
edit-history containers and no user data of its own. The store group, its
fields and its retention key are unchanged.

| Store group(s) | Reviewed source | Storage-surface fingerprint |
| --- | --- | --- |
| `messaging-domain` | `packages/messaging/src/service.ts` | `4c0b9846717cf2fd-c6485c2efd6d6988-f9f8806c8891d9a3-200fa611f4e6f9ac` |
