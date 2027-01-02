# p4-m7-c4-gate-launch-announcements: checked publication of launch announcements

No new store and no new kind of record. A published announcement goes into the community
journal that the host already keeps. The record format is the existing one. That journal
stays registered under `community-content` through its own sources.

- `AnnouncementScheduler` has one new field, the optional publisher. It holds functions
  and no personal data. The announcement histories stay as they were.
- `SocialBackend` has one new field for the composed scheduler, posting service and queries.
  The backend opens no journal for them. Moderation decisions about an announcement go
  into the existing workspace journal, with the same fields as for a social post.

Between calls the gate keeps no answer about permission, creator, token or moderation.

| Store group(s) | Reviewed source | Storage-surface fingerprint |
| --- | --- | --- |
| `community-content` | `packages/community/src/announcement-scheduler.ts` | `efe9df09568cf01b-2452ec2e27482fad-cf58972091185774-6d7e1a74cf72668d` |
| `social-domain, social-moderation, social-consent, moderation-workspace` | `packages/community/src/social-backend.ts` | `a95ca5f950dad7aa-abac961ac448f15f-d13cc755db7d885b-4c635b2224232933` |
