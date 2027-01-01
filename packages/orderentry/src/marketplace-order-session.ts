/**
 * One marketplace order, from an approved buy or sell ticket to its final result. Devnet only.
 *
 * Show `confirmation`, then pass that same object to `submit`. That call is the user's approval. It counts
 * once, for the terms, wallet and transaction shown. A changed or expired quote needs a new session.
 * Once the wallet is asked, only its clear refusal or a finalized result ends the order. Anything else is
 * unknown: `reconcile` reads the result, and nothing signs or sends again.
 * The session holds no key, timer or stored record. Ports set their own deadlines and must not retry.
 */
import { OrderEntry, OrderEntryError } from "./entry.js";
import { feePreview, type CostAmount, type FeePreview, type FeePreviewInput } from "./fee-preview.js";
import { BASE58, readMarketQuote, type MarketBuyTicket, type MarketQuote } from "./market-buy-ticket.js";

type Terms = MarketQuote & { readonly barkFeeBps: 0n };
/** What is read of a `MarketSellTicket` (@bark/launch). Its amounts are decimal base units. */
export type MarketplaceSellTicket = Pick<MarketQuote, "network" | "requestId" | "tokenMint" | "quoteMint"> & {
  readonly unsigned: true; readonly side: "sell"; readonly amount: string; readonly barkFeeBps: 0;
  readonly quote: Pick<MarketQuote, "state" | "quotedAt" | "expiresAt"> & { readonly expectedOutput: string; readonly worstOutput: string };
};
export interface MarketplaceOrderInput {
  /** The user's wallet. It pays the network fee and is the only signer. */
  readonly owner: string;
  readonly ticket: MarketBuyTicket | MarketplaceSellTicket;
  /** Unsigned legacy or v0 wire bytes built for this ticket, and the last height at which they can land. */
  readonly transaction: Uint8Array;
  readonly lastValidBlockHeight: bigint;
  /** Its costs. A venue fee may be unknown. The network fee and the rent may not. */
  readonly fees: FeePreviewInput;
}
/** What to show. `amount` of `spendMint` leaves the wallet, and at least `minOut` of `receiveMint` arrives. */
export type MarketplaceOrderConfirmation = Terms & {
  readonly owner: string; readonly spendMint: string; readonly receiveMint: string;
  readonly slippageBps: number; readonly fees: FeePreview; readonly sentence: string;
};
/** What the host saves. `id` spells out the approved terms, so one ticket always has one id. */
export type MarketplaceOrderAttempt = Omit<Terms, "state" | "totalLamports" | "lastValidBlockHeight"> & {
  readonly id: string; readonly owner: string; readonly slippageBps: number; readonly signature: string | null;
};
/** Why a check or its release said no. Without a `status` or `reason`, it counts as a refusal of the transaction. */
type CheckRefusal = { readonly ok: false; readonly status?: "refused" | "unavailable"; readonly reason?: string };
export interface MarketplaceOrderPorts {
  readonly wallet: {
    /** "declined" only when the wallet reports clearly that it has not signed anything. */
    signTransaction(request: { readonly owner: string; readonly network: "devnet"; readonly transaction: Uint8Array }):
      Promise<{ readonly status: "declined" } | { readonly status: "signed"; readonly transaction: Uint8Array }>;
  };
  readonly transport: {
    getGenesisHash(): Promise<string>;
    getBlockHeight(): Promise<bigint>;
    /** Sends once and returns the transaction id. */
    sendTransaction(signed: Uint8Array): Promise<string>;
    /** Finalized evidence only. `confirmDevnetSend` (@bark/frontier-settlement) answers in this form. */
    confirm(signature: string): Promise<{ readonly outcome: "unknown" } | { readonly outcome: "confirmed" | "failed"; readonly slot: number }>;
  };
  readonly attempts: {
    /** One atomic, durable step. True only for the first claim of an id, across sessions and restarts. */
    claim(attempt: MarketplaceOrderAttempt): Promise<boolean>;
    /** Saves the same attempt with its signature, before the send. */
    signed(attempt: MarketplaceOrderAttempt): Promise<void>;
  };
  /** `gateTradeSimulation` (@bark/simulate), with the programs, fees and pools of the route filled in. */
  check(request: { readonly trade: Terms; readonly wallet: string; readonly transaction: Uint8Array }):
    Promise<CheckRefusal | { readonly ok: true; release(use: { readonly transaction: Uint8Array; readonly wallet: string;
      readonly genesisHash: string }): CheckRefusal | { readonly ok: true; readonly transaction: Uint8Array } }>;
  now(): number; // Unix seconds.
}

