# Synthetic benchmark dry run

Everything in this run is fabricated **except the code path**. It exists so a plumbing bug is found
today rather than after a person spends hours labelling 200 launches.

~~~bash
node scripts/benchmark-dryrun.mjs --count 200 --seed 20261119
~~~

~~~text
SYNTHETIC benchmark dry run - no accuracy claim is being made

join   200 rows, 0 labels without data, 0 unlabelled, 0 unclear
audit  200 rows (60 rug, 140 survivor), 0 missing timestamps, no blockers
split  140 train / 60 test at 1795008400
rules  precision-first  threshold 0.69  tp 17 fp 2 fn 2  precision 0.895  recall 0.895
       F1 with floor    threshold 0.72  tp 15 fp 2 fn 4  precision 0.882  recall 0.789
~~~

---

## What it proved before any human work

The pipeline runs end to end: generated store -> `readStoredMints` -> `joinDataset` -> `auditDataset`
-> `temporalSplit` -> both pre-registered rules -> confusion matrices. Both halves contain both
classes, thresholds are found on the training half only, and nothing throws.

## The bug it found

The first version passed `label: true` where the harness expects `label: 1`. In TypeScript that is a
compile error; the script is `.mjs`, so it was a **silent zero** - every sample scored as a negative,
both thresholds collapsed to 1, and the report looked like a model that never fires.

Two fixes came out of it:

1. `confusionMatrix` now **throws** on a non-0/1 label instead of treating anything else as a
   negative, with a test.
2. The dry-run script uses numeric labels and says why in a comment.

A harness that silently accepts a boolean is a harness that can report a confident zero.

---

## What this is not

Not an accuracy claim, not a benchmark, and not a substitute for the 200 human labels. The generator
knows the answer by construction, exactly like `docs/calibration-synthetic.md`, and the numbers above
say the wiring works - not that any detector does.
