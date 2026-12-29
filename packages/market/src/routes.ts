import type { Context, Evidence, EvidenceState } from "@bark/evidence";
import type { ProjectId } from "@bark/project";
import type { JupiterQuote, JupiterRouteStep, QuoteRequest } from "@bark/venues";
import { assertEvidence, marketCopy, plain } from "./data.js";
import type { EvidenceTools } from "./views.js";

export type PreviewNetwork = "simulation" | "devnet" | "localnet";
/** Read-only, exact-input preview. No taker, wallet, referral, fee or signing
 * parameters. A request carrying any further field is refused.
 */
export type RouteQuoteRequest = Readonly<Pick<QuoteRequest, "inputMint" | "outputMint" | "amount">> & {
  readonly network: PreviewNetwork;
};

export type RouteQuoteStep = Readonly<Pick<JupiterRouteStep,
  "ammKey" | "label" | "inputMint" | "outputMint" | "inAmount" | "outAmount" | "percent" | "updateContextSlot">>;

type QuoteFields = Readonly<Pick<JupiterQuote,
  "inAmount" | "outAmount" | "otherAmountThreshold" | "slippageBps" | "priceImpactPct" | "swapUsdValue" | "contextSlot" | "timeTaken">> & {
  readonly routePlan: readonly RouteQuoteStep[];
};

/** TODO(Q09): provider-specific fee and expiry observations. The existing V1
 * read-only quote vocabulary does not report these fields; do not use a V2 order
 * to obtain them. Only venue-reported values are accepted, with no fee defaults.
 */
export interface VenueFeeFields {
  readonly feeBps: number;
  readonly feeMint: string;
  readonly signatureFeeLamports: bigint;
  readonly prioritizationFeeLamports: bigint;
  readonly rentFeeLamports: bigint;
}
export interface VenueExpiryFields {
  /** Source-reported Unix seconds, not a marketplace TTL. */
  readonly expiresAt: number;
  readonly lastValidBlockHeight: bigint;
}
type Reported<T> = { readonly [K in keyof T]?: T[K] | null };
type Observations<T> = { readonly [K in keyof T]: Evidence<NonNullable<T[K]>> };

/** A host-attested report, not the raw provider payload. Omitted/null fields are
 * unknown; an observed zero is preserved. Bind the report to the exact request.
 */
export interface VenueQuoteReport {
  readonly request: RouteQuoteRequest;
  readonly quote: Reported<QuoteFields>;
  readonly fees?: Reported<VenueFeeFields>;
  readonly expiry?: Reported<VenueExpiryFields>;
}
export type VenueQuoteObservation =
  | { readonly state: "observed"; readonly value: VenueQuoteReport; readonly context: Context }
  | { readonly state: "unknown" | "unavailable"; readonly context?: Context };

/** No adapter is configured here. A venue implementation must not build a
 * transaction, sign, send, or query a mainnet endpoint. Missing or defaulted
 * provider fields must not be represented as observations (TODO Q09).
 */
export interface ReadOnlyQuoteVenue {
  quote(request: RouteQuoteRequest): Promise<VenueQuoteObservation>;
}
export interface RouteQuotePreview {
  /** Explicit read-only, non-binding preview discriminator; never an order or consent. */
  readonly kind: "route-quote-preview";
  readonly request: RouteQuoteRequest;
  readonly state: EvidenceState;
  /** Coverage is also present on every field, since field populations may differ. */
  readonly coverage: Context["coverage"];
  readonly quote: Observations<QuoteFields>;
  readonly fees: Observations<VenueFeeFields>;
  readonly expiry: Observations<VenueExpiryFields>;
}

const text = (value: string): boolean => typeof value === "string" && value.trim().length > 0;
const units = (value: bigint): boolean => typeof value === "bigint" && value >= 0n;
const number = (value: number): boolean => Number.isFinite(value);
const nonnegative = (value: number): boolean => number(value) && value >= 0;
const count = (value: number): boolean => Number.isSafeInteger(value) && value >= 0;
const percentage = (value: number): boolean => nonnegative(value) && value <= 100;
const basisPoints = (value: number): boolean => count(value) && value <= 10_000;
/** A mint or pool address: printable ASCII without spaces, at most the 128
 * characters the public market route accepts. Base58, hex, bech32 and synthetic
 * identifiers fit. Padding and zero-width characters therefore cannot make one
 * asset pass as two different ones. */
const address = (value: string): boolean => typeof value === "string" && /^[\x21-\x7e]{1,128}$/.test(value);
/** A venue label is wording, so emoji and joined scripts may keep invisible
 * marks. Controls, line separators and bidirectional marks break or reorder the
 * text around them. Evidence refuses the same set, but would blank only the plan. */
const wording = (value: string): boolean => text(value) && !/[\p{Cc}\p{Zl}\p{Zp}\p{Bidi_Control}]/u.test(value);
/** Blank text, a non-finite number or anything but plain data reports no value. That
 * leaves one field empty. It does not discredit the report like a wrong value. */
