/** Read-only market data for Hyperliquid perpetuals: markets, mark prices and order books.
 *
 * There is no transport here. The caller injects a reader for the venue's public `info` endpoint,
 * a JSON POST without credentials. A request has one of three types, so an order, a cancel or an
 * account read cannot be expressed. Only the testnet is allowed (owner decision PERP4, 29 Dec 2026),
 * and every reading names it. So no screen has to remember where a number came from.
 *
 * Prices and sizes stay the exact decimal strings of the venue. A malformed response is refused as a
 * whole. Data that is missing or too old is `unknown` and carries no number, so nobody can read it
 * as zero.
 *
 * Known limits: the venue sends no time with mark prices. Their age counts from the arrival of the
 * response, so a venue node that lags behind is not noticed. No answer names its network, so nothing
 * here notices when `read` asks another one. Builder-deployed markets (`dex:COIN`), spot and outcome
 * markets are not covered. */

export type HyperliquidRequest =
  | { readonly type: "meta" }
  | { readonly type: "metaAndAssetCtxs" }
  | { readonly type: "l2Book"; readonly coin: string };

export interface HyperliquidReply {
  /** The decoded JSON body, unchecked. */
  readonly body: unknown;
  /** When the response arrived, in whole Unix milliseconds. A cache must keep the original time. */
  readonly receivedAtMs: number;
}
/** Sends the request as the JSON body. Rejects when that fails or `signal` aborts, and the caller gets
 * the error unchanged. The venue answers an unlisted coin with status 500 and the body `null`. A
 * reader may pass that `null` on, and the book is then `missing`. */
export type HyperliquidReader = (request: HyperliquidRequest, signal?: AbortSignal) => Promise<HyperliquidReply>;

/** A price or an asset index of one network says nothing about another. */
export type HyperliquidNetwork = "testnet";

export interface HyperliquidMarketDataOptions {
  /** The network that `read` asks. Every reading repeats it. */
  readonly network: HyperliquidNetwork;
  readonly read: HyperliquidReader;
  /** Data older than this is unknown. Default: 10 seconds. */
  readonly maxAgeMs?: number;
  readonly nowMs?: () => number;
}

/** clock-skew: the time lies in the future, or this clock is unusable, so no age can be known. */
export type HyperliquidTimeProblem = "stale" | "clock-skew";

export interface HyperliquidMarket {
  readonly coin: string;
  /** The venue's own number for this market: its position in the full list, delisted markets included.
   * Never count in a filtered or sorted list. Another network has other numbers. */
  readonly asset: number;
  /** Decimal places of a size. */
  readonly sizeDecimals: number;
  readonly maxLeverage: number;
  readonly delisted: boolean;
}
export type HyperliquidMarkets = { readonly network: HyperliquidNetwork; readonly receivedAtMs: number } & (
  /** In the order of the venue. */
  | { readonly state: "observed"; readonly markets: readonly HyperliquidMarket[] }
  | { readonly state: "unknown"; readonly reason: HyperliquidTimeProblem }
);

export type HyperliquidMark = { readonly network: HyperliquidNetwork; readonly coin: string; readonly receivedAtMs: number } & (
  | { readonly state: "observed"; readonly price: string }
  | {
    readonly state: "unknown";
    /** missing: the venue sent no mark, or zero.
     * delisted: the venue still sends an old mark, but trading has ended. */
    readonly reason: HyperliquidTimeProblem | "missing" | "delisted" | "not-listed";
  }
);

export interface HyperliquidBookLevel {
  readonly price: string;
  readonly size: string;
  /** Number of resting orders. */
  readonly orders: number;
}
export type HyperliquidBook = { readonly network: HyperliquidNetwork; readonly coin: string } & (
  /** Best price first. An empty side means that nobody is quoting there. */
  | {
    readonly state: "observed"; readonly venueTimeMs: number;
    readonly bids: readonly HyperliquidBookLevel[]; readonly asks: readonly HyperliquidBookLevel[];
  }
  | { readonly state: "unknown"; readonly venueTimeMs: number; readonly reason: HyperliquidTimeProblem }
  | { readonly state: "unknown"; readonly reason: "missing" }
);

export interface HyperliquidMarketData {
  readonly network: HyperliquidNetwork;
  markets(signal?: AbortSignal): Promise<HyperliquidMarkets>;
  /** The mark of every listed market from one request. Use it instead of many `mark` calls, which
   * cost the same against the venue's rate limit each. */
  marks(signal?: AbortSignal): Promise<readonly HyperliquidMark[]>;
  mark(coin: string, signal?: AbortSignal): Promise<HyperliquidMark>;
  /** At most 20 levels per side, the venue's own limit. */
  book(coin: string, signal?: AbortSignal): Promise<HyperliquidBook>;
}

