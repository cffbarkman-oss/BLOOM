# Stratified scoring: the pooled number describes the mix, not the detector

**Confidence:** OBSERVED (run on the 70 decidable labels) / ILLUSTRATIVE (the detector is trivial on purpose).

## The demonstration

No real detector has scored these mints yet, so the script runs **always-rug** - a detector that calls
every launch a rug. That is the point: its precision *is* the base rate of whatever population it is run on,
and that makes the stratification visible with no modelling claims attached.

| Source | n | precision | recall |
| --- | --- | --- | --- |
| promoted feeds | 40 | **60.0%** | 100% |
| uniform launchpad sample | 30 | **100.0%** | 100% |
| pooled | 70 | **77.1%** | 100% |

21 unclear labels were skipped, not scored as negatives.

## What the three numbers mean

- **77.1% pooled** is the number a careless benchmark would publish. It is a weighted average of two
  populations, and it moves when the sampling mix changes even if the detector does not.
- **60.0% on promoted feeds** is the relevant figure for a detector aimed at fresh launches, because the
  benchmark is supposed to predict launches people can actually buy.
- **100% on the uniform sample** is not skill: every sampled pool was dead. A detector that always says
  rug cannot be wrong there, which is exactly why that population is easy to score on and useless alone.

**A detector with 77.1% precision and 100% recall is worthless for ranking**: it flags everything. The table
is a calibration of the *benchmark*, not praise for the detector.

## Bark implementation

`packages/eval/src/scoring.ts`: `confusionCounts` (positive class is rug, null instead of fake zeros when a
class is empty), `countsBySource` (one confusion per source), and `alwaysRug`. `scripts/score-labels.mjs`
reads the file, maps the verifier to a source, and prints the table above.

## Tests

Four: the four-cell count with derived precision and recall, null for an empty class, the same trivial
detector scoring 50% vs 100% on two sources in one call, and alwaysRug's shape. The first script run also
caught the adapter bug - the file stores `verdict`, the scorer reads `label`, so the first table was all
n/a; the fix is a two-line adapter and the rerun is above.

## A real detector, and why n=6

Detector: flag rug when the top ten **owners** hold at least 30% of supply. Three findings came before the
first sweep:

1. **GoPlus is not a holder source for fresh launches.** It returned code 1 with `holders: []` for a labelled
   pump mint and ten holders for BONK. That is not rate limiting; the index simply has no holder data for
   these tokens yet.
2. **These mints are Token-2022.** A scan of the SPL token program returned zero accounts for a labelled
   mint; the mint's owner is Tokenz and the same scan there returned three. A dataSize filter of 165 would
   also have silently dropped accounts carrying extensions, so the scorer scans with the mint filter only.
3. **The public RPC throttles the scan.** Twelve mints at 500ms spacing produced six scored and six
   "Too many requests for a specific RPC call" skips.

The six that completed:

| Source | n | precision | recall |
| --- | --- | --- | --- |
| promoted feeds | 6 | 100.0% | 100.0% |

**That is a sliver, not a benchmark.** Six promoted launches, all labelled rug, all flagged: a detector that
could be right by construction. It establishes that the pipeline works end to end and nothing else.

## Next step

Run the same script at a cadence the public endpoint tolerates - minutes between mints, resumed with --limit
and --delay - or with a key. A precision figure below n=50 per stratum would not be worth publishing.
