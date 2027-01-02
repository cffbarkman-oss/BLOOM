/**
 * The types on which two packages have to agree, although neither imports the other.
 *
 * Some packages take a value from a package that they do not depend on. Each of them declares the fields that it reads,
 * and nothing in its own build compares that copy with the real type. `Seams` below does it for all of them.
 * So `tsc -b` fails on a row whose two sides have drifted apart. It names the field.
 *
 * To add a seam, write one row: first the type that the consumer declares, then the real type of the provider.
 *
 * Left out, because the frontier boundary gate lets no package here refer to a frontier package or an app:
 * - `MigrationEntrySource` in support, which reads the migration journal of frontier-migration.
 * - `WalletAttemptSource` in support, which reads the stage of the signing gate in frontier-wallet.
 * - `MarketplaceOrderPorts` in orderentry, where `confirm` answers like `confirmDevnetSend` of frontier-settlement.
 * - `web-live-devnet-workspace.tsx` in apps/web. It uses the reply shape of `DevnetTxSender` in frontier-localnet.
 */
import assert from "node:assert/strict";
import test from "node:test";
import { createProgramRegistry, fixtureTradeFromIndexer, FixtureReplaySource } from "@bark/projection";
import { encodeBase58 } from "@bark/solana";
import { createMarketplaceFillTape } from "@bark/stream";
import { PortfolioStore, walletMarketplaceFills, WalletTrackingStore } from "@bark/wallet-tracking";
import type * as alerts from "@bark/alerts";
import type * as api from "@bark/api";
import type * as apiClient from "@bark/api-client";
import type * as authenticity from "@bark/authenticity";
import type * as chart from "@bark/chart";
import type * as community from "@bark/community";
import type * as compliance from "@bark/compliance";
import type * as costs from "@bark/costs";
import type * as curve from "@bark/curve";
import type * as embed from "@bark/embed";
import type * as evidence from "@bark/evidence";
import type * as execution from "@bark/execution";
import type * as i18n from "@bark/i18n";
import type * as indexer from "@bark/indexer";
import type * as labels from "@bark/labels";
import type * as launch from "@bark/launch";
import type * as ledger from "@bark/ledger";
import type * as lifecycle from "@bark/lifecycle";
import type * as market from "@bark/market";
import type * as marketIntel from "@bark/market-intel";
import type * as messaging from "@bark/messaging";
import type * as notify from "@bark/notify";
import type * as orderentry from "@bark/orderentry";
import type * as paper from "@bark/paper";
import type * as pnl from "@bark/pnl";
import type * as project from "@bark/project";
import type * as projection from "@bark/projection";
import type * as pumpswap from "@bark/pumpswap";
import type * as quote from "@bark/quote";
import type * as rpc from "@bark/rpc";
import type * as search from "@bark/search";
import type * as server from "@bark/server";
import type * as simulate from "@bark/simulate";
import type * as solana from "@bark/solana";
import type * as stream from "@bark/stream";
import type * as support from "@bark/support";
import type * as venues from "@bark/venues";
import type * as walletTracking from "@bark/wallet-tracking";
// These modules are not part of their package's public entry yet.
import type { BridgeNoticeTimeline } from "../../alerts/src/bridge-recovery-notice.js";
import type { MarketplaceSellPreviewSource } from "../../api/src/wire-marketplace-sell.js";
import type { RecordedMarketplaceFills } from "../../chart/src/marketplace-fill-markers.js";
import type { SellPreviewSubject } from "../../curve/src/sell-progress-label.js";
import type { BridgeTransferNames, RecordedBridgeObservation } from "../../indexer/src/bridge-transfer-freshness.js";
import type { LaunchGraduationEvidence } from "../../launch/src/launch-migration-readiness.js";
import type { LaunchPhaseView } from "../../lifecycle/src/launch-phase-view.js";
import type { LiveTokenFacts } from "../../market/src/live-token-facts.js";
import type { EscrowRecoveryReading } from "../../messaging/src/escrow-recovery-notice.js";
import type { MarketBuyPreview, MarketBuyTicket } from "../../orderentry/src/market-buy-ticket.js";
import type { JupiterRouterBuild } from "../../pumpswap/src/jupiter-router-build.js";
import type { BridgeMayanQuote, BridgeMayanResult, BridgeQuoteRequest } from "../../quote/src/bridge-quote-select.js";
import type { DeBridgeDlnRequest, DeBridgeDlnResult } from "../../quote/src/debridge-dln-quote.js";
import type { DeBridgeDlnStatus } from "../../quote/src/debridge-dln-status.js";
import type { EscrowRecoveryRecord } from "../../search/src/escrow-recovery-search.js";
import type { MarketplaceSideTrade } from "../../series/src/marketplace-side-volume.js";
import type { LiveDiscoveryChainClock, LiveDiscoveryFeed } from "../../server/src/live-discovery-host.js";
import type { R1SupportBinding } from "../../server/src/routes/r1/peripheral.js";
import type { LiveWatchlistFacts } from "../../server/src/server-live-watchlist.js";
import type { HyperliquidLiquidationPrice, HyperliquidMarkReading } from "../../simulate/src/hyperliquid-liquidation-view.js";
import type { gapTimeSpans } from "../../stream/src/bar-coverage.js";
import type { JupiterPreviewStep } from "../../tokenpage/src/jupiter-zero-fee-preview.js";
import type { BridgeTrade } from "../../venues/src/bridge-trade.js";
import type { MayanSwiftResult } from "../../venues/src/mayan-swift-quote.js";

