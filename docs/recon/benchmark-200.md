# 203 labels: the target is met, and what it does not mean

**Confidence:** OBSERVED (dataset and scores) / NOT HUMAN-LABELLED.

## The dataset

| Verifier family | rug | survivor | unclear | total |
| --- | --- | --- | --- | --- |
| promoted feeds (all rounds) | 32 | 19 | 29 | 80 |
| LaunchLab uniform (random + prefix) | 53 | 0 | 0 | 53 |
| Moonshot uniform | 43 | 0 | 0 | 43 |
| Boop uniform | 27 | 0 | 0 | 27 |
| **total** | **155** | **19** | **29** | **203** |

The target of 200 labelled launches is met, three over. The unclear share is 14%, down from 41% in the first
batch - mostly because uniform pad samples produce decisive rug labels, not because the market got easier
to read.

## What met the target

- **A frozen decision rule.** No liquidity, or under 500 USD, is rug; at least 25,000 USD liquidity and 24h
  volume is survivor; between is unclear. The rule has not changed since the first batch; the decay rule was
  written later and never applied to these records.
- **Stratified sources.** 80 promoted-feed launches and 123 uniform launchpad samples, with the verifier on
  every record so the two populations can be scored separately.
- **A published confusion matrix.** Top-10 holders >= 30%: 72.7% precision on promoted at n=40, 80.0% on the
  held-out 11. Owners < 50: 100% precision at 18.8% recall. Mint/freeze authority: a constant, no variance.

## The confusion matrix, on every decidable label

Three rules, one pass over the accounts, 174 decidable labels (51 promoted, 123 uniform; the 29 unclear are
never scored).

| Rule | Promoted precision | Promoted recall | Uniform precision | Uniform recall |
| --- | --- | --- | --- | --- |
| top-10 owners >= 30% | **74.4%** | 100% | 100% | 100% |
| fewer than 50 owners | **100%** | **18.8%** | 100% | 96.7% |
| union of both | **74.4%** | 100% | 100% | 100% |

The always-rug baseline on the promoted stratum is **62.7%** (32 of 51), so the concentration rule lifts
precision by 11.7 points while flagging 43 of 51. The owner-count rule lifts it by 37.3 points but finds only
six of the 32 rugs.

**The union equals the share rule again**, now at 174 labels rather than 23. The two earlier batches said the
same; three independent views agree that the owner-count signal is a subset of what concentration already
flags. The complement hypothesis is dead on the available data, and the doc that proposed it is corrected by
this result rather than quietly dropped.

One number worth noticing: the uniform stratum scores 100% precision for every rule, including one that flags
96.7% of it. That is not evidence of skill. Uniform launchpad samples are a population where almost everything
is negative, and a rule that says "rug" there is trivially right.

## Snapshot warning

The matrix above was computed on **174 decidable records** from the first night. Since then, a decay pass at
the 24-hour horizon turned seven records into rug, a second-day batch added 25 promoted labels, and a later
capture added 30 more. The dataset has since reached **282 labels, 235 decidable**, and the 172-record re-score
below supersedes these numbers. The matrix here is a dated snapshot of the first 174 and a partial re-score of 72
of the then-191; it is not a live number and must be recomputed on the
current set before anyone quotes it as current.

## Re-score on 172 of 279, 2026-11-23 evening

The RPC returned in the evening and the paced scorer ran three chunks before the endpoint refused again. It
scored **172 of the 235 decidable labels** (158 rug, 14 survivor): **119 uniform samples and 53 promoted-feed
records**. The rest are unscored, not relabelled.

| Rule | Cohort | n | Precision | Recall |
| --- | --- | --- | --- | --- |
| top-holder share >= 30% | promoted feeds | 53 | 81.2% | 100% |
| top-holder share >= 30% | uniform sample | 119 | 100% | 100% |
| top-holder share >= 30% | **pooled** | **172** | **94.6%** | **100%** |
| owners < 50 | promoted feeds | 53 | 100% | **17.9%** |
| owners < 50 | uniform sample | 119 | 100% | 96.6% |
| owners < 50 | **pooled** | **172** | **100%** | **77.2%** |
| union | pooled | 172 | 94.6% | 100% |

The important number is not the pooled one. **`owners < 50` is cohort-dependent:** it catches almost every rug in
the uniform sample and almost none in the promoted feeds, because the two populations have different holder-count
distributions. Pooling them produces a 77.2% recall that describes neither. The earlier promoted-only run showed
the same rule at 18.8-20% recall; that was not a worse detector, it was a different population.

The share rule is stable across cohorts (81.2% and 100% precision). The union equals share on this set because
share already covers every rug the owner rule finds here - on promoted feeds the owner rule adds nothing.

The matrix is reproducible offline from the repository: `node scripts/matrix-offline.mjs --cache
docs/evidence/signals-cache.jsonl --json /tmp/matrix.json` reads the labels and the committed signal cache, applies
the same three rules and cohorts, and prints the table above; its JSON matches the numbers in
docs/evidence/matrix-172.json. It never touches the network. Operational runs default to the live cache in /tmp;
the committed cache is the snapshot that reproduces this table.

Two caveats belong on the table: only **14 survivors** are in the scored set, so recall and precision are
unstable, and the unscored 63 decidable records are not missing at random - they are the ones the endpoint refused
before the window closed. They are listed by mint, verdict and cohort in docs/evidence/matrix-172.json, so the next
window has an exact target list rather than a count, and a test asserts the evidence accounts for every decidable
label exactly once with cohort sizes that add up.