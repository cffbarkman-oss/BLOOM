# Evaluating detectors: measuring instead of asserting

No public benchmark exists for wallet clustering, bundle detection, wash-trading detection or
rug prediction. Every product in this market ships a badge and no number. Round 18's papers
(F46, F47) supply the method that fixes this, and packages/eval implements it.

The goal is narrow and uncomfortable: **a Bark detector's first public claim should be a confusion
matrix, not a screenshot.**

---

## The four rules

### 1. For prospective claims, split by time, never at random

A random split on time-series data can leak the future into training. A label decision or
outcome-capture timestamp is not a launch timestamp. Prospective validation requires the actual
launch order and evidence available before outcome observation:

~~~ts
const { train, test } = temporalSplit(samples, splitAt);
assertNoLeakage({ train, test, splitAt });  // throws if the test set starts before training ends
~~~

assertNoLeakage exists because this bug is silent: metrics improve, nobody notices, and the model
is scored on information it could not have had.

### 2. Choose the threshold on training data only

thresholdFromTraining() returns the **lowest** threshold that meets a precision target on the
training set - lowest because that maximises recall subject to the precision the product promises.
The test set never informs the choice. Both threshold selectors search the hundredth-step grid
from 0 through 1, inclusive, plus distinct training-score boundaries. If no threshold with true positives meets the precision target,
they return `null` to explicitly disable flags. Evaluation treats this as flagging nothing, not
as a threshold of 0 or 1, and warns that the detector is disabled.

### 3. Compare against an activity-matched placebo

The launchpad paper's strongest control (F46) is a placebo set of wallets with comparable activity
that were not flagged. Without it, every detector looks good, because busy wallets are busy for
many reasons.

activityMatchedPlacebo() pairs each positive with a negative from the same activity bucket and
**refuses to reuse** a wallet. matchRate() reports the shortfall; below 0.8 the result is not
trustworthy and must not be published.

### 4. Report the errors as prominently as the successes

evaluate() returns the matrix plus warnings that fire before anyone quotes a number:

- fewer than 30 positives - "any precision figure is noise at this size"
- fewer than 30 negatives - "false-positive rate is unreliable"
- no negatives at all - "precision is undefined, not perfect"
- more positives than negatives - "check the sampling frame for selection bias"

The papers document how the same data becomes "apparent profit" through exactly these mistakes.
Printing the warnings is cheaper than discovering them in production.

---

## What a Bark result should look like

A published result has five parts, and omitting any of them makes it marketing:

1. **Sampling frame** - which launches, over which window, chosen how (prospectively, not by
   looking back for hits).
2. **The split point** and the number of samples on each side.
3. **The threshold**, and that it came from training data.
4. **The confusion matrix** with support, precision, recall and false-positive rate.
5. **The placebo comparison** - detector performance against activity-matched controls, and the
   match rate.

Brier score and reliability tables apply only to actual probability outputs. A heuristic score
within 0..1 is not an event probability; report such detectors as `not-calibrated`.

---

## Frozen retrospective holdout (2026-12-04)

The [generated report](eval/holdout-2026-12-04.md) is reproducible offline from the fixed
[protocol](../config/eval-protocol.json), [split IDs](../data/eval/split-ids.json), historical
labels and holder signal cache. The protocol pins both source commits and byte hashes. The
split and protocol are checksum-pinned by tests; the normal runner never overwrites split IDs.

The labels have decision/capture times but **no actual launch slots**, so the primary
chronological split is unavailable. The secondary split stratifies by verdict and source
cohort, not by score or feature availability. The existing holder concentration, owner-count
and binary union signals are evaluated at thresholds chosen only from their training rows.
Unclear verdicts and missing signals are counted, not assigned binary outcomes or scores.
The report includes confusion counts, precision, recall, specificity, balanced accuracy and
nominal uncertainty intervals (null for undefined rates); it is not a production accuracy claim.

There are only 22 survivors among 282 labels, and only 14 have usable cached holder signals.
The snapshot has prior exploratory exposure and lacks per-observation timing, so a retrospective
train/test partition cannot establish prospective validation. Neither an activity-matched
placebo comparison nor a completed blind human audit is available here. The report must not
be used to choose detector weights or a new threshold on the test subset. No detector changes
or new data acquisition are performed.

~~~sh
npm run build
npm run eval:holdout
npm run eval:holdout -- --check
~~~

The report and its aggregate JSON companion are generated together. Check mode is read-only
and is included in the aggregate offline gates. A new evaluation requires a deliberately
versioned protocol and independently qualified data, not just a different seed.

---

## What this cannot fix

- **Label quality.** A benchmark is only as honest as its labels, and labels for "insider" or
  "bundled" are judgement calls. Bark must publish the labelling rule with the number.
- **Regime change.** A detector validated on one market regime can fail in the next; the split
  protects against leakage, not against the future being different.
- **Selection bias in what is available.** Public chain data is complete, but the *sample* of
  launches Bark chooses to label is not. The sampling rule has to be pre-registered, not chosen
  after the results.

---

## Tests

Tests cover the confusion matrix at thresholds including all-flagged and none-flagged,
precision/recall/F1 consistency, Brier punishing confident errors, calibration bucket bounds, the
warning triggers, temporal splitting and leakage detection, threshold selection on training data,
and placebo matching with bucket exhaustion. The frozen holdout tests additionally cover protocol
validation, temporal slot ties and missingness, deterministic stratification, snapshot and split
checksums, training-only selection, interval arithmetic, and read-only report verification.
