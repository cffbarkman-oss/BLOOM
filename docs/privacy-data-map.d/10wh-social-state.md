# 10wh-social-state: keep one validated social replay in memory

`SocialService` and `SocialModerationService` now keep the validated replay of
their own journal between calls instead of building it again each time. It holds
nothing the journal does not already hold in memory: record ids, profiles,
handles, declared wallet links, follows, friendships, blocks and mutes, posts
with their revisions, abuse holds and appeals; and moderation actions, appeals
and the set of hidden targets. The journal object keeps a list of its record
ids. All of it lives and dies with the service or journal object, is never
written anywhere, and is dropped after any refused read. When records are added,
`SocialService` puts them in a copy of these containers, so a call that is still
running keeps the older one until it ends. The retention keys and the affected
people are those of the journals, so the store groups are unchanged.

| Store group(s) | Reviewed source | Storage-surface fingerprint |
| --- | --- | --- |
| `community-content, community-preferences, social-domain, social-moderation, social-consent, moderation-workspace, messaging-domain, messaging-moderation` | `packages/community/src/repository.ts` | `29f825a2697ca11e-56c9f54cf1c97066-67cfc722a7a3201d-577342707cf08d80` |
| `social-moderation` | `packages/community/src/social-moderation.ts` | `5969f94a98dbce0c-aabbd0e518773faf-039339b3abb95bfd-646b29a22334e3b8` |
| `social-domain` | `packages/community/src/social.ts` | `7e637ce2a4830eeb-043345cff30ac846-c3b823cc8f7099fc-c235e3b3b37b53d0` |
