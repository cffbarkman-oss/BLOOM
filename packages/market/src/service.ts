import type { MarketAlertObservation } from "@bark/alerts";
import { capturedAlertSourceId, capturedAlertValue, candleAlertValue, validateAlertRead, type MarketAlertRead } from "./alert-observations.js";
import { reconCompliance, requireReconCompliance } from "@bark/compliance";
import type { Evidence, Coverage, EvidenceState } from "@bark/evidence";
import type { Candle, Interval, Marker } from "@bark/chart";
import type { CanonicalTokenId, ProjectId, Timestamp } from "@bark/project";
import type { Commitment, discover, DiscoveryRow, LaunchStage, LiveNetwork, LiveReadModel, Projection, ProjectionPipelineFeed, StreamCoverage, TradeFact } from "@bark/projection";
import type { TokenPage } from "@bark/tokenpage";
import type { MarketSnapshot } from "@bark/venues";
import type { AdmissionSubject } from "./admission.js";
import { discoveryRows, evidenceAge, marketAge, pipelineRows, projectionAge, type MarketAge, type MarketRow } from "./discovery.js";
import { assertEvidence, marketCopy } from "./data.js";
import { ListingConflictError, type DelistReason, type ListingHistory, type ListingService, type ListingStatus } from "./listing.js";
import type { ListingWorkflow } from "./listing-workflow.js";
import { liveRows, liveSource, projectsToRead, type HeldLiveRow, type HeldLiveRows, type LiveCoverage, type LiveMarketplace } from "./live-marketplace.js";
import { liveListings, type HeldListingEvents, type LiveListings } from "./market-live-listing-fills.js";
import type { SellListingNetwork } from "./market-sell-listings.js";
import { MarketSearchIndex, type MarketSearchStore, type MarketSort, type RankingInputs, type SearchDocument } from "./search.js";
import { evidenceView, fromProjection, holderView, type EvidenceTools } from "./views.js";
import { RouteQuoteService, type RouteQuoteRequest, type RouteQuotePreview } from "./routes.js";
import { candleAssetKey, candleRows, projectionSeries } from "./candle-projection.js";
import { DISPLAY_ONLY, type MarketDataSeries, type MarketInterval, type MarketStats, type ObservedCandle } from "./candles.js";

export interface MarketChart {
  readonly interval: Interval;
  readonly candles: readonly Candle[];
  readonly markers: readonly Marker[];
}

export interface MarketCandleQuery {
  readonly interval: MarketInterval;
  readonly commitment: Commitment;
  readonly from: number;
  readonly to: number;
}

export interface MarketCandleResult {
  readonly synthetic: true;
  readonly disclosure: typeof DISPLAY_ONLY;
  readonly candles: readonly ObservedCandle[];
  readonly stats: MarketStats;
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

interface MarketCommonOptions {
  readonly commitment: Commitment;
  readonly tools: EvidenceTools;
  readonly listings: ListingService;
  /** Trusted host workflow authority, shared with discovery and cross-entity
   * search. Managed assets never fall back to older listing decisions. */
  readonly workflow?: Pick<ListingWorkflow, "lookup">;
  readonly inputs?: ReadonlyMap<ProjectId, MarketProjectInputs>;
  readonly quotes?: RouteQuoteService;
  /** Local derived snapshot store. Inject a distinct store per market/commitment. */
  readonly searchStore?: MarketSearchStore;
  /** Explicit host Unix-seconds clock. An absent clock or limit leaves freshness unknown (Q09). */
  readonly clock?: () => number;
  readonly freshnessLimitSeconds?: number;
}

export type MarketOptions = MarketCommonOptions & (
  | { readonly projection: Projection; readonly discover: typeof discover; readonly pipeline?: never; readonly live?: never }
  | { readonly pipeline: Pick<ProjectionPipelineFeed, "subscribe">; readonly projection?: never; readonly discover?: never; readonly live?: never }
  /** Live tokens get no stored index: it could outlive the facts in it, or be shared with a synthetic marketplace. */
  | { readonly live: LiveMarketplace; readonly projection?: never; readonly discover?: never; readonly pipeline?: never; readonly searchStore?: never }
);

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
  readonly projectionAge: MarketAge;
  readonly fieldAges: SearchFieldAges & {
    readonly priceUsd: MarketAge;
    readonly liquidityUsd: MarketAge;
    readonly chart: MarketAge;
    readonly history: MarketAge;
  };
}

