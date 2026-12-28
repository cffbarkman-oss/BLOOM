import { askOnce, checkAskSettings, isAbsent, ownValue, readBaseUnits } from "./bridge-ask.js";
import type { BridgeAskFault, BridgeAskSettings, BridgeQuery, BridgeReply } from "./bridge-ask.js";
import { checkBridgeTrade } from "./bridge-trade.js";
import type { BridgeChain, BridgeTrade, BridgeTradeField } from "./bridge-trade.js";

/**
 * Mayan Swift quotes, read strictly and never signed (owner decision BRIDGE2, 24 Dec 2026).
 *
 * requestMayanSwiftQuote() asks once. It returns the best quote or a named refusal.
 * A quote is a price to show. It is not an order, and `signable` is always false.
 * Nothing here builds a transaction, holds a key, or adds a Bark fee, a referrer or an API key.
 *
 * One rule covers the whole reply: a Swift quote that breaks any check refuses the reply.
 * When one quote is wrong, Bark trusts none of the others in that answer.
 * A refusal names a path that Bark wrote. It never repeats provider text.
 *
 * Money. All sums are bigint. Mayan sends its output amounts as JSON numbers in whole tokens.
 * String() returns the shortest decimal for such a number. A JavaScript server writes the same text.
 * A Swift order stores amounts with at most 8 decimals, so every output amount is rounded down to
 * that grid. Bark therefore never shows more than the order can promise.
 *
 * The two refund costs use the same grid, but for the source token. When that token has more than 8
 * decimals, the Swift contract multiplies them by 10^(decimals - 8) before it pays them. It also
 * refuses an order when they reach its amount on that grid. So both costs are given here in source
 * base units, and are held to that limit.
 *
 * Sources, read on 28 Dec 2026. Only facts were used, no code was copied:
 *   - Mayan's Quote API and Fetching Quotes pages: request fields, reply fields, 406 codes.
 *   - Mayan's swap SDK, evmSwift.ts and addresses.ts: the 8 decimals and the contract addresses.
 *   - The verified source of the EVM Swift contract, SwiftSource.sol. Lines 88 to 93 limit the costs,
 *     lines 217 to 247 take the protocol fee, and lines 308 to 312 pay a refund.
 *
 * Not covered. A caller must not read these as checked:
 *   - The recipient. No reply names it, hence `recipientCheck`.
 *   - The refund. Its token can differ from the source token, and a quote does not prove
 *     that a refund works, hence `refundToken` and `refundCheck`.
 *   - Whether the order's amounts fit the contract's u64 fields. Whatever builds an order checks that.
 */

export interface MayanSwiftRequest {
  readonly path: string;
  readonly query: BridgeQuery;
}

export interface MayanSwiftQuote {
  readonly provider: "mayan-swift";
  readonly trade: BridgeTrade;
  /** Mayan's estimate, in destination base units. */
  readonly expectedReceive: bigint;
  /** The least the recipient gets once relayer fees are off, in destination base units. */
  readonly minReceive: bigint;
  /** The minimum the order itself would carry, in destination base units. */
  readonly orderMinimum: bigint;
  /** Unix seconds. After it the order can only be refunded. */
  readonly deadline: bigint;
  /** 2 is an auction at or above the minimum. 3 pays exactly the expected amount. */
  readonly auctionMode: 2 | 3;
  /** Mayan's own fee. It comes out of the solver's payment, so the minimums hold after it. Null means not reported. */
  readonly protocolBps: number | null;
  /** Taken from a refund for the cancel. In source base units. Null means not reported. */
  readonly cancelFee: bigint | null;
  /** Taken from a refund for the refund itself. In source base units. Null means not reported. */
  readonly refundFee: bigint | null;
  readonly barkFeeBps: 0;
  readonly refundToken: null;
  readonly recipientCheck: "not-reported";
  readonly refundCheck: "not-verified-by-quote";
  readonly signable: false;
}

