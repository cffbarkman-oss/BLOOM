# perf-community-feed-view: read moderation once per feed page

A feed call now takes one view of each moderation journal and drops it when it returns.

- `social-moderation.ts` puts the targets of the active hides in a set of keys (`post` or `profile`,
  with the id).
- `moderation-workspace.ts` groups decided cases by the same kind of key. It leaves out overturned ones.
  The case rows are the ones each read already built from the journal.
- `social.ts` lists the post ids, newest first. It finds the cursor's id there and then opens posts
  one by one. It collects the posts of one page, the cursor's post and one more. Before, the same
  call collected every post the viewer could see.

All of it is process memory and ends with the call. Nothing is kept between calls, written to disk
or logged, and there is no new subject, field or file. So the store groups and retention keys still fit.

| Store group(s) | Reviewed source | Storage-surface fingerprint |
| --- | --- | --- |
| `moderation-workspace` | `packages/community/src/moderation-workspace.ts` | `b6fcfa631dc3a38b-3c6f63822aa2809a-c2a85a2873c28753-1057ab5809164763` |
| `social-moderation` | `packages/community/src/social-moderation.ts` | `c37b72622700cf3d-75a068e3d0f436e4-126952e4f1fb74ae-e6b3aef2ce886ab0` |
| `social-domain` | `packages/community/src/social.ts` | `0b71c129508b16e3-cf1a4d80644ca6fb-11fa31a61c2a93c1-5ab125cb45240158` |