const unknown = (why: string) => ["unknown", "Outcome unknown. Don't retry. " + why] as const;
/** Every step of an order with its status and text. All labels come from this table. */
const STEPS = {
  "ready": ["ready", "Ready for your approval. Nothing is signed."],
  "checking": ["checking", "Checking the order. Nothing is signed."],
  "signing": ["signing", "Waiting for your wallet."],
  "signed": ["signed", "Signed. Bark has not sent it yet."],
  "sending": ["sending", "Sending to Solana devnet. Don't send it again."],
  "submitted": ["submitted", "Sent to Solana devnet. There is no final result yet. Don't send it again."],
  "confirmed": ["confirmed", "Confirmed. The transaction succeeded on Solana devnet and is final. Its amounts are not checked here."],
  "failed": ["failed", "Failed. The transaction failed on Solana devnet and is final. A network fee may have been charged."],
  "expired": ["expired", "The quote expired. Nothing was signed. A new quote needs a new approval."],
  "cancelled": ["rejected", "Cancelled. Nothing was signed."],
  "declined": ["rejected", "Declined in your wallet. Nothing was signed."],
  "wrong-network": ["rejected", "Not sent. The endpoint is not Solana devnet."],
  "transaction-refused": ["rejected", "Not sent. The transaction was not matched with the approved order."],
  "check-unavailable": ["rejected", "Not sent. A check before signing gave no usable answer."],
  "approval-used": ["rejected", "Not sent again. This approval was already used. Look at the earlier order."],
  "wallet-unanswered": unknown("The wallet gave no clear answer and may have signed."),
  "wallet-changed-order": unknown("The wallet returned another transaction. Bark did not send it."),
  "signed-not-sent": unknown("The quote expired or a check failed after signing. Bark did not send the order, but the wallet may have."),
  "send-unanswered": unknown("The send gave no clear answer."),
  "no-final-result": unknown("No final result is known yet."),
} as const;
type Step = keyof typeof STEPS;
/** `reason` is a stable code for the step. `message` is its English text. Only final results have a `slot`. */
export type MarketplaceOrderView = MarketplaceOrderAttempt & {
  readonly status: (typeof STEPS)[Step][0]; readonly reason: Step; readonly message: string; readonly slot: number | null; readonly retry: false;
};
const DEVNET_GENESIS = "EtWTRABZaYq6iMfeYKouRu166VU2xqa1wcaWoxPkrZBG";
const MESSAGE_AT = 65; // After the signature count and one signature.
function need(condition: unknown, message: string): asserts condition {
  if (!condition) throw new OrderEntryError(message);
}
function copyBytes(value: unknown): Uint8Array {
  need(ArrayBuffer.isView(value) && value instanceof Uint8Array, "transaction bytes are missing");
  return new Uint8Array(value);
}
const sameFrom = (start: number, a: Uint8Array, b: Uint8Array) => a.length === b.length && a.every((byte, at) => at < start || byte === b[at]);
function base58(bytes: Uint8Array): string {
  let zeros = 0, text = "", value = bytes.reduce((sum, byte) => sum * 256n + BigInt(byte), 0n);
  while (bytes[zeros] === 0) zeros++;
  for (; value > 0n; value /= 58n) text = BASE58[Number(value % 58n)] + text;
  return "1".repeat(zeros) + text;
}
/** The fee payer, or null unless it is the only signer and the slot is empty. */
function unsignedPayer(bytes: Uint8Array): string | null {
  const header = bytes[MESSAGE_AT] === 0x80 ? MESSAGE_AT + 1 : MESSAGE_AT;
  const unsigned = bytes[0] === 1 && bytes[header] === 1 && !bytes.subarray(1, MESSAGE_AT).some(Boolean);
  return unsigned && bytes.length >= header + 36 && bytes.length <= 1232 ? base58(bytes.subarray(header + 4, header + 36)) : null;
}
function freeze<T>(value: T): T {
  if (value !== null && typeof value === "object") Object.values(Object.freeze(value)).forEach(freeze);
  return value;
}
function units(text: unknown): bigint {
  need(typeof text === "string" && /^[1-9]\d{0,19}$/.test(text), "a sell needs whole positive base units");
  return BigInt(text);
}
function lamports(cost: CostAmount): bigint {
  need(cost.status === "observed" || cost.status === "configured", "the network fee and the rent must be known");
  return cost.units;
}
/** Both tickets in one form. Refuses a transaction that costs more than an approved buy ticket. */
function readTicket(ticket: MarketBuyTicket | MarketplaceSellTicket, totalLamports: bigint, lastValidBlockHeight: bigint): Terms {
  if (ticket.side === "buy") {
    const terms = readMarketQuote(ticket, "buy");
    need(ticket.status === "unsigned", "an unsigned ticket is required");
    need(totalLamports <= terms.totalLamports, "the transaction costs more than the approved ticket");
    return lastValidBlockHeight < terms.lastValidBlockHeight ? { ...terms, lastValidBlockHeight } : terms;
  }
  need(ticket.unsigned === true, "an unsigned ticket is required");
  const { quote: { state, quotedAt, expiresAt, expectedOutput, worstOutput }, amount, barkFeeBps, ...rest } = ticket;
  return readMarketQuote({ ...rest, state, quotedAt, expiresAt, totalLamports, lastValidBlockHeight, amount: units(amount),
    expectedOut: units(expectedOutput), minOut: units(worstOutput), barkFeeBps: barkFeeBps === 0 ? 0n : barkFeeBps }, "sell");
}
/** The id leaves out the transaction and its costs, so a rebuilt transaction cannot reuse an approval. */
function newAttempt(source: Omit<MarketplaceOrderAttempt, "id" | "barkFeeBps">): MarketplaceOrderAttempt {
  const { owner, network, side, requestId, quoteMint, tokenMint, amount, expectedOut, minOut, slippageBps, quotedAt, expiresAt, signature } = source;
  const terms = { owner, network, side, requestId, quoteMint, tokenMint, amount, expectedOut, minOut, slippageBps, quotedAt, expiresAt };
  const id = JSON.stringify(Object.values(terms).map(term => typeof term === "bigint" ? term + "n" : term));
  return Object.freeze({ id, ...terms, barkFeeBps: 0n, signature });
}

