/** One bridge transfer between two test networks, from the quotes to the delivery or the refund.
 *
 *   const session = await openClientBridgeSession({ read, execution, hold, userRecoverableEscrow });
 *   const { offers } = await session.quote(request);     // Mayan Swift and deBridge DLN side by side
 *   const route = session.choose("mayan-swift");         // show all of it to the user
 *   await session.approve(route);                        // the user agreed to exactly this route
 *   for await (const view of session.follow(signal)) {}  // until a delivery or a refund is final
 *   await session.recover(offer);                        // when `view.recovery` offers it and the user asks
 *
 * There is no transport, key or signature here. The caller injects every port, and the wallet behind
 * `execution` signs. A quote is a price to show, never an order.
 *
 * Consent. Only the route that `choose` returned last can be approved, one time and before it expires. A new
 * quote or another choice ends that. So another provider, recipient or amount always needs a new yes.
 *
 * One transfer at a time. Before the wallet is asked, the order is saved through `hold`, which every tab and
 * every later visit shares. It is released only when nothing was sent, when both chains are final, or when
 * two proofs show that there was no payment. Everything else stays "Outcome unknown. Don't retry."
 *
 * Recovery. A refund can only go to the sender. It is offered while the payment is confirmed, no delivery
 * or refund was seen, and the order can be refunded: after its time limit, or any time if there is none.
 * Each request needs its own yes and reads both chains again. With deBridge only the recipient's account can
 * ask, so a sender who does not hold that wallet cannot start a refund alone. `askedBy` shows this.
 *
 * The timeline of @bark/lifecycle decides what is shown. The two facts that give the user power, "settled"
 * and "recovery is open", are checked here a second time from its steps.
 *
 * Not checked here:
 *   - Whether a reading is true or recent. The read port must ask the chains anew each time.
 *   - Which deployment a provider client talks to. A Mayan quote names no network, so the host must point both
 *     clients at the test deployments.
 *   - Whether the escrow is recoverable. BRIDGE1 (24 Dec 2026) leaves escrow that needs validator signatures
 *     open. The host names the providers it has reviewed, and no other provider is asked.
 *
 * In memory it keeps one transfer. The saved text holds both accounts and the amount, so whoever stores it
 * owns its privacy record. */
import { parseBaseUnits } from "./amount.js";
import { reconnectDelayMs } from "./reconnect-delay.js";
import { pause } from "./trade-stream.js";

/** Test networks only, the ones of @bark/lifecycle. A mainnet has no entry and is refused.
 * `mayan` is the chain name of the Mayan client. `dln` is the chain id where the DLN client accepts it. */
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
export type BridgeSessionNetwork = keyof typeof NETWORKS;

/** Bark's order of preference (BRIDGE2, 24 Dec 2026). Offers always come in this order. */
const PROVIDERS = ["mayan-swift", "debridge-dln"] as const;
export type BridgeSessionProvider = typeof PROVIDERS[number];

export interface BridgeSessionAsset {
  readonly network: BridgeSessionNetwork;
  /** The mint on Solana, the token contract on an EVM chain. */
  readonly token: string;
  readonly decimals: number;
}

/** Exactly these fields. There is none for a refund recipient, because that is always the sender. */
export interface BridgeSessionRequest {
  readonly from: BridgeSessionAsset;
  readonly to: BridgeSessionAsset;
  /** What leaves the sender, in source base units. */
  readonly amount: bigint;
  /** The user's wallet on the source network. It pays, and only it is refunded. */
  readonly sender: string;
  /** The wallet that is paid on the destination network. */
  readonly recipient: string;
  /** The user's own floor, in destination base units. No route below it is offered. */
  readonly acceptAtLeast: bigint;
  /** Only Mayan Swift uses it. */
  readonly slippageBps: number;
}

/** Null always means that the provider did not report it. It never means zero. Network fees come on top. */
export interface BridgeSessionCosts {
  /** Part of `amount`, in source base units. */
  readonly protocolFee: bigint | null;
  readonly protocolBps: number | null;
  /** Paid on top of `amount`, in the native coin of the source network. */
  readonly nativeFee: bigint | null;
  /** Already taken off `minReceive`, in destination base units. */
  readonly solverMargin: bigint | null;
  readonly operatingExpenses: bigint | null;
}

export interface BridgeSessionRefundTerms {
  /** Always the sender. */
  readonly recipient: string;
  /** What should come back, in source base units. Null when a deduction is unknown. */
  readonly units: bigint | null;
  /** The part of `nativeFee` that should come back. */
  readonly nativeUnits: bigint | null;
  /** When the user can ask for it. A delivery ends it in both cases. */
  readonly opens: "after-deadline" | "any-time";
  /** The only account that can ask, on the destination network. Null when it was not reported. */
  readonly askedBy: string | null;
}

/** Everything the user agrees to. Show all of it before asking for the yes. */
export interface BridgeSessionRoute {
  readonly provider: BridgeSessionProvider;
  /** The checked copy of what was asked. EVM addresses are in lower case. */
  readonly request: BridgeSessionRequest;
  readonly expectedReceive: bigint;
  /** The least the recipient gets when the order is filled. */
  readonly minReceive: bigint;
  /** The last Unix second in which the order can be filled. Null without a time limit. */
  readonly deadline: bigint | null;
  readonly costs: BridgeSessionCosts;
  readonly refund: BridgeSessionRefundTerms;
  readonly barkFeeBps: 0;
  /** What else the order must carry. Whoever builds it has to use these values. */
  readonly build:
    | { readonly orderMinimum: bigint; readonly auctionMode: 2 | 3 }
    | { readonly escrow: string; readonly allowedTaker: string | null };
  /** In Unix milliseconds. From then on the route can no longer be approved. */
  readonly expiresAtMs: number;
}

/** Why a provider has no route.
 * escrow-not-reviewed: the host does not name it in `userRecoverableEscrow`, so it was not asked.
 * network-pair: it does not connect these networks and was not asked.
 * refused: its client gave no quote. `detail` is the reason code of that client.
 * no-answer: the port failed or took too long.
 * not-as-asked: the quote is malformed, expired, below the floor, or not for this request. */
export type BridgeSessionOfferGap =
  | "escrow-not-reviewed" | "network-pair" | "refused" | "no-answer" | "not-as-asked";
export type BridgeSessionOffer =
  | { readonly provider: BridgeSessionProvider; readonly status: "quoted"; readonly route: BridgeSessionRoute }
  | {
    readonly provider: BridgeSessionProvider; readonly status: "unavailable";
    readonly reason: BridgeSessionOfferGap; readonly detail: string | null;
  };

