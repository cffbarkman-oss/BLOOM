# b69-l3-19-consent-journal-read-cache: the replayed consent journal stays in memory

`SocialConsentService` no longer replays its whole journal on every call. It keeps one validated
replay and adds the records that came after it. So the author, post, revision, instruction and time of
each promotional-reuse record now stay in memory.

This adds no new data, subject, field or file. The journal object of this process already holds the
same records in memory, even when the journal is a file. So the store group and its retention key
still fit.

- **What is held:** copies of the records in journal order, and by post id the last record of each.
- **Lifetime:** the replay lives as long as the service object. It is never written anywhere. It
  sits in a private `#` field, so a logged or serialized service does not show it.
- **Currency:** on every call the journal must first confirm where the replay ended, and name the
  records that came after. Without that, every record is read again. So a withdrawal counts on the
  very next read.
- **Going back:** a journal without a record that was read before is refused. It may have lost a
  withdrawal.
- **Posts:** on each call the host is asked about every post with a record. Its answers are not kept.
- **Who gets it:** nobody. A returned record is a copy for the author of that one post.

| Store group(s) | Reviewed source | Storage-surface fingerprint |
| --- | --- | --- |
| `social-consent` | `packages/community/src/social-consent.ts` | `a198a95c2a68f8ce-a7e8da714fec13d0-722f9150b07d0040-047b692ac41bffab` |
