/**
 * Read-only comparison of a Mayan Swift quote and a deBridge DLN quote for a partner's embed. It also says
 * whether the user can still recover the funds of a transfer that is open.
 *
 *   const mayan = { askedAt, result: await requestMayanSwiftQuote(trade, options) };   // @bark/venues
 *   const dln = { askedAt, result: await quoteDeBridgeDln(order, lookup, transport) }; // @bark/quote
 *   bridgeRouteChoiceEmbedView({ quotes: { "mayan-swift": mayan, "debridge-dln": dln }, escrow, transfer }, request, now);
 *
 * The result is frozen data to draw, without any action, link or callback. A quote's wallets, contracts and
 * order data are never read, so they cannot reach a partner's page.
 *
 * - Mayan Swift comes first and deBridge DLN second (BRIDGE2, 24 Dec 2026). This is not a price ranking.
 * - Only escrow that the user can recover may be used (BRIDGE1, same day). So a bridge with verified escrow goes
 *   before one without. When neither is verified, the order above holds and the escrow reads as unknown.
 * - A quote is shown whole or not at all. A missing, old, unreadable or foreign quote gives a reason instead.
 * - `transfer` comes from the two existing recovery views. Draw it above the routes: it can say "Don't retry."
 *
 * Call this only after `verifyEmbed` has accepted the request. Its signature covers a mint and no transfer. So
 * take `request` and `transfer` from the signed-in user's own record, never from the embed URL.
 *
 * Not checked here: whether `escrow` is right, and which deployment gave a quote. A Mayan quote names no
 * network, so the host must ask a test deployment. Showing this to users waits for the legal answer (BRIDGE2).
 */

import {
  at, bridgeStatusEmbedView, isReadingTime, NETWORKS, PROVIDERS, type BridgeStatusEmbedView, type BridgeStatusLabel,
  type BridgeStatusNetwork, type BridgeStatusProvider, type BridgeStatusReading, type BridgeStatusTransfer,
} from "./bridge-status-embed.js";
import { dlnRecoveryEmbedView, type DlnRecoveryReading } from "./embed-dln-recovery-view.js";
import { isMint, isUnixSecond } from "./market-ticket-embed.js";

export interface BridgeRouteAsset {
  readonly network: BridgeStatusNetwork;
  /** The mint on Solana, the token contract on an EVM chain. The view gives a contract in lower case. */
  readonly token: string;
  readonly decimals: number;
}
/** What the host asked both bridges for. `amount` is in base units of `from`. */
export type BridgeRouteRequest = Readonly<{ from: BridgeRouteAsset; to: BridgeRouteAsset; amount: bigint }>;

/** What the view reads of a `MayanSwiftResult` from @bark/venues. Pass the result unchanged. */
export type BridgeRouteMayanResult = { readonly ok: false } | { readonly ok: true; readonly quote: Readonly<{
  provider: "mayan-swift"; expectedReceive: bigint; minReceive: bigint; deadline: bigint; barkFeeBps: 0;
  protocolBps: number | null; cancelFee: bigint | null; refundFee: bigint | null;
  trade: Readonly<Record<"sourceChain" | "sourceToken" | "destinationChain" | "destinationToken", string>
    & Record<"sourceDecimals" | "destinationDecimals", number> & { amount: bigint }>;
}> };
/** What the view reads of a `DeBridgeDlnResult` from @bark/quote. Pass the result unchanged. */
export type BridgeRouteDlnResult = { readonly status: "unavailable" } | { readonly status: "indicative"; readonly quote: Readonly<{
  srcChainId: number; srcChainTokenIn: string; srcChainTokenInAmount: string; fixedNativeFee: string; barkFeeBps: 0;
  dstChainId: number; dstChainTokenOut: string; dstChainTokenOutAmount: string; recovery: Readonly<{ srcChainTokenRefund: string }>;
}> };
/** `askedAt` is the Unix second when the host asked. The age counts from it. Null: not asked, or no answer in time. */
export type BridgeRouteAnswer<Result> = { readonly askedAt: number; readonly result: Result } | null;