/** The approved order, as far as it is saved. */
export interface BridgeSessionOrder {
  /** Made for this one approval. The execution port must never act twice for the same id. */
  readonly id: string;
  readonly provider: BridgeSessionProvider;
  readonly request: BridgeSessionRequest;
  readonly minReceive: bigint;
  readonly deadline: bigint | null;
  readonly expectedRefund: bigint | null;
}

// What the ports exchange. The shapes fit the clients of @bark/venues and @bark/quote and the timeline of
// @bark/lifecycle as they are. This package has no dependency on them. A test checks the fit.

type MayanChain = typeof NETWORKS[BridgeSessionNetwork]["mayan"];
/** Fits `BridgeTrade` of @bark/venues. */
export interface BridgeSessionMayanTrade {
  readonly sourceChain: MayanChain;
  readonly destinationChain: MayanChain;
  readonly sourceToken: string;
  readonly sourceDecimals: number;
  readonly destinationToken: string;
  readonly destinationDecimals: number;
  readonly amount: bigint;
  readonly owner: string;
  readonly recipient: string;
  readonly slippageBps: number;
  readonly minReceive: bigint;
}
/** What is read of a `MayanSwiftResult`. */
export type BridgeSessionMayanAnswer =
  | { readonly ok: false; readonly reason: string }
  | {
    readonly ok: true;
    readonly quote: {
      readonly provider: "mayan-swift";
      readonly trade: BridgeSessionMayanTrade;
      readonly expectedReceive: bigint;
      readonly minReceive: bigint;
      readonly orderMinimum: bigint;
      readonly deadline: bigint;
      readonly auctionMode: 2 | 3;
      readonly protocolBps: number | null;
      readonly cancelFee: bigint | null;
      readonly refundFee: bigint | null;
      readonly barkFeeBps: 0;
    };
  };

/** Fits `DeBridgeDlnRequest` of @bark/quote. */
export interface BridgeSessionDlnRequest {
  readonly srcChainId: number;
  readonly srcChainTokenIn: string;
  readonly srcChainTokenInAmount: string;
  readonly srcChainOrderAuthorityAddress: string;
  readonly dstChainId: number;
  readonly dstChainTokenOut: string;
  readonly dstChainTokenOutRecipient: string;
}
/** What is read of a `DeBridgeDlnResult`. */
export type BridgeSessionDlnAnswer =
  | { readonly status: "unavailable"; readonly reason: string }
  | {
    readonly status: "indicative";
    readonly quote: BridgeSessionDlnRequest & {
      readonly dstChainTokenOutAmount: string;
      readonly allowedTaker: string | null;
      readonly barkFeeBps: 0;
      readonly protocolFee: string;
      readonly fixedNativeFee: string;
      readonly solverMargin: string;
      readonly operatingExpenses: string;
      readonly recovery: {
        readonly escrow: string;
        readonly dstChainOrderAuthorityAddress: string;
        readonly srcAllowedCancelBeneficiary: string;
        readonly srcChainTokenRefund: string;
        readonly srcChainNativeRefund: string;
      };
    };
  };

export interface BridgeSessionAmount {
  readonly asset: {
    readonly kind: "chainAsset"; readonly assetId: string;
    readonly chain: BridgeSessionNetwork; readonly decimals: number;
  };
  readonly units: bigint;
}
/** Fits `BridgeTransfer` of @bark/lifecycle. */
export interface BridgeSessionTransfer {
  readonly provider: BridgeSessionProvider;
  readonly transferId: string;
  readonly sender: string;
  readonly recipient: string;
  readonly sent: BridgeSessionAmount;
  readonly minimumReceived: BridgeSessionAmount;
  readonly deadline: bigint | null;
}

const TIMELINE_STATUSES = [
  "awaiting-source", "in-transit", "delivering", "completed", "expired", "refunding", "refunded", "unknown",
] as const;
const STEPS = ["source", "destination", "expiry", "refund"] as const;
type StepName = typeof STEPS[number];

/** What is read of a `BridgeTimeline` from @bark/lifecycle. Pass the timeline on unchanged. */
export interface BridgeSessionTimeline {
  readonly transfer: BridgeSessionTransfer;
  readonly status: typeof TIMELINE_STATUSES[number];
  readonly message: string;
  readonly final: boolean;
  readonly steps: readonly {
    readonly step: StepName;
    readonly status: string;
    readonly label: string;
    readonly payment: {
      readonly receiptId: string; readonly accountId: string; readonly amount: BridgeSessionAmount;
    } | null;
    readonly evidence: { readonly observedAt: string } | null;
  }[];
}

/** One send whose fate is asked for. `id` is the id that the execution port got. */
export interface BridgeSessionAttempt {
  readonly kind: "payment" | "recovery";
  readonly id: string;
  readonly order: BridgeSessionOrder;
  /** Null when it is not known. */
  readonly transferId: string | null;
}
export type BridgeSessionAttemptReading =
  /** It is on the chain. A payment comes with the provider's order id. */
  | { readonly status: "executed"; readonly transferId: string }
  /** It needs both proofs, because expiry alone is not enough (6 Dec 2026 #7).
   * expired: by finalized blocks, no transaction for this id can land. While a wallet could still
   *   sign one, perhaps in another tab, that is not proven and the answer is `unknown`.
   * searched: the finalized blocks of its whole validity were searched, and it never executed. */
  | { readonly status: "not-executed"; readonly expired: true; readonly searched: true }
  | { readonly status: "unknown" };

/** All reads. Each one must stop on `signal`. The session gives up in time either way. */
export interface BridgeSessionReadPort {
  /** Example: `(trade, signal) => requestMayanSwiftQuote(trade, { transport, budgetMs, nowSeconds, signal })`. */
  mayanSwift(trade: BridgeSessionMayanTrade, signal: AbortSignal): Promise<BridgeSessionMayanAnswer>;
  /** Example: `(request, signal) => quoteDeBridgeDln(request, lookup, transport, signal)`. */
  debridgeDln(request: BridgeSessionDlnRequest, signal: AbortSignal): Promise<BridgeSessionDlnAnswer>;
  /** Example: `async (transfer, signal) => bridgeTransferTimeline(transfer, await observe(transfer, signal))`. */
  timeline(transfer: BridgeSessionTransfer, signal: AbortSignal): Promise<BridgeSessionTimeline>;
  attempt(attempt: BridgeSessionAttempt, signal: AbortSignal): Promise<BridgeSessionAttemptReading>;
}

export interface BridgeSessionApproval {
  readonly id: string;
  readonly route: BridgeSessionRoute;
}
export interface BridgeSessionRecoveryRequest {
  readonly id: string;
  readonly order: BridgeSessionOrder;
  readonly transferId: string;
  /** Always the sender of the order. */
  readonly refundRecipient: string;
}

/** The wallet side. It builds and signs, on test networks only. When it cannot tell whether something was
 * sent, it must reject. `not-sent` promises that nothing was signed. After an abort it must not sign. */
