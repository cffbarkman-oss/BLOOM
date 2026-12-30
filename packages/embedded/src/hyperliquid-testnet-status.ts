/** Read one Hyperliquid testnet perpetual order by its venue ID.
 * The public orderStatus body carries no network identifier.
 * The transport must report the actual URL and redirects.
 * No credentials, signing, order entry or cancellation.
 * https://hyperliquid.gitbook.io/hyperliquid-docs/for-developers/api/info-endpoint#query-order-status-by-oid-or-cloid */
const INFO = "https://api.hyperliquid-testnet.xyz/info";
const MAX_OID = (1n << 64n) - 1n;

export interface HyperliquidTestnetSource {
  readonly network: "testnet";
  readonly fetch: (url: string, init: RequestInit) =>
    Promise<Pick<Response, "url" | "redirected" | "status" | "text">>;
}

export interface HyperliquidOrderLookup {
  readonly user: string;
  /** Perpetual name, including the dex prefix for builder markets. */
  readonly coin: string;
  /** Use bigint above Number.MAX_SAFE_INTEGER. Client order IDs are unsupported. */
  readonly orderId: number | bigint;
}

type KnownStatus = "open" | "filled" | "cancelled" | "rejected";
type UnknownReason = "unavailable" | "wrong-source" | "invalid-response"
  | "order-mismatch" | "unknown-oid" | "unknown-status";

/** Identity always describes the request. An unknown result says nothing about execution. */
export type HyperliquidTestnetOrderStatus = {
  readonly network: "testnet";
  readonly orderId: bigint;
  readonly coin: string;
} & (
  | { readonly status: KnownStatus }
  | { readonly status: "unknown"; readonly reason: UnknownReason }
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
 * Recover oid from the original integer token or refuse it. */
function parseReply(text: string): unknown {
  if (typeof text !== "string") return undefined;
  let members = 0;
  function revive(key: string, value: unknown, context?: { source?: string }): unknown {
    if (typeof value === "object" && value !== null && !Array.isArray(value)) {
      members += Object.keys(value).length;
    }
    if (key !== "oid" || typeof value !== "number") return value;
    const digits = context?.source;
    return digits && /^[1-9][0-9]{0,19}$/.test(digits) ? BigInt(digits) : null;
  }
  const body: unknown = JSON.parse(text, revive);
  // Each colon outside JSON strings introduces one member. Duplicates disappear
  // during parsing, even when a key uses a different escape spelling.
  const separators = text.replace(/"(?:\\.|[^"\\])*"/g, "").match(/:/g);
  return members === (separators?.length ?? 0) ? body : undefined;
}

/** Invalid inputs reject before I/O. Failed reads return unknown. */
export async function readHyperliquidTestnetOrderStatus(
  source: HyperliquidTestnetSource, lookup: HyperliquidOrderLookup, signal?: AbortSignal,
): Promise<HyperliquidTestnetOrderStatus> {
  if (source?.network !== "testnet") throw new TypeError("Hyperliquid status requires testnet");
  const { user, coin, orderId: requested } = lookup;
  if (typeof user !== "string" || !/^0x[0-9a-fA-F]{40}$/.test(user)) throw new TypeError("Invalid user address");
  if (typeof coin !== "string" || !/^(?:[a-zA-Z0-9]+:)?[a-zA-Z0-9]+$/.test(coin)) {
    throw new TypeError("Invalid perpetual coin");
  }
  if (typeof requested !== "bigint" && !Number.isSafeInteger(requested)) throw new TypeError("Invalid order ID");
  const orderId = BigInt(requested);
  if (orderId < 1n || orderId > MAX_OID) throw new TypeError("Order ID outside positive uint64 range");

  const identity = { network: "testnet", coin, orderId } as const;
  const unknown = (reason: UnknownReason): HyperliquidTestnetOrderStatus =>
    ({ ...identity, status: "unknown", reason });

  let text: string;
  try {
    signal?.throwIfAborted();
    const response = await source.fetch(INFO, {
      method: "POST", headers: { "Content-Type": "application/json" },
      // Quoted IDs denote client orders. Send the exact integer token.
      body: `{"type":"orderStatus","user":${JSON.stringify(user)},"oid":${orderId}}`,
      redirect: "error", credentials: "omit", cache: "no-store", signal,
    });
    if (response.url !== INFO || response.redirected !== false) return unknown("wrong-source");
    if (response.status !== 200) return unknown("unavailable");
    text = await response.text();
    signal?.throwIfAborted();
  } catch {
    return unknown("unavailable");
  }

  let body: unknown;
  try {
    body = parseReply(text);
  } catch {
    return unknown("invalid-response");
  }
  // A nonstandard network label can contradict provenance, never establish it.
  const network = field(body, "network");
  if (network !== undefined && network !== "testnet") return unknown("wrong-source");
  const kind = field(body, "status");
  if (kind === "unknownOid") return unknown("unknown-oid");
  if (kind !== "order") return unknown("invalid-response");
  const update = field(body, "order");
  const order = field(update, "order");
  const oid = field(order, "oid"), symbol = field(order, "coin");
  if (typeof oid !== "bigint" || oid > MAX_OID || typeof symbol !== "string" || !symbol) {
    return unknown("invalid-response");
  }
  if (oid !== orderId || symbol !== coin) return unknown("order-mismatch");
  const status = venueStatus(field(update, "status"));
  return status === undefined ? unknown("unknown-status") : { ...identity, status };
}
