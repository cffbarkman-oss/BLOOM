# 10wh-social-state: keep one validated social replay in memory

`SocialService` now keeps the validated replay of its own journal between calls
instead of building it again each time. It holds nothing the journal does not
already hold in memory: record ids, profiles, declared wallet links, follows,
friendships, blocks and mutes, posts with their revisions, abuse holds and
appeals. The journal object keeps a list of its record ids. All of it lives and
dies with the service or journal object and is never written anywhere. It is
used only while the journal confirms, on each call, that it ends where the
replay ended. New records go into a copy of the containers, so a call that is
still running keeps the older one until it ends. Moderation records are not
kept. The retention keys and the affected people are those of the journals, so
the store groups are unchanged.

| Store group(s) | Reviewed source | Storage-surface fingerprint |
| --- | --- | --- |
| `community-content, community-preferences, social-domain, social-moderation, social-consent, moderation-workspace, messaging-domain, messaging-moderation` | `packages/community/src/repository.ts` | `29f825a2697ca11e-56c9f54cf1c97066-67cfc722a7a3201d-577342707cf08d80` |
| `social-domain` | `packages/community/src/social.ts` | `765857a604755177-55c8b3ac1b57632e-731da50be418b91f-23c0703eacedfbc6` |