export interface SearchFieldAges {
  readonly name: MarketAge;
  readonly symbol: MarketAge;
  readonly address: MarketAge;
  readonly stage: MarketAge;
  readonly rankingInputs: { readonly [K in keyof RankingInputs]: MarketAge };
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

/** Read-only projection observations plus separate listing metadata. A host
 * may supply a static snapshot, subscribe to the durable local pipeline, or
 * subscribe to live devnet or localnet tokens (live-marketplace.ts).
 * Refresh replaces the projection and its derived index; admission remains
 * an explicit policy review and cannot be inferred from projected identity.
 */
export class MarketService {
  private rows: ReadonlyMap<ProjectId, MarketRow> = new Map();
  private readonly inputs: ReadonlyMap<ProjectId, MarketProjectInputs>;
  /** Set exactly when the rows are live. */
  private readonly live: LiveMarketplace | undefined;
  /** The rows of the newest live model that could be read, each with the project it was made of. A later model with
   * the same project object gets the same row object. Search documents and times that were made of it can thus be reused. */
  private heldLiveRows: HeldLiveRows = { confirmed: new Map(), finalized: new Map() };
  /** The stream coverage of `rows` when they are live. A live row does not state it. Set together with `rows`. */
  private liveCoverage: LiveCoverage | undefined;
  private readonly tools: EvidenceTools;
  private readonly quotes: RouteQuoteService;
  private readonly freshnessLimit: number | null;
  private index: MarketSearchIndex | undefined;
  private indexedIds: ReadonlySet<ProjectId> = new Set();
  private indexUnavailable = false;
  /** Search index of exactly these row objects. Rows are private copies that are
   * replaced, never changed. Listing state is not kept: every search asks for it.
   * With a live source it outlasts a new model. The next search replaces it. */
  private view: { readonly listed: readonly MarketRow[]; readonly index: MarketSearchIndex } | undefined;
  /** Latest observation time (one number) of a row object that was a search hit. */
  private readonly latest = new WeakMap<MarketRow, number | null>();
  /** The newest data of the source is not in the rows, because it could not be read. */
  private candleSnapshotUnavailable = true;
  private candleTracks: Record<Commitment, ReadonlyMap<string, DiscoveryRow>> = { confirmed: new Map(), finalized: new Map() };
  private candleSeries = new Map<DiscoveryRow, MarketDataSeries>();
  private readonly unsubscribe: (() => void) | undefined;
  /** Confirmed sell-listing events until the host's snapshot includes them. Bounded, in process memory only. */
  private readonly listingEvents: Readonly<Record<SellListingNetwork, HeldListingEvents>> = {
    devnet: { events: new Map(), size: 0, floor: -1, coverage: null },
    localnet: { events: new Map(), size: 0, floor: -1, coverage: null },
  };

  constructor(private readonly options: MarketOptions) {
    if (options.commitment !== "confirmed" && options.commitment !== "finalized") throw new TypeError("Explicit commitment required");
    this.inputs = structuredClone(options.inputs ?? new Map());
    this.tools = options.tools;
    this.quotes = options.quotes ?? new RouteQuoteService(undefined, this.tools);
    this.freshnessLimit = options.freshnessLimitSeconds ?? null;
    marketAge(null, null, this.freshnessLimit);
    if (options.live !== undefined) {
      if ((options.projection ?? options.discover ?? options.pipeline ?? options.searchStore) !== undefined)
        throw new TypeError("A live marketplace takes no other discovery source and no stored search index");
      const live = this.live = liveSource(options.live);
      this.unsubscribe = live.feed.subscribe(model => this.readLive(live, model));
    } else if (options.pipeline !== undefined) {
      if (options.projection !== undefined || options.discover !== undefined) throw new TypeError("Choose one discovery source");
      this.unsubscribe = options.pipeline.subscribe(result => {
        this.candleSnapshotUnavailable = true;
        this.replaceRows(pipelineRows(result, "confirmed"), pipelineRows(result, "finalized"));
      });
    } else {
      if (options.projection.synthetic !== true) throw new TypeError("Only synthetic market projection snapshots");
      this.replaceRows(discoveryRows(options.projection, options.discover, "confirmed"),
        discoveryRows(options.projection, options.discover, "finalized"));
    }
  }

