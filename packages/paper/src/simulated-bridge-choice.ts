/** Practice for choosing a bridge route: Mayan Swift and deBridge DLN side by side, on paper.
 *
 *   records.openBridgeBalance({ mode, accountId, asset, units, atMs });   // once per asset
 *   records.compareBridges(request);                                      // both offers, side by side
 *   const { id } = records.startBridge({ ...request, requestId, provider });
 *   records.simulateBridge(accountId, id, "delayed", atMs);               // the caller picks what to practise
 *   records.simulateBridge(accountId, id, "completed", atMs);             // or "refunded"
 *   records.bridgeBalance(accountId);
 *
 * Nothing here builds, signs or sends a transaction. There is no network, key or clock. Every result carries
 * the paper mode and the simulated-results disclosure, and the Bark fee is always 0.
 *
 * Quotes. The host passes on the results of `requestMayanSwiftQuote` (packages/venues) and `quoteDeBridgeDln`
 * (packages/quote) unchanged. This module checks each quote against the request and labels it. Only an
 * offer that is `choosable` can start a transfer. A figure that was not reported is null, never zero.
 *
 * Amounts. A delivery pays exactly `minReceive`, the least that the quote promises, and never the higher
 * estimate. A refund pays exactly what the quote says comes back. Network fees are in neither quote, so
 * they are not simulated, and `costs.networkFee` is always null.
 *
 * Outcomes. No odds are made up: the caller names the outcome. The time limit of the quote still counts. A Mayan
 * order can be filled until its deadline. It can be refunded only after that. A DLN order has no deadline.
 *
 * Balance. The practice units are kept apart from the paper trades, for two reasons. A traded paper asset names
 * no network, so no quote ever matches it. And the ledger and the performance report know only trades. They would go
 * on to report units that a transfer had taken away. So the orders, cash, performance, exports and leaderboards
 * never contain a bridge transfer.
 *
 * Wallet addresses in a quote are neither kept nor checked, because nobody is paid. */
import { referenceDisclosure, type PaperAccountId, type PaperResult } from "./types.js";
import { identifier, validId, validTime } from "./validation.js";

/** Test networks only, the ones of @bark/lifecycle. A mainnet has no entry and is refused.
 * `mayan` is the chain name in a Mayan quote. `dln` is the chain id in a DLN quote, where DLN supports it. */
const NETWORKS = {
  "solana:devnet": { mayan: "solana", dln: null },
  "solana:testnet": { mayan: "solana", dln: null },
  "solana:localnet": { mayan: "solana", dln: null },
  "eip155:11155111": { mayan: "ethereum", dln: null },
  "eip155:97": { mayan: "bnb", dln: 97 },
  "eip155:421614": { mayan: "arbitrum", dln: null },
  "eip155:84532": { mayan: "base", dln: 84532 },
  "eip155:998": { mayan: "hyperevm", dln: null },
} as const;
export type PaperBridgeNetwork = keyof typeof NETWORKS;

/** Bark's order of preference (BRIDGE2, 24 Dec 2026). Offers always come in this order. */
export const PAPER_BRIDGE_PROVIDERS = Object.freeze(["mayan-swift", "debridge-dln"] as const);
export type PaperBridgeProvider = typeof PAPER_BRIDGE_PROVIDERS[number];

/** From this age on a quote is stale. It is the default of the real bridge session. */
export const PAPER_BRIDGE_QUOTE_MAX_AGE_MS = 30_000;

/** Stands for the token address of a network's own coin. It pays the fixed fee of DLN and is never bridged. */
export const PAPER_BRIDGE_NATIVE = "native" as const;

export interface PaperBridgeAsset {
  readonly network: PaperBridgeNetwork;
  /** The mint on Solana or the token contract on an EVM chain, or `PAPER_BRIDGE_NATIVE`. */
  readonly token: string;
  readonly decimals: number;
}

