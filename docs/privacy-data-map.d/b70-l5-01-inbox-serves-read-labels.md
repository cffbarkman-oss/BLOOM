# b70-l5-01-inbox-serves-read-labels: the inbox route serves read labels

`GET /notifications/inbox` now returns three more values to the owner of the inbox:

- `read` on each notice: read, unread or unknown. It follows from the acknowledgement time, which the route
  already returned, and from how much of the history is known.
- `coverage` and `unread` on the page: one word for how complete that history is, and a count of the owner's unread notices.

The route takes them from `NotificationEngine.readNotifications` instead of `listInbox`. It keeps nothing between
requests, writes nothing to disk or into a log, and every response stays `no-store`. Another user's notices, and how
complete another user's history is, are never part of the answer. The store group keeps its fields and its retention key.

| Store group(s) | Reviewed source | Storage-surface fingerprint |
| --- | --- | --- |
| `notifications` | `packages/server/src/routes/notify/http.ts` | `374462d14256ad13-8de9ee0078625ae1-19baed067101dee6-7de17c87fb300b8d` |