export interface BridgeSessionExecutionPort {
  /** Must refuse a route after its `expiresAtMs`, and an order that differs from it. */
  send(approval: BridgeSessionApproval, signal: AbortSignal): Promise<
    { readonly status: "sent"; readonly transferId: string } | { readonly status: "not-sent" }>;
  /** Asks the provider's contract to refund the order. */
  recover(request: BridgeSessionRecoveryRequest, signal: AbortSignal): Promise<{ readonly status: "sent" | "not-sent" }>;
}

/** One saved text per user, for the transfer that is not settled yet. It must outlive a page. Every tab
 * and device that can start transfers must share it. The text is private and opaque. */
export interface BridgeSessionHoldPort {
  /** Null when nothing is saved. */
  read(): Promise<string | null>;
  /** Replaces the text atomically if it still equals `expected`. False when it is not. */
  swap(expected: string | null, next: string | null): Promise<boolean>;
}

export interface BridgeSessionOptions {
  readonly read: BridgeSessionReadPort;
  readonly execution: BridgeSessionExecutionPort;
  readonly hold: BridgeSessionHoldPort;
  /** Providers whose escrow the user alone can recover, by the host's own review (BRIDGE1). */
  readonly userRecoverableEscrow: readonly BridgeSessionProvider[];
  /** How long a quote can be approved, counted from the question. Default: 30 seconds. */
  readonly quoteMaxAgeMs?: number;
  /** Limits one read, or one access to `hold`. Default: 15 seconds. */
  readonly readTimeoutMs?: number;
  /** How long the wallet has to answer. After that the outcome is unknown. Default: 2 minutes. */
  readonly sendTimeoutMs?: number;
  /** The pause between two readings in `follow`. Default: 5 seconds. */
  readonly pollMs?: number;
  readonly nowMs?: () => number;
  readonly random?: () => number;
  /** A new id for each approval and each recovery request. Default: a random UUID. */
  readonly newId?: () => string;
  /** Resolves early on abort and never rejects. */
  readonly wait?: (ms: number, signal: AbortSignal) => Promise<void>;
}

export interface BridgeSessionRecoveryOffer {
  readonly provider: BridgeSessionProvider;
  readonly transferId: string;
  readonly asset: BridgeSessionAsset;
  /** Always the sender. */
  readonly refundRecipient: string;
  /** In source base units. Null when a deduction was not reported. */
  readonly expectedRefund: bigint | null;
  /** As in the terms of the route. */
  readonly askedBy: string | null;
}

/** A checked copy of the last timeline that could be used. */
export interface BridgeSessionReading {
  readonly status: BridgeSessionTimeline["status"];
  readonly message: string;
  /** Both chains are final. */
  readonly final: boolean;
  /** Always four: source, destination, expiry, refund. */
  readonly steps: readonly {
    readonly step: StepName;
    readonly status: string;
    readonly label: string;
    readonly payment: { readonly receiptId: string; readonly units: bigint } | null;
    /** When the step was read. Null without evidence. */
    readonly observedAt: string | null;
  }[];
}

/** Why the status is unknown when no timeline says so.
 * unresolved: nothing has been read yet, or nobody knows whether the payment was sent.
 * read-failed: the last read failed or took too long.
 * reading-refused: the last timeline was malformed, or for another transfer.
 * reading-contradicts: a payment that was confirmed earlier is missing from the last timeline now. */
export type BridgeSessionProblem = "unresolved" | "read-failed" | "reading-refused" | "reading-contradicts";

/** ready: no transfer is open.
 * sending: the wallet has the order.
 * not-sent: the wallet signed nothing.
 * not-executed: two proofs show that the payment did not happen.
 * The rest are the words of the timeline. */
export type BridgeSessionStatus =
  | "ready" | "sending" | "not-sent" | "not-executed" | BridgeSessionTimeline["status"];

export interface BridgeSessionView {
  readonly status: BridgeSessionStatus;
  /** English text for the user. */
  readonly message: string;
  readonly problem: BridgeSessionProblem | null;
  /** Whether `quote` is possible. It is not from the approval until the transfer is settled and released. */
  readonly canStart: boolean;
  readonly offers: readonly BridgeSessionOffer[];
  /** The one route that can be approved. */
  readonly chosen: BridgeSessionRoute | null;
  readonly order: BridgeSessionOrder | null;
  readonly transferId: string | null;
  readonly timeline: BridgeSessionReading | null;
  /** Null when a recovery is not possible now.
   * requested: it is on its way. unknown: nobody knows whether it was sent, so don't repeat it. */
  readonly recovery:
    | { readonly status: "offered"; readonly offer: BridgeSessionRecoveryOffer }
    | { readonly status: "sending" | "requested" | "unknown" }
    | null;
}

export type BridgeSessionErrorCode =
  /** A field is missing, extra or malformed, or a network is not a listed test network. */
  | "invalid-request"
  /** Another transfer is not settled yet. When it comes from another tab, the view now shows it. */
  | "transfer-in-progress"
  /** A newer call replaced this one. */
  | "superseded"
  /** The provider has no route in the last offers. */
  | "route-unavailable"
  | "quote-expired"
  /** This is not the route that `choose` returned last, or it was used already. */
  | "consent-needed"
  /** The saved text could not be read or written, so nothing was sent. */
  | "hold-unavailable"
  /** This is not the current offer, or a new reading no longer permits it. Nothing was sent. */
  | "recovery-not-permitted";

/** The call did nothing, for a reason that is known. An unknown outcome is never an error. It is in the view. */
export class BridgeSessionError extends Error {
  constructor(readonly code: BridgeSessionErrorCode) {
    super("Bridge session refused: " + code);
    this.name = "BridgeSessionError";
  }
}

export interface ClientBridgeSession {
  view(): BridgeSessionView;
  /** Asks both providers at once. A later call replaces this one. */
  quote(request: BridgeSessionRequest): Promise<BridgeSessionView>;
  /** The route to show for consent. It replaces an earlier choice. */
  choose(provider: BridgeSessionProvider): BridgeSessionRoute;
  /** Takes the very object that `choose` returned. A copy or a changed route needs a new consent. */
  approve(route: BridgeSessionRoute): Promise<BridgeSessionView>;
  /** Reads the open transfer once. The view shows when that failed. */
  refresh(): Promise<BridgeSessionView>;
  /** Reads again and again. Ends when a new transfer can start or `signal` aborts. */
  follow(signal: AbortSignal): AsyncGenerator<BridgeSessionView, void, undefined>;
  /** Takes the very object from `view().recovery.offer`. */
  recover(offer: BridgeSessionRecoveryOffer): Promise<BridgeSessionView>;
}

