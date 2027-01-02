# b69-l3-21-creator-ranking-partial-results: label a partial creator ranking

No new stored data. `creatorRankings` still works on one host snapshot per call
and keeps nothing after it answers. The opt-in partial result adds one more set
inside that call: the launch counts that have a row with an unknown holder
growth. It holds small numbers only, with no creator, project or wallet in it.
Each launch is also copied before it is checked, so a check and a later use see
the same value, and the copy ends with the call. The store groups are unchanged.

| Store group(s) | Reviewed source | Storage-surface fingerprint |
| --- | --- | --- |
| `market-data, moderation-workspace` | `packages/community/src/creator-rankings.ts` | `e7a1adaf842821b6-42b47074ccc4208f-0c7c0b17e6eb7ee6-5b909ef33404a52b` |
