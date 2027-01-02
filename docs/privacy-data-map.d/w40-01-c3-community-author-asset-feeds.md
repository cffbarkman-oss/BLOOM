# w40-01-c3-community-author-asset-feeds: lists of posts by author and by link

The replay that `SocialService` keeps in memory now also knows the order of posts on three kinds of list:
all posts, the posts of one author, and the posts linked to one asset or one project.

- Each post entry holds its revisions, as before. For each of its lists it also holds the id of the next older post there.
- One new map, `newest`, holds the id of the newest post on each list. Its keys name an author, an asset or a project.

Every one of these ids is already in the kept posts, so there is no new subject, field or source of data.
The lists come from the journal replay, are copied with it and end with the service object.
Nothing is written to disk or logged. A publish or edit now also reads moderation as one view, which it drops when it returns.
So the store group and its retention key still fit.

| Store group(s) | Reviewed source | Storage-surface fingerprint |
| --- | --- | --- |
| `social-domain` | `packages/community/src/social.ts` | `beea81bf6862f2bd-7d05d5b5a9f9aadf-60451271c510200e-33b8859de26a75c2` |
