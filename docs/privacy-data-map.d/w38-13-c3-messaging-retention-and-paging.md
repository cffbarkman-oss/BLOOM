# w38-13-c3-messaging-retention-and-paging: a cursor keeps its place after a hide

No new stored data and no new container that outlives a call. In `service.ts`
a message or event list is now read in two steps. The service first takes every
entry of the one room or conversation and cuts that list at the cursor. Then it
withholds what this viewer may not see. Before, it did both in one step, so the
position of a hidden entry was lost and the reader started again at the top.

- **Lifetime:** both lists live only while one request runs.
- **Exposure:** a hidden entry is used as a position and is never returned. A
  cursor for an entry of another room or conversation still answers like an
  unknown one. So does a cursor for an old event of a withdrawn or expired
  message, as before.
- **Retention:** two new constants bound the accepted `retentionSeconds` and the
  clock reading. The deadline of a stored message is computed as before.

The journal records, their fields, the store group and its retention key are
unchanged.

| Store group(s) | Reviewed source | Storage-surface fingerprint |
| --- | --- | --- |
| `messaging-domain` | `packages/messaging/src/service.ts` | `e732cd7d145020fe-8763bc5e3748d840-a9437fa171a1b545-421ed64161561fba` |
