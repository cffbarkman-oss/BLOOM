# From a graduation signal to a sent message

**Confidence:** OBSERVED (unit tests with a fake channel).

## What this connects

The venues package decides that a LaunchLab pool entered the imminent band or became eligible. The
alerts package knows how to build Telegram, Discord and webhook messages. This is the adapter between
them, and it is deliberately small.

## Two design choices

**Structural signal type, not an import.** alerts has zero dependencies; importing @bark/venues would add
a package edge and a potential cycle between the pool reader and the sender. The adapter takes the shape
it needs - fire, state, text - and the venues package already returns exactly that.

**Null is not zero.** A signal that did not fire returns null and a dispatch with attempted:false, which
is different from a send that succeeded zero times. The alerts package already made this distinction for
rules; the adapter keeps it.

## Behaviour

| Input | Output |
| --- | --- |
| signal.fire false | null delivery, attempted:false |
| fire with text | Delivery naming state, text and truncated pool |
| fire without text | throws - a firing signal must say something |
| requested channel not configured | throws rather than silently sending nowhere |
| channel throws | counted as a failure with its message |

## The message

`LaunchLab imminent: funding 99.412% (994118 ppm) - 84500000000 of 85000000000 lamports (pool 114cttHr...)`

## Tests

Four: quiet produces null, firing produces the documented message, firing without text is refused, and
the dispatch counts a success and an exception without swallowing either.

## Next steps

1. Persist per-pool signal state next to the seen-set so a restart does not re-alert every imminent pool.
2. A CLI command that watches one pool and sends to a configured channel only when
   --deliver-and-credentials-check are both explicit.
