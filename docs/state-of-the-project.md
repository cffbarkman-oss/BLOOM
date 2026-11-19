# State of the project

A three-minute read for someone who has not followed the research. Everything below is checked by
scripts in this repository; the commands are at the end so the claims can be verified rather than
trusted.

---

## What this is

A research map for a Solana-first trading and intelligence platform, plus the code that implements
the parts of the map that can be implemented without a deployment: decoders, launch economics, an
event pipeline, an HTTP surface, and an evaluation harness.

The map is docs/research/bark-map.md - **51 findings**, 2,100 lines, 27 verified sources, three
academic papers read, and a coverage audit of all 29 competitors named in the brief. The code is
**26 packages and 400 tests**, all offline.

---

## What is verified

| Claim | Evidence |
| --- | --- |
| The decoders reproduce captured trades | fixture tests; the PumpSwap model matches to one lamport |
| The event contract is implementable | a reference indexer produces envelopes from RPC shapes |
| The read path composes end to end | scripts/e2e.mjs, 9 steps, offline |
| One live hop works | a real getAccountInfo returned owner=Tokenkeg at 172ms (2026-11-19) |
| Fee, reserve and migration arithmetic is exact | splits sum to the whole; dust is assigned explicitly |
| Detector evaluation is methodologically sound | temporal splits, placebos, confusion matrix |

## What is assumed, not verified

1. **The write path has never run on a validator.** Instruction layouts follow the published specs
   and the plan order is asserted, but "matches the spec" and "works on chain" are different claims.
   scripts/validator.mjs reports SKIPPED rather than passing.
2. **No provider key has been used.** Helius, Birdeye and Jupiter's execution path are implemented
   against documentation and fixtures, not against live accounts. Managed latency is measured at the
   edge only.
3. **No detector has been scored.** The harness exists; a labelled sample and a pre-registered
   sampling rule do not. Until then no accuracy claim is defensible.
4. **Nothing is deployed.** The server serves a file store; there is no database, no scheduler and no
   indexer process.

## What exists, by layer

- **chain** - solana, pumpfun, pumpswap, bags
- **launch** - launch (config, fees, reserve, migration, claims, routes), rewards, txbuilder
- **execution** - execution, orderentry, simulate, telemetry
- **intelligence** - market-intel, eval, labels, embedded
- **data** - stream, chart, indexer, runner, server, api
- **surface** - tokenpage, embed, wallet, cli

The generated package index at docs/package-index.md has one line per package, its test count, and
which ranked item it backs.

---

## What to do next, in order

1. **Deploy the read path.** A Postgres or ClickHouse store behind the runner, a scheduler in front
   of the indexer, and the server pointed at both. This is the only step that produces numbers Bark
   has never had: real p50/p99 and indexer lag.
2. **Run the write path on a local validator.** The script and the plan exist; a machine with the
   Solana CLI converts four pages of "spec-derived" into "observed".
3. **Label 200 launches and publish a confusion matrix.** The harness is built; this is the
   credibility move no competitor has made.

Everything else - labels at scale, portfolio PnL, signed authenticity claims, the fee-route
program - is ordinary work with a known shape.

---

## Three facts that would change the plan

1. **If indexer lag is under ~200ms with a managed RPC**, the streaming tier stays deferred and the
   budget goes to product. If it is seconds, the tier moves into the top three.
2. **If a labelled sample shows bundle detection below ~0.5 precision**, the feature should ship as
   transparency (show the cluster, not a verdict) rather than as a signal.
3. **If embedded-wallet recovery fails usability**, the onboarding path changes and the whole
   "no custody" position needs a cheaper alternative - possibly wallet-native sign-in only.

---

## Check the claims yourself

~~~bash
npm ci && npm run build && npm test        # 400 tests, no network
node scripts/claims.mjs --check            # what is built, enforced
node scripts/index.mjs --check             # package index is current
node scripts/e2e.mjs --dry-run             # the read path composes
node scripts/e2e.mjs --live                # two real calls, if the network allows
node scripts/validator.mjs                 # SKIPPED without the Solana CLI, by design
~~~
