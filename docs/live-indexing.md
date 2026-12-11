# Live indexing

The RPC client was written and tested against fixtures, and the claim **live-indexer** said no node had
ever answered it. On 2026-11-19 a public endpoint answered both calls, and the pipeline decoded real
mainnet trades with no API key.

---

## What was run

~~~text
endpoint : https://solana-rpc.publicnode.com
address  : 6EF8rrecthR5Dkzon8Nwu78hRvfCKubJ14M5uBEwF6P  (pump.fun program)
window   : 25 signatures
result   : 25 transactions fetched in 2,072ms (83ms each, sequential getTransaction)
           16 succeeded, 9 reverted, 12 carried Program data lines
           8 trades decoded
~~~

Evidence: `docs/evidence/live-2026-11-19.json` - every signature, slot, log-line count and decoded
trade, captured by the repository's own client and decoder.

---

## What this settles, and what it does not

| Settled | Still unknown |
| --- | --- |
| a public node serves `getSignaturesForAddress` and `getTransaction` | how long that endpoint tolerates sustained polling |
| the request shapes are accepted (encoding, version) | latency from a paid provider, or under load |
| the decoder produces priced trades from live logs | whether the *window* is sufficient for a real deployment |
| reverted transactions are skipped correctly (9 of 25) | history beyond the window, which needs `before` pagination |

The 9 reverted transactions are worth naming: **the decoder refused all of them**, which is the
behaviour the fixtures claimed and this run confirmed on real data.

---

## Why the earlier sample showed zero trades

The first attempt sampled 10 transactions and decoded none. That was not a decoder failure - the
window happened to contain only reverted or non-trade transactions. Widening to 25 found 8.

**Small samples produce confident wrong conclusions**, which is exactly what the calibration work
(rounds 119-121) exists to warn about. The lesson is recorded here rather than quietly re-run.

---

## The claim is retired

`live-indexer` is removed from `docs/unverified.json`. What replaces it is narrower and honest:
sustained polling, backfill beyond the window, and paid-provider latency are still unmeasured, and the
first of those belongs with the deployment claim rather than as its own.

Five claims remain.