/** Every field that any member of a union can have. */
type Field<T> = T extends unknown ? keyof T : never;
/** The methods as plain functions. tsc lets a method take fewer kinds of arguments, but never a function. */
type Strict<T> = { readonly [K in keyof T]: T[K] extends (...asked: infer A) => infer R ? (...asked: A) => R : T[K] };
/** tsc accepts a provider that has lost an optional field. Here that is an error. Fields inside a field need their own row. */
type Stated<Needed, Given, Absent> = [Exclude<Field<Needed>, Field<Given> | Absent>] extends [never] ? unknown
  : { readonly "not stated by the provider": Exclude<Field<Needed>, Field<Given> | Absent> };
/** One seam. `Absent` names optional fields that this provider leaves out on purpose. */
type Fits<Needed, Given extends Needed & Strict<Needed> & Stated<Needed, Given, Absent>, Absent extends PropertyKey = never> =
  Given;

type ChartMessage<Status> = Extract<chart.LiveChartMessage, { status: Status }>;
type OrderCheck = orderentry.MarketplaceOrderPorts["check"];
type PerpTerms = Omit<i18n.PerpOrderTerms, "account" | "margin" | "marginMode" | "liquidationPrice">;

export type Seams = [
  // stream
  Fits<walletTracking.MarketplaceFillReader, stream.MarketplaceFillTape>,
  Fits<walletTracking.MarketplaceTapeGaps, stream.LiveTapeGaps>,
  Fits<chart.LiveChartTrade, stream.LiveTapeTradeRow>,
  Fits<ChartMessage<"snapshot" | "updates" | "idle" | "ended">, stream.LiveTapeRead>,
  Fits<ChartMessage<"snapshot">["snapshot"], stream.LiveTapeSnapshot>,
  Fits<ChartMessage<"updates">["updates"][number], stream.LiveTapeUpdate>,
  Fits<chart.LiveChartChange, stream.LiveTapeChange>,
  Fits<ChartMessage<"gap">, ReturnType<typeof gapTimeSpans>[number] & { status: "gap" }>,
  Fits<chart.TradeMarkerEvent, stream.LiveTapeRow & { type: "trade"; network: stream.LiveTapeNetwork }>,
  Fits<RecordedMarketplaceFills, stream.MarketplaceFills>,
  Fits<MarketplaceSideTrade, stream.MarketplaceFill>,
  Fits<pnl.TradeEventLike, stream.EventEnvelope>,
  Fits<alerts.LiveAlertEvent, stream.EventEnvelope>,
  Fits<alerts.PriceReadingPosition, stream.EventEnvelope>,
  Fits<alerts.LiveAlertInput, { network: string } & (stream.CommitmentNotice
    | stream.CommittedEvent & { kind: "event" } | stream.RollbackNotice & { kind: "rollback" })>,
  // rpc and solana
  Fits<indexer.LiveDevnetSignature, rpc.SignatureInfo>,
  Fits<indexer.RpcTransaction, rpc.RpcTransactionLike>,
  Fits<NonNullable<indexer.RpcTransaction["meta"]>, NonNullable<rpc.RpcTransactionLike["meta"]>>,
  Fits<costs.RpcGuardedRequest, Parameters<rpc.FetchLike>[1]>,
  Fits<indexer.LiveDevnetNotification, solana.LogsNotification>,
  Fits<curve.RoundingMode, solana.RoundingMode>,
  Fits<solana.RoundingMode, curve.RoundingMode>,
  // indexer
  Fits<projection.LiveMarketPart, indexer.MultiMarketPart>,
  Fits<projection.LiveMarketBatch, indexer.MultiMarketBatch>,
  Fits<projection.LiveGap, indexer.LiveDevnetGap>,
  Fits<projection.LiveTradeBatch, indexer.LiveDevnetBatch, "markets">,
  Fits<LiveDiscoveryFeed, indexer.MultiMarketFeed>,
  Fits<LiveDiscoveryChainClock, indexer.LiveClock>,
  // projection
  Fits<server.LiveWalletGap, projection.BalanceGap>,
  Fits<server.LiveWalletSnapshot, projection.LiveBalanceSnapshot>,
  Fits<server.LiveWalletView, projection.LiveBalanceView>,
  Fits<evidence.HistoryProjection, projection.Projection>,
  // market
  Fits<LiveWatchlistFacts, LiveTokenFacts>,
  Fits<chart.ObservedCandleLike, market.ObservedCandle>,
  Fits<walletTracking.PortfolioCandleSource, market.MarketService>,
  // lifecycle
  Fits<BridgeTransferNames, lifecycle.BridgeTransferIdentity>,
  Fits<RecordedBridgeObservation, lifecycle.BridgeObservations[lifecycle.BridgeStep]>,
  Fits<messaging.BridgeRecoveryTimeline, lifecycle.BridgeTimeline>,
  Fits<EscrowRecoveryReading["timeline"], lifecycle.BridgeTimeline>,
  Fits<BridgeNoticeTimeline, lifecycle.BridgeTimeline>,
  Fits<community.BridgeHelpTimeline, lifecycle.BridgeTimeline>,
  Fits<embed.BridgeStatusTimeline, lifecycle.BridgeTimeline>,
  Fits<search.OwnBridgeTimeline, lifecycle.BridgeTimeline>,
  Fits<EscrowRecoveryRecord["timeline"], lifecycle.BridgeTimeline>,
  Fits<apiClient.BridgeSessionTimeline, lifecycle.BridgeTimeline>,
  Fits<Pick<i18n.BridgeTransferTerms, "provider" | "sent" | "sender" | "recipient" | "deadline">, lifecycle.BridgeTransfer>,
  Fits<launch.ClaimLaunchPhase, LaunchPhaseView>,
  Fits<launch.ClaimLaunchStatus, lifecycle.LaunchTradingStatus>,
  Fits<support.ReconciliationRead, project.Evidence<lifecycle.ReconciliationRecord>>,
  Fits<support.ReconciliationRecordSource, lifecycle.ReconciliationRecord>,
  // api-client: the trades and transfers that a bridge session hands on, and the venue's marks and books
  Fits<BridgeTrade, apiClient.BridgeSessionMayanTrade>,
  Fits<DeBridgeDlnRequest, apiClient.BridgeSessionDlnRequest>,
  Fits<lifecycle.BridgeTransfer, apiClient.BridgeSessionTransfer>,
  Fits<BridgeQuoteRequest, apiClient.BridgeSessionRequest>,
  Fits<chart.PerpMarkInput, apiClient.HyperliquidLiveMark>,
  Fits<chart.PerpBookInput, apiClient.HyperliquidLiveBook>,
  Fits<pnl.HyperliquidPositionMark, apiClient.HyperliquidLiveMark>,
  Fits<orderentry.HyperliquidMarkQuote, apiClient.HyperliquidLiveMark>,
  Fits<HyperliquidMarkReading, apiClient.HyperliquidMark>,
  // venues and quote: what the bridge providers answer
  Fits<apiClient.BridgeSessionMayanAnswer, MayanSwiftResult>,
  Fits<embed.BridgeRouteMayanResult, MayanSwiftResult>,
  Fits<paper.PaperBridgeMayanResult, MayanSwiftResult>,
  Fits<BridgeMayanResult<BridgeMayanQuote>, MayanSwiftResult>,
  Fits<apiClient.BridgeSessionDlnAnswer, DeBridgeDlnResult>,
  Fits<embed.BridgeRouteDlnResult, DeBridgeDlnResult>,
  Fits<paper.PaperBridgeDlnResult, DeBridgeDlnResult>,
  Fits<embed.DlnRecoveryStatus, DeBridgeDlnStatus>,
  Fits<i18n.DisclosureAsset, quote.AssetIdentity, "name">,
  Fits<i18n.DisclosureAsset, Extract<project.AssetIdentity, { kind: "chainAsset" }>, "name">,
  Fits<curve.GraduationReading["status"], venues.CurveStatus>,
  Fits<LaunchGraduationEvidence["status"], venues.CurveStatus>,
  Fits<alerts.GraduationSignalLike, venues.GraduationSignal>,
  Fits<alerts.SpreadSignalLike, venues.SpreadAlert>,
  Fits<JupiterPreviewStep, venues.JupiterV2RouteStep, "venueFeeBps">,
  // pumpswap
  Fits<simulate.JupiterTradeBuild, JupiterRouterBuild>,
  Fits<chart.Marker, pumpswap.GraduationMarker & { kind: "graduation" }, "amount">,
  // authenticity and labels
  Fits<labels.CreatorNetwork, authenticity.ClaimNetwork>,
  Fits<labels.CreatorClaimFacts, authenticity.NetworkClaim>,
  Fits<labels.CreatorVerdict, ReturnType<typeof authenticity.gateSignedCreator>>,
  Fits<marketIntel.FunderLabel, labels.LabelRecord>,
  // market-intel and i18n
  Fits<alerts.SentimentSummaryLike, marketIntel.SentimentSummary>,
  Fits<Pick<Extract<search.LiveRiskObservation, { state: "observed" }>, "level" | "coverage">, marketIntel.RiskExplanation>,
  Fits<i18n.MessageParameters, marketIntel.RiskMessageParams>,
  // launch, orderentry and simulate
  Fits<orderentry.MarketplaceSellTicket, launch.MarketSellTicket>,
  Fits<SellPreviewSubject, launch.MarketSellPreview>,
  Fits<MarketplaceSellPreviewSource, launch.MarketSellPreview>,
  Fits<compliance.MarketplaceTrade, MarketBuyPreview>,
  Fits<simulate.ReviewedTrade, MarketBuyTicket>,
  Fits<simulate.ReviewedTrade, Parameters<OrderCheck>[0]["trade"]>,
  Fits<Awaited<ReturnType<OrderCheck>>, Awaited<ReturnType<typeof simulate.gateTradeSimulation>>>,
  Fits<PerpTerms, orderentry.HyperliquidOrderPreview & { kind: "perp-order" }>,
  Fits<Exclude<i18n.PerpOrderTerms["liquidationPrice"], string>, HyperliquidLiquidationPrice>,
  Fits<i18n.BridgeTransferTerms["control"], messaging.BridgeRecoveryControl>,
  // execution, ledger, paper and support
  Fits<notify.OrderAlertSource, execution.OrderRecord>,
  Fits<notify.OrderAlertSource["history"][number], execution.OrderRecord["history"][number]>,
  Fits<support.B2OrderSource, execution.OrderRecord>,
  Fits<support.B2OrderSource["history"][number], execution.OrderRecord["history"][number]>,
  Fits<support.SettlementSource, execution.SettlementReport>,
  Fits<support.ClaimRequestSource, ledger.ClaimRequest>,
  Fits<support.ClaimReceiptSource, ledger.ClaimReceipt>,
  Fits<api.PaperViewSnapshotSource, ReturnType<paper.PaperLedger["snapshot"]>>,
  Fits<R1SupportBinding["repository"], support.CaseRepository>,
  Fits<server.SupportService, support.SupportWorkspace>,
];

