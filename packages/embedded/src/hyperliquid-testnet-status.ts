/** Read one Hyperliquid testnet perpetual order, or one account's fills.
 * The public replies carry no network or account identifier.
 * The transport must report the actual URL and redirects.
 * No credentials, signing, order entry or cancellation.
 * https://hyperliquid.gitbook.io/hyperliquid-docs/for-developers/api/info-endpoint#query-order-status-by-oid-or-cloid */
const INFO = "https://api.hyperliquid-testnet.xyz/info";
const MAX_OID = (1n << 64n) - 1n;
/** The venue cuts one answer with fills here. */
const FULL_PAGE = 2_000;
/** Newer fills may not be listed yet. On testnet all 38 new ones appeared within 5 seconds (1 Jan 2027). */
const SETTLE_MS = 10_000;
const MAX_KNOWN_ORDERS = 2_000;
/** Most digits on either side of the decimal point. */
const DIGITS = 30;
const DECIMAL = new RegExp(`^(?:0|[1-9][0-9]{0,${DIGITS - 1}})(?:\\.[0-9]{1,${DIGITS}})?$`);
const CLIENT_ID = /^0x[0-9a-fA-F]{32}$/;

export interface HyperliquidTestnetSource {
  readonly network: "testnet";
  readonly fetch: (url: string, init: RequestInit) =>
    Promise<Pick<Response, "url" | "redirected" | "status" | "text">>;
}

/** Give one of the two IDs. The venue looks only among the orders of `user`. */
export type HyperliquidOrderLookup = {
  readonly user: string;
  /** Perpetual name, including the dex prefix for builder markets. */
  readonly coin: string;
} & (
  /** Use bigint above Number.MAX_SAFE_INTEGER. */
  | { readonly orderId: number | bigint; readonly clientOrderId?: undefined }
  /** The caller's own ID: 0x and 32 hex digits. Accounts can reuse one.
   * The venue then answers for the newest one. Check the returned `orderId`. */
  | { readonly clientOrderId: string; readonly orderId?: undefined }
);

type KnownStatus = "open" | "filled" | "cancelled" | "rejected";
type ReadFailure = "unavailable" | "wrong-source" | "invalid-response";
type UnknownReason = ReadFailure
  | "order-mismatch" | "unknown-oid" | "unknown-status"
  /** "filled" with a remainder. The venue also says this after a partly filled IOC order: read its fills. */
  | "contradictory-fill";

/** How much of the order was executed. "unknown" is not "none": do not send the order again because of it. */
export type HyperliquidOrderExecution = "none" | "partial" | "full" | "unknown";

/** An unknown result repeats the requested ID. It says nothing about execution. */
export type HyperliquidTestnetOrderStatus = {
  readonly network: "testnet";
  readonly coin: string;
} & (
  | {
    readonly status: KnownStatus;
    readonly orderId: bigint;
    /** In lower case. Null for an order without one. */
    readonly clientOrderId: string | null;
    readonly execution: HyperliquidOrderExecution;
    /** Sizes in the coin, as the venue wrote them. Null when missing or unreadable. */
    readonly originalSize: string | null;
    /** What was left at `statusAtMs`. An open order can have less left by now. */
    readonly remainingSize: string | null;
    /** Exact. Null while `execution` is unknown, and for an open order, whose fills go on. */
    readonly executedSize: string | null;
    /** When the order got this status, in Unix milliseconds. Null when missing or unreadable. */
    readonly statusAtMs: number | null;
  }
  | ({ readonly status: "unknown"; readonly reason: UnknownReason } & (
    | { readonly orderId: bigint; readonly clientOrderId?: undefined }
    | { readonly clientOrderId: string; readonly orderId?: undefined }
  ))
);

export interface HyperliquidFillLookup {
  readonly user: string;
  /** Unix milliseconds, both inclusive. */
  readonly startMs: number;
  readonly endMs: number;
  /** Numeric order IDs, and client order IDs as strings. At most 2,000. */
  readonly knownOrders: readonly (number | bigint | string)[];
}

export interface HyperliquidTestnetFill {
  /** Any market of the account. A builder can pick any text, so escape it. */
  readonly coin: string;
  readonly orderId: bigint;
  readonly clientOrderId: string | null;
  /** 0 for every spot dust conversion, which the venue makes itself. */
  readonly tradeId: bigint;
  readonly side: "buy" | "sell";
  readonly price: string;
  readonly size: string;
  readonly timeMs: number;
  /** False when neither ID of its order is among `knownOrders`. */
  readonly known: boolean;
}