/** What is read of a `MayanSwiftResult`. */
export type PaperBridgeMayanResult =
  | { readonly ok: false; readonly reason: string }
  | {
    readonly ok: true;
    readonly quote: {
      readonly provider: "mayan-swift";
      readonly trade: {
        readonly sourceChain: string;
        readonly sourceToken: string;
        readonly sourceDecimals: number;
        readonly destinationChain: string;
        readonly destinationToken: string;
        readonly destinationDecimals: number;
        readonly amount: bigint;
      };
      readonly expectedReceive: bigint;
      readonly minReceive: bigint;
      readonly deadline: bigint;
      readonly protocolBps: number | null;
      readonly cancelFee: bigint | null;
      readonly refundFee: bigint | null;
      readonly barkFeeBps: 0;
    };
  };

/** What is read of a `DeBridgeDlnResult`. Its amounts are decimal text. */
export type PaperBridgeDlnResult =
  | { readonly status: "unavailable"; readonly reason: string }
  | {
    readonly status: "indicative";
    readonly quote: {
      readonly srcChainId: number;
      readonly srcChainTokenIn: string;
      readonly srcChainTokenInAmount: string;
      readonly dstChainId: number;
      readonly dstChainTokenOut: string;
      readonly dstChainTokenOutAmount: string;
      readonly protocolFee: string;
      readonly fixedNativeFee: string;
      readonly solverMargin: string;
      readonly operatingExpenses: string;
      readonly recovery: { readonly srcChainTokenRefund: string; readonly srcChainNativeRefund: string };
      readonly barkFeeBps: 0;
    };
  };

export interface PaperBridgeAnswer<T> {
  /** When the host asked. The age of a quote counts from here. */
  readonly askedAtMs: number;
  readonly result: T;
}

/** Null means that the provider was not asked, or gave no answer in time. */
export interface PaperBridgeQuotes {
  readonly "mayan-swift": PaperBridgeAnswer<PaperBridgeMayanResult> | null;
  readonly "debridge-dln": PaperBridgeAnswer<PaperBridgeDlnResult> | null;
}

/** All times are Unix milliseconds. All amounts are base units. */
export interface PaperBridgeRequest {
  readonly mode: "paper";
  readonly accountId: PaperAccountId;
  readonly from: PaperBridgeAsset;
  readonly to: PaperBridgeAsset;
  /** What leaves the balance of `from`. */
  readonly sourceUnits: bigint;
  readonly quotes: PaperBridgeQuotes;
  /** The moment of the comparison, or of the choice. */
  readonly atMs: number;
}

export interface PaperBridgeChoice extends PaperBridgeRequest {
  /** Names one transfer within the account. The same id never starts a second one. */
  readonly requestId: string;
  readonly provider: PaperBridgeProvider;
}

/** The practice units that an asset starts with. */
export interface PaperBridgeOpening {
  readonly mode: "paper";
  readonly accountId: PaperAccountId;
  readonly asset: PaperBridgeAsset;
  readonly units: bigint;
  readonly atMs: number;
}

/** Null always means "not reported". It never means zero. */
export interface PaperBridgeCosts {
  /** Part of `sourceUnits`, in source base units. */
  readonly protocolFee: bigint | null;
  readonly protocolBps: number | null;
  /** Paid on top, in the source network's own coin. A Mayan quote has no such field. */
  readonly nativeFee: bigint | null;
  /** Already taken off `minReceive`, in destination base units. A Mayan quote has no such fields. */
  readonly solverMargin: bigint | null;
  readonly operatingExpenses: bigint | null;
  /** Neither provider reports it. A real transfer pays it on top. */
  readonly networkFee: null;
}

export interface PaperBridgeRefund {
  /** What comes back of `sourceUnits`. Null when a deduction was not reported. */
  readonly units: bigint | null;
  /** What comes back of `costs.nativeFee`. */
  readonly nativeUnits: bigint | null;
  readonly opens: "after-deadline" | "any-time";
}

