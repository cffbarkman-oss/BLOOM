# DCA: splitting a quote amount into time-spaced tranches

**Confidence:** BUILT (planner and tests). No scheduler and no sender.

## What the terminals document

Photon's guide documents limit and DCA orders alongside its trading view; GMGN and Axiom expose scheduled
entries in their order surfaces. The common shape is a total, a number of buys and an interval - and the
interesting part is what happens to the remainder when the total does not divide evenly.

## Bark's version

`planDca({ totalQuote, tranches, intervalSeconds, startedAt })` returns the tranches: equal **integer** slices with
the remainder added to the **last** tranche, so the slices sum exactly to the total. `dueTranches(plan, now)`
returns the ones whose time has come.

Constraints: a positive total, 1 to 100 tranches, an interval of at least 60 seconds, and a non-negative integer
start. Three tests cover the arithmetic and sum, the due logic including both sides of a boundary, and the refused
inputs.

## What is missing

- **The scheduler**: nothing runs `dueTranches` on a timer, and there is no persisted cursor, so a restart cannot
  tell which tranches were already bought. That is the same problem the backfill state solves, and it would need
  the same treatment.
- **The sender**: a plan is a plan; no transaction is built or signed.
- **Price awareness**: the plan fixes quote amounts, not token amounts; a real DCA would record the fill price for
  each tranche so the average cost is auditable.