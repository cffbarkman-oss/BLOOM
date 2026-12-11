# The environment lost its RPC path on 2026-11-23, and it was not worked around

**Confidence:** OBSERVED (four independent probes) / NOT BYPASSED.

## What happened

After the 41-hour pause, every call to a Solana RPC host began failing, while the rest of the network kept
working. The evidence, in the order it was collected:

| Probe | Result |
| --- | --- |
| node fetch to api.mainnet-beta.solana.com | `fetch failed` - `self-signed certificate in certificate chain` |
| curl to the same host | status **000**, no body |
| curl to three RPC hosts in one loop | every body was a **GitHub API 404** - requests were reaching something that is not a Solana RPC |
| DNS for api.mainnet-beta.solana.com | resolves to 74.63.225.119 |
| DexScreener in the same minute | **200**, valid JSON |

So this is not a general outage and not a rate limit. Something in the network path between this environment
and the Solana RPC domains is intercepting or refusing those hosts; DexScreener is unaffected, which is why
the label capture in the same session succeeded while every holder scan failed.

## What was not done about it

- **No TLS validation was disabled.** The self-signed chain is a warning, not an obstacle to route around.
- **No alternate DNS or proxy tricks** were used to reach the RPC.
- **No retry storm**: the failed scans were recorded as `fetch failed` in the cache file and the work stopped.

The hard limits say no bypassing protections; a certificate chain from an unknown middlebox is exactly a case
where the honest move is to stop and say so.

## What it blocks

- Recomputing the confusion matrix on the current 228 labels (needs holder scans).
- Any new on-chain decoder fixture or sampling run.
- The `holders --full` path beyond its existing tests.

Everything that does not need Solana RPC still works: DexScreener-based capture, the code, the docs, the
gates and the integration tests. The resumable scorer (`scripts/score-signals.mjs`) caches each mint, so when
the RPC path returns it can be resumed where it stopped rather than restarted.

## If this persists

The right fix is an operator-supplied RPC endpoint (or a key for a provider), not a workaround. Until then the
matrix stays a dated snapshot and this file is the reason.
## 2026-11-23, afternoon: it returned, and then throttled this host

At 12:24 the endpoint answered a single `getHealth` with **HTTP 200**, so the matrix recompute resumed with
the resumable scorer. It scored **72 decidable mints successfully**, then every subsequent request failed at
the connection level - 178 recorded as `TypeError: fetch failed` - and a direct probe showed:

| Probe | Result |
| --- | --- |
| curl `getHealth` | **000** in 0.25 s |
| node fetch `getHealth` | `fetch failed` in 250 ms |

Two single calls had taken 0.23 s and 0.25 s minutes earlier. The shape - fast success, then instant connection
failure for both clients - is the public endpoint **throttling this host** after roughly two hundred requests,
not a certificate problem again.

**What was done about it: nothing on the network side.** No second endpoint was rotated in to dodge the
limit, no TLS setting was touched, no retry loop was left running. The work stopped, the 72 successful scans
were saved as docs/evidence/holder-signals-partial.json, and the cache keeps the 180 failures marked so the
next run retries them rather than treating them as done.

The honest status is therefore **intermittent, rate-limited public access**: usable for a bounded batch, not
for a census. A census needs an endpoint an operator provides.
## The paced retry, hours later: still refusing

With the new pacing policy in place (20 requests per minute, jitter, stop after five consecutive failures),
the scorer was run again. The first three requests failed with `TypeError: fetch failed`, the run stopped
itself, and nothing else was attempted. The cache now holds **72 successful scans and 185 failures**, each
marked so a later run retries them rather than treating them as scored.

This is the policy working as intended: a refusing endpoint ends the run instead of turning it into hundreds
of recorded failures. It is not evidence that pacing is insufficient - the host had not been unblocked yet -
and the correct response is to wait, not to route around it.
## The window, 2026-11-23 evening

Hours later the same host answered **200**. The block was never worked around: no endpoint rotation, no TLS
bypass, no DNS change. The window was used for exactly two things and then left alone:

1. **A single account read** to verify the captured NVDAx quote mint (Token-2022, eight extensions) - saved as
   docs/evidence/nvdax-quote-mint.json.
2. **The paced signal scorer**, at 20 requests per minute with jitter and stop-after-five-failures, in chunks of
   40 and 50 mints. The first chunk moved cached signals from 72 to 112 and reported 91.6% precision and 100%
   recall for the pooled detector on that set.

The window is **intermittent**, not fixed. The pacing stays conservative because a throttle earned by a burst
would cost more than the minutes it saves, and because the script already resumes from its cache.

## Why this page exists

A block that is documented is a fact; one that is silently retried is a policy failure waiting to happen. The
governing rule is written in the map: public data only, and when a host refuses, stop and say so.