export type HyperliquidTestnetFills = {
  readonly network: "testnet";
  readonly user: string;
  readonly startMs: number;
  readonly endMs: number;
} & (
  | {
    /** "complete" only when `covered` is the whole requested interval. */
    readonly status: "complete" | "incomplete";
    /** No fill of this interval is missing. Both ends are inclusive. Null when nothing is certain.
     * To go on, start the next read at the time of the newest fill in it. */
    readonly covered: { readonly fromMs: number; readonly toMs: number } | null;
    /** Oldest first. Some can lie outside `covered`, where others are missing. */
    readonly fills: readonly HyperliquidTestnetFill[];
    /** How many of `fills` match no known order. */
    readonly unmatchedFills: number;
  }
  | { readonly status: "unknown"; readonly reason: ReadFailure }
);

/** Explicit info/orderStatus vocabulary. A triggered order has no proven fill.
 * Even zero remaining size cannot establish a fill. */
function venueStatus(status: unknown): KnownStatus | undefined {
  switch (status) {
    case "open":
    case "filled":
      return status;
    case "canceled":
    case "marginCanceled":
    case "vaultWithdrawalCanceled":
    case "openInterestCapCanceled":
    case "selfTradeCanceled":
    case "reduceOnlyCanceled":
    case "siblingFilledCanceled":
    case "delistedCanceled":
    case "liquidatedCanceled":
    case "scheduledCancel":
      return "cancelled";
    case "rejected":
    case "tickRejected":
    case "minTradeNtlRejected":
    case "perpMarginRejected":
    case "reduceOnlyRejected":
    case "badAloPxRejected":
    case "iocCancelRejected":
    case "badTriggerPxRejected":
    case "marketOrderNoLiquidityRejected":
    case "positionIncreaseAtOpenInterestCapRejected":
    case "positionFlipAtOpenInterestCapRejected":
    case "tooAggressiveAtOpenInterestCapRejected":
    case "openInterestIncreaseRejected":
    case "oracleRejected":
    case "perpMaxPositionRejected":
      return "rejected";
  }
}

function field(record: unknown, key: string): unknown {
  if (typeof record !== "object" || record === null || Array.isArray(record) || !Object.hasOwn(record, key)) {
    return undefined;
  }
  return (record as Record<string, unknown>)[key];
}

/** JSON.parse rounds to binary64 before calling the reviver.
 * Recover oid and tid from their integer tokens, or refuse them. */
function parseReply(text: string): unknown {
  if (typeof text !== "string") return undefined;
  let members = 0;
  function revive(key: string, value: unknown, context?: { source?: string }): unknown {
    if (typeof value === "object" && value !== null && !Array.isArray(value)) {
      members += Object.keys(value).length;
    }
    if ((key !== "oid" && key !== "tid") || typeof value !== "number") return value;
    const digits = context?.source;
    const pattern = key === "tid" ? /^(?:0|[1-9][0-9]{0,19})$/ : /^[1-9][0-9]{0,19}$/;
    return digits && pattern.test(digits) ? BigInt(digits) : null;
  }
  const body: unknown = JSON.parse(text, revive);
  // Each colon outside JSON strings introduces one member. Duplicates disappear
  // during parsing, even when a key uses a different escape spelling.
  const separators = text.replace(/"(?:\\.|[^"\\])*"/g, "").match(/:/g);
  return members === (separators?.length ?? 0) ? body : undefined;
}

/** A plain decimal string without a sign, exponent or leading zero. */
function decimal(value: unknown): string | null {
  return typeof value === "string" && DECIMAL.test(value) ? value : null;
}

/** A decimal as a whole number of 10^-DIGITS. */
function units(value: string): bigint {
  const [whole = "", part = ""] = value.split(".");
  return BigInt(whole + part.padEnd(DIGITS, "0"));
}

/** The shortest decimal string of an amount that is not negative. */
function shown(amount: bigint): string {
  const digits = amount.toString().padStart(DIGITS + 1, "0");
  const part = digits.slice(-DIGITS).replace(/0+$/, "");
  return digits.slice(0, -DIGITS) + (part && "." + part);
}

function time(value: unknown): number | null {
  return Number.isSafeInteger(value) && (value as number) > 0 ? value as number : null;
}

/** Null when the order has no client ID. Undefined when the value is malformed. */
function clientIdOf(value: unknown): string | null | undefined {
  if (value === undefined || value === null) return null;
  return typeof value === "string" && CLIENT_ID.test(value) ? value.toLowerCase() : undefined;
}

/** What `sz` proves. The docs do not define it. Testnet replies of 1 Jan 2027 showed:
 *
 *   - Cancelled: all 155 partly filled orders had fills of origSz - sz.
 *   - Reduce-only: the venue also cuts these to the position, with no fill at all. A smaller `sz` proves nothing.
 *   - Open: `sz` keeps its value from placement while fills go on. An unchanged `sz` proves nothing. */
