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
capture added 30 more - the dataset is now **258 labels, 213 decidable**. The matrix is a dated snapshot of the
first 174 and a partial re-score of 72 of the then-191; it is not a live number and must be recomputed on the
current set before anyone quotes it as current.

## What it does not mean

**These are not hand labels.** A person was supposed to decide rug or survivor; instead a rule decided from
market state at capture time. That is a different object:

- It measures an **outcome**, not **intent**. A token that lost its liquidity is rug by this rule whether
  the deployer planned an exit or the market simply left.
- It inherits the rule's blind spots: a surviving token whose liquidity sits between 500 and 25,000 USD is
  unclear, and 29 records are exactly that.
- It cannot validate the rule itself. Confirming that the rule labels what a human would requires a human
  audit of a sample, which has not happened.

So the blocker in the plan ("hand-label 200 launches") is **not closed**; a related, cheaper blocker was
closed. Any claim that the benchmark is finished would be overstating what a rule can certify about itself.

## Next step

A human audit of 30 randomly drawn records against the rule, reporting agreement and every disagreement.
That is a day of work, not weeks, and it is the missing piece between "we have 203 labels" and "we have a
benchmark someone can trust".
## Partial re-score on the 228-label set: 72 of 191, then the endpoint throttled

When the RPC returned on 2026-11-23, the resumable scorer ran on the current labels. It completed **72 of 191**
decidable mints before the public endpoint throttled this host (docs/recon/environment-rpc-block.md):

| Rule | Promoted n=42 | Uniform n=30 |
| --- | --- | --- |
| top-10 owners >= 30% | **81.1%** precision, 100% recall | 100% / 100% |
| fewer than 50 owners | **100%** precision, 20.0% recall | 100% / 96.7% |
| union | 81.1% / 100% | 100% / 100% |

**This is not the published matrix.** The 72 were scored in label order, which is capture order, not a random
sample of the 191 - so the numbers describe those mints and cannot be extrapolated. They are recorded because
they are measured, and marked partial because they are partial.

What the partial run does show is directional consistency with the earlier snapshot: concentration catches
every rug at 74-81% precision, owner count is precise and low-recall on promoted launches, and the union
still adds nothing to the share rule.

The 180 failed attempts are cached as failures, so the next run retries them instead of treating them as
scored. Completing the matrix needs a public endpoint that tolerates the batch, or a bounded retry schedule
spread over time - not a burst.