export interface PaperBridgeTerms {
  /** An estimate. The simulation never pays it. */
  readonly expectedReceive: bigint;
  /** What a simulated delivery pays. */
  readonly minReceive: bigint;
  /** The last Unix second in which the order can be filled. Null without a time limit. */
  readonly deadline: bigint | null;
  readonly costs: PaperBridgeCosts;
  readonly refund: PaperBridgeRefund;
}

/** A figure that the provider normally reports, but left out of this quote. */
export type PaperBridgeFigure = "protocol-fee" | "refund-cost";

/** Why an offer is not a plain quote, and the status it gets. */
const OFFER_STATUS = {
  "no-answer": "unknown",
  /** The answer could not be read, or contradicts itself. */
  "malformed": "unknown",
  /** It is dated after the choice, so its age is unknown. */
  "asked-later": "unknown",
  /** The provider's client gave no quote. `detail` is its reason code. */
  "refused": "unavailable",
  /** The quote is for other networks, tokens or amounts. */
  "not-as-asked": "unavailable",
  /** The quote does not state a Bark fee of 0. */
  "bark-fee": "unavailable",
  "deadline-reached": "expired",
  "too-old": "stale",
  /** `missing` names what was not reported. */
  "not-reported": "partial",
} as const;
export type PaperBridgeOfferReason = keyof typeof OFFER_STATUS;
export type PaperBridgeOfferStatus = "quoted" | typeof OFFER_STATUS[PaperBridgeOfferReason];

export interface PaperBridgeOffer {
  readonly provider: PaperBridgeProvider;
  readonly status: PaperBridgeOfferStatus;
  /** Null only for "quoted". */
  readonly reason: PaperBridgeOfferReason | null;
  readonly detail: string | null;
  readonly missing: readonly PaperBridgeFigure[];
  /** Whether a transfer can start from it. A partial offer qualifies when its refund is known. */
  readonly choosable: boolean;
  readonly askedAtMs: number | null;
  /** Null for "unknown" and "unavailable". A stale or expired offer keeps its figures under that label. */
  readonly terms: PaperBridgeTerms | null;
  readonly barkFeeBps: 0;
}

export interface PaperBridgeComparison extends PaperResult {
  readonly accountId: PaperAccountId;
  readonly from: PaperBridgeAsset;
  readonly to: PaperBridgeAsset;
  readonly sourceUnits: bigint;
  readonly comparedAtMs: number;
  /** Always one offer per provider, Mayan Swift first. */
  readonly offers: readonly PaperBridgeOffer[];
  readonly barkFeeBps: 0;
}

export type PaperBridgeTransferId = `paper:bridge-transfer:${string}`;

/** What the caller can practise. The last three stand for a reading that says too little. It moves no units and
 * settles nothing. Another outcome can still follow. */
export const PAPER_BRIDGE_OUTCOMES =
  Object.freeze(["completed", "delayed", "refunded", "unknown", "stale", "partial"] as const);
export type PaperBridgeOutcome = typeof PAPER_BRIDGE_OUTCOMES[number];

const DO_NOT_RETRY = "Outcome unknown. Don't retry.";
const MESSAGES = {
  "in-transit": "Simulated. The transfer was sent and has not arrived yet.",
  "delayed": "Simulated. The transfer is late. It did not arrive and was not refunded.",
  "completed": "Simulated. The transfer arrived.",
  "refunded": "Simulated. The transfer did not arrive and was refunded.",
  "unknown": "Simulated. " + DO_NOT_RETRY,
  "stale": "Simulated. The last reading is too old. " + DO_NOT_RETRY,
  "partial": "Simulated. The last reading is incomplete. " + DO_NOT_RETRY,
  "closed": "Simulated. The paper account was reset before this transfer ended. Its outcome stays unknown.",
} as const;
export type PaperBridgeStatus = keyof typeof MESSAGES;
/** A status that says where the units are. */
export type PaperBridgeKnownStatus = Extract<PaperBridgeStatus, "in-transit" | "delayed" | "completed" | "refunded">;

