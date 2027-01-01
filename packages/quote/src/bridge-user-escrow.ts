import type { BridgeMayanQuote, BridgeMayanTrade, BridgeQuoteNetwork } from "./bridge-quote-select.js";
import { address, check, fields, units, type DeBridgeDlnQuote } from "./debridge-dln-quote.js";
import { claimReady, expectedOrder, observe, type DeBridgeDlnStatusEvidence } from "./debridge-dln-status.js";

/** Host records for one test order. Use the original wallets, never the active wallet by default.
 * Pin the order ID independently of any provider tracking ID. Times use whole Unix seconds. */
type Identity = Readonly<{
  orderId: string; sourceNetwork: BridgeQuoteNetwork; destinationNetwork: BridgeQuoteNetwork;
  owner: string; recipient: string; recoveryAuthority: string; refundRecipient: string;
}>;
export type BridgeEscrowInput = Identity & Readonly<{ quotedAt: number } & (
  | { provider: "mayan-swift"; quote: BridgeMayanQuote }
  /** Verify the maker nonce independently alongside the creation ID. */
  | { provider: "debridge-dln"; quote: DeBridgeDlnQuote; makerOrderNonce: number }
)>;

export type BridgeEscrowTerms = Identity & Readonly<{
  quotedAt: number;
  recoverableBy: "user"; method: "deadline-refund" | "destination-cancel";
  escrow: string | null; allowedTaker: string | null; deadline: bigint | null;
  sourceToken: string; amount: bigint; destinationToken: string; minReceive: bigint;
  refundUnits: bigint; nativeRefundUnits: bigint | null;
  signable: false; barkFeeBps: 0;
} & (
  | { provider: "mayan-swift" }
  | { provider: "debridge-dln"; makerOrderNonce: number; giveUnits: bigint }
)>;

export interface BridgeEscrowEvidence extends Partial<DeBridgeDlnStatusEvidence> {
  /** Supply checkBridgeTrade from venues for Swift routes involving Solana.
   * It checks canonical public keys, native placeholders and wallet curve membership. */
  readonly checkBridgeTrade?: (input: unknown) =>
    { readonly ok: true; readonly trade: BridgeMayanTrade } | { readonly ok: false; readonly field: string };
  /** Independent local review, repeated for every reading. Verify the original user's control of both
   * wallets, the test deployment, the order binding and exclusive same-token recovery.
   * Refuse Bark control, unreviewed validator dependencies and uncertainty. */
  readonly review: (terms: BridgeEscrowTerms) => "user-recoverable" | "bark" | "unknown";
  /** The latest record from the host, independent of the reading. Reserve "new" for first issuance.
   * Lost, evicted or conflicting history is "unknown". Serialize updates per order. */
  readonly previous: BridgeEscrowRecord | "new" | "unknown";
}

/** Host-verified source credit, separate from the provider's report. */
export type BridgeRefundReceipt = Readonly<{
  provider: BridgeEscrowTerms["provider"]; orderId: string; network: BridgeQuoteNetwork;
  token: string; recipient: string; units: bigint; nativeUnits: bigint | null; final: true;
}>;

/** A complete independent reading for a funded order. Take observedAt before reading.
 * Swift uses normalized host findings and destination chain time. DLN uses the full order response.
 * Supply null for an absent credit only after checking the source. */
export type BridgeEscrowReading = Readonly<{
  terms: BridgeEscrowTerms; observedAt: number; refund: BridgeRefundReceipt | null;
} & (
  | { status: "unfilled" | "filled" | "refunded" | "unknown"; chainTime: bigint }
  | { status: unknown; chainTime: null }
)>;

export type BridgeEscrowRecord = Readonly<{
  terms: BridgeEscrowTerms; observedAt: number | null; staleAt: number | null;
  checkedAt: number | null; chainTime: bigint | null;
} & (
  | { state: "quoted" | "submitted" | "filled" | "refunded" | "unknown"; action: null }
  | { state: "refundable"; action: "deadline-refund" | "cancel" | "claim" }
)>;

const chains: Record<BridgeQuoteNetwork, string> = {
  "solana:devnet": "solana", "solana:localnet": "solana", "solana:testnet": "solana",
  "eip155:11155111": "ethereum", "eip155:97": "bnb", "eip155:421614": "arbitrum",
  "eip155:84532": "base", "eip155:998": "hyperevm",
};
const maxSecond = 253_402_300_799;
const second = (n: unknown): n is number => typeof n === "number" && Number.isInteger(n) && n >= 0 && n <= maxSecond;
const network = (n: unknown): n is BridgeQuoteNetwork => typeof n === "string" && Object.hasOwn(chains, n);