export interface BridgeRouteChoiceInput {
  readonly quotes: {
    readonly "mayan-swift": BridgeRouteAnswer<BridgeRouteMayanResult>;
    readonly "debridge-dln": BridgeRouteAnswer<BridgeRouteDlnResult>;
  };
  /** The host's finding for each bridge, in the words of `bridgeStatusEmbedView`. */
  readonly escrow: Readonly<Record<BridgeStatusProvider, BridgeStatusReading["escrow"]>>;
  /** The user's open transfer and its last reading. Null states that there is none, so never use it for "unknown". */
  readonly transfer: { readonly expected: BridgeStatusTransfer; readonly reading: BridgeStatusReading | DlnRecoveryReading } | null;
}

/** Why a bridge has no usable quote. `refused` is its client's own answer. `unreadable` includes contradictions. */
const GAPS = {
  "no-answer": (name: string) => name + " did not answer.",
  "refused": (name: string) => name + " gave no quote.",
  "unreadable": (name: string) => "The answer of " + name + " could not be read.",
  "other-request": (name: string) => "The quote of " + name + " is for another transfer.",
  "bark-fee-not-zero": (name: string) => "The quote of " + name + " does not state a Bark fee of zero.",
  "bark-holds-escrow": (name: string) => name + " is not offered, because Bark would hold the escrow.",
  "time-unknown": (name: string) => "It is unknown when " + name + " was asked.",
  "stale": (name: string) => "The quote of " + name + " is too old.",
  "expired": (name: string) => "The time limit of the " + name + " quote has passed.",
} as const;

export interface BridgeRouteGap {
  readonly usable: false;
  readonly bridge: BridgeStatusLabel<BridgeStatusProvider>;
  readonly reason: keyof typeof GAPS;
  readonly message: string;
}
/** One usable quote. Null always means "not reported". It never means zero. */
export interface BridgeRoute {
  readonly usable: true;
  readonly bridge: BridgeStatusLabel<BridgeStatusProvider>;
  /** An estimate, and the least that a delivery pays. Both are in base units of the received token. */
  readonly expectedReceive: bigint; readonly minimumReceive: bigint;
  /** The Unix second at which the order runs out. Null when the bridge sets no time limit. */
  readonly timeLimit: number | null;
  /** Paid on top of the amount, in base units of the source network's coin. */
  readonly nativeFee: bigint | null;
  /** What a refund costs, in base units of the sent token. */
  readonly refundCost: bigint | null;
  /** The host's finding, word for word. Every other finding is unknown. */
  readonly escrow: "user-recoverable" | "unknown";
  /** Partial when the bridge left out a figure it normally reports. `details` names it. */
  readonly figures: "complete" | "partial";
  readonly details: readonly string[];
  readonly askedAt: number;
}

type NamedAsset = BridgeRouteAsset & { readonly networkName: string };
export type BridgeRouteChoiceEmbedView = {
  readonly state: "preview";
  readonly from: NamedAsset; readonly to: NamedAsset;
  readonly amount: bigint;
  /** "preferred" is Mayan Swift and "fallback" is deBridge DLN. `reasons` says why, the main reason first. */
  readonly choice: "preferred" | "fallback";
  readonly headline: string; readonly reasons: readonly string[];
  readonly route: BridgeRoute;
  readonly other: BridgeRoute | BridgeRouteGap;
  /** From this Unix second on, a loaded widget must stop showing the routes. The earlier quote decides. */
  readonly staleAt: number;
  readonly transfer: BridgeStatusEmbedView | null;
  readonly notice: typeof BRIDGE_ROUTE_CHOICE_NOTICE;
} | {
  readonly state: "unavailable";
  readonly reason: "invalid-clock" | "unsupported-network" | "invalid-request" | "no-usable-quote";
  readonly message: "No bridge route is available.";
  /** One for each bridge when no quote is usable. Empty for every other reason. */
  readonly gaps: readonly BridgeRouteGap[];
  /** Funds in escrow stay visible when there is no route. */
  readonly transfer: BridgeStatusEmbedView | null;
};