export interface PaperBridgeMovement {
  readonly kind: "sent" | "native-fee" | "delivered" | "refunded" | "native-fee-refunded";
  readonly asset: PaperBridgeAsset;
  /** Negative when the units leave the balance. */
  readonly units: bigint;
}

export interface PaperBridgeTransition extends PaperResult {
  readonly status: PaperBridgeStatus;
  readonly atMs: number;
  /** Every change of the balance that came with it. */
  readonly movements: readonly PaperBridgeMovement[];
}

/** A frozen record. Each later outcome gives a new one with a longer list of transitions. */
export interface PaperBridgeTransfer extends PaperResult {
  readonly id: PaperBridgeTransferId;
  readonly accountId: PaperAccountId;
  readonly requestId: string;
  readonly from: PaperBridgeAsset;
  readonly to: PaperBridgeAsset;
  readonly sourceUnits: bigint;
  /** The chosen offer, as it was at the choice. */
  readonly offer: PaperBridgeOffer;
  readonly terms: PaperBridgeTerms;
  /** The offer of the other provider at that moment. */
  readonly alternative: PaperBridgeOffer;
  /** `minReceive` of the choice minus that of the alternative. Null when the alternative could not be chosen. */
  readonly minReceiveDifference: bigint | null;
  readonly status: PaperBridgeStatus;
  /** English text for the user. */
  readonly message: string;
  /** The last status that said where the units are. It is older than `status` when they differ. */
  readonly knownStatus: PaperBridgeKnownStatus;
  readonly startedAtMs: number;
  readonly updatedAtMs: number;
  readonly transitions: readonly PaperBridgeTransition[];
  readonly barkFeeBps: 0;
}

export interface PaperBridgeHolding {
  readonly asset: PaperBridgeAsset;
  /** 0 for an asset that only arrived through transfers. */
  readonly openingUnits: bigint;
  readonly units: bigint;
  /** Left `units` with a transfer that neither arrived nor was refunded. */
  readonly unsettledUnits: bigint;
}

export interface PaperBridgeBalance extends PaperResult {
  readonly accountId: PaperAccountId;
  readonly assets: readonly PaperBridgeHolding[];
}

export type PaperBridgeRefusal =
  | "invalid-input"
  /** The chosen offer is not choosable. The word after "quote-" is its status. */
  | `quote-${Exclude<PaperBridgeOfferStatus, "quoted">}`
  /** The asset has practice units already, or a transfer names it. There is no refill. */
  | "already-opened"
  /** The same token was used with other decimals before. */
  | "asset-mismatch"
  | "insufficient-paper-balance"
  /** The request id belongs to a transfer with other terms. */
  | "request-id-reused"
  | "unknown-transfer"
  /** The transfer completed, was refunded or was closed. */
  | "transfer-settled"
  /** Before the simulated delay of the disclosure is over. */
  | "too-early"
  /** The order can no longer be filled. */
  | "deadline-passed"
  /** The order can still be filled, so a refund is not possible yet. */
  | "refund-not-open";

/** The call changed nothing. The message never repeats a value of the caller. */
export class PaperBridgeError extends Error {
  constructor(readonly reason: PaperBridgeRefusal, message: string) {
    super(message);
    this.name = "PaperBridgeError";
  }
}

const U64_MAX = 2n ** 64n - 1n, U256_MAX = 2n ** 256n - 1n;
/** The last second of the year 9999. In milliseconds it is still an exact number. */
const MAX_UNIX_SECONDS = 253_402_300_799n;
const MAX_FIELDS = 64;
const SOLANA_ADDRESS = /^[1-9A-HJ-NP-Za-km-z]{32,44}$/;
const EVM_ADDRESS = /^0x(?!0{40}$)[0-9a-fA-F]{40}$/;

