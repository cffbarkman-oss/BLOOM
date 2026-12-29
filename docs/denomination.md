# Quote denomination inventory (wave 2, prompt 21)

## Scope and STOP

Inventory at `d008e1b`, using the requested
`rg -n "quoteAmount|quoteMint|solAmount|lamports" packages/{pnl,market-intel,alerts,chart,cli,tokenpage,projection,evidence,market}/src`
plus the normalized names `quoteSize`, `volumeQuote`, `price`,
`peakMarketCap`, and call sites. The original AUD-021 indexer fix
(`5d1b82a`) is retained. The r2 review identifies a downstream
denomination problem, not a reason to change indexed amount or price
computation.

**STOP F16:** `docs/audit/findings.json`, AUD-048, marks
`packages/cli/src/main.ts:918` moneyMoving:true. The whole file is
protected, including its read-only CLI imports and serializers. It is the
only adapter for these commands: fixing JSONL import, alert threshold
rules/replay, and capture/quote JSON requires editing that file. A
denomination guard that rejects all unlabeled inputs would also break the
existing CLI PnL and alert tests: even explicit mint metadata in their
fixtures is discarded by the protected parser. Do not circumvent this
constraint by monkey-patching imports, adding an implicit SOL default,
or weakening those tests. See [F16 TODO registry](frontier-todos.md) and
[handoff](handoff/wave2-21-audit-denomination-read-paths.md).
`packages/stream/src/events.ts` is separately protected (AUD-106/159);
the keeper adapter is protected under F16/F17 and unchanged.

## Read path inventory

