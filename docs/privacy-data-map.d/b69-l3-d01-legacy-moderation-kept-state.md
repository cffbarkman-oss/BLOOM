# b69-l3-d01-legacy-moderation-kept-state: the replayed social moderation journal stays in memory between calls

`SocialModerationService` no longer replays its whole journal on every call. It keeps one validated
replay and adds the records that came after it. So moderation actions with their reasons, reversals,
appeals and appeal decisions now stay in memory between calls. Two older fragments say that no
moderation record is kept: `10wh-social-state.md` and `perf-community-feed-view.md`. For this journal,
that is no longer so.

This adds no new data, subject, field or file. The journal object of this process already holds the
same records in memory, even when the journal is a file. So the store group and its retention key
still fit.

- **What is held:** copies of the records by id, and the state of each action and appeal. The targets
  hidden now are held as keys, each made of `post` or `profile` and the id.
- **Lifetime:** the replay lives as long as the service object. It is never written anywhere. It
  sits in a private `#` field, so a logged or serialized service does not show it.
- **Currency:** on every call the journal must first confirm where the replay ended, and name the
  records that came after. Without that, every record is read again.
- **Owners:** the host is asked again on every call who owns each target. A changed or
  unavailable owner refuses the call, as in a full replay.
- **Who gets it:** nobody. A returned action or appeal is a copy, and so is the target that the host is
  asked about.

| Store group(s) | Reviewed source | Storage-surface fingerprint |
| --- | --- | --- |
| `social-moderation` | `packages/community/src/social-moderation.ts` | `ceb512a537442da6-b916083a90934f9f-214dc9273a8f2cb7-6e1565b39fb1f61c` |