function accountOn(chain: string, value: unknown): string {
  if (chain !== "solana") {
    const account = address(value);
    check(account !== "0x" + "e".repeat(40));
    return account;
  }
  check(typeof value === "string" && /^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(value) && !/^1+$/.test(value));
  return value;
}

function swiftTerms(raw: unknown, user: Identity, quotedAt: number, checkTrade: BridgeEscrowEvidence["checkBridgeTrade"]) {
  const quote = fields(raw, [
    "provider", "trade", "expectedReceive", "minReceive", "deadline", "cancelFee", "refundFee", "barkFeeBps",
    "signable", "orderMinimum", "auctionMode", "protocolBps", "refundToken", "recipientCheck", "refundCheck",
  ]);
  const { deadline, cancelFee, refundFee, expectedReceive, minReceive } = quote;
  check(quote.provider === "mayan-swift" && quote.barkFeeBps === 0 && quote.signable === false);
  check(!("refundToken" in quote) || quote.refundToken === null);
  check(!("refundCheck" in quote) || quote.refundCheck === "not-verified-by-quote");
  check(!("recipientCheck" in quote) || quote.recipientCheck === "not-reported");
  check(!("auctionMode" in quote) || quote.auctionMode === 2 || quote.auctionMode === 3);
  check(!("protocolBps" in quote) || quote.protocolBps === null || (second(quote.protocolBps) && quote.protocolBps <= 10_000));
  check(typeof deadline === "bigint" && deadline > quotedAt && deadline <= maxSecond);
  const trade = fields(quote.trade, [
    "sourceChain", "destinationChain", "sourceToken", "destinationToken", "sourceDecimals", "destinationDecimals",
    "amount", "owner", "recipient", "slippageBps", "minReceive",
  ]);
  const { amount, sourceChain, destinationChain, slippageBps } = trade;
  check(sourceChain === chains[user.sourceNetwork] && destinationChain === chains[user.destinationNetwork]);
  check(sourceChain !== destinationChain && user.recoveryAuthority === user.owner);
  if (sourceChain === "solana" || destinationChain === "solana") {
    check(typeof checkTrade === "function");
    const verified = fields(checkTrade(Object.freeze(trade)), ["ok", "field", "trade"]);
    check(verified.ok === true && !("field" in verified));
    matches(verified.trade, trade);
  }
  check(accountOn(sourceChain, trade.owner) === user.owner && accountOn(destinationChain, trade.recipient) === user.recipient);
  const sourceToken = accountOn(sourceChain, trade.sourceToken);
  const destinationToken = accountOn(destinationChain, trade.destinationToken);
  check(user.owner !== sourceToken && user.recipient !== destinationToken);
  check(second(trade.sourceDecimals) && trade.sourceDecimals <= 38);
  check(second(trade.destinationDecimals) && trade.destinationDecimals <= 38);
  check(second(slippageBps) && slippageBps <= 500);
  const limit = (chain: string) => 1n << (chain === "solana" ? 64n : 256n);
  check(typeof amount === "bigint" && amount > 0n && amount < limit(sourceChain));
  check(typeof trade.minReceive === "bigint" && trade.minReceive > 0n);
  check(typeof minReceive === "bigint" && minReceive >= trade.minReceive);
  check(typeof expectedReceive === "bigint" && expectedReceive >= minReceive && expectedReceive < limit(destinationChain));
  check(!("orderMinimum" in quote) || (typeof quote.orderMinimum === "bigint" && quote.orderMinimum >= minReceive
    && quote.orderMinimum <= expectedReceive));
  check(typeof cancelFee === "bigint" && cancelFee >= 0n && typeof refundFee === "bigint" && refundFee >= 0n);
  // EVM Swift stores at most eight decimals in a uint64.
  let grid = 1n;
  if (sourceChain !== "solana") {
    for (let digit = 8; digit < trade.sourceDecimals; digit++) grid *= 10n;
  }
  const stored = amount / grid;
  check(stored < (1n << 64n));
  const refundUnits = stored * grid - cancelFee - refundFee;
  check(refundUnits > 0n);
  return { provider: "mayan-swift" as const, method: "deadline-refund" as const, escrow: null, allowedTaker: null,
    deadline, sourceToken, amount, destinationToken,
    minReceive, refundUnits, nativeRefundUnits: null };
}