function executionOf(
  status: KnownStatus, original: string | null, remaining: string | null, reduceOnly: unknown,
): HyperliquidOrderExecution {
  if (original === null || remaining === null) return "unknown";
  const whole = units(original), left = units(remaining);
  if (whole === 0n || left > whole) return "unknown";
  if (left === whole) return status === "open" ? "unknown" : "none";
  // The venue leaves this flag out of some replies when it is false.
  if (reduceOnly !== undefined && reduceOnly !== false) return "unknown";
  if (left === 0n) return status === "filled" ? "full" : "unknown";
  return status === "rejected" ? "unknown" : "partial";
}

function requireAccount(source: HyperliquidTestnetSource, user: unknown): void {
  if (source?.network !== "testnet") throw new TypeError("Hyperliquid status requires testnet");
  if (typeof user !== "string" || !/^0x[0-9a-fA-F]{40}$/.test(user)) throw new TypeError("Invalid user address");
}

function numericId(value: unknown): bigint {
  if (typeof value !== "bigint" && !Number.isSafeInteger(value)) throw new TypeError("Invalid order ID");
  const orderId = BigInt(value as number | bigint);
  if (orderId < 1n || orderId > MAX_OID) throw new TypeError("Order ID outside positive uint64 range");
  return orderId;
}

function clientId(value: unknown): string {
  const id = clientIdOf(value);
  if (!id) throw new TypeError("Invalid client order ID");
  return id;
}

/** Send one query. Every reader shares these source and network checks. */
async function ask(
  source: HyperliquidTestnetSource, query: string, signal: AbortSignal | undefined,
): Promise<{ readonly body: unknown } | { readonly reason: ReadFailure }> {
  let text: string;
  try {
    signal?.throwIfAborted();
    const response = await source.fetch(INFO, {
      method: "POST", headers: { "Content-Type": "application/json" }, body: query,
      redirect: "error", credentials: "omit", cache: "no-store", signal,
    });
    if (response.url !== INFO || response.redirected !== false) return { reason: "wrong-source" };
    if (response.status !== 200) return { reason: "unavailable" };
    text = await response.text();
    signal?.throwIfAborted();
  } catch {
    return { reason: "unavailable" };
  }
  try {
    const body = parseReply(text);
    // A nonstandard network label can contradict provenance, never establish it.
    const network = field(body, "network");
    return network !== undefined && network !== "testnet" ? { reason: "wrong-source" } : { body };
  } catch {
    return { reason: "invalid-response" };
  }
}

/** Invalid inputs reject before I/O. Failed reads return unknown. */
export async function readHyperliquidTestnetOrderStatus(
  source: HyperliquidTestnetSource, lookup: HyperliquidOrderLookup, signal?: AbortSignal,
): Promise<HyperliquidTestnetOrderStatus> {
  const { user, coin, orderId: requested, clientOrderId: requestedClient } = lookup;
  requireAccount(source, user);
  if (typeof coin !== "string" || !/^(?:[a-zA-Z0-9]+:)?[a-zA-Z0-9]+$/.test(coin)) {
    throw new TypeError("Invalid perpetual coin");
  }
  if (requested !== undefined && requestedClient !== undefined) throw new TypeError("Give one order ID, not two");
  const wanted = requestedClient === undefined
    ? { orderId: numericId(requested) } : { clientOrderId: clientId(requestedClient) };

  const identity = { network: "testnet", coin } as const;
  const unknown = (reason: UnknownReason): HyperliquidTestnetOrderStatus =>
    ({ ...identity, ...wanted, status: "unknown", reason });

  // Quoted IDs denote client orders. Send a numeric ID as the exact integer token.
  const id = wanted.orderId ?? JSON.stringify(wanted.clientOrderId);
  const reply = await ask(source, `{"type":"orderStatus","user":${JSON.stringify(user)},"oid":${id}}`, signal);
  if ("reason" in reply) return unknown(reply.reason);
  const { body } = reply;
  const kind = field(body, "status");
  if (kind === "unknownOid") return unknown("unknown-oid");
  if (kind !== "order") return unknown("invalid-response");
  const update = field(body, "order");
  const order = field(update, "order");
  const orderId = field(order, "oid"), symbol = field(order, "coin"), clientOrderId = clientIdOf(field(order, "cloid"));
  if (typeof orderId !== "bigint" || orderId > MAX_OID || typeof symbol !== "string" || !symbol
    || clientOrderId === undefined) {
    return unknown("invalid-response");
  }
  const sameOrder = wanted.orderId === undefined
    ? clientOrderId === wanted.clientOrderId : orderId === wanted.orderId;
  if (!sameOrder || symbol !== coin) return unknown("order-mismatch");
  const status = venueStatus(field(update, "status"));
  if (status === undefined) return unknown("unknown-status");

  const originalSize = decimal(field(order, "origSz")), remainingSize = decimal(field(order, "sz"));
  if (status === "filled" && remainingSize !== null && units(remainingSize) > 0n) return unknown("contradictory-fill");
  const execution = executionOf(status, originalSize, remainingSize, field(order, "reduceOnly"));
  const executedSize = execution === "unknown" || status === "open"
    ? null : shown(units(originalSize!) - units(remainingSize!));
  return {
    ...identity, status, orderId, clientOrderId, execution, originalSize, remainingSize, executedSize,
    statusAtMs: time(field(update, "statusTimestamp")),
  };
}

