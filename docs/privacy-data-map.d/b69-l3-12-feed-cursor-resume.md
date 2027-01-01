# b69-l3-12-feed-cursor-resume: pairs that were ever friends

The replay that `SocialService` keeps in memory has a new set named `onceFriends`.
It holds each pair of principal ids whose friendship was accepted at some time.

- A feed reads it when a cursor names a post that was for friends. The viewer may have seen that post before the friendship ended.
- The friendship map alone cannot tell this. A revoked or renewed request looks the same, whether accepted before or not.

Both ids and the acceptance are already in the kept friendship records of the same journal.
So there is no new subject, field or source of data. The journal replay builds the set and copies it along. It ends with the service object.
Nothing is written to disk, logged or returned to a caller. The store group and its retention key still fit.

| Store group(s) | Reviewed source | Storage-surface fingerprint |
| --- | --- | --- |
| `social-domain` | `packages/community/src/social.ts` | `a46652a690a8b582-7d9c1a0310cb2b24-8b15e6d286b998a0-72f8078f0667bbf6` |