/** Shown with every preview. The zero covers Bark's fee only, so the other costs are named too. */
export const BRIDGE_ROUTE_CHOICE_NOTICE =
  "Test network preview. Nothing is approved, signed or sent here. Bark adds no fee. Network fees come on top.";

/** From this age on a quote is stale, as in the bridge session. Proposed default; the owner may change it. */
const MAX_QUOTE_AGE_SECONDS = 30;
/** The last one is the last second of the year 9999, which is exact as a number. */
const U64_MAX = 2n ** 64n - 1n, U256_MAX = 2n ** 256n - 1n, MAX_UNIX_SECOND = 253_402_300_799n;

/** The name of each network's chain in a Mayan quote. */
const CHAINS: Readonly<Record<BridgeStatusNetwork, string>> = {
  "solana:devnet": "solana", "solana:testnet": "solana", "solana:localnet": "solana", "eip155:11155111": "ethereum",
  "eip155:97": "bnb", "eip155:421614": "arbitrum", "eip155:84532": "base", "eip155:998": "hyperevm",
};
const mostOn = (network: BridgeStatusNetwork): bigint => CHAINS[network] === "solana" ? U64_MAX : U256_MAX;

/** The readers below throw for an answer that cannot be trusted. `readOffer` turns that into "unreadable". */
function check(ok: boolean): asserts ok {
  if (!ok) throw new TypeError("unreadable bridge answer");
}
function units(value: unknown, least: bigint, most: bigint): bigint {
  check(typeof value === "bigint" && value >= least && value <= most);
  return value;
}
/** Decimal text in its one canonical spelling, as the DLN client writes it. */
function digits(value: unknown, least: bigint, most: bigint): bigint {
  check(typeof value === "string" && /^(?:0|[1-9][0-9]{0,77})$/.test(value));
  return units(BigInt(value), least, most);
}

/** The one spelling of a token address, or null. Letter case means nothing on an EVM chain. */
function tokenOn(network: BridgeStatusNetwork, value: unknown): string | null {
  if (CHAINS[network] === "solana") return isMint(value) ? value : null;
  return typeof value === "string" && /^0x(?!0{40}$)[0-9a-fA-F]{40}$/.test(value) ? value.toLowerCase() : null;
}
function readAsset(value: unknown): NamedAsset | "unsupported-network" | "invalid-request" {
  const id = at(value, "network"), decimals = at(value, "decimals");
  if (typeof id !== "string" || !Object.hasOwn(NETWORKS, id)) return "unsupported-network";
  const network = id as BridgeStatusNetwork, token = tokenOn(network, at(value, "token"));
  if (token === null || !isUnixSecond(decimals) || decimals > 38) return "invalid-request";
  return Object.freeze({ network, networkName: NETWORKS[network], token, decimals });
}

/** `missing` has one line for each figure that was left out. */
type Reading = Pick<BridgeRoute, "expectedReceive" | "minimumReceive" | "timeLimit" | "nativeFee" | "refundCost">
  & { readonly missing: readonly string[] } | BridgeRouteGap["reason"];