const LONGEST_TIMEOUT_MS = 2_147_483_647;             // setTimeout turns a longer delay into 1 ms
const U64_MAX = 2n ** 64n - 1n, U256_MAX = 2n ** 256n - 1n;
/** The last second of the year 9999, as in the timeline. */
const MAX_UNIX_SECONDS = 253_402_300_799n;
const ID = /^[0-9A-Za-z_-]{8,64}$/;
const TRANSFER_ID = /^[0-9A-Za-z_.:-]{1,128}$/;
const SOLANA_ADDRESS = /^[1-9A-HJ-NP-Za-km-z]{32,44}$/;
const EVM_ADDRESS = /^0x(?!0{40}$)[0-9a-fA-F]{40}$/;
/** Printable ASCII, as in the timeline. A page still has to escape it. */
const SHOWN_TEXT = /^[\x20-\x7e]{1,300}$/;

const OUTCOME_UNKNOWN = "Outcome unknown. Don't retry.";
const MESSAGES = {
  "ready": "No bridge transfer is open.",
  "sending": "Your wallet has the order. Confirm or reject it there. Don't start another transfer.",
  "not-sent": "Nothing was signed or sent. A new transfer needs a new quote and your fresh approval.",
  "not-executed": "The payment ran out of time and did not happen. A new transfer needs your fresh approval.",
  "awaiting-source": "The payment was sent, but it was not seen yet. Don't send it again.",
} as const;

// The readers below return checked copies and throw for anything else. No caller repeats their errors.

type Fields = Readonly<Record<string, unknown>>;

function check(ok: unknown): asserts ok {
  if (!ok) throw new TypeError("refused");
}

/** The named own data fields. It runs no accessor and takes nothing inherited. */
function own(value: unknown, names: readonly string[]): Fields {
  check(typeof value === "object" && value !== null);
  const copy = Object.create(null) as Record<string, unknown>;
  for (const name of names) {
    const property = Object.getOwnPropertyDescriptor(value, name);
    if (property !== undefined && Object.hasOwn(property, "value")) copy[name] = property.value;
  }
  return copy;
}
/** The same, when these are all of its fields. */
function exactly(value: unknown, names: readonly string[]): Fields {
  const copy = own(value, names);
  check(names.every((name) => Object.hasOwn(copy, name)) && Reflect.ownKeys(value as object).length === names.length);
  return copy;
}
/** Whether every field of `wanted` is in `value`, unchanged. More fields are allowed. */
function carries(value: unknown, wanted: unknown): boolean {
  if (typeof wanted !== "object" || wanted === null) return value === wanted;
  const names = Object.keys(wanted), found = own(value, names);
  return names.every((name) => carries(found[name], (wanted as Fields)[name]));
}

function whole(value: unknown, most: number): number {
  check(typeof value === "number" && Number.isSafeInteger(value) && value >= 0 && value <= most);
  return value;
}
function units(value: unknown, least: bigint, most: bigint): bigint {
  check(typeof value === "bigint" && value >= least && value <= most);
  return value;
}
/** Decimal digits as the DLN client writes them. */
function digits(value: unknown): bigint {
  check(typeof value === "string" && value.length <= 78);
  return units(parseBaseUnits(value, "unsigned"), 0n, U256_MAX);
}
function matching(value: unknown, pattern: RegExp): string {
  check(typeof value === "string" && pattern.test(value));
  return value;
}
const orNull = <T>(value: unknown, read: (value: unknown) => T): T | null => value === null ? null : read(value);

const isSolana = (network: BridgeSessionNetwork): boolean => network.startsWith("solana:");
const mostOn = (network: BridgeSessionNetwork): bigint => isSolana(network) ? U64_MAX : U256_MAX;
/** The one spelling of an address. Letter case means nothing on an EVM chain, and it does on Solana. */
const address = (network: BridgeSessionNetwork, value: unknown): string =>
  isSolana(network) ? matching(value, SOLANA_ADDRESS) : matching(value, EVM_ADDRESS).toLowerCase();

function toAsset(value: unknown): BridgeSessionAsset {
  const { network, token, decimals } = exactly(value, ["network", "token", "decimals"]);
  check(typeof network === "string" && Object.hasOwn(NETWORKS, network));
  const on = network as BridgeSessionNetwork;
  return Object.freeze({ network: on, token: address(on, token), decimals: whole(decimals, 38) });
}

function toRequest(value: unknown): BridgeSessionRequest {
  const v = exactly(value, ["from", "to", "amount", "sender", "recipient", "acceptAtLeast", "slippageBps"]);
  const from = toAsset(v.from), to = toAsset(v.to);
  const sender = address(from.network, v.sender), recipient = address(to.network, v.recipient);
  // Money sent to a token's own address is lost.
  check(from.network !== to.network && sender !== from.token && recipient !== to.token);
  return Object.freeze({
    from, to, amount: units(v.amount, 1n, mostOn(from.network)), sender, recipient,
    acceptAtLeast: units(v.acceptAtLeast, 1n, mostOn(to.network)), slippageBps: whole(v.slippageBps, 10_000),
  });
}

function mayanTrade(request: BridgeSessionRequest): BridgeSessionMayanTrade {
  const { from, to, amount, sender, recipient, slippageBps, acceptAtLeast } = request;
  return Object.freeze({
    sourceChain: NETWORKS[from.network].mayan, destinationChain: NETWORKS[to.network].mayan,
    sourceToken: from.token, sourceDecimals: from.decimals,
    destinationToken: to.token, destinationDecimals: to.decimals,
    amount, owner: sender, recipient, slippageBps, minReceive: acceptAtLeast,
  });
}

/** Null when the DLN client does not know both networks. */
function dlnRequest({ from, to, amount, sender, recipient }: BridgeSessionRequest): BridgeSessionDlnRequest | null {
  const srcChainId = NETWORKS[from.network].dln, dstChainId = NETWORKS[to.network].dln;
  if (srcChainId === null || dstChainId === null) return null;
  return Object.freeze({
    srcChainId, srcChainTokenIn: from.token, srcChainTokenInAmount: amount.toString(),
    srcChainOrderAuthorityAddress: sender, dstChainId, dstChainTokenOut: to.token, dstChainTokenOutRecipient: recipient,
  });
}

/** The DLN quote names the recipient as the one account that can cancel. The Mayan quote names nobody. */
const refundAskedBy = (provider: BridgeSessionProvider, { recipient }: BridgeSessionRequest): string | null =>
  provider === "debridge-dln" ? recipient : null;

type RouteFigures = Omit<BridgeSessionRoute, "provider" | "request" | "expiresAtMs">;

