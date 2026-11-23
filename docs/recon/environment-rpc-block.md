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
