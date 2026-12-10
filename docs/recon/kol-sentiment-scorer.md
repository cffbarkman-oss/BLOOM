# X/KOL sentiment: the scorer, not the scraper

**Confidence:** VERIFIED (arithmetic pinned by tests) / NOT VALIDATED against outcomes.

## What shipped, and what did not

The BUILD list asks for X/KOL sentiment ingestion. Reading X needs an API key or scraping: the first needs
an account and a billing relationship this repository does not have, the second violates the platform terms
and the hard limits. So the ingestion is **not built**, and the scoring that would sit behind it is.

`packages/market-intel/src/sentiment.ts`:

| Piece | Rule |
| --- | --- |
| `scorePost` | lexicon weights (rug 0.9, honeypot 1.0, moon 0.8, based 0.6 on the other side), normalised to -1..1 |
| negation | a negator within the previous two tokens flips the term, so "not a rug" scores positive and reports `not-rug` |
| `aggregateSentiment` | one post per author (the latest), `minFollowers` and `since` filters |
| confidence | independent authors / 5, capped at 1 - five accounts saying it is not five times one account |

## Why confidence is author-based

A single account with a million followers and a hundred bot accounts are different inputs to the same
question. Counting authors rather than posts makes the score move when the crowd broadens, not when one
account repeats itself - which is also the most common way a sentiment feed is gamed.

## What this number is not

- **Not a model.** A lexicon is brittle: sarcasm, slang and context defeat it, and the fix is data, not more
  words.
- **Not validated.** No labelled outcome set exists yet (27 labels, 41% unclear), so nothing here claims
  that bullish posts predict anything.
- **Not ingestion.** There is no X client, no polling and no caching; a caller supplies posts.

## Tests

Four: direction on positive and neutral text, negation with an article between the words ("not a rug"),
author deduplication with follower and time filters plus the confidence arithmetic, and an empty input that
returns zeroes rather than NaN.

## Next steps

1. Validate the score against the launch labels once the dataset is large enough to split.
2. If X access is ever granted, an ingestion module writes posts into this shape; the scorer does not change.