function follow(attempt: MarketplaceOrderAttempt, transport: Pick<MarketplaceOrderPorts["transport"], "confirm">, step: Step) {
  let slot: number | null = null;
  let reading: Promise<MarketplaceOrderView> | undefined;
  const view = (): MarketplaceOrderView =>
    Object.freeze({ ...attempt, status: STEPS[step][0], reason: step, message: STEPS[step][1], slot, retry: false });
  // A final result stays. A late or older answer cannot move the order back.
  const move = (next: Step, signed = attempt): MarketplaceOrderView => {
    if (step !== "confirmed" && step !== "failed") [step, attempt] = [next, signed];
    return view();
  };
  const read = async (signature: string): Promise<MarketplaceOrderView> => {
    try {
      const { outcome, slot: at }: { outcome: string; slot?: number } = await transport.confirm(signature);
      if ((outcome === "confirmed" || outcome === "failed") && at !== undefined && Number.isSafeInteger(at) && at >= 0) {
        slot = at;
        return move(outcome);
      }
    } catch { /* A failed read proves nothing. Its error can hold an endpoint credential. */ }
    return move("no-final-result");
  };
  /** Reads the result of a sent order once. Finality takes some seconds. Never signs or sends. */
  const reconcile = async (): Promise<MarketplaceOrderView> => {
    const { status, signature } = view();
    if (signature === null || !["sending", "submitted", "unknown"].includes(status)) return view();
    return reading ??= read(signature).finally(() => { reading = undefined; });
  };
  return { view, move, reconcile };
}