function mayanFigures(quote: unknown, request: BridgeSessionRequest): RouteFigures {
  check(carries(quote, { provider: "mayan-swift", trade: mayanTrade(request), barkFeeBps: 0 }));
  const v = own(quote, ["expectedReceive", "minReceive", "orderMinimum", "deadline", "auctionMode", "protocolBps",
    "cancelFee", "refundFee"]);
  const { amount, sender } = request, most = mostOn(request.to.network);
  const orderMinimum = units(v.orderMinimum, 1n, most);
  const { auctionMode } = v;
  check(auctionMode === 2 || auctionMode === 3);
  const deduction = (value: unknown): bigint | null => orNull(value, (fee) => units(fee, 0n, amount));
  const cancelFee = deduction(v.cancelFee), refundFee = deduction(v.refundFee);
  check((cancelFee ?? 0n) + (refundFee ?? 0n) < amount);
  return {
    expectedReceive: units(v.expectedReceive, 1n, most),
    minReceive: units(v.minReceive, 1n, orderMinimum),
    deadline: units(v.deadline, 1n, MAX_UNIX_SECONDS),
    costs: Object.freeze({
      protocolFee: null, protocolBps: orNull(v.protocolBps, (bps) => whole(bps, 10_000)),
      nativeFee: null, solverMargin: null, operatingExpenses: null,
    }),
    refund: Object.freeze({
      recipient: sender, units: cancelFee === null || refundFee === null ? null : amount - cancelFee - refundFee,
      nativeUnits: null, opens: "after-deadline", askedBy: refundAskedBy("mayan-swift", request),
    }),
    barkFeeBps: 0,
    build: Object.freeze({ orderMinimum, auctionMode }),
  };
}

function dlnFigures(quote: unknown, asked: BridgeSessionDlnRequest, request: BridgeSessionRequest): RouteFigures {
  const { from, to, amount, sender, recipient } = request;
  // The recipient alone may cancel the order, the sender alone is refunded, and the refund is complete.
  check(carries(quote, { ...asked, barkFeeBps: 0, recovery: {
    dstChainOrderAuthorityAddress: recipient, srcAllowedCancelBeneficiary: sender, srcChainTokenRefund: amount.toString(),
  } }));
  const v = own(quote, ["dstChainTokenOutAmount", "allowedTaker", "protocolFee", "fixedNativeFee", "solverMargin",
    "operatingExpenses", "recovery"]);
  const { escrow: holder, srcChainNativeRefund } = own(v.recovery, ["escrow", "srcChainNativeRefund"]);
  const escrow = address(from.network, holder), nativeFee = digits(v.fixedNativeFee);
  const output = digits(v.dstChainTokenOutAmount);
  check(escrow !== sender && escrow !== from.token && digits(srcChainNativeRefund) === nativeFee);
  return {
    expectedReceive: output, minReceive: output, deadline: null,
    costs: Object.freeze({
      protocolFee: units(digits(v.protocolFee), 0n, amount - 1n), protocolBps: null, nativeFee,
      solverMargin: digits(v.solverMargin), operatingExpenses: digits(v.operatingExpenses),
    }),
    refund: Object.freeze({
      recipient: sender, units: amount, nativeUnits: nativeFee, opens: "any-time",
      askedBy: refundAskedBy("debridge-dln", request),
    }),
    barkFeeBps: 0,
    build: Object.freeze({ escrow, allowedTaker: orNull(v.allowedTaker, (taker) => address(to.network, taker)) }),
  };
}

function toRoute(provider: BridgeSessionProvider, request: BridgeSessionRequest, figures: RouteFigures,
  nowMs: number, freshUntilMs: number): BridgeSessionRoute {
  const { expectedReceive, minReceive, deadline } = figures;
  const expiresAtMs = deadline === null ? freshUntilMs : Math.min(freshUntilMs, Number(deadline) * 1_000);
  check(minReceive >= request.acceptAtLeast && minReceive <= expectedReceive && nowMs < expiresAtMs);
  return Object.freeze({ provider, request, ...figures, expiresAtMs });
}

/** What is saved of a transfer. `recoveryId` stands for a recovery request that may have been sent. */
interface Held {
  readonly order: BridgeSessionOrder;
  readonly transferId: string | null;
  readonly recoveryId: string | null;
}

/** JSON without bigints: units become `"#123"`. No other saved text starts with that sign. */
const encode = ({ order, transferId, recoveryId }: Held): string =>
  JSON.stringify({ version: 1, order, transferId, recoveryId },
    (_name, value: unknown) => typeof value === "bigint" ? "#" + value.toString() : value);

function decode(text: string): Held {
  const parsed: unknown = JSON.parse(text, (_name, value: unknown) =>
    typeof value === "string" && value.startsWith("#") ? digits(value.slice(1)) : value);
  const v = own(parsed, ["order", "transferId", "recoveryId"]);
  const o = own(v.order, ["id", "provider", "request", "minReceive", "deadline", "expectedRefund"]);
  const provider = PROVIDERS.find((known) => known === o.provider);
  check(provider !== undefined);
  const request = toRequest(o.request);
  const held: Held = {
    order: Object.freeze({
      id: matching(o.id, ID), provider, request,
      minReceive: units(o.minReceive, request.acceptAtLeast, mostOn(request.to.network)),
      deadline: orNull(o.deadline, (second) => units(second, 1n, MAX_UNIX_SECONDS)),
      expectedRefund: orNull(o.expectedRefund, (refund) => units(refund, 1n, request.amount)),
    }),
    transferId: orNull(v.transferId, (id) => matching(id, TRANSFER_ID)),
    recoveryId: orNull(v.recoveryId, (id) => matching(id, ID)),
  };
  check(encode(held) === text);                       // so no field is missing, extra or written differently
  return held;
}

const amountOf = ({ network, token, decimals }: BridgeSessionAsset, count: bigint): BridgeSessionAmount =>
  ({ asset: { kind: "chainAsset", assetId: token, chain: network, decimals }, units: count });

const transferOf = (order: BridgeSessionOrder, transferId: string): BridgeSessionTransfer => {
  const { provider, request, minReceive, deadline } = order;
  return {
    provider, transferId, sender: request.sender, recipient: request.recipient,
    sent: amountOf(request.from, request.amount), minimumReceived: amountOf(request.to, minReceive), deadline,
  };
};
const recoveryOffer = (order: BridgeSessionOrder, transferId: string): BridgeSessionRecoveryOffer => {
  const { provider, request, expectedRefund } = order;
  return Object.freeze({
    provider, transferId, asset: request.from, refundRecipient: request.sender, expectedRefund,
    askedBy: refundAskedBy(provider, request),
  });
};

const FIRM = ["confirmed", "finalized"];
const SEEN = ["unconfirmed", ...FIRM];
/** A delivery or a refund was seen, so nothing is left to ask for. */
const ANSWERED: readonly BridgeSessionStatus[] = ["delivering", "completed", "refunding", "refunded"];
const NO_OFFERS: readonly BridgeSessionOffer[] = Object.freeze([]);
type Step = BridgeSessionReading["steps"][number];
const stepOf = ({ steps }: BridgeSessionReading, name: StepName): Step => steps[STEPS.indexOf(name)]!;

