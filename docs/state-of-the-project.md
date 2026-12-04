# State of the project

A three-minute read for someone who has not followed a hundred rounds. Everything below is checked by
scripts in this repository; the commands are at the end so the claims can be verified rather than
trusted.

---

## What this is

A research map for a Solana-first trading and intelligence platform, plus the code implementing the
parts of the map that run without a deployment: decoders, launch economics, an event pipeline, an HTTP
surface with authentication, and an evaluation harness.

The map is `docs/research/bark-map.md` - **75 findings, 3,160 lines, 7 classes of evidence** (on-chain
data, shipped bundles, vendor docs, provider pricing, papers, audit reports, hiring pages), and a
coverage audit of all 33 targets. The code is **49 packages and 2439 tests**, all offline, including explicitly
pending TODO tests. The test runner reports actual pass, TODO and failure counts. Pump.fun is a reference venue only;
the product decision Q01 remains undecided.

---

## What is verified

| Claim | Evidence |
| --- | --- |
| Decoders reproduce captured mainnet trades | fixture tests; PumpSwap matches to one lamport |
| A real RPC transaction decodes end to end | pump.fun and PumpSwap log parsing, truncation-tolerant |
| One mint's history survives graduation | a curve trade and an AMM trade form one continuous candle series |
| The graduation boundary is derived, not guessed | create-pool event to marker, tested on a real capture |
| The read path composes | 76 legacy routes; 9 launchpad scaffold routes, 8 marketplace/listing routes, and 3 intelligence read routes against local fakes (financial effects denied); `scripts/e2e.mjs`, 19 steps, offline |
| The partial detector matrix reproduces offline | committed signal cache and `docs/evidence/matrix-172.json`; scored against rule-based labels, not human ground truth |
| The pipeline is operable | scheduler with backoff, health with lag, key-gated metrics, graceful shutdown |
| Authentication is real | hashed keys, scopes, per-key windows, strict bearer parsing |
| Fee, reserve and migration arithmetic is exact | splits sum to the whole; dust assigned explicitly |
| One live hop works | a real getAccountInfo returned owner=Tokenkeg at 172 ms (2026-11-19) |
| Live indexing works | 25 mainnet transactions from a public RPC, 8 trades decoded at 83 ms each, no API key (docs/live-indexing.md) |
| The write path ran on chain | a launch executed on a local validator: mint owned by Tokenkeg, authority None, supply in the pool (docs/write-path.md) |
| The read path ran live | serve.mjs + RPC fetcher for ~40s: 7 events stored and served, first route p50/p99 recorded (docs/live-serve.md) |

## What is assumed, not verified

The authoritative list, with the blocker for each and the action that would settle it, is
docs/unverified.json rendered by scripts/unverified.mjs and written into the CI run summary.

1. **No provider key has been used.** Helius, Birdeye and Jupiter's execution path are implemented
   against documentation and fixtures, so managed latency is measured at the edge only. Settled by one
   key serving getTokenLargestAccounts.
2. **Nothing has run under load or for days.** The server serves a file store, and its p50/p99 come from
   one localhost run. Settled by a deployment receiving real traffic.
3. **The honeypot classifier has not faced a funded wallet.** Settled by a sell simulation from a wallet
   with rent, on a live cluster.
4. **Detector scoring exists; real-world accuracy is still unverified.** The dataset has 282 rule-based
   labels (235 decidable, 47 unclear; 27 early rows lack capture times) across five sources. The
   2026-11-23 evening matrix supersedes the earlier 174-record snapshot: 172 of 235 decidable records
   were scored, leaving 63 unscored because the endpoint refused requests (not missing at random).
   The top-holder-share rule had 94.6% pooled precision and 100% recall *on that subset*; the owner-count
   rule had 17.9% recall on promoted feeds versus 96.6% on uniform samples. Only 14 scored records were
   survivors. Labels are rule-based proxies and the blind 30-record human audit has not happened.
   Unscored and unclear records are unknown, not evidence of safety; these results are not a validated
   accuracy claim. See `docs/recon/benchmark-200.md`, `docs/recon/label-audit-protocol.md` and
   `docs/evidence/matrix-172.json`.

---

## What exists, by layer

- **chain** - solana, pumpfun, pumpswap, bags
- **launch** - launch (config, fees, reserve, migration, claims, routes, **economic risk**), rewards,
  txbuilder
- **execution** - execution (**gates**, **order store**), orderentry, orders (keeper), simulate,
  telemetry
- **intelligence** - market-intel (**derived metrics**), eval, labels (**store**), authenticity
  (**signed claims**), alerts, embedded (**cost model**), costs (**operating cost**), venues
  (**attribution**)
- **data** - stream, chart (**SVG renderer**), indexer, runner (**scheduler**, **indexed store**),
  server (**keys, limits, health, metrics, shutdown**), api
- **surface** - tokenpage, embed, wallet, cli
- **money** - pnl (FIFO cost basis from fills)
- **test** - integration (the seams, tested together)

`docs/package-index.md` has one line per package, its test count and which ranked item it backs.

---

## Where the remaining work is, routed

The claim ledger splits the 25 ranked items into **11 built, 8 partial-code, 5 partial-deploy and
1 partial-human** - by who can unblock them, not by difficulty.

| Blocker | Items | Time once supplied |
| --- | --- | --- |
| one API key | managed data slice | hours |
| a funded wallet | honeypot check at signing | hours |
| a deployment | live fills, real latency, production indexer | days |
| a legal decision | tokenised assets | - |
| **engineering** | chart renderer UI, order-entry UI, wallet wiring, fee-route program | weeks |
| **a person / data access** | blind 30-record human audit and score the remaining 63 decidable records | weeks |

The single highest-value action remains **deploying the read path**: it is the only step that
produces numbers Bark has never had - its own p50/p99 and indexer lag.

---

## Verify it yourself

~~~text
npm run typecheck            # all 49 package projects
npm run build                # compile the workspace
npm test                     # 2439 tests; actual pass/TODO/failure counts in the runner summary
npm run test:system          # the seams, 40 tests (included in npm test)
node scripts/e2e.mjs         # 19 steps across all packages
node scripts/claims.mjs      # the ledger: built/partial/prose
node scripts/index.mjs --check  # package index and README table are current
node scripts/counts.mjs --check # prose counts are current; regenerate with --write
node scripts/selftest.mjs    # the guards fail when they should
node scripts/sources-check.mjs --offline # Appendix B citation bookkeeping (offline)
# Manual network job: npm run check:sources
node scripts/calibration.mjs --check     # the synthetic harness numbers reproduce
npm run eval:holdout -- --check           # the frozen retrospective holdout reproduces
node scripts/validator.mjs   # write path: SKIPPED, exit 0, by design
~~~