function dlnTerms(order: DlnBinding["expected"], user: Identity) {
  const { route, escrow, pin, take } = order;
  check("eip155:" + route.srcChainId === user.sourceNetwork && "eip155:" + route.dstChainId === user.destinationNetwork);
  check(route.srcChainOrderAuthorityAddress === user.owner && route.dstChainTokenOutRecipient === user.recipient);
  check(user.recoveryAuthority === user.recipient);
  const amount = units(route.srcChainTokenInAmount);
  return { provider: "debridge-dln" as const, makerOrderNonce: order.makerOrderNonce, giveUnits: order.give,
    method: "destination-cancel" as const, escrow, allowedTaker: order.taker, deadline: null, sourceToken: route.srcChainTokenIn,
    amount, destinationToken: route.dstChainTokenOut, minReceive: take, refundUnits: amount, nativeRefundUnits: pin.fixedNativeFee };
}

function matches(value: unknown, expected: object): void {
  const actual = fields(value, Object.keys(expected));
  for (const [key, wanted] of Object.entries(expected)) check(actual[key] === wanted);
}

function checkReceipt(value: unknown, terms: BridgeEscrowTerms): void {
  matches(value, {
    provider: terms.provider, orderId: terms.orderId, network: terms.sourceNetwork, token: terms.sourceToken,
    recipient: terms.owner, units: terms.refundUnits, nativeUnits: terms.nativeRefundUnits, final: true,
  } satisfies BridgeRefundReceipt);
}

/** Recheck the prior snapshot and its time bounds. */
function priorRecord(value: unknown, terms: BridgeEscrowTerms, now: number) {
  const prior = fields(value, ["terms", "state", "action", "observedAt", "checkedAt", "chainTime", "staleAt"]);
  matches(prior.terms, terms);
  const { state, action, observedAt, checkedAt, chainTime, staleAt } = prior;
  check(second(observedAt) && second(checkedAt) && terms.quotedAt <= observedAt && observedAt <= checkedAt && checkedAt <= now);
  const { deadline } = terms;
  if (state === "quoted") {
    check(observedAt === terms.quotedAt && chainTime === null && action === null);
    check(staleAt === quoteExpiry(terms) && checkedAt < staleAt);
  } else {
    check(state === "submitted" || state === "filled" || state === "refundable" || state === "refunded");
    if (deadline === null) {
      check(chainTime === null && (state === "refundable" ? action === "cancel" || action === "claim" : action === null));
    } else {
      check(typeof chainTime === "bigint" && chainTime >= 0n && chainTime <= checkedAt);
      check(state === "refundable" ? action === "deadline-refund" : action === null);
      if (state !== "filled") check((state === "submitted") === (chainTime <= deadline));
    }
    check(staleAt === Math.min(observedAt, Number(chainTime ?? observedAt)) + 60 && checkedAt < staleAt);
  }
  return { state, action, observedAt, checkedAt, chainTime };
}

function quoteExpiry(terms: BridgeEscrowTerms): number {
  return Math.min(terms.quotedAt + 30, Number(terms.deadline ?? maxSecond));
}

/** Check one reading against the original quote and prior record.
 * Pass null as the reading only for a new quote. Null output refuses the order or authority.
 * An unknown record requires separate reconciliation. No reading can reopen it.
 * Discard snapshots at staleAt or on the next read. */
