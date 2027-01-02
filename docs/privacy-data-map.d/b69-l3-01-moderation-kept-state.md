# b69-l3-01-moderation-kept-state: the replayed moderation cases stay in memory between calls

`ModerationWorkspace` no longer replays its whole journal on every call. It keeps one validated
replay and adds the entries that came after it. So reports with their reporter and evidence
references, decisions, appeals and reviews now stay in process memory between calls.

This adds no new data, subject, field or file. The journal object of this process already holds the
same entries in memory, even when the journal is a file. So the store group and its retention key
still fit.

- **What is held:** the events by id, the cases by report id, and the decisions in force grouped by
  target. The groups are made from the cases and are dropped with the next entry.
- **Lifetime:** the replay lives as long as the service object. It is never written anywhere. It
  sits in a private `#` field, so a logged or serialized service does not show it.
- **Currency:** on every call the journal must first confirm where the replay ended, and name the
  entries that came after. Without that, nothing is kept and every entry is read again.
- **Going back:** the service also remembers the count and hash of the last entry that it read. A
  journal without that entry is unavailable: it may have lost a decision to hide a post.

| Store group(s) | Reviewed source | Storage-surface fingerprint |
| --- | --- | --- |
| `moderation-workspace` | `packages/community/src/moderation-workspace.ts` | `d97c7372cbfcd849-f38044ba9d6d56cc-8a600a0307d53b22-ede00d790e87a2e7` |