type Fields = Readonly<Record<string, unknown>>;

// The readers below return checked copies and throw for anything else. `field` makes a refusal of that.
// `toOffer` makes a labelled offer of it.

function check(ok: unknown): asserts ok {
  if (!ok) throw new TypeError("refused");
}

function field<T>(name: string, read: () => T): T {
  try {
    return read();
  } catch {
    throw new PaperBridgeError("invalid-input", "Invalid paper bridge input: " + name);
  }
}

/** The own data fields of an object, each read once. No accessor runs, and nothing inherited counts. */
function own(value: unknown): Fields {
  check(typeof value === "object" && value !== null);
  const names = Reflect.ownKeys(value);
  check(names.length <= MAX_FIELDS);
  const copy = Object.create(null) as Record<string, unknown>;
  for (const name of names) {
    const property = Object.getOwnPropertyDescriptor(value, name);
    if (typeof name !== "string" || property === undefined || !Object.hasOwn(property, "value")) continue;
    copy[name] = property.value;
  }
  return copy;
}

/** The same for all levels below. No later read can then give another value. */
function detached(value: unknown, levels: number): unknown {
  if (typeof value !== "object" || value === null) return value;
  check(levels > 0);
  const copy = own(value) as Record<string, unknown>;
  for (const name of Object.keys(copy)) copy[name] = detached(copy[name], levels - 1);
  return Object.freeze(copy);
}

function time(value: unknown): number {
  check(validTime(value));
  return value;
}

function units(value: unknown, least: bigint, most: bigint): bigint {
  check(typeof value === "bigint" && value >= least && value <= most);
  return value;
}

/** Decimal digits, as the DLN client writes them. */
function digits(value: unknown, least: bigint, most: bigint): bigint {
  check(typeof value === "string" && /^(?:0|[1-9][0-9]{0,77})$/.test(value));
  return units(BigInt(value), least, most);
}

const orNull = <T>(value: unknown, read: (value: unknown) => T): T | null => value === null ? null : read(value);

const isSolana = (network: PaperBridgeNetwork): boolean => network.startsWith("solana:");
const mostOn = (network: PaperBridgeNetwork): bigint => isSolana(network) ? U64_MAX : U256_MAX;

/** The one spelling of an address. Letter case means nothing on an EVM chain, and it does on Solana. */
function address(network: PaperBridgeNetwork, value: unknown): string {
  check(typeof value === "string" && (isSolana(network) ? SOLANA_ADDRESS : EVM_ADDRESS).test(value));
  return isSolana(network) ? value : value.toLowerCase();
}

/** The coin in which the source network takes the fixed fee. */
export function paperBridgeNativeCoin(network: PaperBridgeNetwork): PaperBridgeAsset {
  return Object.freeze({ network, token: PAPER_BRIDGE_NATIVE, decimals: isSolana(network) ? 9 : 18 });
}

function toAsset(value: unknown): PaperBridgeAsset {
  const { network, token, decimals } = own(value);
  check(typeof network === "string" && Object.hasOwn(NETWORKS, network));
  const on = network as PaperBridgeNetwork;
  check(typeof decimals === "number" && Number.isInteger(decimals) && decimals >= 0 && decimals <= 38);
  if (token !== PAPER_BRIDGE_NATIVE) return Object.freeze({ network: on, token: address(on, token), decimals });
  const coin = paperBridgeNativeCoin(on);
  check(coin.decimals === decimals);
  return coin;
}

function toBridgedAsset(value: unknown): PaperBridgeAsset {
  const asset = toAsset(value);
  check(asset.token !== PAPER_BRIDGE_NATIVE);
  return asset;
}

export function sameBridgeToken(a: PaperBridgeAsset, b: PaperBridgeAsset): boolean {
  return a.network === b.network && a.token === b.token;
}

