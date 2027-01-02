# b79-l1-03-project-feed-own-list: each project's public changes stay listed in the kept replay

A project feed no longer reads the records of all projects. Instead, the kept replay of the
community journal now has two more lists. It fills them while it takes a record in:

- **Changes by project:** for each public change its local opaque id, sequence number and time, and the id of
  the post that came. A change of visibility holds no post id. Held posts, denials, appeals, upheld
  decisions and restrictions of a participant are not in the list.
- **Active removals by post:** the ids of the moderation actions that hide or remove that post now. An id
  goes out when its action is reversed or overturned.

This adds no new data, subject, field or file. Every value comes from a record that the same replay already
holds, or is a hash of its project and record id. That hash was worked out on each read before, and the feed
has always shown it. So the store group and its retention key still fit.

- **Lifetime:** the lists are part of the replay, so they go when it goes. They are never written anywhere.
- **Currency:** the journal still confirms the replay on every call. A failed write still drops all of it.
- **Who gets it:** the feed gets functions and frozen values, never a list or a map. First it still
  checks that publication is approved. Then it leaves out the authors whom the viewer has muted or
  blocked. A returned page is a copy.

`queries.ts` keeps nothing. Its digest changes because the feed no longer builds lists of all posts.

| Store group(s) | Reviewed source | Storage-surface fingerprint |
| --- | --- | --- |
| `community-content` | `packages/community/src/moderation.ts` | `952303f3104db6c9-6637c76d15cf868f-0e89a93816df9bd1-4a20d57638ac0155` |
| `community-content` | `packages/community/src/queries.ts` | `209ca4cd0a86700f-9094bade5d55645d-2f90f183720fade9-7018a6f4e4dce0d5` |
