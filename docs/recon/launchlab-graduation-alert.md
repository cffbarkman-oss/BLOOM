# LaunchLab graduation alerts: transitions, not levels

**Confidence:** VERIFIED (state arithmetic from the IDL fields) / INFERRED (operator preference that a
level alert is noise).

## Why this is not an AlertEvent rule

The alerts package decides on a trade-shaped event: mint, quote size, time. A graduation has no quote
size - it has a state - so pretending progress is a size would put a fake field in an alert body and a
fake threshold in a rule. The state machine lives beside the graduation maths instead, and its output
can be handed to the existing channels.

## What it decides

| Previous | Current | Fire | Reason |
| --- | --- | --- | --- |
| null | open | no | below the imminent band |
| null | imminent | **yes** | first sight of a hot pool |
| imminent | imminent | no | state unchanged |
| imminent | eligible | **yes** | target met |
| eligible | eligible | no | state unchanged |
| eligible | imminent | no | regressed after eligibility; not re-alerted |

Two deliberate choices: **first sight of an already-imminent pool fires**, because a watcher that starts
after the pool heated up should still hear about it; and **repeating a level fires nothing**, because
repeating a level every poll is how a bot teaches its user to mute it.

## The text

`funding 99.412% (994118 ppm) - 84500000000 of 85000000000 lamports`

Percent is derived from ppm, so the precision that made ranking possible is also visible to the human
reading the alert. Eligible alerts say **eligible for migration, not migrated**, because the program's
admin path decides when migration happens.

## Bark implementation

packages/venues/src/launch-graduation.ts: GraduationState, GraduationSignal and graduationSignal. The
caller owns the previous state - no hidden store - so the same function serves a polling loop and a
test.

## Tests

Five in total: the live pool's bps versus ppm, the imminent band, the zero-target refusal, the transition
table above, and the open pool firing nothing.

## Next steps

1. Wire the signal to network-channels with a small adapter: a fired signal becomes a Delivery, and the
   channel layer already reports success and platform text.
2. Persist per-pool state so a restart does not re-alert every imminent pool; the seen-set pattern in
   alerts is the precedent.