function toAccountId(value: unknown): PaperAccountId {
  check(validId(value, "paper:account:"));
  return value as PaperAccountId;
}

const toMode = (value: unknown): "paper" => {
  check(value === "paper");
  return "paper";
};

/** Copies one answer. One that cannot be copied becomes an empty answer, which is then labelled "malformed". */
function toAnswer(value: unknown): PaperBridgeAnswer<never> | null {
  if (value === null || value === undefined) return null;
  try {
    return detached(value, 4) as PaperBridgeAnswer<never>;
  } catch {
    return Object.freeze({}) as PaperBridgeAnswer<never>;
  }
}

/** A checked, frozen copy. Reading the copy again gives an equal one. */
function toRequest(v: Fields): PaperBridgeRequest {
  const from = field("from", () => toBridgedAsset(v.from));
  const to = field("to", () => {
    const asset = toBridgedAsset(v.to);
    check(asset.network !== from.network);
    return asset;
  });
  const quotes = field("quotes", () => own(v.quotes));
  return Object.freeze({
    mode: field("mode", () => toMode(v.mode)),
    accountId: field("accountId", () => toAccountId(v.accountId)),
    from, to,
    sourceUnits: field("sourceUnits", () => units(v.sourceUnits, 1n, mostOn(from.network))),
    quotes: Object.freeze({
      "mayan-swift": toAnswer(quotes["mayan-swift"]), "debridge-dln": toAnswer(quotes["debridge-dln"]),
    }),
    atMs: field("atMs", () => time(v.atMs)),
  });
}

export function readPaperBridgeRequest(input: PaperBridgeRequest): PaperBridgeRequest {
  return toRequest(field("the request", () => own(input)));
}

export function readPaperBridgeChoice(input: PaperBridgeChoice): PaperBridgeChoice {
  const v = field("the choice", () => own(input));
  return Object.freeze({
    ...toRequest(v),
    requestId: field("requestId", () => {
      const { requestId } = v;
      check(identifier(requestId) && requestId.length <= 128);
      return requestId;
    }),
    provider: field("provider", () => {
      const provider = PAPER_BRIDGE_PROVIDERS.find(known => known === v.provider);
      check(provider !== undefined);
      return provider;
    }),
  });
}

export function readPaperBridgeOpening(input: PaperBridgeOpening): PaperBridgeOpening {
  const v = field("the opening", () => own(input));
  const asset = field("asset", () => toAsset(v.asset));
  return Object.freeze({
    mode: field("mode", () => toMode(v.mode)),
    accountId: field("accountId", () => toAccountId(v.accountId)),
    asset,
    units: field("units", () => units(v.units, 1n, mostOn(asset.network))),
    atMs: field("atMs", () => time(v.atMs)),
  });
}

type Reading =
  | { readonly reason: "refused" | "not-as-asked" | "bark-fee"; readonly detail: string | null }
  | { readonly reason: null; readonly terms: PaperBridgeTerms; readonly missing: readonly PaperBridgeFigure[] };

/** Only a plain code is passed on, never free text of a provider. */
const refusedWith = (code: unknown): Reading =>
  ({ reason: "refused", detail: typeof code === "string" && /^[a-z][a-z-]{0,39}$/.test(code) ? code : null });
const notAsAsked: Reading = { reason: "not-as-asked", detail: null };
const withBarkFee: Reading = { reason: "bark-fee", detail: null };

