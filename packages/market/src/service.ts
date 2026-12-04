import type { Evidence, Coverage, EvidenceState } from "@bark/evidence";
import type { Candle, Interval, Marker } from "@bark/chart";
import type { CanonicalTokenId, ProjectId, Timestamp } from "@bark/project";
import type { Commitment, discover, DiscoveryRow, LaunchStage, Projection, StreamCoverage, TradeFact } from "@bark/projection";
import type { TokenPage } from "@bark/tokenpage";
import type { MarketSnapshot } from "@bark/venues";
import type { AdmissionSubject } from "./admission.js";
import { discoveryRows } from "./discovery.js";
import { assertEvidence, marketCopy } from "./data.js";
import type { DelistReason, ListingHistory, ListingService, ListingStatus } from "./listing.js";
import { MarketSearchIndex, type MarketSort, type RankingInputs, type SearchDocument } from "./search.js";
import { evidenceView, fromProjection, holderView, type EvidenceTools } from "./views.js";
import { RouteQuoteService, type RouteQuoteRequest, type RouteQuotePreview } from "./routes.js";

export interface MarketChart {
  readonly interval: Interval;
  readonly candles: readonly Candle[];
  readonly markers: readonly Marker[];
}

/** Captured observations only. TODO(Q09): select identity, price, liquidity,
 * holders and other upstream providers; define source windows and freshness policy.
 */
export interface MarketProjectInputs {
  readonly origin?: AdmissionSubject["origin"];
  readonly identity?: Evidence<Pick<TokenPage["identity"], "name" | "symbol">>;
  readonly ranking?: Partial<Omit<RankingInputs, "recency">>;
  readonly priceUsd?: Evidence<NonNullable<MarketSnapshot["priceUsd"]>>;
  readonly liquidityUsd?: Evidence<NonNullable<MarketSnapshot["liquidityUsd"]>>;
  readonly chart?: Evidence<MarketChart>;
  readonly evidence?: readonly Evidence<unknown>[];
}

/** TODO(Q09): host provider selection and acquisition are undecided. A
 * provider may supply a captured snapshot to MarketOptions.inputs; the
 * marketplace never fetches prices, liquidity or owner data itself.
 */
export interface MarketDataProvider {
  snapshot(): ReadonlyMap<ProjectId, MarketProjectInputs>;
}

export interface MarketOptions {
  readonly projection: Projection;
  readonly discover: typeof discover;
  readonly commitment: Commitment;
  readonly tools: EvidenceTools;
  readonly listings: ListingService;
  readonly inputs?: ReadonlyMap<ProjectId, MarketProjectInputs>;
  readonly quotes?: RouteQuoteService;
}

export interface MarketTrade {
  readonly id: TradeFact["id"];
  readonly blockTime: TradeFact["blockTime"];
  readonly baseSize: TradeFact["baseSize"];
  readonly quoteSize: TradeFact["quoteSize"];
  readonly price: Evidence<number>;
  readonly side: Evidence<"buy" | "sell">;
  readonly pool: Evidence<string>;
}

type PublicListing = {
  readonly status: ListingStatus;
  readonly admission: ListingHistory["record"]["admission"];
  readonly originState: ListingHistory["record"]["originState"];
  readonly delistReason: DelistReason | null;
  readonly history: readonly Omit<ListingHistory["record"]["audit"], "actorId">[];
};

export interface MarketProjectPage extends SearchDocument {
  readonly listing: Evidence<PublicListing>;
  readonly commitment: Commitment;
  readonly stage: Evidence<LaunchStage>;
  readonly group: DiscoveryRow["interpretation"]["group"];
  readonly streamCoverage: Evidence<StreamCoverage>;
  readonly priceUsd: Evidence<number>;
  readonly liquidityUsd: Evidence<number>;
  readonly chart: Evidence<MarketChart>;
  readonly history: Evidence<readonly Evidence<MarketTrade>[]>;
}

export interface MarketQuoteView {
  readonly projectId: ProjectId;
  readonly listing: Evidence<PublicListing>;
  readonly state: EvidenceState;
  readonly coverage: Coverage;
  readonly preview: RouteQuotePreview | null;
}

export class MarketInputError extends Error {
  override readonly name = "MarketInputError";
}

const UNKNOWN_COVERAGE: Coverage = { examined: null, total: null };
const validNumber = (value: number): boolean => Number.isFinite(value) && value >= 0;

/** A read-only projection snapshot plus separate listing metadata. Refresh by
 * constructing a new instance with a new projection; keep the listing repository.
 * The service cannot mutate project/token history.
 */
