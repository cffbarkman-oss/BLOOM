# A decay rule for labels, because repeated snapshots kept returning unclear

**Confidence:** VERIFIED (arithmetic pinned by tests) / NOT YET APPLIED to the existing ten records.

## Why the binary rule was not enough

Three captures in forty minutes promoted one of eleven launches and then none of ten. The binary rule
(dead below 500 USD, proven above 25,000 USD) cannot classify a launch that persists at a few thousand
dollars - which is where the long tail sits. More looks do not fix a rule that has no third state.

## The rule

`decayLabel(initial, current, options)` asks how much of the first observed liquidity remains after a
horizon:

| Condition | Verdict |
| --- | --- |
| before the horizon | unclear, because a dip is not a death |
| after the horizon, kept **less than 20%** | **rug** |
| after the horizon, kept 20% or more | unclear - survival needs volume evidence |

## The threshold is a decision, and it is priced

- **20%** is conservative: a pool that keeps a fifth of its liquidity after a day is damaged but not
  necessarily dead, so the rule waits for the floor rather than guessing at 50%.
- **24 hours** is the horizon because the second and third looks showed that minutes cannot separate a
  dip from a collapse. A shorter horizon would relabel ordinary volatility as rug.
- The cost of being wrong is asymmetric: a false rug poisons the benchmark's positive class, while a false
  unclear only shrinks it. The thresholds lean toward unclear for that reason.

## What it deliberately does not do

**It never labels a survivor.** Survival needs volume and trading evidence that the binary rule already
handles. A decay rule that also claimed survival would be two rules in one function, with two thresholds
to defend.

## Why the existing ten are not relabelled yet

The rule needs the first liquidity as a number. The notes carry it in prose ("liquidity 3,200 USD") but the
records do not have a structured field, and parsing prose to manufacture evidence is the kind of shortcut
this repository avoids. The next batch should store `liquidityUsd` and `capturedAt` directly.

## Tests

Four: a collapse past the horizon is rug with the percentage in the reason, a dip before the horizon stays
unclear, persistence above the floor stays unclear with the volume caveat, and invalid thresholds or
liquidity are refused.

## Next step

Capture structured liquidity going forward, re-run the existing ten from their stored prose values only if
a reviewer is willing to treat transcription as evidence - and say which it was.
