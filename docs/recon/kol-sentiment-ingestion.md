# KOL sentiment ingestion: an adapter for posts you may use

**Confidence:** BUILT (parser and tests) / NOT CONNECTED to any social network.

## What it does

`parseSentimentPosts(jsonl)` reads a JSONL file of posts and returns validated posts plus counts of skipped and
duplicate lines. It is an **adapter, not a scraper**: the file must be something the operator already has the
right to use - their own archive export, a licensed API dump, or a manually collected set. No login, no
network call, no rate limit to bypass.

Validation is strict because a malformed post is worse than a missing one: `id` and `author` must be non-empty
strings, `text` must be a string, `followers` a finite non-negative number, `at` a non-negative integer. Bad
lines are **counted**, duplicates keep the first record, and both counts are returned.

The parsed posts feed the existing scorer: `scorePost` gives a lexicon score with the matched words, and
`aggregateSentiment` filters by followers and time, dedupes by author and returns a summary with an
author-diversity confidence.

## From score to alert

A score that never reaches anyone is a table, not a feed. `sentimentAlert(mint, summary)` fires only when the
score is negative past a threshold (default 0.5), the author-diversity confidence is at least 0.5 and there are
at least five posts - and it says all three numbers in the message, so a reader can disagree with the threshold
rather than with a verdict. Three tests cover the firing case, the three quiet cases and the options.

The rule lives in @bark/alerts, next to the liquidity rule, so both can feed the same delivery layer without
crossing package dependencies: the summary is passed structurally.

`sentimentDelivery(alert, { channels, at })` completes the path: it maps a firing alert to the same Delivery
shape graduation and liquidity use, with rule id `kol-sentiment`, the alert's own message unchanged, and null
for null. Two tests cover both branches.

## From the command line

`bark-recon sentiment posts.jsonl [--min-followers N] [--since T] [--json]` parses the export, applies the
followers and time filters, and prints the summary plus the skipped and duplicate counts. On a three-post fixture
with one malformed line it reports two posts from two authors, because aggregation keeps one post per author.
Three CLI cases cover the summary, the JSON shape and a missing file, and the command reference is generated like
the rest.

## Why there is no live X ingestion here

Reading X requires an API key with terms that govern how the data may be stored and used; scraping a logged-out
page avoids the key by violating the terms. This project's hard limits say no bypassing logins or bot
protection, so the pipeline stops at a file the operator is entitled to have. That is a deliberate boundary, not
an unfinished function.

## Tests

Three tests cover parsing with malformed lines counted, duplicate ids keeping the first record, and invalid field
types refused. The scorer and aggregator have their own tests in @bark/market-intel.

## What would enable the live version

1. A **licensed API key** and a storage policy that matches its terms.
2. A **streaming reader** with the same pacing discipline as the RPC scripts (docs/recon/scoring-pace.md).
3. A **retention decision** - social data has deletion obligations that chain data does not.

Until those exist, the honest claim is: the scoring and aggregation are built and tested, and the ingestion is
a parser for data the operator supplies.
