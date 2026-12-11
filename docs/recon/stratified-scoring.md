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

## A real detector, all 70 labels

Detector: flag rug when the top ten **owners** hold at least 30% of supply. Four findings shaped the run:

1. **GoPlus is not a holder source for fresh launches.** Code 1 with `holders: []` for a labelled pump mint,
   ten holders for BONK. Not rate limiting - the index has no holder data for these tokens yet.
2. **These mints are Token-2022.** An SPL scan returned zero accounts; the mint owner is Tokenz and the same
   scan there returned three. A dataSize filter of 165 would also have dropped accounts with extensions, so
   the scorer scans with the mint filter only.
3. **Cadence was the throttle.** 500ms spacing hit `Too many requests` after six mints; 1.7s spacing scored
   70 of 70 with zero skips.
4. **The mint's owner halves the work.** Reading the mint account names its token program, so each mint costs
   one getAccountInfo and one getProgramAccounts instead of three calls across both programs.

Final result:

| Source | n | precision | recall |
| --- | --- | --- | --- |
| promoted feeds | 40 | **72.7%** | 100.0% |
| uniform launchpad sample | 30 | 100.0% | 100.0% |
| pooled | 70 | **85.7%** | 100.0% |

Against the always-rug baseline on the same promoted set (60.0%), the detector lifts precision by **12.7
points** - and flags **33 of 40** promoted launches, so it is a loose filter, not a ranking. Recall of 100%
on that population says it catches every rug in the sample; it says nothing about survivors it would wave
through, because 100% recall here means it also flags nine survivors.

**The uniform 100% is still a base-rate artefact**, and the pooled 85.7% is still a mix-weighted number.
The only figure with a claim on skill is the 72.7% on promoted feeds at n=40 - one stratum, one threshold,
no cross-validation.

## The held-out check

The 29 records captured after the threshold was written are a separate batch. `--since <unix>` restricts the
same detector to them; 23 of the 29 are decidable, and the detector did not change:

| Source | n | precision | recall |
| --- | --- | --- | --- |
| promoted feeds | 11 | **80.0%** | 100.0% |
| uniform launchpad sample | 12 | 100.0% | 100.0% |
| pooled | 23 | 90.9% | 100.0% |

The promoted number moved from 72.7% to 80.0%, which is **not evidence of improvement**: eleven samples cannot
separate those figures, and the detector still flags ten of eleven. What it does show is that the result is
not an artefact of the exact batch the threshold was written on, which is all a first held-out check can
deliver at this size.

The threshold was **not changed** after seeing these numbers, and the doc says so because that is the rule
that makes the next batch meaningful.

## Second detector: authorities, and a null result worth keeping

The mint and freeze authorities are the classic token-safety signal: a live mint authority can print supply,
and a live freeze authority can stop holders selling. The detector flags rug when either is still set. One
mint read per label, no threshold, 93 of 93 decidable records scored.

| Source | n | precision | recall |
| --- | --- | --- | --- |
| promoted feeds | 51 | n/a | **0.0%** |
| uniform launchpad sample | 42 | n/a | **0.0%** |
| pooled | 93 | n/a | **0.0%** |

Precision is undefined because the detector never predicted rug; recall is zero because there were rugs. **No
mint in the sample retains either authority.** On this population the classic safety check is a constant, and
a constant cannot discriminate - not because the check is wrong, but because launchpads revoke both
authorities at creation as a matter of course.

That is a useful negative: a UI that shows "mint authority: revoked" as a risk signal is showing the
baseline, not a differentiator. The same flags matter for copycat tokens and older mints, which is why the
GoPlus risk factors in the token page remain useful - but for fresh launches they carry no information.

## Third detector: owner count, and the precision-recall trade

Flag rug when fewer than 50 distinct owners hold the mint. Unlike authorities this has variance: across 93
labelled mints the counts ran from **1 to 29,750 with a median of 58**.

| Source | n | precision | recall |
| --- | --- | --- | --- |
| promoted feeds | 51 | **100.0%** | 18.8% |
| uniform launchpad sample | 42 | **100.0%** | 95.2% |
| pooled | 93 | **100.0%** | 62.2% |

**No false positives in 93 labels**, and it still catches only one in five promoted rugs. The two detectors are
complements, not rivals:

| Detector | precision (promoted) | recall (promoted) | shape |
| --- | --- | --- | --- |
| top-10 share >= 30% | 72.7% | 100% | loose, flags 33 of 40 |
| owners < 50 | 100% | 18.8% | narrow, flags 10 of 51 |

The trade is what the thresholds buy: a pool can be under-owned and dangerous (precise) or widely held and
dumped (the concentration detector catches those). A UI can show both signals without merging them, and a
combined rule - rug if either fires - is the obvious next experiment, to be measured rather than assumed.

## The combined rule, measured on held-out

The question last round was whether the two signals' errors overlap. `score-combined.mjs` computes both from
the same scan and applies three rules to the 23 decidable held-out records:

| Rule | promoted n=11 precision / recall | uniform n=12 |
| --- | --- | --- |
| share >= 30% | 80.0% / 100% | 100% / 100% |
| owners < 50 | 100.0% / 12.5% | 100% / 91.7% |
| **union (either)** | **80.0% / 100%** | 100% / 100% |

**On this batch the union is the share rule**: it adds no true positive that share missed, because share already
caught every rug in the held-out set, and it costs no precision because owners' single flagged rug was also
flagged by share. The complement hypothesis is **not supported here** - it may still hold on a larger or
different-day batch, but the evidence to merge the signals does not exist yet.

So the product decision is the conservative one: show both signals separately, do not merge, and do not keep
the union as "the detector" until a batch exists where it differs from its parts.

## Next step

No tuning until there are more held-out decidable records per stratum - at least 50, ideally collected on a
different day so the market regime can differ too. The union is measured and waiting for the data that would
justify it.
