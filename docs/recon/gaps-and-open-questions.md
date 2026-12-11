# Gaps and open questions, at round 124

Two kinds of gap are recorded here and kept apart: **product gaps** that no competitor solves well (Bark's
opening), and **recon gaps** - things this repository could not establish from public sources. Mixing them is
how a research repo starts flattering itself.

## Product gaps no competitor solves well

1. **The graduation cliff.** Terminals treat migration as an action (Axiom's Migration Actions, GMGN's
   migrated snipe) rather than continuous coverage of one asset across two programs. Bark's decoders already
   read both sides, which is the opening.
2. **Explainable intelligence.** Labels are sold without the method or its confidence. GoPlus's named
   authorities are the exception, which proves the honest version is possible.
3. **Authenticity as a first-class object.** Nobody ships signed creator claims that survive a copycat;
   bark's authenticity package is the attempt.
4. **Settlement truth.** Documented terminals do not separate what was quoted, what was signed and what
   landed with fees - Bark's event store does.

## New gaps this session's evidence exposed

5. **Aggregator coverage is not market coverage.** 42 of 42 sampled Believe mints had no DexScreener pair
   while GeckoTerminal showed Meteora DBC pools for two of them. A terminal that reads one aggregator can
   conclude a live market does not exist (docs/recon/believe-market-visibility.md).
6. **Slow bleeds are invisible to round-over-round rules.** A mint that lost 21%, then 6%, then 21% showed
   no alert until the baseline kept a peak (docs/recon/liquidity-drop-alert.md).
7. **The classic safety check can be a constant.** No sampled fresh launch retained mint or freeze
   authority, so the check cannot discriminate there (docs/recon/benchmark-200.md).
8. **Alert fatigue is a correctness bug.** A rule that keeps firing trains its reader to ignore it; the
   cooldown is part of the feature, not a nicety.

## Recon gaps: what could not be established

| Question | Why it is open | What would settle it |
| --- | --- | --- |
| Believe's mint/presale layer | server-side; client has no RPC; no archived API | a launch API capture or a young token's creation transaction |
| Confusion matrix on all 282 labels (235 decidable) | the endpoint refused after 172 were scored; the 63 unscored are listed by mint in docs/evidence/matrix-172.json | score the listed 63 in a window that tolerates the batch |
| Human agreement with the label rule | no person has filled the blind 30-record sheet | one afternoon of human review |
| X/KOL ingestion | reading X needs an API key or violates its terms | a licensed API key |
| Live stream ingestion | no Yellowstone/Helius endpoint available | an operator-supplied endpoint |
| Fee-wallet revenue for any competitor | fee flows need on-chain attribution plus a known wallet | verified fee wallets and a working RPC |
| GoonFi's two program roles | Bitquery names a DEX program and Orb labels a second id GoonFi; no layout or transaction was readable without an RPC | one transaction from the Bitquery program id, which shows what it calls |
| StonkFun's stock-pairing layer | the venue is documented as Raydium LaunchLab, but how the stock leg is represented and who takes fees is not | a pool owner account and one xStock mint read from an RPC |
| Quote-asset identity in new launches | launches are quoted in xStocks on at least two venues (AAPLx, NVDAx), no product observed treats the quote mint as a first-class verified field, and a copied name is indistinguishable from the real mint in a pool name | verify the observed quote mints against their issuer and expose the quote side as a field |

## What is deliberately not claimed

- **No revenue estimate** for Believe from daily candles: candles are not fee flows.
- **No purchase formula** for its shares: the store screenshot contradicts itself ($5 at $0.12 is 41.7
  shares, the sheet says 48).
- **No attribution** of Believe's launch program from a symbol search or a vanity suffix: the venue is
  Meteora DBC, the mint signer is unknown.
