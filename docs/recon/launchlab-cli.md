# `bark-recon launchlab`: the graduation number on a terminal

**Confidence:** OBSERVED (fixture run reproduced by cli-check).

## What it prints

```
pool       114cttHr3d3LTZJhMFxmta14tXRtAyhC4e3i6ZJz17E
progress   0.002% (23 ppm, 0 bps)
real       1968421 of 85000000000 lamports
state      open
signal     none: below the imminent band
```

The two units sit side by side on purpose. `0 bps` is what a display would show; `23 ppm` is the number
that ranks one early pool against another. Printing only the first would make every pre-launch pool look
identical, which is the finding from the graduation round made visible in the product.

## JSON

`--json` returns pool, status, decimals, virtual base and quote, real quote, target quote, progressBps,
progressPpm, state, eligible, and the signal with its fire flag, text and reason. The keys are asserted
by the CLI harness, so a field cannot disappear silently.

## Fixtures

`--fixture <file>` reads a recorded account from the venues fixture format (dataBase64), so the command
runs in CI with no node and no network. That is the same rule the rest of the CLI follows: a command is
not tested if it needs a live endpoint to test it.

## What it does not do

- **No watch loop.** The command reads once; polling belongs to the alert engine and its state.
- **No sending.** The graduation adapter can deliver, but this command does not take credentials and
  does not call a channel.
- **No migration claim.** `state eligible` says the target was met, not that the pool migrated.

## Tests

One CLI harness case runs the command against the live-account fixture and asserts the JSON keys, plus
the venues tests that pin the decoding and the progress arithmetic.

## Next step

A `--watch <seconds>` that keeps the signal state between polls, so the command demonstrates the
transition logic instead of only the first observation.