// Real provider types with one change each. They have names, because `@ts-expect-error` would hide a misspelled type too.
type AmountAsNumber = Omit<stream.LiveTapeTradeRow, "baseSize"> & { baseSize: number };
type NewTapeLabel = Omit<stream.LiveTapeFreshness, "label"> & { label: stream.LiveTapeLabel | "paused" };
type WithoutRollbackMark = Omit<stream.LiveTapeTradeRow, "abandoned">;
type KnownGapsOnly = { fills(maxAgeMs: number, gaps: Exclude<stream.LiveTapeGaps, "unknown">): stream.MarketplaceFills };

/** tsc has to refuse each of these rows. If it accepts one, the build fails on the unused `@ts-expect-error`. */
export type Drifted = [
  // @ts-expect-error A number loses units above 2^53.
  Fits<chart.LiveChartTrade, AmountAsNumber>,
  // @ts-expect-error The chart has no rule for this label.
  Fits<RecordedMarketplaceFills["freshness"], NewTapeLabel>,
  // @ts-expect-error The chart would count a trade that was rolled back.
  Fits<chart.LiveChartTrade, WithoutRollbackMark>,
  // @ts-expect-error The wallet view also passes on "unknown".
  Fits<walletTracking.MarketplaceFillReader, KnownGapsOnly>,
];