function readMayan(result: unknown, { from, to, amount }: BridgeRouteRequest): Reading {
  const ok = at(result, "ok"), quote = at(result, "quote"), trade = at(quote, "trade");
  if (ok === false) return "refused";
  check(ok === true && at(quote, "provider") === "mayan-swift" && trade !== undefined);
  if (at(trade, "sourceChain") !== CHAINS[from.network] || at(trade, "destinationChain") !== CHAINS[to.network]
    || tokenOn(from.network, at(trade, "sourceToken")) !== from.token || at(trade, "sourceDecimals") !== from.decimals
    || tokenOn(to.network, at(trade, "destinationToken")) !== to.token || at(trade, "destinationDecimals") !== to.decimals
    || at(trade, "amount") !== amount) return "other-request";
  if (at(quote, "barkFeeBps") !== 0) return "bark-fee-not-zero";

  const most = mostOn(to.network), minimumReceive = units(at(quote, "minReceive"), 1n, most), bps = at(quote, "protocolBps");
  check(bps === null || (isUnixSecond(bps) && bps <= 10_000));
  const cost = (fee: unknown): bigint | null => fee === null ? null : units(fee, 0n, amount);
  const cancel = cost(at(quote, "cancelFee")), refund = cost(at(quote, "refundFee"));
  check((cancel ?? 0n) + (refund ?? 0n) < amount);
  const refundCost = cancel === null || refund === null ? null : cancel + refund;
  const missing = [...(bps === null ? ["Mayan Swift did not report its own fee."] : []),
    ...(refundCost === null ? ["Mayan Swift did not report what a refund costs."] : [])];
  return { expectedReceive: units(at(quote, "expectedReceive"), minimumReceive, most), minimumReceive,
    timeLimit: Number(units(at(quote, "deadline"), 1n, MAX_UNIX_SECOND)), nativeFee: null, refundCost, missing };
}

function readDln(result: unknown, { from, to, amount }: BridgeRouteRequest): Reading {
  const status = at(result, "status"), quote = at(result, "quote");
  if (status === "unavailable") return "refused";
  const source = at(quote, "srcChainId"), destination = at(quote, "dstChainId");
  check(status === "indicative" && typeof source === "number" && typeof destination === "number");
  // The quote names no decimals. Its client only quotes tokens of one denomination with equal decimals.
  if ("eip155:" + source !== from.network || "eip155:" + destination !== to.network || from.decimals !== to.decimals
    || tokenOn(from.network, at(quote, "srcChainTokenIn")) !== from.token
    || tokenOn(to.network, at(quote, "dstChainTokenOut")) !== to.token
    || digits(at(quote, "srcChainTokenInAmount"), 0n, U256_MAX) !== amount) return "other-request";
  if (at(quote, "barkFeeBps") !== 0) return "bark-fee-not-zero";
  // The order pays exactly this output. In one denomination it cannot exceed the input.
  const output = digits(at(quote, "dstChainTokenOutAmount"), 1n, amount);
  const refund = digits(at(quote, "recovery", "srcChainTokenRefund"), 1n, amount);
  return { expectedReceive: output, minimumReceive: output, timeLimit: null, missing: [],
    nativeFee: digits(at(quote, "fixedNativeFee"), 0n, U256_MAX), refundCost: amount - refund };
}

/** The offer of one bridge at `now`. A bad answer of one bridge never affects the other. */
function readOffer(
  provider: BridgeStatusProvider, answer: unknown, finding: unknown, request: BridgeRouteRequest, now: number,
): BridgeRoute | BridgeRouteGap {
  const bridge = Object.freeze({ id: provider, name: PROVIDERS[provider].name });
  const gap = (reason: BridgeRouteGap["reason"]): BridgeRouteGap =>
    Object.freeze({ usable: false, bridge, reason, message: GAPS[reason](bridge.name) });
  if (finding === "bark") return gap("bark-holds-escrow");
  if (answer === null || answer === undefined) return gap("no-answer");
  try {
    const reading = (provider === "mayan-swift" ? readMayan : readDln)(at(answer, "result"), request);
    if (typeof reading === "string") return gap(reading);
    const askedAt = at(answer, "askedAt");
    if (!isReadingTime(askedAt, now)) return gap("time-unknown");
    const { missing, ...figures } = reading, recoverable = finding === "user-recoverable";
    if (figures.timeLimit !== null && now >= figures.timeLimit) return gap("expired");
    if (now >= askedAt + MAX_QUOTE_AGE_SECONDS) return gap("stale");
    const recovery = recoverable
      ? ["Escrowed funds are recoverable by you until they are delivered.", PROVIDERS[provider].refundRule]
      : ["It is unknown whether you can recover escrowed funds."];
    return Object.freeze({ usable: true, bridge, ...figures, escrow: recoverable ? finding : "unknown", askedAt,
      figures: missing.length === 0 ? "complete" : "partial", details: Object.freeze([...recovery, ...missing]) });
  } catch {
    return gap("unreadable");
  }
}