export type MarketplaceOrderSession = ReturnType<typeof openMarketplaceOrder>;
/** Opens an order for the user's review. Throws if ticket, transaction and costs do not fit together. */
export function openMarketplaceOrder(input: MarketplaceOrderInput, ports: MarketplaceOrderPorts) {
  const { owner, ticket, transaction, lastValidBlockHeight } = input;
  const { wallet, transport, attempts } = ports;
  need([ports.check, ports.now, wallet?.signTransaction, transport?.getGenesisHash, transport?.getBlockHeight, transport?.sendTransaction,
    transport?.confirm, attempts?.claim, attempts?.signed].every(port => typeof port === "function"), "a marketplace order needs every port");
  const unsigned = copyBytes(transaction);
  need(unsignedPayer(unsigned) === owner, "the owner must be the only signer of an unsigned transaction");
  const costs = structuredClone(input.fees);
  const fees = feePreview(costs);
  need(fees.cluster === "devnet" && typeof lastValidBlockHeight === "bigint", "devnet costs and a last valid block height are required");
  const terms = Object.freeze(readTicket(structuredClone(ticket), lamports(costs.networkFee) + lamports(costs.rentDeposit), lastValidBlockHeight));
  const { side, amount, quoteMint, tokenMint } = terms;
  need(typeof amount === "bigint" && amount > 0n && amount < 1n << 64n, "the amount must be a positive u64");
  const entry = new OrderEntry();
  entry.receiveQuote(terms, entry.requestQuote());
  const quoted = entry.previewQuote();
  const [spendMint, receiveMint] = side === "buy" ? [quoteMint, tokenMint] : [tokenMint, quoteMint];
  const confirmation: MarketplaceOrderConfirmation = freeze({
    ...terms, owner, spendMint, receiveMint, slippageBps: quoted.slippageBps, fees,
    sentence: `${side} on devnet: spend ${amount} base units of ${spendMint} for ${receiveMint}, ${quoted.sentence} for fees and rent; ${fees.sentence}`,
  });
  const attempt = newAttempt({ ...confirmation, signature: null });
  const order = follow(attempt, transport, "ready");
  const close = (step: Step): MarketplaceOrderView => {
    entry.cancel(); // Throws once the wallet was asked.
    return order.move(step);
  };
  /** Why the quote cannot be used now, or null. An unusable clock is no proof of freshness. */
  const late = (): "expired" | "check-unavailable" | null => {
    const now = ports.now();
    if (!Number.isSafeInteger(now) || now < terms.quotedAt) return "check-unavailable";
    return now >= terms.expiresAt ? "expired" : null;
  };
  /** A check that did not run, or whose answer is too old, says nothing about the transaction. */
  const refused = ({ status, reason }: CheckRefusal): Step =>
    status === "unavailable" || reason === "expired" || reason === "clock-unusable" ? late() ?? "check-unavailable" : "transaction-refused";
  const view = (): MarketplaceOrderView => {
    const ended = order.view().status === "ready" ? late() : null;
    return ended === null ? order.view() : close(ended);
  };
  /** The approval. Resolves once the order is sent or over. A second use throws. */
  async function submit(shown: MarketplaceOrderConfirmation): Promise<MarketplaceOrderView> {
    need(order.view().status === "ready", "this approval was already used or has ended");
    need(shown === confirmation, "approve the exact confirmation of this order");
    if (view().status !== "ready") return order.view();
    order.move("checking"); // Before the first await, so a concurrent call is refused.
    let onError: Step = "check-unavailable"; // What an error means in the current phase.
    try {
      if (await transport.getGenesisHash() !== DEVNET_GENESIS) return close("wrong-network");
      const checked = await ports.check({ trade: terms, wallet: owner, transaction: unsigned.slice() });
      if (checked.ok !== true) return close(refused(checked));
      if (await attempts.claim(attempt) !== true) return close("approval-used");
      const height = await transport.getBlockHeight();
      const released = checked.release({ transaction: unsigned.slice(), wallet: owner, genesisHash: DEVNET_GENESIS });
      if (released.ok !== true) return close(refused(released));
      if (!sameFrom(0, copyBytes(released.transaction), unsigned)) return close("transaction-refused");
      const ended = late();
      if (ended !== null) return close(ended);
      entry.beginSigning(height, quoted); // Checks the block height. No await may follow before the wallet.
      onError = "wallet-unanswered";
      order.move("signing");
      const { status, transaction: reply }: { status: string; transaction?: Uint8Array } =
        await wallet.signTransaction({ owner, network: "devnet", transaction: unsigned.slice() });
      if (status === "declined") entry.markSigningDeclined();
      if (status !== "signed") return order.move(status === "declined" ? "declined" : "wallet-unanswered");
      const signed = copyBytes(reply);
      const slot = signed.subarray(1, MESSAGE_AT);
      if (signed[0] !== 1 || !slot.some(Boolean) || !sameFrom(MESSAGE_AT, signed, unsigned)) return order.move("wallet-changed-order");
      onError = "signed-not-sent";
      const signedAttempt = Object.freeze({ ...attempt, signature: base58(slot) });
      entry.markSigned();
      order.move("signed", signedAttempt);
      await attempts.signed(signedAttempt);
      const now = await transport.getBlockHeight();
      need(typeof now === "bigint" && now >= 0n && now <= terms.lastValidBlockHeight && late() === null, "too late to send");
      onError = "send-unanswered";
      entry.markSubmitted();
      order.move("sending");
      if (await transport.sendTransaction(signed) !== signedAttempt.signature) return order.move("send-unanswered");
      return order.view().status === "sending" ? order.move("submitted") : order.view();
    } catch {
      if (onError !== "check-unavailable") return order.move(onError);
      return close(entry.getStatus() === "cancelled" ? "expired" : onError); // OrderEntry ends itself only past the last height.
    }
  }
  return Object.freeze({
    confirmation, view, submit, reconcile: order.reconcile,
    /** Only before `submit`, for example when the quote changed. */
    cancel(): MarketplaceOrderView {
      need(order.view().status === "ready", "only an order that waits for approval can be cancelled");
      return close("cancelled");
    },
  });
}

/** Follows a saved attempt after a restart. It only reads. Nothing is signed or sent again. */
export function resumeMarketplaceOrder(saved: MarketplaceOrderAttempt, transport: Pick<MarketplaceOrderPorts["transport"], "confirm">) {
  const attempt = newAttempt(saved);
  const { signature } = attempt;
  need(attempt.network === "devnet" && attempt.id === saved.id && (signature === null ||
    (typeof signature === "string" && /^(?!1+$)[1-9A-HJ-NP-Za-km-z]{64,88}$/.test(signature))), "this saved order cannot be read");
  const { view, reconcile } = follow(attempt, transport, "no-final-result");
  return Object.freeze({ view, reconcile });
}
