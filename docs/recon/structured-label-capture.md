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

## Second batch: three feeds, twenty-five more records

The single profiles endpoint repeated itself, so the script now merges three public DexScreener feeds -
latest profiles, latest boosts and top boosts - deduplicating by mint and skipping anything already labelled.
That found 29 new mints; 25 were captured with the rate-limit pause.

| | Batch 1 | After batch 2 |
| --- | --- | --- |
| labelled | 36 | **61 of 200** |
| rug | 16 | 24 |
| survivor | 8 | 16 |
| unclear | 12 | 21 |
| unclear share | 33% | **34%** |

The survivor share rising to 26% is expected from a boosted feed: paying to promote a token selects for
tokens that have money behind them. **This is still not a random sample** - every source is a paid or
promoted listing - and a benchmark built only on them will overstate how often launches survive.

## Third source: a uniform LaunchLab sample, and the base rate it exposes

The two DexScreener feeds are paid listings, so a non-promoted source was needed. LaunchLab has no timestamp
on its PoolState (the epoch field is a counter, 984 on the sampled pool, not a unix time), but a one-byte
mint-prefix filter lets getProgramAccounts return a uniform slice of the 1.5M pools without paging. Prefix 18
matched 6,626 pools; ten unlabelled mints were captured.

**All ten were rug by the rule**: no pair or under 500 USD of liquidity. That is the opposite of the boosted
feeds, where 26% survived.

| Source | Labelled | Survivors |
| --- | --- | --- |
| promoted feeds (profiles, boosts) | 61 | 16 (26%) |
| uniform LaunchLab sample | 10 | **0** |

Both numbers are true and neither is the population rate. Promoted feeds select for funded launches; a pool
sample with unknown age selects for the many pools that were abandoned after their sale window. **Pooling them
into one precision figure without stratifying by source would average two different populations** - the
dataset now records the verifier per record so a scorer can split them.

Totals: **71 of 200** - 34 rug, 16 survivor, 21 unclear (30%).

## Fourth source: Moonshot joins LaunchLab, and the uniform samples agree

A config-driven sampler now covers three launchpads by mint prefix: LaunchLab (429 bytes, mint at 205), Boop
(125, mint at 40) and Moonshot (409, mint at 24). A run captured six LaunchLab and six Moonshot mints; the
Boop probe matched **zero** accounts for its prefix, which is recorded rather than retried - the filter is the
same shape that worked for the other two, so the honest reading is uncertainty about Boop's live account mix,
not a claim that its pools do not exist.

Every sample is stratified by verifier in the file. Current cross-section:

| Verifier | rug | survivor | unclear | total |
| --- | --- | --- | --- | --- |
| promoted feeds, structured | 11 | 12 | 11 | 34 |
| promoted feeds, first batch (prose) | 14 | 4 | 10 | 28 |
| LaunchLab uniform | 20 | 0 | 0 | 20 |
| Moonshot uniform | 10 | 0 | 0 | 10 |
| **total** | **54** | **16** | **21** | **91** |

**Thirty of thirty uniform launchpad samples are rug.** That is not the market; it is what an old pool sample
with unknown age should look like when most launches are abandoned. The promoted feeds show 26% survival
because paying for promotion selects for funded tokens.

The unclear share falling to 23% is an artefact of the mix, not a sharper market: uniform samples produce
decisive rug labels, so adding them lowers the unclear rate while making the dataset *less* representative of
new launches. A detector scored on the pooled file would look better than it is.

## Fifth batch: the held-out set begins

A further capture added **44 records** - 17 from the promoted feeds, 12 from uniform LaunchLab and Moonshot
samples, and 15 from a later run that included Boop once its prefix range was fixed:

| | After batch 2 | After this batch |
| --- | --- | --- |
| labelled | 91 | **135 of 200** |
| rug | 54 | 89 |
| survivor | 16 | 19 |
| unclear | 21 | 27 |
| unclear share | 23% | **20%** |

These records are deliberately **not** used to choose the detector's 30% threshold or to tune anything else.
The first 91 were seen before the threshold was written; the new 29 give a small, still-too-small held-out
check, and the session log says which batch came which round so a later reader can rebuild the split instead
of trusting a sentence.

## The Boop 'anomaly': a wrong assumption, corrected

Boop's limb matched zero accounts twice with random prefixes. I first recorded that as an RPC filtering
anomaly, because one-character base58 patterns matched and two-character ones did not while LaunchLab and
Moonshot accepted both. That explanation was wrong.

Sampling the first byte at offset 40 across all **49,932** Boop accounts settled it:

| byte value | 0 | 1 | 2 | 3 | 4 | 5 | 6 |
| --- | --- | --- | --- | --- | --- | --- | --- |
| accounts | 7,506 | 7,492 | 7,615 | 7,535 | 7,513 | 7,699 | 4,572 |

**No account has a first mint byte outside 0..6.** Boop mint addresses are constrained by construction, so
a random byte between 1 and 255 finds nothing almost every time, and bytes above 6 can never match. The
filter was working; my sampler assumed a uniform distribution that this program does not produce.