function readMayan(result: unknown, { from, to, sourceUnits }: PaperBridgeRequest): Reading {
  const { ok, reason, quote } = own(result);
  if (ok === false) return refusedWith(reason);
  check(ok === true);
  const q = own(quote), trade = own(q.trade);
  check(q.provider === "mayan-swift");
  if (trade.sourceChain !== NETWORKS[from.network].mayan || trade.destinationChain !== NETWORKS[to.network].mayan
    || address(from.network, trade.sourceToken) !== from.token || address(to.network, trade.destinationToken) !== to.token
    || trade.sourceDecimals !== from.decimals || trade.destinationDecimals !== to.decimals
    || trade.amount !== sourceUnits) return notAsAsked;
  if (q.barkFeeBps !== 0) return withBarkFee;

  const minReceive = units(q.minReceive, 1n, mostOn(to.network));
  const protocolBps = orNull(q.protocolBps, bps => {
    check(typeof bps === "number" && Number.isInteger(bps) && bps >= 0 && bps <= 10_000);
    return bps;
  });
  const deduction = (value: unknown): bigint | null => orNull(value, fee => units(fee, 0n, sourceUnits));
  const cancelFee = deduction(q.cancelFee), refundFee = deduction(q.refundFee);
  check((cancelFee ?? 0n) + (refundFee ?? 0n) < sourceUnits);
  const refund = cancelFee === null || refundFee === null ? null : sourceUnits - cancelFee - refundFee;
  return {
    reason: null,
    missing: Object.freeze([
      ...(protocolBps === null ? ["protocol-fee" as const] : []), ...(refund === null ? ["refund-cost" as const] : []),
    ]),
    terms: Object.freeze({
      expectedReceive: units(q.expectedReceive, minReceive, mostOn(to.network)),
      minReceive,
      deadline: units(q.deadline, 1n, MAX_UNIX_SECONDS),
      costs: Object.freeze({
        protocolFee: null, protocolBps, nativeFee: null, solverMargin: null, operatingExpenses: null, networkFee: null,
      }),
      refund: Object.freeze({ units: refund, nativeUnits: null, opens: "after-deadline" }),
    }),
  };
}

function readDln(result: unknown, { from, to, sourceUnits }: PaperBridgeRequest): Reading {
  const { status, reason, quote } = own(result);
  if (status === "unavailable") return refusedWith(reason);
  check(status === "indicative");
  const q = own(quote), recovery = own(q.recovery);
  // A network without DLN has the id null here. A quote with null must not match it.
  check(typeof q.srcChainId === "number" && typeof q.dstChainId === "number");
  // The quote names no decimals. DLN's client only quotes tokens of one denomination with equal decimals.
  if (q.srcChainId !== NETWORKS[from.network].dln || q.dstChainId !== NETWORKS[to.network].dln
    || address(from.network, q.srcChainTokenIn) !== from.token || address(to.network, q.dstChainTokenOut) !== to.token
    || from.decimals !== to.decimals || digits(q.srcChainTokenInAmount, 1n, U256_MAX) !== sourceUnits) return notAsAsked;
  if (q.barkFeeBps !== 0) return withBarkFee;

  const cost = (value: unknown): bigint => digits(value, 0n, sourceUnits);
  const protocolFee = cost(q.protocolFee), solverMargin = cost(q.solverMargin);
  const operatingExpenses = cost(q.operatingExpenses);
  const minReceive = digits(q.dstChainTokenOutAmount, 1n, mostOn(to.network));
  // So the costs and the output add up to the input.
  check(protocolFee + solverMargin + operatingExpenses + minReceive === sourceUnits);
  const nativeFee = digits(q.fixedNativeFee, 0n, mostOn(from.network));
  return {
    reason: null,
    missing: Object.freeze([]),
    terms: Object.freeze({
      expectedReceive: minReceive, minReceive, deadline: null,
      costs: Object.freeze({
        protocolFee, protocolBps: null, nativeFee, solverMargin, operatingExpenses, networkFee: null,
      }),
      refund: Object.freeze({
        units: digits(recovery.srcChainTokenRefund, 0n, sourceUnits),
        nativeUnits: digits(recovery.srcChainNativeRefund, 0n, nativeFee),
        opens: "any-time",
      }),
    }),
  };
}

