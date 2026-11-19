# State of the project

A three-minute read for someone who has not followed a hundred rounds. Everything below is checked by
scripts in this repository; the commands are at the end so the claims can be verified rather than
trusted.

---

## What this is

A research map for a Solana-first trading and intelligence platform, plus the code implementing the
parts of the map that run without a deployment: decoders, launch economics, an event pipeline, an HTTP
surface with authentication, and an evaluation harness.

The map is `docs/research/bark-map.md` - **67 findings, 2,658 lines, 7 classes of evidence** (on-chain
data, shipped bundles, vendor docs, provider pricing, papers, audit reports, hiring pages), and a
coverage audit of all 32 targets. The code is **33 packages and 589 tests**, all offline.

---

## What is verified

| Claim | Evidence |
| --- | --- |
| Decoders reproduce captured mainnet trades | fixture tests; PumpSwap matches to one lamport |
| A real RPC transaction decodes end to end | pump.fun and PumpSwap log parsing, truncation-tolerant |
| One mint's history survives graduation | a curve trade and an AMM trade form one continuous candle series |
| The graduation boundary is derived, not guessed | create-pool event to marker, tested on a real capture |
| The read path composes | 12 of 13 routes answer; `scripts/e2e.mjs`, 16 steps, offline |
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

1. **The write path has never run on a validator.** Instruction layouts follow published specs and
   the plan order is asserted, but "matches the spec" and "works on chain" are different claims.
   `scripts/validator.mjs` reports SKIPPED rather than passing.
2. **No provider key has been used.** Helius, Birdeye and Jupiter's execution path are implemented
   against documentation and fixtures. Managed latency is measured at the edge only.
3. **No detector has been scored.** The harness exists; a labelled sample and a pre-registered rule do
   not. Until then no accuracy claim is defensible.
4. **Nothing is deployed.** The server serves a file store. The scheduler, health and shutdown logic
   are built and tested, but no SQL store, no managed stream and no live indexer process exist.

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
| **a person** | 200 labelled launches and a published confusion matrix | weeks |

The single highest-value action remains **deploying the read path**: it is the only step that
produces numbers Bark has never had - its own p50/p99 and indexer lag.

---

## Verify it yourself

~~~text
npm test                     # 589 tests, no network
npm run test:system          # the seams, 5 tests
node scripts/e2e.mjs         # 16 steps across all packages
node scripts/claims.mjs      # the ledger: built/partial/prose
node scripts/index.mjs       # package index is current
node scripts/selftest.mjs    # the guards fail when they should
node scripts/sources-check.mjs --check   # Appendix B still resolves (network)
node scripts/calibration.mjs --check     # the synthetic harness numbers reproduce
node scripts/validator.mjs   # write path: SKIPPED, exit 0, by design
~~~