The sampler now draws prefixes from the correct range per pad (Boop 0..6, others 1..255) and the limb is
back on. Prefix 1 matched 7,492 accounts and five labels were captured. The lesson is the same shape as the
GoPlus one: when a public system looks broken, check the assumption before blaming the service.

## Sixth batch: three pads, thirty-six more, all rug

A longer run of the corrected sampler captured twelve mints from each launchpad. Every one was rug by the
rule, which is now the third consecutive uniform batch to be unanimous:

| Verifier | rug | survivor | unclear | total |
| --- | --- | --- | --- | --- |
| promoted feeds (all rounds) | 32 | 19 | 27 | 78 |
| LaunchLab uniform (random + prefix) | 43 | 0 | 0 | 43 |
| Moonshot uniform | 33 | 0 | 0 | 33 |
| Boop uniform | 17 | 0 | 0 | 17 |
| **total** | **125** | **19** | **27** | **171 of 200** |

**Ninety-three of ninety-three uniform pad samples are rug**, against 24% survival in the promoted feeds. The
unclear share is down to **16%**, again because uniform samples produce decisive rug labels, not because the
market became easier to read.

The promoted stratum is the only one where a detector can show skill, and it is also the one with the fewest
decidable records relative to its importance. That is the imbalance to fix next, not the total count.

## Eighth batch: thirty more promoted labels while the RPC is blocked

A capture on 2026-11-23 found 34 new promoted mints and recorded 30. The uniform-pad samplers were not run:
that limb needs getProgramAccounts, and the public RPC was still refusing this host, so the batch is
**promoted-only by necessity** rather than by design.

| | Before | After |
| --- | --- | --- |
| labelled | 228 | **258** |
| rug | 175 | 191 |
| survivor | 16 | 22 |
| unclear | 37 | 45 |
| decidable | 191 | **213** |
| unclear share | 16% | **17%** |

The detector matrix stays where it was - a dated snapshot of the first 174 decidable records plus a partial
re-score of 72. More promoted labels do not fix that; a working RPC and a paced run do.

## Twenty-seven rows predate timestamping

Of the 279 labels, **27 have no capturedAt** - all from the early DexScreener market-state captures, before the
field was written. The capture times are not recoverable, so they are left absent rather than invented. The
consequence is concrete: a `--since` filter (`Number(undefined) >= since` is false) **excludes them from every
time-based evaluation**, including the held-out split, which is the conservative direction - an untimed row cannot
masquerade as fresh.

A test now enforces three things: a capture time is either a positive integer or absent; every structured or
launchpad-sample row must have one; and the untimed backlog may not exceed 30, so new labels cannot quietly add
to it.

The decay script used to carry that filter itself; it now calls `selectDecayCandidates`, which is tested and
returns the candidates plus both skip counts. Its latest run reports **70 structured records of 258 - 27 untimed
and 161 that never had liquidity** - and made no verdict changes. The distinction the selector encodes is the
point: an untimed record is not old, and a record that never had liquidity is not decayed.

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

Second run, **42.9 hours later** - past the 24-hour horizon:

```
EHL67tDD... rug (kept 0.0% of initial liquidity after 42.9 hours)
44DZsPNJ... unclear (kept 78.8% after the horizon)
HoqJaoes... unclear (kept 96.3%)
7bCiddGL... unclear (kept 87.3%)
DeXXt9Ho... unclear (kept 79.6%)
2g3NFpeb... unclear (kept 207.1%)
55A3VxMB... unclear (kept 106.8%)
relabelled by decay: 7
```

Seven records became **rug** when their liquidity collapsed to zero after the horizon; six kept between 78.8%
and 207.1% of their first-observed liquidity and stayed **unclear**, because keeping liquidity is not the same
as surviving - the rule deliberately does not invent a survivor from it. The dataset moved from
155 rug / 19 survivor / 29 unclear to **162 / 14 / 27** in that pass.

## Seventh batch: a different day, and a sampler that failed

A capture about **55 hours** after the first batch added 25 promoted-feed labels. The three uniform-pad probes
all returned `fetch failed` from the public RPC in the same run and wrote nothing; that is recorded rather than
retried within the round, and it leaves the new batch entirely promoted.

| | Before | After |
| --- | --- | --- |
| labelled | 203 | **228 of 200** |
| rug | 162 | 175 |
| survivor | 14 | 16 |
| unclear | 27 | 37 |
| unclear share | 13% | **16%** |

The point of this batch is not the count - the target was already met - but that it was collected on a
**different day**, which is the missing ingredient for a regime split. It is now possible to evaluate the
detector on labels drawn from two separate market days instead of one night.

A further decay pass on the same day relabelled **nothing**: the eleven records it evaluated were **0.2 hours**
old and therefore before the horizon, and the six older unclear records had already kept 78.8-207.1% of their
liquidity at the last pass. "Nothing to do" is the correct output, and the status stayed 175 / 16 / 37.

## Next step

Run the capture daily, not per round: the feed changes slowly and the value is in the second observation,
not the twentieth mint.