/**
 * Why a reply gives no quote.
 * - `busy`: HTTP 429. Asking again at once makes it worse.
 * - `no-route`: Mayan has no Swift route for this trade.
 * - `amount-out-of-range`: the amount is too small or too large for Mayan.
 * - `client-outdated`: Mayan wants a newer SDK version than the one Bark names.
 * - `provider-error`: any other refusal by Mayan.
 * - `malformed`: a field has the wrong form.
 * - `unsupported-order`: a Swift order of a kind Bark does not offer.
 * - `trade-mismatch`: the quote is for another trade.
 * - `fee-present`: a submit fee or a referrer. Bark asked for neither.
 * - `deposit-address`: the quote wants a plain transfer to an address.
 * - `source-swap`: the source token would first be swapped into another one.
 * - `wrong-contract`: the order would go to a contract Bark does not know.
 * - `expired`: the deadline is missing, malformed or not in the future.
 * - `min-out`: a quoted minimum does not fit the estimate and the slippage.
 * - `below-floor`: the recipient could get less than the caller accepts.
 * - `refund-cost`: a refund would cost the whole amount.
 */
export type MayanSwiftRefusal =
  | "busy" | "no-route" | "amount-out-of-range" | "client-outdated" | "provider-error" | "malformed"
  | "unsupported-order" | "trade-mismatch" | "fee-present" | "deposit-address" | "source-swap" | "wrong-contract"
  | "expired" | "min-out" | "below-floor" | "refund-cost";

export type MayanSwiftReading =
  | { readonly ok: true; readonly quote: MayanSwiftQuote }
  | { readonly ok: false; readonly reason: MayanSwiftRefusal; readonly field: string };

export type MayanSwiftResult =
  | MayanSwiftReading
  | { readonly ok: false; readonly reason: "invalid-trade"; readonly field: BridgeTradeField }
  | { readonly ok: false; readonly reason: BridgeAskFault; readonly field: null };

export interface MayanSwiftOptions extends BridgeAskSettings {
  /** The current Unix time in whole seconds. Read only after the reply arrives. */
  readonly nowSeconds: () => number;
}

const QUOTE_PATH = "/v3/quote";
const SDK_VERSION = "16_2_0";
const MAX_QUOTES = 20;
/** The most decimals a Swift order keeps of any amount. */
const ORDER_DECIMALS = 8;
const BPS = 10_000n;

/** Mayan's name and Wormhole ID for each chain. */
const MAYAN_CHAINS: Readonly<Record<BridgeChain, { readonly name: string; readonly wormholeId: number }>> = {
  solana: { name: "solana", wormholeId: 1 },
  ethereum: { name: "ethereum", wormholeId: 2 },
  bnb: { name: "bsc", wormholeId: 4 },
  arbitrum: { name: "arbitrum", wormholeId: 23 },
  base: { name: "base", wormholeId: 30 },
  hyperevm: { name: "hyperevm", wormholeId: 47 },
};

/** Mayan gives no Swift quote from EVM unless the request names its forwarder. Bark never calls it. */
const EVM_FORWARDER = "0x337685fdaB40D39bd02028545a4FfA7D287cC3E2";
/** The Swift V2 contracts, in the spelling addressText() gives. Only compared, never called. */
const SOLANA_SWIFT = "mayan34VedncxdK2XobtvWFDXQASUTBXhUVzt2kKgny";
const EVM_SWIFT = "0x40ffe85a28dc9993541449464d7529a922142960";

/** Checks the settings and the trade, asks Mayan once, and reads the clock after the reply. */
export async function requestMayanSwiftQuote(input: unknown, options: MayanSwiftOptions): Promise<MayanSwiftResult> {
  checkAskSettings(options);
  if (typeof options.nowSeconds !== "function") throw new TypeError("nowSeconds must be a function");
  const checked = checkBridgeTrade(input);
  if (!checked.ok) return { ok: false, reason: "invalid-trade", field: checked.field };

  const { path, query } = mayanSwiftRequest(checked.trade);
  const answer = await askOnce(path, query, options);
  if (!answer.ok) return { ok: false, reason: answer.reason, field: null };
  return readMayanSwiftReply(answer.reply, checked.trade, options.nowSeconds());
}

