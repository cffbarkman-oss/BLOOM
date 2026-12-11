# LetsBonk: Raydium infrastructure with a Bonk front end

**Confidence:** OBSERVED (bundle hosts and HTTP responses) / VERIFIED (Raydium documentation) / INFERRED
(dependency risk).

## The finding

A 1.8 MB bundle references **api.letsbonk.fun**, **api-v3.raydium.io**, **launch-mint-v1.raydium.io**,
**launch-history-v1.raydium.io**, **dynamic-ipfs.raydium.io** and **img-v1.raydium.io**, with the string
raydium appearing **64 times** (F21). The second-largest launchpad is a front end over **Raydium's launch
infrastructure**.

What answered: api.letsbonk.fun returns a JSON 404 (an API that exists but does not expose guessed routes);
api-v3.raydium.io returns 200 with a version document; the three launch-* hosts answer a plain hello at the root,
meaning the services are up and the routes are undocumented.

## Why it matters

Parity on launch mechanics is a **vendor** decision: Raydium is the back end, not Bonk. An outage or policy
change at Raydium reaches Bonk's product directly, and any competitor can buy the same mechanics. Bark treating
Raydium's launch stack as a **benchmark and fallback, not a dependency**, is therefore the defensible choice -
our own curve and migration path are the differentiator precisely because competitors resell the same back end.

## Mechanics and money

Raydium LaunchLab is fully specified in this repository's decoders (F25): pool layout, graduation rules and
program IDs are known, and the curve is decoded on chain. The growth comparison records LaunchLab as a
creator/platform fee split with a **0.1% per-trade referral** (F30's table), which is how the infrastructure
vendor shares revenue with front ends.

## Bark's version

| LetsBonk element | Bark status | Where |
| --- | --- | --- |
| LaunchLab decoding | **built and chain-confirmed** | @bark/venues raydium-launchlab |
| Graduation detection and alerts | **built** | @bark/venues launch-graduation, @bark/alerts |
| Own curve + migration | **specified, not deployed** | packages/launch |
| Launch front end | not built | - |

Bark can already watch what LetsBonk mints because it reads Raydium's program directly. What it does not have
is its own launch venue - which is the point of building one rather than reselling Raydium's.

## Evidence

- Bundle host references, 64 Raydium occurrences and the 200/404 responses (F21).
- Raydium LaunchLab specification and decoders (F25).
- LaunchLab fee split and referral line (F30's comparison table).

## What is still unknown

LetsBonk's own fee on top of Raydium's, its user numbers, and the launch API's actual routes. All need a
session or partner access.