export function recordBridgeUserEscrow(
  input: BridgeEscrowInput, evidence: BridgeEscrowEvidence, now: number, reading: BridgeEscrowReading | null,
): BridgeEscrowRecord | null {
  try {
    const data = fields(input, [
      "provider", "quote", "orderId", "sourceNetwork", "destinationNetwork", "owner", "recipient",
      "recoveryAuthority", "refundRecipient", "quotedAt", "makerOrderNonce",
    ]);
    const { provider, quote, orderId, sourceNetwork, destinationNetwork, owner, recipient,
      recoveryAuthority, refundRecipient, quotedAt, makerOrderNonce } = data;
    check(second(now) && second(quotedAt) && quotedAt <= now);
    check(provider === "mayan-swift" || provider === "debridge-dln");
    check(network(sourceNetwork) && network(destinationNetwork));
    check(typeof orderId === "string" && /^[0-9A-Za-z_.:-]{1,128}$/.test(orderId));
    check(typeof owner === "string" && typeof recipient === "string" && typeof recoveryAuthority === "string");
    check(refundRecipient === owner);
    const user = { orderId, sourceNetwork, destinationNetwork, owner, recipient, recoveryAuthority, refundRecipient };
    const { review, account, claim, previous, checkBridgeTrade } = fields(evidence,
      ["review", "account", "claim", "previous", "checkBridgeTrade"]) as unknown as BridgeEscrowEvidence;
    check(typeof review === "function");
    let dln: DlnBinding | null = null;
    if (provider === "debridge-dln") {
      check(typeof makerOrderNonce === "number" && Number.isSafeInteger(makerOrderNonce) && makerOrderNonce >= 0);
      check(typeof account === "function" && (claim === undefined || typeof claim === "function"));
      const expected = expectedOrder({ orderId, quote: quote as DeBridgeDlnQuote }, "devnet", account);
      check(expected.orderId === orderId);
      dln = { expected: { ...expected, makerOrderNonce }, evidence: { account, claim } };
    } else check(!("makerOrderNonce" in data));
    const terms: BridgeEscrowTerms = Object.freeze({
      ...user, quotedAt, recoverableBy: "user", signable: false, barkFeeBps: 0,
      ...(dln ? dlnTerms(dln.expected, user) : swiftTerms(quote, user, quotedAt, checkBridgeTrade)),
    });
    check(review(terms) === "user-recoverable");
    if (previous === "new") {
      const staleAt = quoteExpiry(terms);
      check(reading === null && now < staleAt);
      return Object.freeze({ terms, state: "quoted", action: null, observedAt: quotedAt, checkedAt: now, chainTime: null, staleAt });
    }
    return applyReading(terms, dln, previous, reading, now);
  } catch {
    return null;
  }
}

type DlnBinding = {
  expected: ReturnType<typeof expectedOrder> & { makerOrderNonce: number };
  evidence: DeBridgeDlnStatusEvidence;
};

function applyReading(
  terms: BridgeEscrowTerms, dln: DlnBinding | null, previous: unknown, reading: unknown, now: number,
): BridgeEscrowRecord {
  try {
    const prior = priorRecord(previous, terms, now);
    const { terms: observed, observedAt, status, chainTime, refund } =
      fields(reading, ["terms", "observedAt", "status", "chainTime", "refund"]);
    check(second(observedAt) && observedAt <= now && now - observedAt < 60);
    check(observedAt >= prior.checkedAt && (prior.state === "quoted" || observedAt > prior.observedAt));
    matches(observed, terms);
    const { deadline } = terms;
    let state: "submitted" | "filled" | "refunded" | "refundable";
    let action: BridgeEscrowRecord["action"] = null;
    if (dln) {
      check(chainTime === null);
      const result = observe(status, dln.expected, dln.evidence);
      if (result.status === "open" || result.status === "fulfilled" || result.providerStatus === "ClaimedOrderCancel") {
        check(!claimReady(dln.expected, dln.evidence));
      }
      // A submitted cancellation may still be in flight.
      if (result.status === "open" || result.status === "fulfilled") {
        check(prior.state !== "submitted" && prior.action !== "claim");
      }
      if (result.status === "open") {
        state = "refundable";
        action = "cancel";
      } else if (result.status === "claimable-by-user") {
        state = "refundable";
        action = "claim";
      } else if (result.status === "fulfilled") {
        state = "filled";
      } else {
        state = result.providerStatus === "ClaimedOrderCancel" ? "refunded" : "submitted";
      }
    } else {
      check(deadline !== null && typeof chainTime === "bigint" && chainTime >= (prior.chainTime ?? 0n));
      check(chainTime <= now && chainTime > now - 60);
      if (status === "filled") {
        check(prior.state !== "refundable");
        state = "filled";
      } else if (status === "unfilled") {
        state = chainTime > deadline ? "refundable" : "submitted";
        if (state === "refundable") action = "deadline-refund";
      } else {
        check(status === "refunded" && chainTime > deadline);
        state = "refunded";
      }
    }
    if (prior.state === "filled" || prior.state === "refunded") check(state === prior.state);
    if (state === "refunded") checkReceipt(refund, terms);
    else check(refund === null);
    const staleAt = Math.min(observedAt, Number(chainTime ?? observedAt)) + 60;
    const snapshot = { terms, observedAt, checkedAt: now, chainTime, staleAt };
    if (state === "refundable") {
      check(action !== null);
      return Object.freeze({ ...snapshot, state, action });
    }
    return Object.freeze({ ...snapshot, state, action: null });
  } catch {
    return Object.freeze({ terms, state: "unknown", action: null, observedAt: null, checkedAt: null,
      chainTime: null, staleAt: null });
  }
}
