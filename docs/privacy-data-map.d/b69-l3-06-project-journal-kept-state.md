# b69-l3-06-project-journal-kept-state: the replayed project journal stays in memory between calls

The project services no longer replay the whole community journal on every call. Posting, moderation,
queries and launch announcements share one validated replay for each journal. Each call adds only
the records that came after it. So posts with their original text, moderation actions, appeals and abuse
evidence now stay in process memory between calls.

This adds no new data, subject, field or file. The journal object of this process already holds the
same records in memory, even when the journal is a file. So the store group and its retention key
still fit.

- **What is held:** frozen copies of the records by id, and what they amount to: posts, actions,
  appeals and abuse holds.
- **Lifetime:** the replay lives as long as the journal object. It is never
  written anywhere. No service has it as a field, so a logged or serialized service does not show it.
- **Currency:** on every call the journal must first confirm where the replay ended, and name the
  records that came after. Without that, nothing is kept and every record is read again. A write that
  fails has the same effect.
- **Who gets it:** nobody outside the package's own services. A returned item is a copy. The host's
  announcement gate gets its own maps with frozen values. As before, they hold no original texts.

| Store group(s) | Reviewed source | Storage-surface fingerprint |
| --- | --- | --- |
| `community-content` | `packages/community/src/moderation.ts` | `9d2e12893c6b7ec1-a143561887f5dd60-5a51281f59fd5250-4513e13d0d4a3938` |