export class MarketService {
  private readonly rows: ReadonlyMap<ProjectId, DiscoveryRow>;
  private readonly inputs: ReadonlyMap<ProjectId, MarketProjectInputs>;
  private readonly tools: EvidenceTools;
  private readonly quotes: RouteQuoteService;

  constructor(private readonly options: MarketOptions) {
    this.rows = new Map(discoveryRows(options.projection, options.discover, options.commitment).map(row => [row.id, row]));
    this.inputs = structuredClone(options.inputs ?? new Map());
    this.tools = options.tools;
    this.quotes = options.quotes ?? new RouteQuoteService(undefined, this.tools);
  }

  private missing<T>(method: string): Evidence<T> {
    return this.tools.evidence("fact", method, { state: "unknown" });
  }

  private identity<K extends "name" | "symbol">(input: MarketProjectInputs, key: K): Evidence<string> {
    const item = input.identity;
    if (!item) return this.missing("market.identity." + key);
    assertEvidence(item, value => typeof value?.name === "string" && typeof value?.symbol === "string");
    return this.tools.evidence("fact", item.method, item.state === "observed"
      ? { state: "observed", value: item.value[key] } : { state: item.state }, item);
  }

  private suppliedMetric(input: Evidence<number> | undefined, method: string, valid: (value: number) => boolean = validNumber): Evidence<number> {
    if (!input) return this.missing(method);
    assertEvidence(input, valid);
    return this.tools.evidence("fact", input.method, input.state === "observed"
      ? { state: "observed", value: input.value } : { state: input.state }, input);
  }

  private document(row: DiscoveryRow): SearchDocument {
    const inputs = this.inputs.get(row.id) ?? {};
    return {
      id: row.id,
      name: this.identity(inputs, "name"),
      symbol: this.identity(inputs, "symbol"),
      address: fromProjection(this.tools, "projection.token-id", row.facts.tokenId,
        token => ({ chain: token.chain, address: token.address })),
      rankingInputs: {
        recency: fromProjection(this.tools, "projection.last-activity", row.facts.lastObservedActivity,
          at => Date.parse(at) / 1000),
        volume: this.suppliedMetric(inputs.ranking?.volume, "market.volume-24h-usd"),
        holders: this.suppliedMetric(inputs.ranking?.holders, "market.holder-count", value => Number.isSafeInteger(value) && value >= 0),
        graduationProgress: this.suppliedMetric(inputs.ranking?.graduationProgress, "market.graduation-progress", value => Number.isSafeInteger(value) && value >= 0 && value <= 10_000),
      },
    };
  }

  private listing(projectId: ProjectId): Evidence<PublicListing> {
    const detail = this.options.listings.get(projectId);
    if (!detail) return this.missing("market.listing");
    const { record, history } = detail;
    const value: PublicListing = {
      status: record.status, admission: record.admission, originState: record.originState, delistReason: record.delistReason,
      history: history.map(({ audit }) => ({ action: audit.action, at: audit.at, reason: audit.reason, status: audit.status })),
    };
    // A listing record is an observed local decision, not an observation of token quality.
    return this.tools.evidence("fact", "market.listing", { state: "observed", value }, {
      source: "listing-repository", observedAt: Date.parse(record.audit.at) / 1000,
      coverage: { examined: history.length, total: null }, confidence: null,
    });
  }

  private stage(row: DiscoveryRow): Evidence<LaunchStage> {
    return fromProjection(this.tools, "projection.stage", row.facts.stage, stage => stage);
  }

  private stream(row: DiscoveryRow): Evidence<StreamCoverage> {
    return row.streamCoverage === null ? this.missing("projection.stream-coverage")
      : this.tools.evidence("fact", "projection.stream-coverage", { state: "observed", value: row.streamCoverage }, {
        source: "projection", observedAt: null, coverage: UNKNOWN_COVERAGE, confidence: null,
      });
  }

  search(query: string, sort?: MarketSort, limit?: number) {
    const documents = [...this.rows.values()].filter(row => this.options.listings.get(row.id)?.record.status === "listed")
      .map(row => this.document(row));
    const hits = new MarketSearchIndex(documents).search(query, sort, limit);
    return marketCopy({
      ...hits,
      state: this.rows.size ? "observed" as const : "unknown" as const,
      coverage: { examined: this.rows.size || null, total: null },
      results: hits.results.map(hit => {
        const row = this.rows.get(hit.id)!;
        return { ...hit, listing: this.listing(hit.id), commitment: row.commitment, stage: this.stage(row),
          group: row.interpretation.group, streamCoverage: this.stream(row) };
      }),
    });
  }

  discovery(sort?: MarketSort, limit?: number) { return this.search("", sort, limit); }

