# b69-l3-07-visible-text-rules: compare what a reader sees

New posts are now checked for invisible characters. Repeats, mentions, addresses and removed
announcements are compared without them. Two sources have a new digest because of two short-lived sets.

- **`policy.ts`:** up to three readings of one text. They are the text as written, the text with its
  invisible characters removed, and the text with a gap in their place.
- **`abuse.ts`:** the address-like words found in those readings. The set itself is not new. It now
  takes its words from every reading, not only from the text itself.

Both hold text that the caller already had in hand for the same check. They end with the call. Nothing
is kept, written, logged or returned to a user. The stored original text does not change. There is no
new subject, field, file or retention rule, so the store groups still fit.

| Store group(s) | Reviewed source | Storage-surface fingerprint |
| --- | --- | --- |
| `community-content, social-domain, messaging-domain` | `packages/community/src/abuse.ts` | `a9d261f3b67b7717-61572b144d697011-e03e96522d0911c3-2d3b47be408d8e4c` |
| `community-content` | `packages/community/src/policy.ts` | `6e31dae7f2f0cc2e-5275cdb64b9cb7f2-7ff2fcec1f860f18-62cc82a8548423a5` |
