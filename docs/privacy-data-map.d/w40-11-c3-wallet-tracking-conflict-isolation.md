# w40-11-c3-wallet-tracking-conflict-isolation: contradicted records are withheld and named

The tracking store now withholds a contradicted record instead of refusing the
whole snapshot. Each wallet feed gains a list of withheld records. An entry holds
the source event identifier, the event kind and a reason. It holds no disputed value,
no user, no label and no other wallet. The next refresh replaces the list.

An accepted occurrence also keeps the public wallet address it was attributed to.
Without it, that wallet could not learn that a later snapshot contradicts the
record it saw. The activity feed already held the same pseudonymous address. It has the
lifetime and the size limit of the occurrence index it is part of.

An occurrence keeps a digest of its accepted facts. It now covers the payload as
well. A replay that changes the side or a size can therefore be told apart. The
index keeps that one SHA-256 digest, and no amount, side or holder list.

The portfolio store remembers which observation times are contested. The key is
the public wallet address and mint, or the mint alone for a price. It keeps no rejected value. Each
contested time belongs to a stored observation, and at most one contested
precision is kept per position, so the existing observation limit bounds both.
These are common source observations, like the ones they refer to. They hold no
principal and no tracking generation.

The store groups, their fields and their retention keys still describe this
state, so both groups stay as they are.

| Store group(s) | Reviewed source | Storage-surface fingerprint |
| --- | --- | --- |
| `wallet-portfolio` | `packages/wallet-tracking/src/portfolio.ts` | `970373c38f3a48fb-6be0d54ee6a89be3-4b6c7f02d27c6231-b2ee80909a819228` |
| `wallet-tracking` | `packages/wallet-tracking/src/store.ts` | `37020ec0f6a266ca-0382964d5a5baad2-c1492eca80e77bb0-7fc5dee2f422ed51` |
