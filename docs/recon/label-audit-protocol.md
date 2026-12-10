# The human audit protocol: 30 blind records, a separate key

**Confidence:** OBSERVED (sample generated) / PENDING (no human has filled it).

## Why

The 203 labels were decided by a rule. The benchmark milestone says so, and the missing piece is a person
checking whether the rule labels what a human would. This is the protocol for that check, built so it can be
run in a day.

## The procedure

1. **The sheet** (docs/audit/labels-audit-sheet.jsonl) holds 30 records sampled with a fixed seed
   (20261121) from all 203. Each row has the mint, capture time, liquidity, volume and a DexScreener link.
   It does **not** contain the rule's verdict.
2. **The key** (docs/audit/labels-audit-key.jsonl) holds those verdicts, in the same order. Do not open it
   until the sheet is filled.
3. **The auditor** sets `humanVerdict` to rug, survivor or unclear for each row and writes a `note` saying
   what they looked at. Unclear is a legitimate answer, not a failure.
4. **The agreement script** (`node scripts/audit-agree.mjs`) prints raw agreement, Cohen's kappa on the
   decidable pairs, and every disagreement by mint. An unfilled sheet exits 2 rather than reporting 0%.

## How to read the result

- **Raw agreement** answers "how often would a person have said the same thing".
- **Kappa** corrects for agreement by chance. On this class balance, kappa below roughly 0.4 would mean the
  rule and the human are not measuring the same thing, whatever the raw rate says.
- **Every disagreement is printed.** A summary percentage with hidden disagreements is a claim nobody can
  check.

## What the repository checks

Because the sheet's blindness is the whole point, three tests in packages/eval guard it rather than a note in a
doc:

- the sheet has **no `rule` or `verdict` field** on any row, and humanVerdict is empty at rest;
- sheet and key name the **same 30 mints in the same order with no duplicates**, and every key value is a
  real verdict;
- every measurement is a non-negative number or an explicit null.

Those tests run with the rest of the suite, so a future edit that leaks the answer key into the sheet fails CI.
If the sample size changes, the count assertion changes with it - deliberately, because a silent change to the
sample is the kind of thing an audit must not do.

## The limitation that cannot be engineered away

The sheet shows the same measurements the rule used, so the auditor can reconstruct the rule from the
numbers. That makes the audit **rule-visible**, not fully blind. A genuinely independent check would need
different evidence - a price chart, the deployer's history, the holder distribution - and a decision made
without knowing the thresholds. This protocol is the cheap version and the doc says which one it is.

## What a pass would and would not bless

A good kappa would say the rule's verdicts match a human's reading of the same market state. It would not
say the labels measure intent, and it would not fix the 29 unclear records or the promoted-feed bias.
