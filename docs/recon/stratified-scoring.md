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

## Next step

Plug a real detector in: holder concentration or trade features per labelled mint, scored with the same
split. Until then this is wiring plus a calibration of the dataset's own base rates.