/** The venue answered, but the response cannot be used. The message never repeats venue text. */
export class HyperliquidResponseError extends Error {
  constructor(readonly code: "coin-mismatch" | "invalid-decimal" | "invalid-response", detail: string) {
    super("Hyperliquid response refused, " + code + ": " + detail);
    this.name = "HyperliquidResponseError";
  }
}

/** How far a time may lie ahead of this clock, because two clocks never agree exactly. */
const AHEAD_MS = 2_000;

const invalid = (detail: string): HyperliquidResponseError => new HyperliquidResponseError("invalid-response", detail);

function record(value: unknown, what: string): Readonly<Record<string, unknown>> {
  if (typeof value !== "object" || value === null || Array.isArray(value)) throw invalid(what);
  return value as Readonly<Record<string, unknown>>;
}
function list(value: unknown, what: string): readonly unknown[] {
  if (!Array.isArray(value)) throw invalid(what);
  return value;
}
function pair(value: unknown, what: string): readonly [unknown, unknown] {
  const [first, second, ...rest] = list(value, what);
  if (first === undefined || second === undefined || rest.length > 0) throw invalid(what);
  return [first, second];
}
function whole(value: unknown, least: number, what: string): number {
  if (typeof value !== "number" || !Number.isSafeInteger(value) || value < least) throw invalid(what);
  return value;
}
/** A plain decimal string: no sign, exponent, space or leading zero. */
function decimal(value: unknown, what: string): string {
  if (typeof value !== "string" || !/^(?:0|[1-9][0-9]*)(?:\.[0-9]+)?$/.test(value)) {
    throw new HyperliquidResponseError("invalid-decimal", what);
  }
  return value;
}
const isZero = (value: string): boolean => !/[1-9]/.test(value);

/** Exact order of two decimals: negative, zero or positive. Floats would merge close prices. */
function compareDecimals(left: string, right: string): number {
  const [leftWhole = "", leftPart = ""] = left.split("."), [rightWhole = "", rightPart = ""] = right.split(".");
  if (leftWhole.length !== rightWhole.length) return leftWhole.length - rightWhole.length;
  // Digit strings of equal length sort like the numbers they spell.
  const width = Math.max(leftPart.length, rightPart.length);
  const leftDigits = leftWhole + leftPart.padEnd(width, "0"), rightDigits = rightWhole + rightPart.padEnd(width, "0");
  return leftDigits === rightDigits ? 0 : leftDigits < rightDigits ? -1 : 1;
}

function toMarkets(value: unknown): readonly HyperliquidMarket[] {
  const markets = list(record(value, "meta").universe, "universe").map((entry, asset): HyperliquidMarket => {
    const { name, szDecimals, maxLeverage, isDelisted } = record(entry, "market");
    if (typeof name !== "string" || name === "") throw invalid("market name");
    // The venue leaves the flag out for a live market.
    if (isDelisted !== undefined && typeof isDelisted !== "boolean") throw invalid("market isDelisted");
    return {
      coin: name, asset, sizeDecimals: whole(szDecimals, 0, "market szDecimals"),
      maxLeverage: whole(maxLeverage, 1, "market maxLeverage"), delisted: isDelisted === true,
    };
  });
  if (markets.length === 0) throw invalid("empty universe");
  // A coin that is listed twice would leave open which mark belongs to it.
  const names = markets.map(({ coin }) => coin).sort();
  if (names.some((name, at) => name === names[at + 1])) throw invalid("market listed twice");
  return markets;
}

/** One side of a book, best price first. `better` is 1 when a higher price is better, otherwise -1. */
function toSide(value: unknown, better: 1 | -1): readonly HyperliquidBookLevel[] {
  const side = list(value, "book side").map((entry): HyperliquidBookLevel => {
    const { px, sz, n } = record(entry, "book level");
    const price = decimal(px, "book price"), size = decimal(sz, "book size");
    if (isZero(price) || isZero(size)) throw invalid("zero in a book level");
    return { price, size, orders: whole(n, 1, "book order count") };
  });
  side.forEach(({ price }, at) => {
    const next = side[at + 1];
    if (next !== undefined && compareDecimals(price, next.price) * better <= 0) throw invalid("book order");
  });
  return side;
}