/** The recovery of the open transfer, from the view that fits its reading. Only an explicit null means "none". */
function transferView(transfer: unknown, now: number): BridgeStatusEmbedView | null {
  if (transfer === null) return null;
  const reading = at(transfer, "reading"), expected = at(transfer, "expected") as BridgeStatusTransfer;
  return at(reading, "timeline") === undefined ? dlnRecoveryEmbedView(reading as DlnRecoveryReading, expected, now)
    : bridgeStatusEmbedView(reading as BridgeStatusReading, expected, now);
}

/**
 * The route to show for `request` at `nowSeconds`, a Unix second from the trusted server clock.
 *
 * The inputs may be decoded data, so each field is read once and checked. Malformed input gives a reason and
 * does not throw. Amounts are bigint base units, so turn them into text before you write the view as JSON.
 */
export function bridgeRouteChoiceEmbedView(
  input: BridgeRouteChoiceInput, request: BridgeRouteRequest, nowSeconds: number,
): BridgeRouteChoiceEmbedView {
  const transfer = transferView(at(input, "transfer"), nowSeconds);
  const unavailable = (reason: Extract<BridgeRouteChoiceEmbedView, { state: "unavailable" }>["reason"], ...gaps: BridgeRouteGap[]) =>
    Object.freeze({ state: "unavailable", reason, message: "No bridge route is available.", gaps: Object.freeze(gaps), transfer } as const);
  if (!isUnixSecond(nowSeconds)) return unavailable("invalid-clock");
  const from = readAsset(at(request, "from")), to = readAsset(at(request, "to")), amount = at(request, "amount");
  if (typeof from === "string") return unavailable(from);
  if (typeof to === "string") return unavailable(to);
  // The Solana test networks are one chain to a bridge.
  if (CHAINS[from.network] === CHAINS[to.network] || typeof amount !== "bigint" || amount < 1n || amount > mostOn(from.network)) {
    return unavailable("invalid-request");
  }
  const quotes = at(input, "quotes"), escrow = at(input, "escrow");
  const [mayan, dln] = (["mayan-swift", "debridge-dln"] as const)
    .map(id => readOffer(id, at(quotes, id), at(escrow, id), { from, to, amount }, nowSeconds));
  const offers = [mayan, dln], usable = offers.filter(offer => offer.usable);
  const route = usable.find(offer => offer.escrow === "user-recoverable") ?? usable[0];
  if (route === undefined) return unavailable("no-usable-quote", ...offers.filter(offer => !offer.usable));

  const preferred = route === mayan, other = preferred ? dln : mayan;
  const why = preferred ? "Bark prefers Mayan Swift over deBridge DLN. This is not a price ranking."
    : other.usable ? "It is unknown whether you can recover funds from " + other.bridge.name + "." : other.message;
  const higher = other.usable && other.minimumReceive > route.minimumReceive ? [other.bridge.name + " quotes a higher minimum."] : [];
  return Object.freeze({
    state: "preview", from, to, amount, choice: preferred ? "preferred" : "fallback",
    headline: (preferred ? "Preferred route: " : "Fallback route: ") + route.bridge.name + ".",
    reasons: Object.freeze([why, ...higher]), route, other,
    staleAt: Math.min(...usable.map(({ askedAt, timeLimit }) => Math.min(askedAt + MAX_QUOTE_AGE_SECONDS, timeLimit ?? Infinity))),
    transfer, notice: BRIDGE_ROUTE_CHOICE_NOTICE,
  });
}
