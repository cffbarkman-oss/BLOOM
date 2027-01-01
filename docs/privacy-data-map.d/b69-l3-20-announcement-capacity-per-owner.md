# b69-l3-20-announcement-capacity-per-owner: cancelled announcements keep an id and lose their text

`AnnouncementScheduler` can now cancel an announcement that is not published. The cancellation
removes its record, with every private revision of the text. So this service now holds less content
than before, and the store group and its retention key still fit.

- **New state:** for each cancelled announcement, the hash that names it, its owner's principal ID,
  its last version number and the time of the cancellation. No text and no planned time.
- **Why it stays:** a late copy of an earlier request must not bring the announcement back.
- **Lifetime and limit:** only in memory, until the process ends. Each owner has a limit, and so have
  all owners together. At a limit, new announcements are refused and nothing is forgotten.
- **New flag on a record:** whether a publication attempt ended with an unknown outcome.
- **Who gets it:** only the owner, as the receipt of the cancellation.

The share of one owner is a number from the host. It is not personal data. A refusal names the limit
that was met. It does not name other owners or count their announcements.

| Store group(s) | Reviewed source | Storage-surface fingerprint |
| --- | --- | --- |
| `community-content` | `packages/community/src/announcement-scheduler.ts` | `079641ac0f6b9a0b-01e74f8328c5b05b-40dc5f344ae15626-92f974d196d459a4` |
