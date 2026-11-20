# Structured capture: labels that a decay rule can actually use

**Confidence:** OBSERVED (nine records captured).

## Why this exists

The decay rule needed the first liquidity as a number, and the first 27 labels carried it only in prose.
This batch captures the numbers as fields, so a second observation can be compared without parsing a
sentence.

## What shipped

`packages/eval/src/capture.ts`:

| Piece | Behaviour |
| --- | --- |
| `classifyLaunch` | the same binary rule - no pair or under 500 USD is rug, at least 25,000 USD liquidity and 24h volume is survivor, between is unclear |
| `formatUsd` | one formatting path, so notes and thresholds agree |
| `structuredLabel` | writes liquidityUsd, volume24hUsd, capturedAt, plus the human note and the DexScreener link |

`scripts/label-capture.mjs` pulls the latest profiles, filters mints already in the file, fetches each pair
state, and appends structured records with a 1.1 second pause for the public rate limit.

## Result

Nine new mints were available (the profiles feed repeats), all nine captured:

| | Before | After |
| --- | --- | --- |
| labelled | 27 | **36 of 200** |
| rug | 13 | 16 |
| survivor | 4 | 8 |
| unclear | 10 | 12 |
| unclear share | 37% | **33%** |

The nine came from a feed that had already been sampled, which is why there were only nine - and it is the
same promoted-listing bias as the first batch, stated again rather than washed out by a larger n.

## What these records enable

A second capture of the same mints now produces two LiquidityObservation values, which is exactly what
decayLabel takes. The ten prose-only records cannot be used that way without transcription, and are left
alone.

## The decay evaluation, run for real

`scripts/label-decay.mjs` reads the structured records, fetches current liquidity, and runs decayLabel
against the stored first observation. It writes a relabel only when a record is past the horizon and below
the floor.

First run:

```
structured records: 7 of 36 (2 skipped: never had liquidity, already rug)
... unclear (before the horizon: 0.1 of 24 hours) x7
relabelled by decay: 0
```

Zero relabels is the correct answer minutes after capture: the horizon exists so that ordinary volatility is
not relabelled as rug. Two records were skipped because their initial liquidity was zero - decayLabel refuses
a zero initial by design, and the script counts them instead of crashing.

That refusal was the first real bug this wiring found: the initial run crashed on a zero-liquidity rug because
the script did not distinguish "never had liquidity" from "had liquidity and lost it". The script now does,
and says how many it skipped.

## Next step

Run the capture daily, not per round: the feed changes slowly and the value is in the second observation,
not the twentieth mint.