/** Spot coins look like `PURR/USDC` or `@107`, outcomes like `#10`, builder markets like `dex:COIN`.
 * The venue serves books for them too, and such a book must not pass as one of these perpetuals. */
function perpetual(coin: string): string {
  if (typeof coin !== "string" || !/^[A-Za-z0-9]+$/.test(coin)) throw new TypeError("expected a perpetual coin name");
  return coin;
}

/** Throws a `TypeError` for another network or bad options, before anything is read. */
export function createHyperliquidMarketData(options: HyperliquidMarketDataOptions): HyperliquidMarketData {
  const { network, read, maxAgeMs = 10_000, nowMs = Date.now } = options;
  if (network !== "testnet") throw new TypeError("only the testnet is allowed");
  if (typeof read !== "function" || typeof nowMs !== "function") throw new TypeError("expected a reader and a clock");
  if (!Number.isSafeInteger(maxAgeMs) || maxAgeMs <= 0) throw new TypeError("expected whole positive milliseconds");

  const timeProblem = (atMs: number): HyperliquidTimeProblem | undefined => {
    const ageMs = nowMs() - atMs;
    // Phrased so that a clock that returns NaN fails too.
    if (!(ageMs >= -AHEAD_MS)) return "clock-skew";
    return ageMs <= maxAgeMs ? undefined : "stale";
  };

  const readMarks = async (signal?: AbortSignal) => {
    const reply = await read({ type: "metaAndAssetCtxs" }, signal);
    const receivedAtMs = whole(reply.receivedAtMs, 1, "arrival time");
    const [meta, assetContexts] = pair(reply.body, "meta and asset contexts");
    const markets = toMarkets(meta), contexts = list(assetContexts, "asset contexts");
    // The contexts carry no coin. Only their position ties a mark to its market.
    if (contexts.length !== markets.length) throw invalid("asset context count");
    const problem = timeProblem(receivedAtMs);
    const marks = markets.map(({ coin, delisted }, at): HyperliquidMark => {
      const { markPx } = record(contexts[at], "asset context");
      const price = markPx === undefined || markPx === null ? undefined : decimal(markPx, "mark price");
      if (problem !== undefined) return { state: "unknown", network, coin, reason: problem, receivedAtMs };
      if (delisted) return { state: "unknown", network, coin, reason: "delisted", receivedAtMs };
      if (price === undefined || isZero(price)) return { state: "unknown", network, coin, reason: "missing", receivedAtMs };
      return { state: "observed", network, coin, price, receivedAtMs };
    });
    return { marks, problem, receivedAtMs };
  };

  return {
    network,
    async markets(signal) {
      const reply = await read({ type: "meta" }, signal);
      const receivedAtMs = whole(reply.receivedAtMs, 1, "arrival time");
      const markets = toMarkets(reply.body), problem = timeProblem(receivedAtMs);
      return problem === undefined ? { state: "observed", network, markets, receivedAtMs }
        : { state: "unknown", network, reason: problem, receivedAtMs };
    },
    async marks(signal) {
      return (await readMarks(signal)).marks;
    },
    async mark(coin, signal) {
      const wanted = perpetual(coin);
      const { marks, problem, receivedAtMs } = await readMarks(signal);
      return marks.find((mark) => mark.coin === wanted)
        ?? { state: "unknown", network, coin: wanted, reason: problem ?? "not-listed", receivedAtMs };
    },
    async book(coin, signal) {
      const wanted = perpetual(coin);
      const { body } = await read({ type: "l2Book", coin: wanted }, signal);
      if (body === null) return { state: "unknown", network, coin: wanted, reason: "missing" };
      const { coin: answered, time, levels } = record(body, "book");
      if (answered !== wanted) throw new HyperliquidResponseError("coin-mismatch", "the book is for another coin");
      const venueTimeMs = whole(time, 1, "book time");
      const [bidSide, askSide] = pair(levels, "book levels");
      const bids = toSide(bidSide, 1), asks = toSide(askSide, -1);
      const bid = bids[0], ask = asks[0];
      if (bid !== undefined && ask !== undefined && compareDecimals(bid.price, ask.price) >= 0) throw invalid("crossed book");
      const problem = timeProblem(venueTimeMs);
      return problem === undefined ? { state: "observed", network, coin: wanted, venueTimeMs, bids, asks }
        : { state: "unknown", network, coin: wanted, reason: problem, venueTimeMs };
    },
  };
}
