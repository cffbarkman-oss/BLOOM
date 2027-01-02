# w40-14-c3-webhooks-limits-and-url-redelivery: one webhook row per URL of an occurrence

The delivery queue in `service.ts` is now a set of rows. Before, it was a map
keyed by the delivery ID, which allowed one row per occurrence. After a real URL
update the same occurrence can be queued again for the new URL. The cancelled row
of the old URL stays readable next to it, so two rows can share a delivery ID.

- **New field:** each row has one flag, `urlReplaced`. It says that an update
  replaced the URL while the row was waiting. It holds no URL and no user data.
- **Exposure:** the flag is never returned. Logs keep the same fields as before.
- **Bounds:** all rows still count against the same limits. At most 100 finished
  rows stay per subscription, for one day. Waiting rows never exceed
  `maxDeliveries`.
- **Deletion:** deleting a subscription still removes all its rows.

The usage view and the limit error hold two counts of the calling owner's own
subscriptions. They are computed for each call and nothing is stored.

The store group and its retention key are unchanged.

| Store group(s) | Reviewed source | Storage-surface fingerprint |
| --- | --- | --- |
| `notifications` | `packages/webhooks/src/service.ts` | `0154212a7791f2ba-eb4f208827c0656c-44e37dd9dba407e3-2ca1823a6edebf28` |