  /** Stop receiving replacements; the last acknowledged rows remain readable. */
  close(): void { this.unsubscribe?.(); }

  /** The test network of the live source. Null for a synthetic marketplace, so a host never serves one as live. */
  get liveNetwork(): LiveNetwork | null { return this.live?.network ?? null; }

  /** The feed only counts an error of its listener. So the flag goes up first, and an error leaves the reads closed. */
  private readLive(live: LiveMarketplace, model: LiveReadModel): void {
    this.candleSnapshotUnavailable = true;
    const held = this.heldLiveRows;
    const next = { confirmed: new Map<ProjectId, HeldLiveRow>(), finalized: new Map<ProjectId, HeldLiveRow>() };
    const { confirmed, finalized, coverage } = liveRows(live, model, new Map(projectsToRead(model, held)), held, next);
    this.replaceRows(confirmed, finalized, coverage);
    this.heldLiveRows = next;
  }

  /** Host composition can verify that read paths share the mutation authority. */
  get listingWorkflow(): Pick<ListingWorkflow, "lookup"> | undefined { return this.options.workflow; }

  private asOf(): number | null {
    const value = this.options.clock ? this.options.clock() : null;
    marketAge(null, value, this.freshnessLimit);
    return value;
  }

  private observedAsset(row: MarketRow): CanonicalTokenId | undefined {
    const token = row.facts.tokenId;
    return token.status === "observed" && token.commitment === row.commitment ? token.value : undefined;
  }

  private workflowLookup(row: MarketRow) {
    return this.options.workflow?.lookup(row.id, this.observedAsset(row));
  }

  private listingHistory(row: MarketRow): ListingHistory | null {
    const workflow = this.workflowLookup(row);
    return workflow?.managed ? workflow.listing : this.options.listings.get(row.id);
  }

  private confirmedListing(row: MarketRow): { readonly detail: ListingHistory | null; readonly visible: boolean } {
    const workflow = this.workflowLookup(row);
    if (workflow && this.observedAsset(row) === undefined) return { detail: null, visible: false };
    if (workflow?.managed) {
      return { detail: workflow.listing, visible: workflow.visible === true && workflow.listing?.record.status === "listed" };
    }
    const detail = this.options.listings.get(row.id);
    return { detail, visible: detail?.record.status === "listed" };
  }

  /** `quick` may skip checks an unchanged listing already passed. Its answer has to
   * be confirmed by a full read before a project is shown. */
  private isListed(row: MarketRow, quick = false): boolean {
    const workflow = this.workflowLookup(row);
    // A known canonical identity is necessary to rule out a removed asset
    // appearing under a second project. Missing identity is not a grant.
    if (workflow && this.observedAsset(row) === undefined) return false;
    if (workflow?.managed) return workflow.visible === true && workflow.listing?.record.status === "listed";
    return (quick ? this.options.listings.status(row.id) : this.options.listings.get(row.id)?.record.status) === "listed";
  }

  private listed(rows: ReadonlyMap<ProjectId, MarketRow>, quick = false): MarketRow[] {
    // A listed discovery result is a publication, not an independent raw
    // research observation. No listing record or cached copy establishes Q05.
    if (reconCompliance("promotion").state !== "allow") return [];
    return [...rows.values()].filter(row => this.isListed(row, quick));
  }

  private assertLegacyMutationAllowed(row: MarketRow): void {
    if (!this.options.workflow) return;
    if (this.observedAsset(row) === undefined || this.workflowLookup(row)?.managed)
      throw new ListingConflictError("Use listing workflow for managed assets; canonical identity is required");
  }