/** The one GET for this trade. It leaves out the owner's wallet, which Mayan does not need for a quote. */
export function mayanSwiftRequest(trade: BridgeTrade): MayanSwiftRequest {
  const checked = requireTrade(trade);
  const query: BridgeQuery = Object.freeze({
    amountIn64: checked.amount.toString(),
    fromToken: checked.sourceToken,
    fromChain: MAYAN_CHAINS[checked.sourceChain].name,
    toToken: checked.destinationToken,
    toChain: MAYAN_CHAINS[checked.destinationChain].name,
    slippageBps: String(checked.slippageBps),
    swift: "true",
    mctp: "false",
    fastMctp: "false",
    wormhole: "false",
    monoChain: "false",
    gasless: "false",
    gasDrop: "0",
    sdkVersion: SDK_VERSION,
    ...(checked.sourceChain === "solana" ? {} : { forwarderAddress: EVM_FORWARDER }),
    ...(checked.destinationChain === "solana" ? { destinationAddress: checked.recipient } : {}),
  });
  return Object.freeze({ path: QUOTE_PATH, query });
}

/**
 * The best Swift quote in a reply: the highest minReceive, then the highest expectedReceive, then
 * the first. Throws a TypeError for a trade or a clock that no caller should pass.
 */
export function readMayanSwiftReply(reply: BridgeReply, trade: BridgeTrade, nowSeconds: number): MayanSwiftReading {
  const checked = requireTrade(trade);
  if (!Number.isSafeInteger(nowSeconds) || nowSeconds < 0) throw new TypeError("nowSeconds must be whole Unix seconds");

  const status = ownValue(reply, "status");
  const body = ownValue(reply, "body");
  if (status === 429) return refuse("busy", "status");
  if (status === 406) return refuse(refusalOf(ownValue(body, "code")), "body.code");
  if (status !== 200) return refuse("provider-error", "status");

  const quotes = ownValue(body, "quotes");
  if (!Array.isArray(quotes) || quotes.length > MAX_QUOTES) return refuse("malformed", "body.quotes");
  let best: MayanSwiftQuote | null = null;
  for (let i = 0; i < quotes.length; i += 1) {
    const raw = ownValue(quotes, String(i));
    const path = "body.quotes[" + i + "]";
    const type = ownValue(raw, "type");
    if (typeof type !== "string") return refuse("malformed", path + ".type");
    if (type !== "SWIFT") continue;
    const reading = readSwiftQuote(raw, path, checked, nowSeconds);
    if (!reading.ok) return reading;
    if (best === null || isBetter(reading.quote, best)) best = reading.quote;
  }
  return best === null ? refuse("no-route", "body.quotes") : { ok: true, quote: best };
}

function refusalOf(code: unknown): MayanSwiftRefusal {
  switch (code) {
    case "ROUTE_NOT_FOUND": return "no-route";
    case "AMOUNT_TOO_SMALL":
    case "AMOUNT_TOO_LARGE": return "amount-out-of-range";
    case "SDK_VERSION_TOO_OLD": return "client-outdated";
    default: return "provider-error";
  }
}

function isBetter(quote: MayanSwiftQuote, best: MayanSwiftQuote): boolean {
  if (quote.minReceive !== best.minReceive) return quote.minReceive > best.minReceive;
  return quote.expectedReceive > best.expectedReceive;
}