function toStep(value: unknown, name: StepName, { request }: BridgeSessionOrder): Step {
  const v = own(value, ["step", "status", "label", "payment", "evidence"]);
  check(v.step === name);
  const status = matching(v.status, /^[a-z-]{1,40}$/);
  const observedAt = orNull(v.evidence, (evidence) => matching(own(evidence, ["observedAt"]).observedAt, SHOWN_TEXT));
  const payment = orNull(v.payment, (paid) => {
    // A payment to or from anybody else belongs to another transfer.
    const delivery = name === "destination", { asset } = amountOf(delivery ? request.to : request.from, 0n);
    const accountId = delivery ? request.recipient : request.sender;
    check(name !== "expiry" && carries(paid, { accountId, amount: { asset } }));
    const { receiptId, amount } = own(paid, ["receiptId", "amount"]);
    return Object.freeze({
      receiptId: matching(receiptId, TRANSFER_ID), units: units(own(amount, ["units"]).units, 1n, U256_MAX),
    });
  });
  check((payment !== null) === SEEN.includes(status) && (payment === null || observedAt !== null));
  return Object.freeze({ step: name, status, label: matching(v.label, SHOWN_TEXT), payment, observedAt });
}

function toReading(value: unknown, order: BridgeSessionOrder, transferId: string): BridgeSessionReading {
  check(carries(value, { transfer: transferOf(order, transferId) }));
  const v = own(value, ["status", "message", "final", "steps"]);
  const status = TIMELINE_STATUSES.find((known) => known === v.status);
  check(status !== undefined && typeof v.final === "boolean" && Array.isArray(v.steps) && v.steps.length === STEPS.length);
  const entries = own(v.steps, STEPS.map((_, at) => String(at)));
  const steps = STEPS.map((name, at) => toStep(entries[String(at)], name, order));
  const reading: BridgeSessionReading = Object.freeze({
    status, message: matching(v.message, SHOWN_TEXT), final: v.final, steps: Object.freeze(steps),
  });
  if (status === "unknown") {
    check(!v.final);
    return reading;
  }
  const source = stepOf(reading, "source"), delivery = stepOf(reading, "destination"), refund = stepOf(reading, "refund");
  check(source.payment === null || source.payment.units === order.request.amount);
  check(delivery.payment === null || delivery.payment.units >= order.minReceive);
  check(refund.payment === null || refund.payment.units <= order.request.amount);
  // This releases the transfer, so the word "final" is not enough.
  const [settled, other] = status === "completed" ? [delivery, refund] : [refund, delivery];
  check(!v.final || ((status === "completed" || status === "refunded")
    && source.status === "finalized" && settled.status === "finalized" && other.payment === null));
  return reading;
}

/** Whether the readings permit a refund: paid, not delivered, not refunded. */
function permitsRecovery(reading: BridgeSessionReading, { deadline }: BridgeSessionOrder): boolean {
  const destination = stepOf(reading, "destination"), expiry = stepOf(reading, "expiry");
  if (!FIRM.includes(stepOf(reading, "source").status) || destination.status !== "not-seen"
    || stepOf(reading, "refund").status !== "not-seen") return false;
  if (deadline === null) return reading.status === "in-transit" && expiry.status === "no-deadline";
  // A delivery side that was read too early says nothing about a delivery in the last second.
  return reading.status === "expired" && expiry.status === "passed"
    && Date.parse(destination.observedAt ?? "") >= (Number(deadline) + 1) * 1_000;
}

/** The one transfer of this session. */
interface Open {
  readonly order: BridgeSessionOrder;
  transferId: string | null;
  recoveryId: string | null;
  status: BridgeSessionStatus;
  problem: BridgeSessionProblem | null;
  timeline: BridgeSessionReading | null;
  /** Steps whose payment was confirmed in some reading. */
  proven: readonly StepName[];
  /** Whether the last reading permits a recovery. */
  recoverable: boolean;
  offer: BridgeSessionRecoveryOffer | null;
  /** The recovery request of `recoveryId`. */
  asked: "sending" | "requested" | "unknown" | null;
  /** Nothing of it can still move. */
  done: boolean;
}
const toOpen = ({ order, transferId, recoveryId }: Held): Open => ({
  order, transferId, recoveryId, status: "unknown", problem: "unresolved", timeline: null, proven: [],
  recoverable: false, offer: null, asked: recoveryId === null ? null : "unknown", done: false,
});
const finish = (at: Open, status: BridgeSessionStatus): void => {
  Object.assign(at, { status, problem: null, recoverable: false, offer: null, done: true } satisfies Partial<Open>);
};

type Fate =
  | { readonly status: "executed"; readonly transferId: string }
  | { readonly status: "not-executed" | "unknown" | "read-failed" };

/** Runs one call of a port under a time limit, even when the port ignores the signal. */
async function within<T>(ms: number, run: (signal: AbortSignal) => Promise<T>, outer?: AbortSignal): Promise<T> {
  const abort = new AbortController();
  let stop!: () => void;
  const stopped = new Promise<never>((_resolve, reject) => {
    stop = () => { reject(new Error("stopped")); abort.abort(); };
  });
  const timer = setTimeout(stop, ms);
  outer?.addEventListener("abort", stop, { once: true });
  try {
    if (outer?.aborted === true) stop();
    return await Promise.race([stopped, (async () => run(abort.signal))()]);
  } finally {
    clearTimeout(timer);
    outer?.removeEventListener("abort", stop);
  }
}

/** Reads the saved transfer first, so a session never starts beside one that it does not know.
 * Rejects with `hold-unavailable` when that fails. */