function valueless(value: {}): boolean {
  if (typeof value === "string") return !text(value);
  if (typeof value === "number") return !number(value);
  if (typeof value === "object") return !plain(value);
  return typeof value === "function" || typeof value === "symbol";
}

const PREVIEW_NETWORKS: readonly string[] = ["simulation", "devnet", "localnet"];
const REQUEST_FIELDS: readonly PropertyKey[] = ["inputMint", "outputMint", "amount", "network"];

/** The public market route answers this error name with 400. */
const invalidRequest = (): TypeError =>
  Object.assign(new TypeError("Invalid route preview request"), { name: "MarketInputError" });

/** A plain record holding nothing except request fields. An extra parameter
 * is refused, never silently dropped. */
function onlyRequestFields(value: unknown): boolean {
  if (typeof value !== "object" || value === null) return false;
  const prototype: unknown = Object.getPrototypeOf(value);
  return (prototype === Object.prototype || prototype === null) &&
    Reflect.ownKeys(value).every(key => REQUEST_FIELDS.includes(key));
}

function requestCopy(request: RouteQuoteRequest): RouteQuoteRequest {
  if (onlyRequestFields(request)) {
    const { inputMint, outputMint, amount, network } = request;
    if (address(inputMint) && address(outputMint) && inputMint !== outputMint &&
        units(amount) && amount > 0n && PREVIEW_NETWORKS.includes(network))
      return { inputMint, outputMint, amount, network };
  }
  throw invalidRequest();
}

function sameRequest(expected: RouteQuoteRequest, actual: RouteQuoteRequest): boolean {
  return onlyRequestFields(actual) &&
    expected.inputMint === actual.inputMint && expected.outputMint === actual.outputMint &&
    expected.amount === actual.amount && expected.network === actual.network;
}

/** Null means no route was reported. `parseQuote` in @bark/venues turns a
 * missing plan into `[]`, so an empty plan is not an observation of a route. */
function routeSteps(steps: readonly RouteQuoteStep[]): readonly RouteQuoteStep[] | null {
  if (!Array.isArray(steps)) throw new TypeError("Invalid route steps");
  if (steps.length === 0) return null;
  // Array.from visits holes, so a sparse plan fails.
  return Array.from(steps, (step: RouteQuoteStep) => {
    const { ammKey, label, inputMint, outputMint, inAmount, outAmount, percent, updateContextSlot } = step;
    if (![ammKey, inputMint, outputMint].every(address) || !wording(label) || !units(inAmount) || !units(outAmount) ||
        !percentage(percent) || (updateContextSlot !== null && !count(updateContextSlot)))
      throw new TypeError("Invalid route step");
    return { ammKey, label, inputMint, outputMint, inAmount, outAmount, percent, updateContextSlot };
  });
}

/** Proposed default, not a measured venue latency. */
const PREVIEW_DEADLINE_MS = 2_000;

/** Bounds the wait, not the work: the venue port has no abort signal, so its own
 * request keeps running. A late answer or failure is ignored. */
async function withinDeadline<T>(work: Promise<T>, deadlineMs: number): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<never>((_resolve, reject) => {
    timer = setTimeout(() => reject(new Error("venue quote deadline")), deadlineMs);
  });
  try { return await Promise.race([work, late]); } finally { clearTimeout(timer); }
}

/** Exact input only: the guaranteed output cannot exceed the quoted output, and a
 * reported route must take the input mint and deliver the output mint. */
function consistentQuote(request: RouteQuoteRequest, quote: VenueQuoteReport["quote"]): boolean {
  const { outAmount, otherAmountThreshold, routePlan } = quote;
  if (outAmount != null && otherAmountThreshold != null && otherAmountThreshold > outAmount) return false;
  if (routePlan == null || routePlan.length === 0) return true;
  return routePlan.some(step => step.inputMint === request.inputMint) &&
    routePlan.some(step => step.outputMint === request.outputMint);
}

/** Observation only. No provider fallback, pricing, route selection or fee computation. */
export class RouteQuoteService {
  constructor(private readonly venue: ReadOnlyQuoteVenue | undefined, private readonly tools: EvidenceTools,
    private readonly deadlineMs = PREVIEW_DEADLINE_MS) {
    if (!Number.isInteger(deadlineMs) || deadlineMs < 1 || deadlineMs > 10_000)
      throw new RangeError("preview deadline must be 1 to 10000 ms");
  }

