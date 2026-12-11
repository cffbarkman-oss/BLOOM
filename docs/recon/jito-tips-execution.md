# Jito tips: what a bundle tip looks like on chain

**Confidence:** OBSERVED (three transactions) / INFERRED (the rest).

## What it does

A Jito bundle pays for inclusion with a **plain System Program transfer** to one of Jito's tip
accounts. There is no Jito program instruction to decode: the tip is visible as a transfer whose
destination is a known address, which makes it the easiest part of a competitor's execution path to
measure from public data.

## Evidence

Three transactions sampled with getSignaturesForAddress + getTransaction (jsonParsed) on
2026-11-21. Raw rows are in docs/evidence/jito-tips-2026-11-21.json.

| Signature (truncated) | Tip account | Tip (lamports) | Tx fee | CU consumed | Failed |
| --- | --- | --- | --- | --- | --- |
| 47XLtrZQ…aqcmn | 96gYZGLn…ZU5 | 37,017 | 5,000 | 12,270 | yes |
| 5yDAG6Nh…69TAM5 | 96gYZGLn…ZU5 | 1,369 | 5,001 | 51,126 | no |
| 3chamSrz…TgrHH | HFqU5x6…b7gRe | 97,851 | 5,000 | 34,995 | no |

Slot for all three: 471,872,609 - they were adjacent in the sampled window, not a broad distribution.

Three observations that matter:

1. **A failed transaction still paid its tip.** 37,017 lamports left the payer in a transaction whose
   meta carried an error. A tip is a payment for inclusion, not for success.
2. **The spread is large at small sample: 1,369 to 97,851 lamports** (0.0000014 to 0.000098 SOL).
   Three samples cannot describe a tip distribution; they can only show the order of magnitude.
3. **Every sampled transaction had one signature.** These were single-signer sends, not multi-sig
   or bundled multi-transaction flows.

## What the sample could not establish

- **Priority fee.** The parsed instructions in these transactions exposed no ComputeBudget
  instruction, and a direct base58 decode attempt was stopped by a 429 from the public RPC. The limit
  is recorded rather than retried around. Priority-fee strategy is therefore unmeasured here.
- **Terminal attribution.** A tip account is shared by every Jito user, so a tip alone says nothing
  about which product sent it. Attribution needs a terminal's fee wallet or router program, which is
  the next step (execution-path recon per competitor).
- **Slots from signing to landing.** A landed transaction carries its own slot only; the submission
  slot is not on chain, so the signing-to-landing gap cannot be derived from this data.

## Bark's implementation

`packages/execution/src/jito.ts`: the eight documented tip accounts (four marked observed),
`isJitoTipAccount`, and `summarizeTips` for min/median/max over a sample. It deliberately does not
guess at a recommended tip.

## Tests

Three unit tests: membership and the observed count, summaries that ignore zero/non-finite values, and
the even-sized median being the mean of the middle pair rather than a silent pick.

## Next steps

1. Decode ComputeBudget instructions from a larger, slower sample (one request at a time, respecting
   429s) to get micro-lamports per CU by hour of day.
2. Attribute tips to products by first finding each product's fee wallet or router, then reading its
   transactions and their tip destinations.