function readSwiftQuote(raw: unknown, path: string, trade: BridgeTrade, nowSeconds: number): MayanSwiftReading {
  const no = (reason: MayanSwiftRefusal, name: string): MayanSwiftReading => refuse(reason, path + "." + name);
  const field = (name: string): unknown => ownValue(raw, name);

  // The kind of order.
  if (field("swiftVersion") !== "V2") return no("unsupported-order", "swiftVersion");
  const auctionMode = field("swiftAuctionMode");
  if (auctionMode !== 2 && auctionMode !== 3) return no("unsupported-order", "swiftAuctionMode");
  if (field("gasless") !== false) return no("unsupported-order", "gasless");
  if (field("gasDrop") !== 0) return no("unsupported-order", "gasDrop");

  // The trade that was asked for.
  if (field("slippageBps") !== trade.slippageBps) return no("trade-mismatch", "slippageBps");
  if (field("effectiveAmountIn64") !== trade.amount.toString()) return no("trade-mismatch", "effectiveAmountIn64");
  if (field("fromChain") !== MAYAN_CHAINS[trade.sourceChain].name) return no("trade-mismatch", "fromChain");
  if (field("toChain") !== MAYAN_CHAINS[trade.destinationChain].name) return no("trade-mismatch", "toChain");
  const from = tokenMismatch(field("fromToken"), trade.sourceChain, trade.sourceDecimals, trade.sourceToken);
  if (from !== null) return no("trade-mismatch", "fromToken." + from);
  const to = tokenMismatch(field("toToken"), trade.destinationChain, trade.destinationDecimals, trade.destinationToken);
  if (to !== null) return no("trade-mismatch", "toToken." + to);

  // Nobody else is paid, and the money goes straight into the Swift contract. A fee that is not
  // reported is not a fee of 0, so the first two must be there.
  if (field("submitRelayerFee64") !== "0") return no("fee-present", "submitRelayerFee64");
  if (field("referrerBps") !== 0) return no("fee-present", "referrerBps");
  for (const name of ["referrer", "referrers"]) {
    if (!isAbsent(raw, name)) return no("fee-present", name);
  }
  for (const name of ["mpsDepositAddress", "mpsIntegratorId", "mpsUserId"]) {
    if (!isAbsent(raw, name)) return no("deposit-address", name);
  }
  if (!isAbsent(raw, "swiftInputContract")
    && addressText(trade.sourceChain, field("swiftInputContract")) !== trade.sourceToken) {
    return no("source-swap", "swiftInputContract");
  }
  const contract = trade.sourceChain === "solana" ? SOLANA_SWIFT : EVM_SWIFT;
  if (addressText(trade.sourceChain, field("swiftMayanContract")) !== contract) {
    return no("wrong-contract", "swiftMayanContract");
  }
  const deadline = readBaseUnits(raw, "deadline64");
  if (deadline === null || deadline === "malformed" || deadline <= BigInt(nowSeconds)) return no("expired", "deadline64");

  // What the recipient gets. The slippage check runs on the exact amounts, before any rounding.
  const expected = readDecimal(field("expectedAmountOut"));
  if (expected === null) return no("malformed", "expectedAmountOut");
  const minimum = readDecimal(field("minAmountOut"));
  if (minimum === null) return no("malformed", "minAmountOut");
  const received = readDecimal(field("minReceived"));
  if (received === null) return no("malformed", "minReceived");
  const receivedUnits = readBaseUnits(raw, "minReceivedBaseUnits");
  if (receivedUnits === "malformed") return no("malformed", "minReceivedBaseUnits");

  const scale = Math.max(expected.scale, minimum.scale, received.scale);
  const expectedExact = atScale(expected, scale);
  const minimumExact = atScale(minimum, scale);
  // One basis point of room for Mayan's own rounding.
  const leastMinimum = expectedExact * (BPS - 1n - BigInt(trade.slippageBps));
  if (minimumExact > expectedExact || minimumExact * BPS < leastMinimum) return no("min-out", "minAmountOut");
  if (atScale(received, scale) > expectedExact) return no("min-out", "minReceived");

  const decimals = trade.destinationDecimals;
  const outputUnit = orderUnit(decimals);
  const expectedReceive = roundDown(toBaseUnits(expected, decimals), outputUnit);
  const orderMinimum = roundDown(toBaseUnits(minimum, decimals), outputUnit);
  let minReceive = lower(expectedReceive, orderMinimum);
  minReceive = lower(minReceive, roundDown(toBaseUnits(received, decimals), outputUnit));
  if (receivedUnits !== null) minReceive = lower(minReceive, roundDown(receivedUnits, outputUnit));
  if (minReceive < trade.minReceive) return no("below-floor", "minReceived");

  // What Mayan takes, from the trade or from a refund.
  const protocolBps = isAbsent(raw, "protocolBps") ? null : field("protocolBps");
  if (protocolBps !== null && !isBps(protocolBps)) return no("malformed", "protocolBps");
  const cancelUnits = readBaseUnits(raw, "cancelRelayerFee64");
  if (cancelUnits === "malformed") return no("malformed", "cancelRelayerFee64");
  const refundUnits = readBaseUnits(raw, "refundRelayerFee64");
  if (refundUnits === "malformed") return no("malformed", "refundRelayerFee64");
  const inputUnit = orderUnit(trade.sourceDecimals);
  const cancelFee = cancelUnits === null ? null : cancelUnits * inputUnit;
  const refundFee = refundUnits === null ? null : refundUnits * inputUnit;
  // A cost that is not reported stays null in the quote. Only the reported ones can be added up.
  if ((cancelFee ?? 0n) + (refundFee ?? 0n) >= roundDown(trade.amount, inputUnit)) {
    return no("refund-cost", "cancelRelayerFee64");
  }

  return {
    ok: true,
    quote: Object.freeze({
      provider: "mayan-swift",
      trade,
      expectedReceive,
      minReceive,
      orderMinimum,
      deadline,
      auctionMode,
      protocolBps,
      cancelFee,
      refundFee,
      barkFeeBps: 0,
      refundToken: null,
      recipientCheck: "not-reported",
      refundCheck: "not-verified-by-quote",
      signable: false,
    }),
  };
}