  /** `quick` is for a listing write: only listings with a new stored revision are read
   * in full. Search still confirms each project it shows with a full read. */
  private updateIndex(rows: ReadonlyMap<ProjectId, MarketRow>, quick = false): void {
    if (!this.options.searchStore) return;
    if (reconCompliance("promotion").state !== "allow") {
      // No publication or persistence in non-test profiles. Discard derived
      // in-memory authority; a retained checkpoint is not a visibility grant.
      this.index = undefined;
      this.indexedIds = new Set();
      return;
    }
    this.indexUnavailable = true;
    const listed = this.listed(rows, quick);
    // Do not publish an in-memory index before its local snapshot is acknowledged.
    this.index = this.options.searchStore.rebuild(listed.map(row => this.document(row)));
    this.indexedIds = new Set(listed.map(row => row.id));
    this.indexUnavailable = false;
  }

  private replaceRows(confirmed: readonly MarketRow[], finalized: readonly MarketRow[], liveCoverage?: LiveCoverage): void {
    this.candleSnapshotUnavailable = true;
    const rows = this.options.commitment === "confirmed" ? confirmed : finalized;
    const next = new Map(rows.map(row => [row.id, row]));
    // Candles and alert observations say `synthetic: true` by their contract. So live rows get no track, and both have no answer.
    const track = (all: readonly MarketRow[], commitment: Commitment) =>
      candleRows(this.live === undefined ? all as readonly DiscoveryRow[] : [], commitment);
    const nextCandleTracks = { confirmed: track(confirmed, "confirmed"), finalized: track(finalized, "finalized") };
    this.updateIndex(next);
    this.rows = next;
    this.liveCoverage = liveCoverage;
    // Synthetic rows are all new, so nothing of their view could be used again. Most live rows are the same objects.
    if (this.live === undefined) this.view = undefined;
    this.candleTracks = nextCandleTracks;
    this.candleSeries = new Map();
    this.candleSnapshotUnavailable = false;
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

  private document(row: MarketRow): SearchDocument {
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
    const row = this.rows.get(projectId);
    return this.listingEvidence(row ? this.listingHistory(row) : null);
  }

  private listingEvidence(detail: ListingHistory | null): Evidence<PublicListing> {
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

  private stage(row: MarketRow): Evidence<LaunchStage> {
    return fromProjection(this.tools, "projection.stage", row.facts.stage, stage => stage);
  }

  /** `live` is the `liveCoverage` that came with the row. */
  private stream(row: MarketRow, live: LiveCoverage | undefined): Evidence<StreamCoverage> {
    const value = live === undefined ? row.streamCoverage : live[row.commitment];
    return value === null ? this.missing("projection.stream-coverage")
      : this.tools.evidence("fact", "projection.stream-coverage", { state: "observed", value }, {
        source: "projection", observedAt: null, coverage: UNKNOWN_COVERAGE, confidence: null,
      });
  }

  /** `listed` is what the repository says is listed right now. Documents are reused
   * only for the very row objects they were built from. */
  private currentIndex(rowsSnapshot: ReadonlyMap<ProjectId, MarketRow>, listed: readonly MarketRow[]): MarketSearchIndex {
    const view = this.view;
    if (view && view.listed.length === listed.length && listed.every((row, i) => row === view.listed[i])) return view.index;
    const held = new Set(view?.listed);
    const index = (view?.index ?? new MarketSearchIndex([])).revise(
      new Set(listed.filter(row => held.has(row)).map(row => row.id)),
      listed.filter(row => !held.has(row)).map(row => this.document(row)));
    if (this.rows === rowsSnapshot) this.view = { listed, index };
    return index;
  }

  private fieldAges(document: SearchDocument, stage: Evidence<LaunchStage>, asOf: number | null): SearchFieldAges {
    const age = (entry: Evidence<unknown>) => evidenceAge(entry, asOf, this.freshnessLimit);
    const { recency, volume, holders, graduationProgress } = document.rankingInputs;
    return { name: age(document.name), symbol: age(document.symbol), address: age(document.address), stage: age(stage),
      rankingInputs: { recency: age(recency), volume: age(volume), holders: age(holders), graduationProgress: age(graduationProgress) } };
  }

  private ensureSearchAvailable(): void {
    requireReconCompliance("promotion");
    if (this.indexUnavailable || (this.live !== undefined && this.candleSnapshotUnavailable))
      throw new Error("Market search snapshot unavailable; rebuild required");
  }

  /** The row for a read by id. Synthetic history can be read without a listing. A live token is public
   * only while it is listed, publication is open and the newest model could be read. */
  private published(row: MarketRow | undefined): MarketRow | undefined {
    if (this.live === undefined) return row;
    this.ensureSearchAvailable();
    return row !== undefined && this.isListed(row) ? row : undefined;
  }

  search(query: string, sort?: MarketSort, limit?: number) {
    this.ensureSearchAvailable();
    const firstRows = this.rows;
    const quick = this.answer(firstRows, this.listed(firstRows, true), query, sort, limit);
    this.ensureSearchAvailable();
    if (quick.confirmed) return quick.result;
    // The quick listing check disagreed with a full read. Start again without it.
    this.view = undefined;
    const retryRows = this.rows;
    const retry = this.answer(retryRows, this.listed(retryRows), query, sort, limit);
    this.ensureSearchAvailable();
    if (!retry.confirmed) throw new Error("Market listing state changed during search");
    return retry.result;
  }

  private answer(rowsSnapshot: ReadonlyMap<ProjectId, MarketRow>, listed: readonly MarketRow[], query: string, sort?: MarketSort, limit?: number) {
    // Keep listing state authoritative even if the host updates the injected
    // listing repository directly. A GET is read-only; a mismatched derived
    // snapshot is ignored in favor of a transient current view, not persisted.
    const matches = this.index !== undefined && this.indexedIds.size === listed.length &&
      listed.every(row => this.indexedIds.has(row.id));
    const index = matches ? this.index! : this.currentIndex(rowsSnapshot, listed);
    // Not a copy: the whole answer is copied once, below.
    const hits = index.rank(query, sort, limit);
    const asOf = this.asOf();
    const { liveCoverage } = this;
    if (this.rows !== rowsSnapshot) return { result: undefined as never, confirmed: false };
    let confirmed = true;
    const result = marketCopy({
      ...hits,
      state: rowsSnapshot.size ? "observed" as const : "unknown" as const,
      coverage: { examined: rowsSnapshot.size || null, total: null },
      results: hits.results.map(hit => {
        const row = rowsSnapshot.get(hit.id)!;
        const stage = this.stage(row);
        let latest = this.latest.get(row);
        if (latest === undefined) this.latest.set(row, latest = projectionAge(row, null, null).observedAt);
        const { detail, visible } = this.confirmedListing(row);
        if (!visible) confirmed = false;
        return { ...hit, listing: this.listingEvidence(detail), commitment: row.commitment, stage,
          group: row.interpretation.group, streamCoverage: this.stream(row, liveCoverage),
          projectionAge: marketAge(latest, asOf, this.freshnessLimit), fieldAges: this.fieldAges(hit, stage, asOf) };
      }),
    });
    if (this.rows !== rowsSnapshot) confirmed = false;
    return { result, confirmed };
  }

  discovery(sort?: MarketSort, limit?: number) { return this.search("", sort, limit); }

  /** The live side of the sell listings on one test network. The events are held here. So all sell listing
   * services over this marketplace agree on what is left. Hosts use `SellListingService.observe`. */
  liveListings(network: SellListingNetwork): LiveListings {
    if (network !== "devnet" && network !== "localnet") throw new TypeError("Only a test network has live listings");
    return liveListings(network, this.listingEvents[network]);
  }

  /** Read only the explicitly selected projection track; absent identity is
   * not a grant to substitute another commitment or chain. This new display
   * surface follows current listing visibility; old project history remains
   * available by project id under the legacy contract. */
  candles(asset: CanonicalTokenId, request: MarketCandleQuery): MarketCandleResult | null {
    if (request.commitment !== "confirmed" && request.commitment !== "finalized")
      throw new MarketInputError("Explicit candle commitment required");
    if (this.candleSnapshotUnavailable) throw new Error("Market candle snapshot unavailable; rebuild required");
    const row = this.candleTracks[request.commitment].get(candleAssetKey(asset));
    if (!row || !this.isListed(row)) return null;
    let series = this.candleSeries.get(row);
    if (!series) {
      series = projectionSeries(asset, row);
      this.candleSeries.set(row, series);
    }
    return marketCopy({ synthetic: true, disclosure: DISPLAY_ONLY,
      candles: series.candles(request.interval, request.from, request.to), stats: series.stats24h(request.to) });
  }

  /** Host-only adapter. Read one already closed bucket from the chosen
   * synthetic source track. The host supplies its accepted close watermark;
   * neither wall-clock arrival nor a late candle update grants a second fire.
   * Missing listings, ambiguous provenance and absent sources do not become
   * zero readings or cross-track substitutions. No acquisition is performed.
   * TODO(Q09): source identity, coverage and watermark qualification. */
  alertObservation(request: MarketAlertRead, now: number): MarketAlertObservation | null {
    requireReconCompliance("publication");
    const interval = validateAlertRead(request, now);
    const { asset, closedAt, intervalSeconds, metric, sourceId, unit } = request;
    const from = closedAt - intervalSeconds;
    const base = { synthetic: true as const, asset: { chain: asset.chain, address: asset.address },
      closedAt, intervalSeconds, metric, sourceId, unit };
    if (metric === "price" || metric === "volume") {
      const commitment = sourceId === "market-candles-finalized" ? "finalized" :
        sourceId === "market-candles-confirmed" ? "confirmed" : null;
      if (commitment === null) return null;
      const result = this.candles(asset, { interval, commitment, from, to: closedAt });
      if (result?.synthetic !== true || result.candles.length !== 1) return null;
      const candle = result.candles[0]!;
      return { ...base, value: candleAlertValue(request, candle),
        sourceHref: `/v1/market/${encodeURIComponent(asset.address)}/candles?chain=${encodeURIComponent(asset.chain)}&interval=${interval}&commitment=${commitment}&from=${from}&to=${closedAt}` };
    }
    if (metric !== "holders" && metric !== "liquidity") return null;
    // Metric inputs are captured in the host's explicitly selected view
    // track, not inferred from a partial holder-account scan or pool balance.
    const row = this.candleTracks[this.options.commitment].get(candleAssetKey(asset));
    if (this.candleSnapshotUnavailable || !row || !this.isListed(row) ||
        !/^[A-Za-z0-9][A-Za-z0-9:._-]{0,127}$(?![\s\S])/.test(row.id)) return null;
    const input = this.inputs.get(row.id);
    const entry = metric === "holders" ? input?.ranking?.holders : input?.liquidityUsd;
    if (!entry || capturedAlertSourceId(metric, entry) !== sourceId) return null;
    assertEvidence(entry, value => Number.isFinite(value) && value >= 0);
    return { ...base, value: capturedAlertValue(request, entry),
      sourceHref: `/market/projects/${encodeURIComponent(row.id)}${metric === "holders" ? "/holders" : ""}` };
  }

  project(projectId: ProjectId): MarketProjectPage | null {
    const { liveCoverage } = this;
    const row = this.published(this.rows.get(projectId));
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
        candles: chart.value.candles.map(({ time, open, high, low, close, volumeBase, volumeQuote, trades, quoteMint, quoteDecimals }) =>
          ({ time, open, high, low, close, volumeBase, volumeQuote, trades,
            ...(quoteMint === undefined ? {} : { quoteMint }),
            ...(quoteDecimals === undefined ? {} : { quoteDecimals }) })),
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
    const document = this.document(row);
    const stage = this.stage(row);
    const asOf = this.asOf();
    const age = (entry: Evidence<unknown>) => evidenceAge(entry, asOf, this.freshnessLimit);
    return marketCopy({ ...document, listing: this.listing(projectId), commitment: row.commitment,
      stage, group: row.interpretation.group, streamCoverage: this.stream(row, liveCoverage),
      priceUsd, liquidityUsd, chart: chartView, history,
      projectionAge: projectionAge(row, asOf, this.freshnessLimit),
      fieldAges: { ...this.fieldAges(document, stage, asOf), priceUsd: age(priceUsd), liquidityUsd: age(liquidityUsd),
        chart: age(chartView), history: age(history) } });
  }

  holders(projectId: ProjectId) {
    const row = this.published(this.rows.get(projectId));
    if (!row) return null;
    const holders = holderView(this.tools, projectId, row.facts.holderSnapshot, this.document(row).rankingInputs.holders);
    const asOf = this.asOf();
    const age = (entry: Evidence<unknown>) => evidenceAge(entry, asOf, this.freshnessLimit);
    return marketCopy({ ...holders, listing: this.listing(projectId),
      projectionAge: projectionAge(row, asOf, this.freshnessLimit),
      fieldAges: { snapshot: age(holders.snapshot), totalSupply: age(holders.totalSupply),
        supplyCoverage: age(holders.supplyCoverage), holderCount: age(holders.holderCount) } });
  }

  evidence(projectId: ProjectId, asOf: number) {
    const row = this.published(this.rows.get(projectId));
    if (!row) return null;
    return marketCopy({ ...evidenceView(this.tools, projectId, this.document(row).address,
      this.inputs.get(projectId)?.evidence, asOf), listing: this.listing(projectId),
      projectionAge: projectionAge(row, asOf, this.freshnessLimit) });
  }

  async quote(projectId: ProjectId, request: RouteQuoteRequest): Promise<MarketQuoteView | null> {
    const row = this.published(this.rows.get(projectId));
    if (!row) return null;
    const address = this.document(row).address;
    const listing = this.listing(projectId);
    if (address.state !== "observed")
      return marketCopy({ projectId, listing, state: address.state, coverage: UNKNOWN_COVERAGE, preview: null });
    if (request.inputMint !== address.value.address && request.outputMint !== address.value.address)
      throw new MarketInputError("Quote must reference project token");
    // Simulation can use inert addresses; a devnet/localnet quote must match
    // the explicitly observed network in the projection identity. A live token
    // gets no simulated quote.
    if ((this.live !== undefined || request.network !== "simulation") && address.value.chain !== "solana-" + request.network)
      throw new MarketInputError("Quote network must match project token chain");
    const preview = await this.quotes.preview(request);
    // While the venue answered, a live token may have been delisted or rolled back.
    if (this.live !== undefined && this.published(this.rows.get(projectId)) === undefined) return null;
    return marketCopy({ projectId, listing, state: preview.state, coverage: UNKNOWN_COVERAGE, preview });
  }

  review(projectId: ProjectId, actorId: string, at: Timestamp) {
    requireReconCompliance("listing");
    if (this.indexUnavailable) throw new Error("Market search snapshot unavailable; rebuild required");
    const row = this.rows.get(projectId);
    if (!row) return null;
    this.assertLegacyMutationAllowed(row);
    const detail = this.options.listings.review({ projectId, origin: this.inputs.get(projectId)?.origin ?? { status: "unknown" } }, actorId, at);
    this.updateIndex(this.rows, true);
    return marketCopy({ ...detail, state: "observed" as const, coverage: { examined: detail.history.length, total: null } });
  }

  delist(projectId: ProjectId, reason: DelistReason, actorId: string, at: Timestamp) {
    requireReconCompliance("listing");
    if (this.indexUnavailable) throw new Error("Market search snapshot unavailable; rebuild required");
    const row = this.rows.get(projectId);
    // A live token can leave the model and come back with its next trade. Its listing remains, so it can be delisted in between.
    if (!row && (this.live === undefined || this.options.workflow !== undefined)) return null;
    if (row) this.assertLegacyMutationAllowed(row);
    const detail = this.options.listings.delist(projectId, reason, actorId, at);
    if (detail !== null) this.updateIndex(this.rows, true);
    return detail === null ? null : marketCopy({ ...detail, state: "observed" as const, coverage: { examined: detail.history.length, total: null } });
  }
}
