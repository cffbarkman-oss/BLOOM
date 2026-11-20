# LaunchLab graduation: the one number a migration sniper watches

**Confidence:** VERIFIED (field semantics from the published IDL) / OBSERVED (one live pool).

## What it does

A launch pool graduates when its real quote reserve reaches the fund-raising target. Raydium's
LaunchLab PoolState carries both numbers (real_quote at offset 61, total_quote_fund_raising at 69), so
progress is measured rather than inferred from a price or a market-cap estimate.

## The precision finding

The live pool from the decoder round has real_quote 1,968,421 against an 85 SOL target. That is
**0.0023%**, which in basis points rounds to **0**. A sniper ranking candidates by bps would see every
early pool as identical.

So progress is reported twice: progressBps for display, and **progressPpm** (parts per million) for
ranking. On the live pool that is 23 ppm. This is the kind of gap that only shows up when a real number
is run through the model - the unit that is fine at 50% is useless at 0.002%.

## States

| State | Meaning |
| --- | --- |
| open | below the imminent band |
| imminent | within 100 bps of the target (band is a parameter, not a constant) |
| eligible | target met or exceeded |

**Eligible is not migrated.** Crossing the target makes a pool eligible for migration; the program's
admin path decides when it happens. Reporting eligibility as graduation would be the same overclaim as
calling a pending transaction confirmed.

## Bark implementation

packages/venues/src/launch-graduation.ts: launchProgress (clamped bps and ppm, eligibility) and
graduationState. A zero target is refused rather than dividing by zero; overshoot clamps to 10,000 bps
but still reports eligible.

## Tests

Three: the live pool's 0 bps / 23 ppm, the imminent band versus eligibility, and the zero-target
refusal.

## Next steps

1. Read the program's migration instruction and confirm which status values mean migrated, then add a
   fourth state rather than guessing from reserves alone.
2. Emit a Bark alert rule on the imminent band - the alert rules already exist and this is a signal
   they were built for.