export async function openClientBridgeSession(options: BridgeSessionOptions): Promise<ClientBridgeSession> {
  const {
    read, execution, hold, userRecoverableEscrow, quoteMaxAgeMs = 30_000, readTimeoutMs = 15_000, sendTimeoutMs = 120_000,
    pollMs = 5_000, nowMs = Date.now, random = Math.random, newId = () => globalThis.crypto.randomUUID(), wait = pause,
  } = options;
  const calls: readonly unknown[] = [read?.mayanSwift, read?.debridgeDln, read?.timeline, read?.attempt, execution?.send,
    execution?.recover, hold?.read, hold?.swap, nowMs, random, newId, wait];
  if (!calls.every((call) => typeof call === "function")) throw new TypeError("expected all ports and functions");
  const delays = [quoteMaxAgeMs, readTimeoutMs, sendTimeoutMs, pollMs];
  if (!delays.every((ms) => Number.isSafeInteger(ms) && ms > 0 && ms <= LONGEST_TIMEOUT_MS)) {
    throw new TypeError("expected whole positive milliseconds");
  }
  if (!Array.isArray(userRecoverableEscrow) || !userRecoverableEscrow.every((name) => PROVIDERS.includes(name))) {
    throw new TypeError("expected the reviewed providers");
  }
  const reviewed: readonly BridgeSessionProvider[] = [...userRecoverableEscrow];

  let offers = NO_OFFERS;
  let chosen: BridgeSessionRoute | null = null;
  let quoting: AbortController | undefined;
  let open: Open | null = null;
  let saved: string | null = null;                    // the text in `hold`, as far as this session knows
  let turn: Promise<unknown> = Promise.resolve();
  let looking: Promise<BridgeSessionView> | undefined;

  const mayStart = (): boolean => open === null || (open.done && saved === null);
  const expired = ({ expiresAtMs }: BridgeSessionRoute): boolean => !(nowMs() < expiresAtMs);
  const freshId = (): string => matching(newId(), ID);
  /** One change of `open` and `hold` at a time. The wallet is asked outside, because it can take minutes. */
  const inTurn = <T>(task: () => Promise<T>): Promise<T> => {
    const mine = turn.then(task);
    turn = mine.catch(() => undefined);
    return mine;
  };

  const view = (): BridgeSessionView => {
    const status = open?.status ?? "ready", timeline = open?.timeline ?? null;
    const message = status === "unknown" ? OUTCOME_UNKNOWN
      : timeline !== null && timeline.status === status ? timeline.message
        : MESSAGES[status as keyof typeof MESSAGES] ?? OUTCOME_UNKNOWN;
    let recovery: BridgeSessionView["recovery"] = null;
    if (open !== null && !open.done && !ANSWERED.includes(status)) {
      if (open.asked !== null) recovery = Object.freeze({ status: open.asked });
      else if (open.offer !== null) recovery = Object.freeze({ status: "offered", offer: open.offer });
    }
    return Object.freeze({
      status, message, problem: open?.problem ?? null, canStart: mayStart(), offers, chosen, order: open?.order ?? null,
      transferId: open?.transferId ?? null, timeline, recovery,
    });
  };

  /** Takes over what is saved. Another tab may have changed it. */
  const load = async (): Promise<void> => {
    try {
      const text = await within(readTimeoutMs, () => hold.read());
      if (text === null) { saved = null; return; }
      check(typeof text === "string");
      const held = decode(text);
      saved = text;
      if (open?.order.id !== held.order.id) { open = toOpen(held); return; }
      open.transferId ??= held.transferId;
      if (open.recoveryId === held.recoveryId) return;
      open.recoveryId = held.recoveryId;
      open.offer = null;
      open.asked = held.recoveryId === null ? null : "unknown";
    } catch { throw new BridgeSessionError("hold-unavailable"); }
  };
  /** Saves what this session knows, or removes a finished transfer. False when that failed, or when the
   * saved text was not the expected one. What is saved then counts. */
  const sync = async (): Promise<boolean> => {
    const wanted = open === null || open.done ? null : encode(open);
    if (wanted === saved) return true;
    try {
      if (await within(readTimeoutMs, () => hold.swap(saved, wanted)) === true) { saved = wanted; return true; }
      await load();
    } catch { /* The next reading tries again. */ }
    return false;
  };

  const offerOf = async (
    provider: BridgeSessionProvider, request: BridgeSessionRequest, signal: AbortSignal,
  ): Promise<BridgeSessionOffer> => {
    const none = (reason: BridgeSessionOfferGap, detail: string | null = null): BridgeSessionOffer =>
      Object.freeze({ provider, status: "unavailable", reason, detail });
    if (!reviewed.includes(provider)) return none("escrow-not-reviewed");
    const trade = mayanTrade(request), asked = dlnRequest(request);
    // Two Solana test networks are one chain for Mayan.
    const apart = provider === "mayan-swift" ? trade.sourceChain !== trade.destinationChain : asked !== null;
    if (!apart) return none("network-pair");
    const freshUntilMs = nowMs() + quoteMaxAgeMs;     // from the question, because an answer can be slow
    let answer: unknown;
    try {
      answer = await within(readTimeoutMs, (stop): Promise<unknown> =>
        provider === "mayan-swift" ? read.mayanSwift(trade, stop) : read.debridgeDln(asked!, stop), signal);
    } catch { return none("no-answer"); }
    try {
      const { ok, status, reason, quote } = own(answer, ["ok", "status", "reason", "quote"]);
      if (provider === "mayan-swift" ? ok === false : status === "unavailable") {
        return none("refused", typeof reason === "string" && /^[a-z-]{1,40}$/.test(reason) ? reason : null);
      }
      check(provider === "mayan-swift" ? ok === true : status === "indicative");
      const figures = provider === "mayan-swift" ? mayanFigures(quote, request) : dlnFigures(quote, asked!, request);
      const route = toRoute(provider, request, figures, nowMs(), freshUntilMs);
      return Object.freeze({ provider, status: "quoted", route });
    } catch { return none("not-as-asked"); }
  };

  /** What became of a send. No clear answer means unknown. */
  const fateOf = async (at: Open, kind: BridgeSessionAttempt["kind"], id: string): Promise<Fate> => {
    let answer: unknown;
    try {
      answer = await within(readTimeoutMs, (stop) =>
        read.attempt(Object.freeze({ kind, id, order: at.order, transferId: at.transferId }), stop));
    } catch { return { status: "read-failed" }; }
    try {
      const { status, transferId, expired: over, searched } = own(answer, ["status", "transferId", "expired", "searched"]);
      if (status === "not-executed" && over === true && searched === true) return { status };
      if (status === "executed") return { status, transferId: matching(transferId, TRANSFER_ID) };
    } catch { /* Not a clear answer. */ }
    return { status: "unknown" };
  };

  /** One reading of the open transfer. */
  const observe = async (at: Open): Promise<void> => {
    const unsure = (problem: BridgeSessionProblem): void => {
      Object.assign(at, { status: "unknown", problem, recoverable: false, offer: null } satisfies Partial<Open>);
    };
    /** An order that is on no chain can stay unreadable forever, so the two proofs must count without a timeline.
     * They do not count against a payment that was confirmed. A refused timeline may show one, so it never asks. */
    const neverPaid = async (): Promise<boolean> =>
      at.proven.length === 0 && (await fateOf(at, "payment", at.order.id)).status === "not-executed";
    if (at.transferId === null) {
      const fate = await fateOf(at, "payment", at.order.id);
      if (fate.status === "not-executed") { finish(at, "not-executed"); return; }
      if (fate.status !== "executed") { unsure(fate.status === "unknown" ? "unresolved" : fate.status); return; }
      at.transferId = fate.transferId;
    }
    const { order, transferId } = at;
    let answer: unknown, reading: BridgeSessionReading;
    try {
      answer = await within(readTimeoutMs, (stop) => read.timeline(transferOf(order, transferId), stop));
    } catch {
      unsure("read-failed");
      if (await neverPaid()) finish(at, "not-executed");
      return;
    }
    try { reading = toReading(answer, order, transferId); } catch { unsure("reading-refused"); return; }
    // One node can lag behind another. A payment that was confirmed does not disappear because of that.
    if (at.proven.some((name) => stepOf(reading, name).status === "not-seen")) { unsure("reading-contradicts"); return; }
    at.proven = STEPS.filter((name) => at.proven.includes(name)
      || (stepOf(reading, name).payment !== null && FIRM.includes(stepOf(reading, name).status)));
    at.timeline = reading;
    at.status = reading.status;
    at.problem = null;
    if (reading.final) { finish(at, reading.status); return; }
    // The timeline hides a payment that does not match, so a mismatched step can stand for one.
    const noneSeen = reading.steps.every(({ status, payment }) => payment === null && status !== "mismatched");
    if (noneSeen && await neverPaid()) { finish(at, "not-executed"); return; }
    at.recoverable = permitsRecovery(reading, order);
    if (!at.recoverable) { at.offer = null; return; }
    if (at.recoveryId !== null && at.asked !== "sending") {
      const { status } = await fateOf(at, "recovery", at.recoveryId);
      if (status === "executed") at.asked = "requested";
      if (status === "not-executed") { at.recoveryId = null; at.asked = null; }
    }
    if (at.asked === null) at.offer ??= recoveryOffer(order, transferId);
  };

  const refresh = (): Promise<BridgeSessionView> => {
    // While the wallet has the order there is nothing to read, and nobody can prove that it was not sent.
    if (open === null || open.status === "sending") return Promise.resolve(view());
    return looking ??= inTurn(async () => {
      if (open !== null && !open.done) await observe(open);
      await sync();
      return view();
    }).finally(() => { looking = undefined; });
  };

  await load();
  return {
    view,
    refresh,
    async quote(input) {
      let request: BridgeSessionRequest;
      try { request = toRequest(input); } catch { throw new BridgeSessionError("invalid-request"); }
      if (!mayStart()) throw new BridgeSessionError("transfer-in-progress");
      quoting?.abort();
      const mine = quoting = new AbortController();
      open = null;
      offers = NO_OFFERS;
      chosen = null;
      const found = await Promise.all(PROVIDERS.map((provider) => offerOf(provider, request, mine.signal)));
      if (quoting !== mine) throw new BridgeSessionError("superseded");
      offers = Object.freeze(found);
      return view();
    },
    choose(provider) {
      if (!mayStart()) throw new BridgeSessionError("transfer-in-progress");
      const offer = offers.find((one) => one.provider === provider);
      if (offer?.status !== "quoted") throw new BridgeSessionError("route-unavailable");
      if (expired(offer.route)) throw new BridgeSessionError("quote-expired");
      return chosen = offer.route;
    },
    async approve(route) {
      if (!mayStart()) throw new BridgeSessionError("transfer-in-progress");
      if (chosen === null || route !== chosen) throw new BridgeSessionError("consent-needed");
      const { provider, request, minReceive, deadline, refund } = chosen;
      const mine = toOpen({
        order: Object.freeze({ id: freshId(), provider, request, minReceive, deadline, expectedRefund: refund.units }),
        transferId: null, recoveryId: null,
      });
      // From here on this consent is used up, also for a second click.
      quoting?.abort();
      quoting = undefined;
      chosen = null;
      offers = NO_OFFERS;
      mine.status = "sending";
      open = mine;
      const claimed = await inTurn(sync);
      if (open !== mine) throw new BridgeSessionError("transfer-in-progress");
      if (!claimed || expired(route)) {
        saved = encode(mine);                         // it may have been saved although the call failed
        finish(mine, "not-sent");
        await inTurn(sync);
        throw new BridgeSessionError(claimed ? "quote-expired" : "hold-unavailable");
      }
      let answer: unknown;
      try {
        answer = await within(sendTimeoutMs, (stop) => execution.send(Object.freeze({ id: mine.order.id, route }), stop));
      } catch { /* Nobody knows whether it was sent. */ }
      await inTurn(async () => {
        mine.status = "unknown";
        try {
          const { status, transferId } = own(answer, ["status", "transferId"]);
          if (status === "not-sent") finish(mine, "not-sent");
          else if (status === "sent") {
            mine.transferId = matching(transferId, TRANSFER_ID);
            mine.status = "awaiting-source";
            mine.problem = null;
          }
        } catch { /* It stays unknown. */ }
        await sync();
      });
      return view();
    },
    async *follow(signal) {
      let failures = 0;
      while (!signal.aborted) {
        const now = await refresh();
        yield now;
        if (now.canStart) return;
        failures = now.problem === null ? 0 : failures + 1;
        await wait(failures === 0 ? pollMs : Math.max(pollMs, reconnectDelayMs({ failures }, random)), signal);
      }
    },
    async recover(offer) {
      const at = open;
      if (at === null || at.offer === null || offer !== at.offer) throw new BridgeSessionError("recovery-not-permitted");
      const id = freshId();
      at.offer = null;                                // a second click finds no offer
      at.asked = "sending";
      const refusal = await inTurn(async (): Promise<BridgeSessionErrorCode | null> => {
        if (!at.done) await observe(at);
        if (open === at && at.recoverable) {
          at.recoveryId = id;
          if (await sync()) return null;
          // Another tab asked first, or it has settled this transfer.
          if (open !== at || at.recoveryId !== id) return "recovery-not-permitted";
          at.recoveryId = null;
          at.asked = null;
          return "hold-unavailable";
        }
        at.asked = null;
        await sync();
        return "recovery-not-permitted";
      });
      if (refusal !== null) throw new BridgeSessionError(refusal);
      const { order } = at, { transferId, refundRecipient } = offer;
      let answer: unknown;
      try {
        answer = await within(sendTimeoutMs, (stop) =>
          execution.recover(Object.freeze({ id, order, transferId, refundRecipient }), stop));
      } catch { /* Nobody knows whether it was sent. */ }
      await inTurn(async () => {
        if (at.done) return;                          // a refund or a delivery became final in the meantime
        at.asked = "unknown";
        try {
          const { status } = own(answer, ["status"]);
          if (status === "sent") at.asked = "requested";
          else if (status === "not-sent") {
            at.recoveryId = null;
            at.asked = null;
            if (at.recoverable) at.offer = recoveryOffer(order, transferId);
          }
        } catch { /* It stays unknown. */ }
        await sync();
      });
      return view();
    },
  };
}
