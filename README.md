# bark-recon

> **New here?** Read [docs/state-of-the-project.md](docs/state-of-the-project.md) first: a three-minute summary of what is verified, what is assumed, and what to do next.

Reverse-engineered building blocks for **Bark**.

This repository is a working lab, not a product. Every package here is written to be lifted
into Bark's real codebase with minimal change: zero runtime dependencies, strict TypeScript,
exact integer money math, and tests pinned to **real mainnet data**.

The work was done with the [REA](https://github.com/morluto/rea) reverse-engineering workflow,
which asks for shipped artifacts or runtime evidence before a claim is made. That discipline is
the main thing this repo tries to preserve: every constant says how confident we are in it.

---

Commands: [docs/commands.md](docs/commands.md) - generated from the CLI, with flags and exit codes.
Routes: [docs/routes.md](docs/routes.md) - generated from the route table.
API contract: [reference](docs/api-reference.md), [OpenAPI](docs/openapi.json) and
[changelog](docs/api-changelog.md) - generated operation documentation, wire schemas and change inventory.

## Why this exists

Bark's first two products need two very different kinds of knowledge:

1. **The launchpad** needs to understand a bonding curve to the lamport - pricing, fees,
   graduation, and what a user will actually receive.
2. **The terminal** needs to turn raw chain activity into judgment - concentration, bundles,
   creator history, risk - without handing that judgment to a vendor.

Both are things you can only get right by reading the protocol and the network directly.
So that is what this repo does, and then packages the result as reusable code.

---

## Packages

<!-- packages:start -->
| Package | What it gives Bark | Runtime deps |
| --- | --- | --- |
| [@bark/alerts](packages/alerts) | Alert rules over the event stream: first-touch, value thresholds and throttling. | @bark/compliance, @bark/i18n |
| [@bark/api](packages/api) | The HTTP contract: routes, auth, pagination and rate-limit headers as data. | @bark/i18n |
| [@bark/api-client](packages/api-client) | Generated standalone typed HTTP client for recorded reads and drafts; financial effects denied locally. | none |
| [@bark/auth](docs/packages/auth/README.md) | API keys: issue, hash at rest, verify in constant time, scope. | @bark/frontier, @bark/solana |
| [@bark/authenticity](packages/authenticity) | Creator-signed authenticity claims: canonical message, ed25519 verify, staleness. | @bark/txbuilder |
| [@bark/bags](packages/bags) | bags.fm on-chain surface: instruction shapes and discriminators for its two swap programs, as observed. | @bark/solana |
| [@bark/chart](packages/chart) | Candles and event markers: the data contract behind every chart surface. | @bark/launch |
| [@bark/cli](packages/cli) | Command-line inspector for pump.fun activity on Solana: decode a transaction, inspect a curve, read venue prices and graduation progress. | @bark/alerts, @bark/api, @bark/chart, @bark/community, @bark/compliance, @bark/eval, @bark/frontier, @bark/harness, @bark/market-intel, @bark/notify, @bark/pnl, @bark/project, @bark/projection, @bark/pumpfun, @bark/pumpswap, @bark/runner, @bark/search, @bark/series, @bark/solana, @bark/stream, @bark/support, @bark/tokenpage, @bark/venues |
| [@bark/community](packages/community) | Offline project community, private-by-default social profiles and posts, and auditable moderation. | @bark/compliance, @bark/project, @bark/api |
| [@bark/compliance](packages/compliance) | Synthetic-only eligibility matrix and fail-closed terms, promotion and retention contracts. | @bark/frontier |
| [@bark/costs](packages/costs) | Monthly operating cost from published provider terms, parameterised by usage. | @bark/embedded |
| [@bark/curve](packages/curve) | Configuration A planning values, curve contracts and a development-only property harness (engine unimplemented). | @bark/frontier |
| [@bark/embed](packages/embed) | Signed, allowlisted embed parameters for a Bark chart widget. | none |
| [@bark/embedded](docs/packages/embedded/README.md) | Requirements and selection for embedded wallet providers. | none |
| [@bark/eval](packages/eval) | Honest evaluation for detectors: temporal splits, activity-matched placebos, confusion matrices. | @bark/stream |
| [@bark/evidence](packages/evidence) | Typed provenance, coverage and model limitations for market research observations. | none |
| [@bark/execution](docs/packages/execution/README.md) | Order lifecycle and settlement reconciliation: quoted, signed, submitted, landed, failed, expired. | @bark/alerts, @bark/frontier, @bark/solana |
| [@bark/frontier](packages/frontier) | Shared pending-frontier error identity and fail-closed denial contract. | none |
| [@bark/frontier-compliance](docs/packages/frontier-compliance/README.md) | Scoped terms acceptance and retention review for synthetic F14 qualification. | @bark/frontier-gates, @bark/compliance, @bark/community, @bark/market |
| [@bark/frontier-curve](docs/packages/frontier-curve/README.md) | Test-profile final-fill parity and synthetic integer comparisons. | @bark/frontier-gates |
| [@bark/frontier-e2e](docs/packages/frontier-e2e/README.md) | Test-profile synthetic curve-to-claim composition. | @bark/frontier-gates |
| [@bark/frontier-fees](packages/frontier-fees) | Synthetic fee waterfalls and atomic one-use consent reservations. | @bark/frontier-gates, @bark/quote, @bark/frontier-compliance |
| [@bark/frontier-gates](docs/packages/frontier-gates/README.md) | Profile, cluster, key and owner-decision guards for isolated frontier composition. | @bark/frontier, @bark/solana |
| [@bark/frontier-ledger](packages/frontier-ledger) | Synthetic exact fee accrual, holder periods and segregated claim accounting. | @bark/frontier-gates, @bark/ledger, @bark/frontier-compliance |
| [@bark/frontier-liquidity](docs/packages/frontier-liquidity/README.md) | Synthetic fee-only controller custody and prefix verification. | @bark/frontier-gates, @bark/solana |
| [@bark/frontier-localnet](packages/frontier-localnet) | Test-only loopback validator lifecycle and synthetic SPL fixtures. | @bark/frontier-gates, @bark/solana |
| [@bark/frontier-migration](docs/packages/frontier-migration/README.md) | Provider-neutral synthetic migration coordination and fenced recovery. | @bark/frontier-gates, @bark/projection |
| [@bark/frontier-reconcile](docs/packages/frontier-reconcile/README.md) | Test-profile evidence reconciliation, journal recovery and synthetic lifecycle guards. | @bark/frontier-gates, @bark/frontier-fees, @bark/lifecycle |
| [@bark/frontier-settlement](packages/frontier-settlement) | Localnet-only synthetic fee-vault reconciliation and F10 destination assessment. | @bark/frontier-gates, @bark/frontier-migration |
| [@bark/frontier-solana](docs/packages/frontier-solana/README.md) | Read-only Raydium instruction-data fixtures for F6 qualification. | @bark/frontier-gates, @bark/projection |
| [@bark/frontier-wallet](docs/packages/frontier-wallet/README.md) | Scoped external-wallet session and exact signing qualification for F9. | @bark/frontier-gates, @bark/solana, @bark/server, @bark/frontier-compliance |
| [@bark/harness](packages/harness) | Offline synthetic launchpad scenario harness and fixture checks; no execution authority. | none |
| [@bark/i18n](packages/i18n) | Server message catalogues, locale negotiation and exact bigint display formatting. | none |
| [@bark/indexer](packages/indexer) | Reference indexer: RPC transactions in, @bark/stream events out. | @bark/stream |
| [@bark/integration](packages/integration) | One scenario that runs every path in sequence: index, store, chart, fills, labels, claim, keeper, page. | @bark/authenticity, @bark/bags, @bark/chart, @bark/indexer, @bark/labels, @bark/market-intel, @bark/orders, @bark/pnl, @bark/pumpfun, @bark/pumpswap, @bark/runner, @bark/solana, @bark/stream, @bark/tokenpage, @bark/txbuilder, @bark/venues |
| [@bark/labels](packages/labels) | Wallet labels with provenance: every label carries a source, a confidence and an evidence link. | @bark/telemetry |
| [@bark/launch](docs/packages/launch/README.md) | Launch configuration, decaying fee schedules and exact fee splitting for a bonding-curve launchpad. | @bark/frontier |
| [@bark/ledger](packages/ledger) | Append-only ledger record contracts, evidence-qualified claim status and fail-closed policy stubs. | @bark/frontier |
| [@bark/lifecycle](packages/lifecycle) | Launch lifecycle facts, declarative transitions, append-only event logs and fail-closed reconciliation stubs. | @bark/frontier |
| [@bark/market](packages/market) | Read-only marketplace discovery, listing, evidence and route preview contracts. | @bark/compliance |
| [@bark/market-intel](packages/market-intel) | Explainable market-intelligence primitives: holder concentration, wallet clustering, bundle detection, developer history and risk scoring. | @bark/solana, @bark/stream |
| [@bark/messaging](packages/messaging) | Private pull-only project rooms, gated channels, message requests and auditable DMs. | @bark/api, @bark/community, @bark/evidence, @bark/support, @bark/compliance |
| [@bark/notify](packages/notify) | Synthetic event-to-notification rules, private inbox and disabled delivery outbox. | @bark/alerts, @bark/community, @bark/compliance, @bark/i18n, @bark/ledger, @bark/lifecycle, @bark/projection, @bark/support |
| [@bark/orderentry](packages/orderentry) | Order entry state machine: quote freshness, cost preview and signing guards. | none |
| [@bark/orders](packages/orders) | Conditional orders: trigger evaluation for price, event, time and trailing stops. | none |
| [@bark/paper](packages/paper) | Isolated paper accounts, append-only simulated receipts and disclosed reference analytics. | @bark/frontier |
| [@bark/pnl](packages/pnl) | FIFO cost basis: realized and unrealized PnL from fills, in integer quote units. | none |
| [@bark/project](packages/project) | Launchpad project domain, structural validation and append-only repositories. | none |
| [@bark/projection](packages/projection) | Synthetic project/discovery replay and opt-in read-only RPC observations. | @bark/stream, @bark/rpc, @bark/runner, @bark/pumpfun, @bark/pumpswap, @bark/bags, @bark/venues, @bark/api, @bark/market-intel, @bark/evidence, @bark/telemetry |
| [@bark/pumpfun](packages/pumpfun) | pump.fun bonding-curve math, on-chain account and event decoders, transaction parser and launchpad integration surface. | @bark/solana |
| [@bark/pumpswap](packages/pumpswap) | PumpSwap AMM: pool and swap decoding plus constant-product pricing for post-graduation pump tokens. | @bark/solana |
| [@bark/quote](packages/quote) | Quote, disclosure and consent contracts, structural checks and fail-closed frontier stubs. | @bark/frontier |
| [@bark/rewards](docs/packages/rewards/README.md) | Cashback tiers, multi-level referral splits and milestone creator fees. | none |
| [@bark/rpc](packages/rpc) | A minimal Solana JSON-RPC client: signatures and transactions, in the shapes the indexer reads. | @bark/solana |
| [@bark/runner](packages/runner) | Single-process runner: index to a file store, compose a token page from it. | @bark/chart, @bark/indexer, @bark/stream, @bark/telemetry, @bark/tokenpage |
| [@bark/search](packages/search) | Synthetic cross-entity visibility-filtered search index with explainable ranking. | @bark/community, @bark/market, @bark/messaging, @bark/project, @bark/projection, @bark/compliance |
| [@bark/series](packages/series) | Sampled metrics: parse a JSONL series, summarise it, and name the periods nobody watched. | none |
| [@bark/server](packages/server) | HTTP server implementing the @bark/api read routes over the file store. | @bark/i18n, @bark/api, @bark/auth, @bark/chart, @bark/community, @bark/execution, @bark/labels, @bark/market-intel, @bark/pnl, @bark/runner, @bark/stream, @bark/telemetry, @bark/tokenpage, @bark/frontier, @bark/messaging, @bark/notify, @bark/search, @bark/wallet-tracking, @bark/compliance, @bark/webhooks, @bark/alerts, @bark/paper |
| [@bark/simulate](docs/packages/simulate/README.md) | Sell-path simulation: build the request, classify the result, decide honeypot. | @bark/solana |
| [@bark/solana](packages/solana) | Zero-dependency Solana primitives: base58, addresses, program-derived addresses, amount math and a resilient JSON-RPC client. | none |
| [@bark/stream](packages/stream) | The indexer event envelope: identity, ordering, deduplication and validation. | @bark/chart |
| [@bark/support](packages/support) | Offline support cases, append-only history, evidence references and response targets. | @bark/project, @bark/frontier, @bark/compliance |
| [@bark/telemetry](packages/telemetry) | Order timing, redacted structured logs, and bounded in-process operational metrics. | @bark/api, @bark/support |
| [@bark/tokenpage](packages/tokenpage) | The token page view-model: one typed object every surface renders. | @bark/chart |
| [@bark/txbuilder](docs/packages/txbuilder/README.md) | Instruction encoding for a Bark launch: create, configure, fund. | @bark/solana |
| [@bark/venues](packages/venues) | Venue adapters for Bark: one interface over Jupiter, DexScreener and the closed trading terminals, with their integration status made explicit. | @bark/solana, @bark/frontier, @bark/i18n |
| [@bark/wallet](docs/packages/wallet/README.md) | Wallet Standard capability checks and wallet selection. | @bark/solana |
| [@bark/wallet-tracking](packages/wallet-tracking) | Private, synthetic wallet observation lists and read-only activity. | @bark/api, @bark/compliance, @bark/notify, @bark/projection, @bark/solana |
| [@bark/webhooks](packages/webhooks) | Scoped synthetic read-only webhook subscriptions and delivery worker. | @bark/alerts, @bark/compliance, @bark/market, @bark/notify, @bark/project, @bark/projection |
| [@bark/web](apps/web) | Night Orchard workspace with a synthetic fixture preview, a separate live devnet mode, and accessible presentation components. | @bark/api-client, @bark/frontier-gates, react, react-dom, @bark/community, @bark/evidence, @bark/market, @bark/paper, @bark/project, @bark/projection |
<!-- packages:end -->

Full generated [package reference](docs/package-index.md), including public API and frontier markers.
See the [workspace graph](docs/architecture.md), [handoff index](docs/handoff/INDEX.md) and
[verification index](docs/verification.md) for dependency, implementation and test evidence.

Also in the repo: a [competitive landscape](docs/competitors.md) built from the same observation
rules - what bags.fm, Moonshot, Axiom and fomo actually run on, and what that implies for Bark -
and a [launchpad landscape](docs/launchpad-landscape.md) covering 28 launchpad projects, of which
two have a product a user can actually reach and the rest leave no trace.

Provider adoption is tracked in [docs/providers.md](docs/providers.md): which of the recommended
managed providers answer without a key, which need one, and where the execution boundary sits.

---

## Evidence over assertion

Every fact in this repository carries one of three labels:

- **observed** - read from mainnet in this workspace, with the raw bytes committed under
  [docs/evidence](docs/evidence).
- **documented** - taken from a public spec or docs, not reproduced here.
- **unknown** - explicitly not claimed, and usually surfaced as raw bytes for a later pass.

The pump.fun decoders are wired to two captured transactions
([evidence](docs/evidence/mainnet-2026-11-08.json)) - a sell on an established curve and a
complete launch - so that a wrong offset breaks a test rather than a launch.

Field names are cross-checked against the Anchor IDL published in `@pump-fun/pump-sdk` 4.3.1
(MIT), then re-derived from the bytes: every account and event decode consumes its input
exactly, and every fee field equals ceil(amount x bps) to the lamport.

---

## Quick start

Use Node `>=22.12 <25` (the local runner version is in `.nvmrc`). CI tests Node 22 on every pull request, and Node 22 and 24 on full runs (pushes to `main`, manual dispatches and pull requests labelled `full-ci`; see [docs/ci.md](docs/ci.md)).

~~~bash
npm install
npm run build
npm test
~~~

All 14089 tests run offline. No API keys, no RPC endpoint, no network.
The totals are source test declarations (including TODOs), not a claim about the most recent run.
Regenerate the prose counts with `node scripts/counts.mjs --write` and validate with `--check`.

See [offline read API performance budgets](docs/performance.md) for the explicit synthetic benchmark, calibration and advisory/enforcing gate modes.

Then, against a live endpoint.

**Devnet or localnet only.** In the current round no mainnet use, real funds or devnet sending is
authorized ([state of the project](docs/state-of-the-project.md)). The four commands below only
read. When neither `--rpc` nor `SOLANA_RPC_URL` is set they read the public devnet root. Without
`BARK_MAINNET_READ=1` the CLI refuses every other endpoint except a local validator, because a URL
does not prove its cluster. Mainnet reads are public read-only data for the runner only, behind
`BARK_MAINNET_READ=1`; the mainnet research scripts refuse to start without it, and what they read
keeps its slot, commitment and read time ([environment variables](docs/env.md)).

~~~bash
# devnet (or http://127.0.0.1:8899 for a local validator)
export SOLANA_RPC_URL=https://api.devnet.solana.com
npm run recon -- curve <devnet-bonding-curve-address>
npm run recon -- capture <devnet-signature> --json
npm run recon -- holders <devnet-mint>
npm run recon -- pool <devnet-pumpswap-pool-address>
~~~

`watch` subscribes on the websocket of the same endpoint: `wss` for `https`, and the next port when
the endpoint names one, so a local validator's RPC on 8899 is watched on 8900. On devnet it sees
devnet launches only.

The capture command prints decoded trades, fees, launches and the balance-delta settlement that
shows where the money actually went. The watch command is a live discovery feed: it subscribes to
the pump program over websocket and prints each launch as it lands (eight in a 50-second run,
measured on mainnet before the current boundary).
The pool command reads a PumpSwap pool plus its token accounts and quotes a buy and a sell
against live reserves — including the virtual offset that makes the pricing correct. The holders command measures top-N concentration from
getTokenLargestAccounts - capped at 20 accounts by the RPC, and labelled as such in the output.

Public endpoints throttle these calls; point SOLANA_RPC_URL at a local validator. Any other provider
endpoint counts as possibly mainnet and needs `BARK_MAINNET_READ=1`.

---

## What the code looks like

Reading a curve and quoting a buy:

~~~ts
import { SolanaRpc, fromHex, formatAmount } from "@bark/solana";
import { decodeBondingCurve, quoteBuyWithBudget } from "@bark/pumpfun";

const rpc = new SolanaRpc({ endpoint: process.env.SOLANA_RPC_URL! });
const account = await rpc.getAccountInfo("DGfgKzvaiBnU3nfPywB952u3QAeCBAsDySXtPDgMn5GB");

const curve = decodeBondingCurve("DGfgKzvaiBnU3nfPywB952u3QAeCBAsDySXtPDgMn5GB", fromHex(account!.data[0]));
// 1 SOL of budget, fees included; the curve itself receives quoteIntoCurve
const quote = quoteBuyWithBudget(curve, 1_000_000_000n);

console.log(formatAmount(quote.tokensOut, 6), "tokens for 1 SOL");
console.log("fee", formatAmount(quote.fees.total, 9), "SOL");
console.log("price impact", (quote.priceImpact * 100).toFixed(2) + "%");
~~~

Turning a transaction into trades:

~~~ts
import { parsePumpTransaction } from "@bark/pumpfun";

const parsed = parsePumpTransaction(await rpc.getTransaction(signature));
for (const trade of parsed.trades) {
  console.log(trade.kind, trade.mint.toBase58(), trade.solAmount);
}
~~~

Scoring a token with reasons attached:

~~~ts
import { analyseConcentration, detectBundles, assessRisk } from "@bark/market-intel";

const concentration = analyseConcentration(holders, supply, { exclude: [poolAddress] });
const bundles = detectBundles(firstBuys);
const risk = assessRisk({ concentration, bundles, liquidityUsd, holderCount });

// risk.level: "low" | "medium" | "high" | "critical"
// risk.factors: every reason, with a weight and a sentence
~~~

---

## What Bark should take from this

**Launchpad**

- The curve is constant-product over **virtual** reserves; virtual SOL = real SOL + 30 SOL.
- Quote in integers and floor the output. Never quote one unit optimistically.
- Reserves move by the **gross** quote amount - fees are charged alongside the curve, never
  netted out of it - and they round **up**: protocol ceil(amount x 95 bps), creator
  ceil(amount x 30 bps).
- Graduation is a real-quote threshold, not a market-cap threshold - and it is derived from the
  reserve constants (85,005,359,056 lamports for the observed parameters), not hardcoded to 85.

**Terminal**

- A token stops being a curve when it graduates. PumpSwap is where the volume goes, and its
  discriminators collide with the curve program's - the owning program is the only disambiguator.
- Concentration must be computed from balances with infrastructure accounts excluded by the
  caller - the provider cannot know which account is the pool.
- Bundle detection needs a *reason* string, not just a boolean. Users do not trust unexplained flags.
- Impersonation is a daily event, not an edge case: during one 50-second monitoring session two
  different tokens launched with the same symbol and name. Lookalike detection belongs in the
  discovery feed, with the matching rule shown.
- Risk should be a transparent weighted sum of named factors. If the number cannot be explained,
  it does not belong in the product.

**Infrastructure**

- Public RPC endpoints fail by rate-limiting, not by lying. Retry with jitter and honour
  Retry-After; never retry a write.
- Decode by length and discriminator, and keep unknown bytes. Protocol upgrades are normal:
  `TradeEvent` kept its discriminator while offset 153 changed from a fee amount to fee bps.
- Request `maxSupportedTransactionVersion: 1`. Launches are now v1 transactions and a v0 client
  gets an error, not a null.

---

## Venue integration status

See [docs/venues.md](docs/venues.md) for the full capture.

| Venue | Reachable today | Auth | Notes |
| --- | --- | --- | --- |
| Jupiter | yes | no key | token identity, holder count, organic score, audit flags |
| DexScreener | yes | no key | per-pair liquidity, volume, price change |
| pump.fun hosted API | no | yes | HTTP 403, managed Cloudflare challenge |
| fomo.family | no | yes | HTTP 401, no_auth_header on every route |
| Axiom | no | yes | HTTP 403, no observed API surface |

The adapters for the three closed venues are deliberately thin: they implement the shared
interface, declare accurate capabilities, and throw a typed error instead of inventing data.

---

## Scope and conduct

This repository contains **protocol knowledge and interoperability code**, not credentials,
not session tokens, and not authentication bypasses. Where a service requires authorization,
the adapter refuses to work without it.

If you deploy any of this:

- Respect each venue's terms of service; a partnership is cheaper than a ban.
- Public RPC endpoints are not infrastructure. Run your own or pay for one.
- Nothing here is financial advice, and no output is a recommendation.

All rights reserved. See LICENSE. Third-party components keep their own licences
([licence inventory](docs/licences.md)). Built to be absorbed into Bark and then abandoned.

---

## Layout

An excerpt of the first packages and docs, not the full tree. Every workspace package is listed in the
[Packages](#packages) table above and in [docs/package-index.md](docs/package-index.md).

~~~
packages/
  solana/        zero-dependency primitives + RPC
  pumpfun/       bonding curve, accounts, events, parser
  market-intel/  holders, clusters, bundles, dev history, risk
  venues/        adapters and integration status
docs/
  pumpfun.md           protocol findings, field by field
  venues.md            endpoint capture and what each venue allows
  architecture.md      how to ship this into Bark
  evidence/            raw captured bytes
~~~
