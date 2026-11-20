# First 27 labels: market state, not intent

**Confidence:** OBSERVED (market state at capture) / INFERRED (that dead liquidity means rug).

## Why this method

The benchmark needs 200 labelled launches. Nothing in the repository labelled a single one, and the label
tools said so: "no labels yet: the benchmark is blocked on this file, not on code". The first batch had to
come from somewhere public and repeatable, so it uses DexScreener: its latest token profiles endpoint
returns recent Solana launches, and its token endpoint returns the pair state for each.

## Rules

| Verdict | Rule at capture time |
| --- | --- |
| rug | no pair, or max liquidity below 500 USD |
| survivor | max liquidity at least 25,000 USD **and** 24h volume at least 25,000 USD |
| unclear | anything between - neither dead nor proven |

Every record carries the verifier `dexscreener-market-state`, the capture timestamp, the measured
liquidity and volume in its notes, and a DexScreener link as evidence.

## Result, 2026-11-21

| Verdict | Count |
| --- | --- |
| rug | 13 |
| survivor | 3 |
| unclear | 11 |
| **total** | **27 of 200** |

**41% unclear is the finding.** These are minutes-old launches: most have a pair and a few hundred dollars
of liquidity, which is precisely the state this rule refuses to decide. A single snapshot cannot say whether
a launch will die or grow; only a second look later can.

## What these labels are not

- **Not intent.** "rug" here means liquidity was gone or negligible when observed, not that the deployer
  planned an exit. The docs and the dataset scoring treat rug as an outcome label, and this batch says so
  in every note.
- **Not a random sample.** The profiles feed is a promoted-listing feed, so the batch over-represents
  launches someone chose to promote.
- **Not 200.** The target is not met; 173 short, with the per-round cost being one API call per token
  plus a delay to respect the public rate limit.

## Bark implementation

No new code: `bark-recon label status` reads the file and reports the split; `label export` and
`label audit` already exist for turning labels plus an event store into a scored dataset. The batch was
written with the documented record schema and validated by the existing parser on the next command.

## Next steps

1. **Re-check the 11 unclear tokens after 24-72 hours** and promote them to rug or survivor - a second
   look is cheaper than more tokens and fixes the censoring this batch admits.
2. Widen the source beyond the promoted feed so the sample is not skewed toward paid listings.
3. Only then score detectors; a 27-label, 41%-unclear set is not a benchmark.