function refuse(reason: MayanSwiftRefusal, field: string): MayanSwiftReading {
  return { ok: false, reason, field };
}

/** A fresh frozen copy. Plain JavaScript or a spread copy could otherwise get in unchecked. */
function requireTrade(trade: BridgeTrade): BridgeTrade {
  const checked = checkBridgeTrade(trade);
  if (!checked.ok) throw new TypeError("not a checked bridge trade: " + checked.field);
  return checked.trade;
}

/** The part of a quoted token that is not the trade's, or null when it is the same token. */
function tokenMismatch(token: unknown, chain: BridgeChain, decimals: number, address: string): string | null {
  if (ownValue(token, "wChainId") !== MAYAN_CHAINS[chain].wormholeId) return "wChainId";
  if (ownValue(token, "decimals") !== decimals) return "decimals";
  const name = chain === "solana" ? "mint" : "contract";
  return addressText(chain, ownValue(token, name)) === address ? null : name;
}

/** Text to compare with a checked address. EVM addresses ignore case, Solana addresses do not. */
function addressText(chain: BridgeChain, value: unknown): unknown {
  return typeof value === "string" && chain !== "solana" ? value.toLowerCase() : value;
}

function isBps(value: unknown): value is number {
  return typeof value === "number" && Number.isInteger(value) && value >= 0 && value <= 10_000;
}

/** Exactly digits / 10^scale. */
interface Decimal {
  readonly digits: bigint;
  readonly scale: number;
}

const PLAIN_DECIMAL = /^([0-9]+)(?:\.([0-9]+))?$/;

/** A positive JSON number, exactly as JSON writes it. Null for anything else, exponents included. */
function readDecimal(value: unknown): Decimal | null {
  const match = typeof value === "number" ? PLAIN_DECIMAL.exec(String(value)) : null;
  if (match === null) return null;
  const fraction = match[2] ?? "";
  const digits = BigInt((match[1] as string) + fraction);
  return digits === 0n ? null : { digits, scale: fraction.length };
}

/** The value times 10^scale. `scale` is never below the value's own, so this is exact. */
function atScale(value: Decimal, scale: number): bigint {
  return value.digits * 10n ** BigInt(scale - value.scale);
}

/** Whole tokens to base units, rounded down. */
function toBaseUnits(value: Decimal, decimals: number): bigint {
  return value.digits * 10n ** BigInt(decimals) / 10n ** BigInt(value.scale);
}

/** The smallest amount a Swift order can store for a token, in base units. */
function orderUnit(decimals: number): bigint {
  return 10n ** BigInt(Math.max(0, decimals - ORDER_DECIMALS));
}

function roundDown(value: bigint, unit: bigint): bigint {
  return value - value % unit;
}

function lower(a: bigint, b: bigint): bigint {
  return a < b ? a : b;
}