// At run time: the real tape in the real view. Made-up data only: no keys, no signing and no network.

const SECOND = 1_800_000_000;
const SLOT = 100;
/** Above 2^53. A detour through a number would lose the last unit. */
const UNITS = 9_007_199_254_740_993n;
const address = (byte: number) => encodeBase58(new Uint8Array(32).fill(byte));
const WALLET = address(7), MINT = address(20), QUOTE = address(22);
const PUMPFUN = [...createProgramRegistry().values()].find(({ venue }) => venue === "pumpfun")!.programId;

/** What the wallet view says about a tape with one confirmed buy of the wallet, or about an empty one. */
function walletReading(gaps: stream.LiveTapeGaps, traded = true): walletTracking.WalletMarketplaceFillPage {
  const buy: stream.EventEnvelope<stream.TradePayload> = {
    id: "tx:pumpfun:trade:0", signature: "tx", kind: "trade", source: "pumpfun", slot: SLOT, index: 0, blockTime: SECOND,
    mint: MINT,
    payload: {
      price: 2, baseSize: UNITS, quoteSize: 2n * UNITS, quoteMint: QUOTE, quoteDecimals: 9, side: "buy", trader: WALLET,
    },
  };
  const tape = createMarketplaceFillTape({
    network: "devnet", maxTrades: 10, maxUnfinalizedSlots: 150, maxSubscribers: 1, maxQueuedUpdates: 1,
    now: () => 0, wallNow: () => SECOND * 1_000,
  });
  tape.notice({ kind: "clock", observedSlot: SLOT });
  if (traded) assert.deepEqual(tape.observe({ event: buy, commitment: "confirmed" }), { status: "applied", revision: 1 });
  const source = new FixtureReplaySource(traded ? [fixtureTradeFromIndexer(buy, {
    synthetic: true, projectId: "project", chain: "solana-devnet", mint: MINT, programId: PUMPFUN, commitment: "confirmed",
    observedAt: new Date(SECOND * 1_000).toISOString(),
  })] : []);
  const tracking = new WalletTrackingStore({ enabled: true, chain: "solana-devnet" });
  tracking.add("user", { address: WALLET, label: "Own" }, SECOND, "own");
  const portfolio = new PortfolioStore({ tracking, quoteMint: QUOTE, quoteDecimals: 9, staleSeconds: 60 });
  const page = walletMarketplaceFills(portfolio, "user", source, tape, { asOf: SECOND, maxAgeSeconds: 60 }, gaps);
  assert.ok(page);
  return page;
}
/** The label of the tape, then the status, side and amounts of each fill. */
const shown = ({ tape, fills }: walletTracking.WalletMarketplaceFillPage) =>
  [tape.label, ...fills.map(({ status, side, baseUnits, quoteUnits }) => [status, side, baseUnits, quoteUnits])];

test("a real tape without a gap reaches the wallet view as live or empty", () => {
  assert.deepEqual(shown(walletReading([])), ["live", ["confirmed", "buy", UNITS, 2n * UNITS]]);
  assert.deepEqual(shown(walletReading([], false)), ["empty"]);
});

test("a real tape with a gap reaches the wallet view as a partial tape", () => {
  for (const gap of [{ from: SLOT, to: SLOT + 5 }, { from: null, to: SLOT }, { from: SLOT + 1, to: null }]) {
    // The trade keeps its amounts. But a rollback may have been missed.
    assert.deepEqual(shown(walletReading([gap])), ["partial", ["stale", "buy", UNITS, 2n * UNITS]], JSON.stringify(gap));
  }
});

test("a real tape with unknown coverage reaches the wallet view as an unknown tape", () => {
  assert.deepEqual(shown(walletReading("unknown", false)), ["unknown"]);
  // A trade that was seen stays on the list. So the tape is partial then and the trade is stale.
  assert.deepEqual(shown(walletReading("unknown")), ["partial", ["stale", "buy", UNITS, 2n * UNITS]]);
});