  project(projectId: ProjectId): MarketProjectPage | null {
    const row = this.rows.get(projectId);
    if (!row) return null;
    const input = this.inputs.get(projectId) ?? {};
    // The existing chart/tokenpage contracts are read as supplied observations.
    // No candles, progress or fee markers are synthesized from missing data.
    const chart = input.chart ?? this.missing<MarketChart>("market.chart");
    assertEvidence(chart, value => Array.isArray(value.candles) && Array.isArray(value.markers) &&
      ["1m", "5m", "15m", "1h", "4h", "1d"].includes(value.interval));
    const chartView = this.tools.evidence("fact", chart.method, chart.state === "observed"
      ? { state: "observed", value: {
        interval: chart.value.interval,
        candles: chart.value.candles.map(({ time, open, high, low, close, volumeBase, volumeQuote, trades, quoteMint }) =>
          ({ time, open, high, low, close, volumeBase, volumeQuote, trades,
            ...(quoteMint === undefined ? {} : { quoteMint }) })),
        markers: chart.value.markers.map(({ time, kind, label, amount }) => ({ time, kind, label, ...(amount === undefined ? {} : { amount }) })),
      } } : { state: chart.state }, chart);
    const priceUsd = this.suppliedMetric(input.priceUsd, "market.price-usd");
    const liquidityUsd = this.suppliedMetric(input.liquidityUsd, "market.liquidity-usd");
    const history = fromProjection(this.tools, "projection.trade-history", row.facts.tradeHistory,
      trades => trades.map(trade => fromProjection<TradeFact, MarketTrade>(this.tools, "projection.trade", trade, fact => ({
        id: fact.id, blockTime: fact.blockTime, baseSize: fact.baseSize, quoteSize: fact.quoteSize,
        price: fromProjection(this.tools, "projection.trade.price", fact.price, value => value),
        side: fromProjection(this.tools, "projection.trade.side", fact.side, value => value),
        pool: fromProjection(this.tools, "projection.trade.pool", fact.pool, value => value),
      }))), { examined: row.facts.tradeHistory.status === "observed" ? row.facts.tradeHistory.value.length : null, total: null });
    return marketCopy({ ...this.document(row), listing: this.listing(projectId), commitment: row.commitment,
      stage: this.stage(row), group: row.interpretation.group, streamCoverage: this.stream(row),
      priceUsd, liquidityUsd, chart: chartView, history });
  }

  holders(projectId: ProjectId) {
    const row = this.rows.get(projectId);
    if (!row) return null;
    return marketCopy({ ...holderView(this.tools, projectId, row.facts.holderSnapshot,
      this.document(row).rankingInputs.holders), listing: this.listing(projectId) });
  }

  evidence(projectId: ProjectId, asOf: number) {
    const row = this.rows.get(projectId);
    if (!row) return null;
    return marketCopy({ ...evidenceView(this.tools, projectId, this.document(row).address,
      this.inputs.get(projectId)?.evidence, asOf), listing: this.listing(projectId) });
  }

  async quote(projectId: ProjectId, request: RouteQuoteRequest): Promise<MarketQuoteView | null> {
    const row = this.rows.get(projectId);
    if (!row) return null;
    const address = this.document(row).address;
    const listing = this.listing(projectId);
    if (address.state !== "observed")
      return marketCopy({ projectId, listing, state: address.state, coverage: UNKNOWN_COVERAGE, preview: null });
    if (request.inputMint !== address.value.address && request.outputMint !== address.value.address)
      throw new MarketInputError("Quote must reference project token");
    // Simulation can use inert addresses; a devnet/localnet quote must match
    // the explicitly observed network in the projection identity.
    if (request.network !== "simulation" && address.value.chain !== "solana-" + request.network)
      throw new MarketInputError("Quote network must match project token chain");
    const preview = await this.quotes.preview(request);
    return marketCopy({ projectId, listing, state: preview.state, coverage: UNKNOWN_COVERAGE, preview });
  }

  review(projectId: ProjectId, actorId: string, at: Timestamp) {
    if (!this.rows.has(projectId)) return null;
    const detail = this.options.listings.review({ projectId, origin: this.inputs.get(projectId)?.origin ?? { status: "unknown" } }, actorId, at);
    return marketCopy({ ...detail, state: "observed" as const, coverage: { examined: detail.history.length, total: null } });
  }

  delist(projectId: ProjectId, reason: DelistReason, actorId: string, at: Timestamp) {
    if (!this.rows.has(projectId)) return null;
    const detail = this.options.listings.delist(projectId, reason, actorId, at);
    return detail === null ? null : marketCopy({ ...detail, state: "observed" as const, coverage: { examined: detail.history.length, total: null } });
  }
}