| Location (function / field) | Amount operations and denomination status |
| --- | --- |
| `pnl/src/fills.ts` `fillsFromEvents` | Validates finite positive price, positive base and nonnegative quote size; currently extracts quote amount without mint. Missing trade amounts are already skipped (AUD-054). Missing mint is not proof of native SOL; needs denomination-preserving import. **Open**, including legacy CLI importer. |
| `pnl/src/pnl.ts` `computePosition` | Filters wallet/base mint, orders fills; consumes base lots, releases proportional cost, adds matched sale proceeds, sums remaining basis/holdings and computes average cost. Quote dimension absent; need per-(wallet, base mint, quote mint) positions before existing FIFO arithmetic. **Open**; no FIFO formula changed. |
| `pnl/src/pnl.ts` `valuePosition`, `portfolio` | Rational mark times holdings, subtracts cost basis, sums realized/unrealized across base mints and uses marks keyed only by base mint. Must require compatible marked denomination and report separate quote totals, not a cross-currency scalar. **Open**. |
| `pnl/src/leaderboard.ts` `walletLeaderboard` | Sums realized and traded raw quote volume across mints per wallet, then compares/ranks wallets by realized/volume. Cannot rank unlike raw quotes. **Open**. `pnl/src/card.ts` displays totals with caller-provided unit text; cannot establish currency. No UI work. |
| `server/src/server.ts` wallet report | Extracts fills and builds one position per mint. **Patched** for realized PnL (28 Dec 2026): each position names its `quote` (mint and decimals), and `realizedPnlByQuote` gives one total per quote identity. Null is unobserved, never SOL. A mint traded in two quote assets is left out of both lists and named in `missing`. The older `realizedPnl` is still one sum over all positions; `missing` says when it spans more than one identity. Positions without a mint share one identity, so that total has no known unit. **Open:** valuation, since the route has no price source. `paper/src/performance.ts` (simulated account reporting) is an adjacent PnL consumer; only its explicitly isolated paper unit may be used, never inferred as native SOL. No paper/settlement changes. |
| `market-intel/src/metrics.ts` `deriveTokenMetrics` | Formerly summed raw quoteSize and compared prices across every trade of a base mint. **Patched**: group known mint/precision keys, exact per-key volume and time/replay-ordered open/last/high/low; no global price/volume for mixed or unknown quote identity; no zero for missing quote size. Net base concentration is still aggregated within the one base mint; trade/attribution counts remain common across quotes. |
| `market-intel/src/dev.ts` `isCollapsed`, `buildDevProfile` | Peak/current market-cap ratio, minimum peak filter, median of peaks (number conversion). No explicit asset contract on generic market-cap values. **Open** for separately establishing comparable units; not an indexed-trade amount adapter. |
| `market-intel/src/clusters.ts` `addFunding` / cluster report | Sum funding edge lamports per wallet then across cluster. Native lamport contract, not generic quote size. Missing funding evidence has separate caveat in evidence adapter; not changed. |
| `market-intel/src/bundles.ts` `toBundle`, `totalTokens`, bundle report | Sum `WalletBuy.sol` (native SOL-sized units by contract) and tokens of one subject mint; ratios compare token totals, not cross-quote prices. Caller must provide actual native and same-base observations, not relabel token quote. Evidence adapter forwards native amount as supplied; provenance remains prerequisite. |
| `market-intel/src/holders.ts`, `full-holders.ts`, `snapshot.ts`; `projection/src/holders.ts`; `cli/src/holders-data.ts`, `chart-page.ts` holder helpers | Owner/base-mint balances: positive amount filtering, sums, supply comparisons, ranked shares, concentration. Same base asset by contract; no quote aggregation. |
| `alerts/src/alerts.ts` `checkAlert` | Compares event.raw quoteSize with minQuote (documented legacy lamports) without denomination; must require known matching rule/event mint before comparison. **Open (F16)**. Engine shares predicate; missing/incompatible threshold must not advance first touch or throttle. Delivery message includes raw quote size without label. Dry-run summary adds event/delivery counts only. |
| `alerts/src/liquidity-drop.ts`, `liquidity-watch.ts`, `spread-delivery.ts` | USD liquidity drops, peak comparisons and bps spreads from supplied USD readings; explicit fixed currency or dimensionless ratios, not quoteSize. Preserve coverage; no conversion/market action. |
| `chart/src/candles.ts` `buildCandles`, `mergeCandles`, `assertCandles` | Sums base and raw quote volume, min/max of prices, reconciles open/close, validates bounds; existing guard rejects differing explicit quote mints and known vs absent. All-absent series still accepted: lack of mint cannot establish same quote. **Open** for explicit denomination and per-quote series selection. `chart/src/svg.ts` compares extrema and scales volume after validation; no UI changes. |
| `stream/src/trades.ts`, `runner/src/store.ts`, `indexer/src/indexer.ts`, `pumpfun/src/index-trades.ts` | Normalized trade/store bridges already propagate known quoteMint, raw amount as bigint or decimal string. Legacy v1 decoder layout can prove native SOL at original decode, but normalized rows do not preserve that proof. Source name, amount magnitude, or venue is insufficient. PumpSwap unresolved quote mint likewise unknown. No producer/keeper changes. |
| `cli/src/chart-page.ts` `summariseCandles`, `summarisePage` | Range, first/last close, relative change and last raw price without a label; chart guard is not proof that absent mints match. **Open**, protected caller `main.ts` needs per-quote selection. |
| `cli/src/main.ts` `runPage`, `runAlerts`, PnL card/leaderboard import | Whole-mint candle request; alert rule and event parser discards mint; threshold comparison via engine; JSONL fills reconstructed without quoteMint. **STOP F16**, protected whole file. |
| `cli/src/main.ts` `bigintReplacer`, capture/basis/pool/quote/leaderboard JSON | Existing AUD-033 exact decimal-string serialization is retained, but the currency/precision context is not attached consistently. Basis compares fixed SOL/USDC legs and applies fixed display scales; not a generic quote conversion. **STOP F16**. |
| `cli/src/render.ts`, `pool.ts`, `format.ts` | Legacy display assumes SOL (trade solAmount, curve/pool quote sizes and fee labels; pool example sized as SOL). Single-unit formatting only valid with proof of its unit. **Open**, no curve/fee math or UI edits. |
| `cli/src/basis.ts`, `series-cli.ts`, `venues-cmd.ts` | Basis and spread ratio comparisons, series summary min/max/mean for a homogeneous pair/metric; venue displayed prices are USD (spread not averaged). Pair/source contracts must be respected; no raw cross-mint sum introduced. |
| `tokenpage/src/page.ts` `launchPhase`, `composeTokenPage`, `fairnessVerdict` | Raised vs target lamports, sum priority+rent vs total lamports, late-buyer native-flow sign; explicitly lamport-only, not generic quotes. Candle validation delegates to chart. No cost/curve/fee arithmetic or UI changes. |
| `projection/src/source.ts`, `accounts.ts`, `projection.ts` | Validates positive/nonnegative fixture price/sizes, captures decoded amount per trade, no cross-quote summing. Raw trade fact currently omits denomination; v1 Pump layout establishes native unit whereas arbitrary stored fixture trades do not. **Open** metadata propagation to trade fact and history. |
| `evidence/src/adapters/market-intel.ts` | Activity metrics adapter intentionally omits price/volume; forwards only trade counts/attribution and chronology. No addition/comparison of unlike quote amounts. Bundle and cluster adapters expose fixed-unit or bounded evidence; no inferred conversions. |
| `market/src/service.ts` `project` | Copies chart/history, not aggregation. **Patched** to retain existing candle quoteMint rather than erase it. Trade history still lacks quoteMint/decimals until projection provides them. `market/src/search.ts` ranks supplied USD trailing 24h volume, holder counts, progress or recency, not raw quote-size comparisons. |