/** Undefined when a fill is unreadable, out of order, repeated or too old. */
function toFills(
  page: unknown, startMs: number, known: ReadonlySet<bigint | string>,
): readonly HyperliquidTestnetFill[] | undefined {
  if (!Array.isArray(page)) return undefined;
  const fills: HyperliquidTestnetFill[] = [];
  const seen = new Set<string>();
  let newestMs = startMs;
  for (const value of page as readonly unknown[]) {
    const coin = field(value, "coin"), orderId = field(value, "oid"), tradeId = field(value, "tid");
    const clientOrderId = clientIdOf(field(value, "cloid")), timeMs = time(field(value, "time"));
    const side = field(value, "side"), price = decimal(field(value, "px")), size = decimal(field(value, "sz"));
    if (typeof coin !== "string" || !coin || typeof orderId !== "bigint" || orderId > MAX_OID
      || typeof tradeId !== "bigint" || clientOrderId === undefined || timeMs === null || timeMs < newestMs
      || (side !== "B" && side !== "A") || price === null || size === null) return undefined;
    // Both sides of a trade share its ID when an account trades with itself.
    const pair = `${tradeId}:${orderId}`;
    if (seen.has(pair)) return undefined;
    seen.add(pair);
    newestMs = timeMs;
    fills.push({
      coin, orderId, clientOrderId, tradeId, side: side === "B" ? "buy" : "sell", price, size, timeMs,
      known: known.has(orderId) || (clientOrderId !== null && known.has(clientOrderId)),
    });
  }
  return fills;
}

/** Read one page of fills, oldest first, and say which interval it covers without a gap.
 * The venue keeps only the newest 10,000 or so fills. For an older interval it answers with an empty list.
 * So this asks for everything since `startMs`. An answer below the page limit reaches the present, so
 * nothing was dropped. A full page proves only what lies between its first and last moment.
 *
 * The clock is read before the query. It must not run ahead. Invalid inputs reject before I/O. */
export async function readHyperliquidTestnetFills(
  source: HyperliquidTestnetSource, lookup: HyperliquidFillLookup, signal?: AbortSignal,
  nowMs: () => number = Date.now,
): Promise<HyperliquidTestnetFills> {
  const { user, startMs, endMs, knownOrders } = lookup;
  requireAccount(source, user);
  if (!Number.isSafeInteger(startMs) || !Number.isSafeInteger(endMs) || startMs < 0 || endMs < startMs) {
    throw new TypeError("Invalid fill interval");
  }
  const count = Array.isArray(knownOrders) ? knownOrders.length : Infinity;
  if (count > MAX_KNOWN_ORDERS) throw new TypeError("Invalid list of known orders");
  const known = Array.from({ length: count }, (_, at) => {
    const id = knownOrders[at];
    return typeof id === "string" ? clientId(id) : numericId(id);
  });
  const settledMs = nowMs() - SETTLE_MS;
  if (!Number.isSafeInteger(settledMs)) throw new TypeError("Invalid clock");

  const identity = { network: "testnet", user, startMs, endMs } as const;
  const reply = await ask(
    source, `{"type":"userFillsByTime","user":${JSON.stringify(user)},"startTime":${startMs}}`, signal,
  );
  if ("reason" in reply) return { ...identity, status: "unknown", reason: reply.reason };
  const page = toFills(reply.body, startMs, new Set(known));
  if (page === undefined) return { ...identity, status: "unknown", reason: "invalid-response" };

  // A full page can split its first and its last moment.
  const isFull = page.length >= FULL_PAGE;
  const fromMs = isFull ? page[0]!.timeMs + 1 : startMs;
  const toMs = Math.min(endMs, settledMs, isFull ? page.at(-1)!.timeMs - 1 : endMs);
  const fills = page.filter(({ timeMs }) => timeMs <= endMs);
  return {
    ...identity, status: fromMs === startMs && toMs === endMs ? "complete" : "incomplete",
    covered: fromMs <= toMs ? { fromMs, toMs } : null,
    fills, unmatchedFills: fills.filter((fill) => !fill.known).length,
  };
}