  async preview(input: RouteQuoteRequest): Promise<RouteQuotePreview> {
    const request = requestCopy(input);
    if (!this.venue) return this.view(request, { state: "unknown" });
    try {
      const response = await withinDeadline(this.venue.quote(marketCopy(request)), this.deadlineMs);
      if (response.state === "observed") {
        // An observation needs provenance and an exact echo of the request.
        if (response.context == null || !sameRequest(request, response.value.request) ||
            (response.value.quote.inAmount != null && response.value.quote.inAmount !== request.amount) ||
            !consistentQuote(request, response.value.quote))
          return this.view(request, { state: "unavailable" });
      } else if (response.state !== "unknown" && response.state !== "unavailable") {
        return this.view(request, { state: "unavailable" });
      }
      return this.view(request, response);
    } catch {
      // Provider exceptions may contain private details; publish only the observation state.
      return this.view(request, { state: "unavailable" });
    }
  }

  private view(request: RouteQuoteRequest, observation: VenueQuoteObservation): RouteQuotePreview {
    const context = observation.context;
    const report = observation.state === "observed" ? observation.value : undefined;
    const missing = observation.state === "unavailable" ? "unavailable" : "unknown";
    // The raw value is checked before evidence is built. Evidence screens wording, so a wrong
    // value that hides a character would blank only its own field. It discredits the report:
    // withdraw it all, whichever field it is in.
    const field = <T>(name: string, value: T | null | undefined, valid: (value: T) => boolean): Evidence<T> => {
      if (value != null && !valueless(value) && !valid(value)) throw new TypeError("Invalid venue field");
      const entry = this.tools.evidence("fact", "venue.route-quote." + name,
        value == null ? { state: missing } : { state: "observed", value }, context);
      assertEvidence(entry, valid);
      return entry;
    };
    const quote = {
      // Exactly the asked amount, also if the report answers differently on a second read.
      inAmount: field("inAmount", report?.quote.inAmount, amount => amount === request.amount),
      outAmount: field("outAmount", report?.quote.outAmount, units),
      otherAmountThreshold: field("otherAmountThreshold", report?.quote.otherAmountThreshold, units),
      slippageBps: field("slippageBps", report?.quote.slippageBps, basisPoints),
      priceImpactPct: field("priceImpactPct", report?.quote.priceImpactPct, number),
      swapUsdValue: field("swapUsdValue", report?.quote.swapUsdValue, nonnegative),
      contextSlot: field("contextSlot", report?.quote.contextSlot, count),
      timeTaken: field("timeTaken", report?.quote.timeTaken, nonnegative),
      routePlan: field("routePlan", report?.quote.routePlan == null ? null : routeSteps(report.quote.routePlan), Array.isArray),
    };
    const fees = {
      feeBps: field("feeBps", report?.fees?.feeBps, basisPoints),
      feeMint: field("feeMint", report?.fees?.feeMint, address),
      signatureFeeLamports: field("signatureFeeLamports", report?.fees?.signatureFeeLamports, units),
      prioritizationFeeLamports: field("prioritizationFeeLamports", report?.fees?.prioritizationFeeLamports, units),
      rentFeeLamports: field("rentFeeLamports", report?.fees?.rentFeeLamports, units),
    };
    const expiry = {
      expiresAt: field("expiresAt", report?.expiry?.expiresAt, nonnegative),
      lastValidBlockHeight: field("lastValidBlockHeight", report?.expiry?.lastValidBlockHeight, units),
    };
    const entries = [...Object.values(quote), ...Object.values(fees), ...Object.values(expiry)];
    const state = entries.some(entry => entry.state === "observed") ? "observed"
      : entries.some(entry => entry.state === "unavailable") ? "unavailable" : "unknown";
    return marketCopy({
      kind: "route-quote-preview", request, state, coverage: { examined: null, total: null }, quote, fees, expiry,
    });
  }
}

export interface Watchlist {
  readonly id: string;
  readonly projectIds: readonly ProjectId[];
}

/** Local data only. No listing effects, notifications, quote requests, or account
 * binding. A host may store references to delisted projects without relisting them.
 */
export class WatchlistStore {
  private readonly records = new Map<string, Watchlist>();

  set(id: string, projectIds: readonly ProjectId[]): Watchlist {
    if (!text(id) || !Array.isArray(projectIds) ||
        Object.getPrototypeOf(projectIds) !== Array.prototype ||
        Reflect.ownKeys(projectIds).length !== projectIds.length + 1) {
      throw new TypeError("Invalid watchlist");
    }
    const ids: ProjectId[] = [];
    for (let index = 0; index < projectIds.length; index++) {
      const property = Object.getOwnPropertyDescriptor(projectIds, String(index));
      if (!property?.enumerable || !("value" in property) || !text(property.value)) {
        throw new TypeError("Invalid watchlist");
      }
      ids.push(property.value);
    }
    const record = { id, projectIds: [...new Set(ids)] };
    const result = marketCopy(record);
    this.records.set(id, record);
    return result;
  }

  get(id: string): Watchlist | null {
    const record = this.records.get(id);
    return record === undefined ? null : marketCopy(record);
  }

  delete(id: string): void {
    this.records.delete(id);
  }
}