## Partial implemented contract

`@bark/solana` exports `Denominated = { amount: bigint; mint: string;
decimals: number | null }`, `sameDenomination` and `denominationKey`.
Known asset identities compare by exact mint string and precision metadata,
not amount magnitude or ticker. An explicit canonical native SOL mint
establishes 9 decimals; no inference from an omitted mint. Null decimals
mean unavailable precision, not 0; two raw amounts of the same identified
mint with unresolved precision share a key. A resolved and unresolved
precision key are deliberately not merged; conflicting metadata cannot
produce a compatibility scalar. Unknown mint (including malformed
metadata) has no comparable key, even with another unknown mint.
No FX conversion or other price calculation is performed.

Read-side token metrics use the exact key for each usable trade:
`byQuote` is a stable sorted array of per-denomination volume and price
statistics; volume itself carries amount/mint/decimals. `volumeQuote`,
`price` and `quoteDenomination` are only compatibility fields for a
single established denomination. Multiple known groups set
`quoteUnavailable: "mixed-denomination"`; missing asset evidence reports
`"unknown-denomination"` (including when other known groups exist).
Unresolved rows count toward activity but not quote statistics.
A missing or negative amount makes that group's volume null (no
fabricated zero); valid explicit zero remains observed. No usable rows
reports `"no-trades"`. The metrics endpoint's existing bigint JSON
replacer encodes exact amounts as decimal strings; mint/decimals remain
alongside those strings. Malformed payloads are still counted separately.
This is a **partial** correction; it is not an end-to-end migration and
does not certify old unlabeled rows, PnL, alert, chart, or keeper reports.

Future migration needs an authorized read-only CLI split/adapter review,
explicit quote provenance from decoder or verified history, and tests
for unknown/mixed legacy rows across every consumer. Preserve original
history; do not retroactively relabel by inference. [F17 KEEP](handoff/wave2-14-integrate-wave1-and-audit.md)
is unchanged. Independent review remains required.

## Wave 3 prompt 47 follow-up

The inventory above records wave-2 call sites and protections. Prompt 40
split the legacy command file and narrowed protection to exact named
regions. Prompt 47 updates the permitted read-only paths; the protected
quote adapter and keeper remain unchanged.

- The fill reader retains supplied quote metadata (and counts malformed
  supplied metadata). The CLI fill import requires a known mint and
  compatible denomination across the single-unit input before calling the
  unchanged PnL/leaderboard routines. Known mint plus null precision may
  be reported as raw base units, not human-unit values. Heterogeneous or
  unlabelled inputs are rejected instead of collapsed into one total.
- The CLI candle/page summary requires one named compatible quote and
  discloses mint and precision. Chart/stream/market copies retain supplied
  precision; the historical all-absent series is not validated denomination.
- Alert rules with a minimum quote size require a matching known mint
  and precision on the rule and observation. Unavailable and incompatible
  denomination suppress evaluation without consuming first-touch or
  throttle state; existing comparison arithmetic is unchanged.
- Capture JSON discloses quote and token denomination evidence beside
  its exact decimal-string observations. No settlement figures were
  changed, and missing mint/precision is not invented.

Per-denomination wallet valuation, legacy observation provenance,
multi-quote chart selection and coverage, and protected quote reporting
remain F16. The wallet route has grouped realized PnL by quote asset since
28 Dec 2026 (see the wallet report row above). See
[prompt 47](handoff/wave3-47-remaining-lows.md) for local regression status
and remaining boundaries.
