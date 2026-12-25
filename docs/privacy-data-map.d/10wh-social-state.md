# 10wh-social-state: keep one validated social replay in memory

`SocialService` and `SocialModerationService` now keep the validated replay of
their own journal between calls instead of building it again each time. It holds
nothing the journal does not already hold in memory: record ids, profiles,
handles, declared wallet links, follows, friendships, blocks and mutes, posts
with their revisions, abuse holds and appeals; and moderation actions, appeals
and the set of hidden targets. The journal object keeps a list of its record
ids. All of it lives and dies with the service or journal object, is never
written anywhere, and is dropped after any refused read. The retention keys and
the affected people are those of the journals, so the store groups are unchanged.

| Store group(s) | Reviewed source | Storage-surface fingerprint |
| --- | --- | --- |
| `community-content, community-preferences, social-domain, social-moderation, social-consent, moderation-workspace, messaging-domain, messaging-moderation` | `packages/community/src/repository.ts` | `29f825a2697ca11e-56c9f54cf1c97066-67cfc722a7a3201d-577342707cf08d80` |
| `social-moderation` | `packages/community/src/social-moderation.ts` | `5969f94a98dbce0c-aabbd0e518773faf-039339b3abb95bfd-646b29a22334e3b8` |
| `social-domain` | `packages/community/src/social.ts` | `a7e403d43cf48a4c-b3840f50d189a95a-7d9c6235bd83dafa-02bb8353195a08d2` |
