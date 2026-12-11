# Birdeye: compute-unit pricing and a per-account rate limit

**Confidence:** VERIFIED (pricing and rate-limit documentation, fetched 2026-11-19).

## What it is

A market-data API and terminal. Authentication is an **X-API-KEY** header; the commercial model is **compute
units**, not requests, and the rate limit applies **per account across all APIs**, not per endpoint (F49).

## Pricing, as published

| Plan | Price | Included CUs | Rate limit | Additional CUs |
| --- | --- | --- | --- | --- |
| Standard | $0 | 30,000 | 1 rps | none |
| Lite | $39 | 2.5M | 15 rps | $23 per 1M |
| Starter | $99 | 8M | 15 rps | $19.90 per 1M |
| Premium | $199 | 20M | higher | **Websockets included** |

## Why the pricing model matters more than the data

Compute units make the expensive call visibly expensive: batching costs more than single-token endpoints and
the docs publish the multiplier. That is the honest way to sell data, and it is the model Bark should copy
rather than charging per request and discovering the difference in production.

The **streaming threshold** is the decision point: Birdeye websockets start at **$199/month**. Helius
mainnet LaserStream gRPC access starts at $499/month on Business (billing snapshot checked 2026-11-23,
F45); the $400 Professional 5 TB data add-on is not an access fee. Triton's $900 shred stream is
another distinct transport. Compare the costs against the workload, not as equivalent products.

## The operational trap

Per-account rate limiting means **one noisy feature degrades every other feature** for every user on that
account. The reconstruction is therefore: partition keys per subsystem, back off on 429 rather than retrying
harder, and treat the CU budget as a shared resource with its own accounting - the same pacing discipline the
scoring scripts already use.

## Bark's version

| Birdeye element | Bark status | Where |
| --- | --- | --- |
| On-chain price reads | **built without a key** - four venues | @bark/venues chain-prices |
| Risk factors | **built** via GoPlus, free | @bark/venues goplus |
| CU-style cost accounting | not built | - |
| Streaming | **offline harness only** | @bark/stream benchmark |
| Key partitioning | not applicable yet | - |

Bark has deliberately built the **free, verifiable** path first: on-chain pool reads and the no-key GoPlus
signal. Birdeye becomes relevant when breadth beats freshness, and its pricing table is the benchmark any
data contract should be compared against.

## Evidence

- docs.birdeye.so pricing and rate-limit pages (F49).
- Documentation discovery in the gated-tier sweep (F48).

## What is still unknown

Per-endpoint CU multipliers, websocket payload shapes, and whether 15 rps is a hard or soft limit. All need a
paid account, which this project does not use.