/** The offer at `request.atMs`. The request must come from one of the readers above. */
function toOffer(provider: PaperBridgeProvider, request: PaperBridgeRequest): PaperBridgeOffer {
  const answer = request.quotes[provider], { atMs } = request;
  const offer = (reason: PaperBridgeOfferReason | null, more: Partial<PaperBridgeOffer> = {}): PaperBridgeOffer =>
    Object.freeze({
      provider, status: reason === null ? "quoted" : OFFER_STATUS[reason], reason, detail: null,
      missing: Object.freeze([]), choosable: false, askedAtMs: null, terms: null, barkFeeBps: 0, ...more,
    });
  if (answer === null) return offer("no-answer");
  let askedAtMs: number, reading: Reading;
  try {
    askedAtMs = time(answer.askedAtMs);
    reading = provider === "mayan-swift" ? readMayan(answer.result, request) : readDln(answer.result, request);
  } catch {
    return offer("malformed");
  }
  if (reading.reason !== null) return offer(reading.reason, { askedAtMs, detail: reading.detail });
  if (askedAtMs > atMs) return offer("asked-later", { askedAtMs });

  const { terms, missing } = reading, facts = { askedAtMs, terms, missing };
  if (terms.deadline !== null && atMs >= Number(terms.deadline) * 1_000) return offer("deadline-reached", facts);
  if (atMs - askedAtMs >= PAPER_BRIDGE_QUOTE_MAX_AGE_MS) return offer("too-old", facts);
  // Without the refund a transfer could not end exactly, so such an offer cannot start one.
  return offer(missing.length === 0 ? null : "not-reported", { ...facts, choosable: terms.refund.units !== null });
}

/** The chosen offer first, then the one of the other provider. */
export function readChosenBridgeOffers(choice: PaperBridgeChoice): readonly [PaperBridgeOffer, PaperBridgeOffer] {
  const other = choice.provider === "mayan-swift" ? "debridge-dln" : "mayan-swift";
  return [toOffer(choice.provider, choice), toOffer(other, choice)];
}

/** Both offers side by side. It stores nothing and does not know whether the account exists.
 * `seed` is the paper simulation seed of the account. It only selects the disclosure. */
export function comparePaperBridges(seed: number, input: PaperBridgeRequest): PaperBridgeComparison {
  const disclosure = referenceDisclosure(seed), request = readPaperBridgeRequest(input);
  const { accountId, from, to, sourceUnits, atMs } = request;
  return Object.freeze({
    mode: "paper", disclosure, accountId, from, to, sourceUnits, comparedAtMs: atMs,
    offers: Object.freeze(PAPER_BRIDGE_PROVIDERS.map(provider => toOffer(provider, request))), barkFeeBps: 0,
  });
}

/** Whether nothing can follow any more. */
export function isPaperBridgeOver(status: PaperBridgeStatus): boolean {
  return status === "completed" || status === "refunded" || status === "closed";
}

type Unmoved = Omit<PaperBridgeTransfer, "status" | "message" | "knownStatus" | "updatedAtMs" | "transitions">;

/** The record after one more transition. The caller has checked that it may follow. */
export function advancePaperBridge(
  transfer: Unmoved & Partial<Pick<PaperBridgeTransfer, "knownStatus" | "transitions">>,
  status: PaperBridgeStatus, atMs: number, movements: readonly PaperBridgeMovement[] = [],
): PaperBridgeTransfer {
  const { mode, disclosure, transitions = [], knownStatus = "in-transit" } = transfer;
  const known = status === "in-transit" || status === "delayed" || status === "completed" || status === "refunded";
  return Object.freeze({
    ...transfer, status, message: MESSAGES[status], knownStatus: known ? status : knownStatus, updatedAtMs: atMs,
    transitions: Object.freeze([...transitions, Object.freeze({
      mode, disclosure, status, atMs, movements: Object.freeze(movements.map(movement => Object.freeze({ ...movement }))),
    })]),
  });
}
