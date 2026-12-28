/**
 * Order lifecycle.
 *
 * A trading UI that shows one "failed" state is lying to the user. Four
 * different things can happen after a quote, and they need different actions:
 *
 *   expired  - the quote died before anything was signed or handed to a wallet
 *   rejected - refused before anything was signed; nothing can be in flight
 *   failed   - it landed and reverted (finalized); the trade did not happen
 *   landed   - it committed (finalized); settlement is reconciled separately
 *
 * Block height bounds quote validity, not a signature: a signed transaction, or one
 * handed to a wallet, may be broadcast whether or not a send was recorded. Only
 * finalized evidence closes such an order: a finalized landing or revert, or the
 * absence proofs of owner pick B2. Anything less holds it, never closes it.
 *
 * This module is deliberately network-free: it takes chain status as input, so
 * the same state machine runs in a browser, a server, or a test.
 */

import { createHash, createPublicKey, randomUUID, verify } from "node:crypto";
import { requireOwnerDecision } from "@bark/frontier";
import { decodeBase58, encodeBase58, isBase58, isOnCurve } from "@bark/solana";
import { isDeepStrictEqual, types } from "node:util";
import { handedToWallet, orderRecordDefect, WALLET_HANDOFF_NOTE } from "./order-record.js";
import type { OrderPersister } from "./order-store.js";

export type OrderState =
  | "quoted"
  | "signed"
  | "submitted"
  | "unknown-pending-reconciliation"
  | "reconciled-absent"
  | "pending"
  | "landed"
  | "failed"
  | "expired"
  | "rejected";

export interface StateTransition {
  state: OrderState;
  at: number;
  note?: string;
}

interface RecoveryTerms {
  payer: string;
  destination: string;
  startSlot: number;
  /** Units outstanding when this transaction was quoted. */
  remainingQuantity: bigint;
}

interface WalletAnswer {
  /** Exact serialized bytes signed by the wallet. */
  message: Uint8Array;
  /** Base58 public key. Must equal the payer recorded at registration. */
  signer: string;
}

interface FreshConsent {
  synthetic: true;
  profile: "test";
  requestId: string;
  consentId: string;
  remainingQuantity: bigint;
  currentCost: bigint;
  expiresAt: number;
}

export interface OrderRecord {
  recoveryTerms?: Omit<RecoveryTerms, "remainingQuantity"> & { remainingQuantity: string; synthetic: true; profile: "test" };
  /** Finalized bank and inclusive history coverage used for the absence decision. */
  absence?: { slot: number; blockHeight: string; historyFromSlot: number };
  consentReceipt?: { consentId: string; currentCost: string; expiresAt: number };
  /** A chain status for the signature found after the absence release: an incident (rev12-w-007). `replacement`: this
   * order's replacement, or else an order for its payer and destination made after the release (t253u). Never cleared. */
  contradiction?: { slot: number; commitment: "processed" | "confirmed" | "finalized"; at: number; replacement: string | null };
  /** The released order whose consent receipt this order used, once, as its replacement (rev12-w-008). */
  replaces?: { requestId: string; consentId: string };
  handoff?: { messageSha256: string };
  requestId: string;
  principal: string | null;
  state: OrderState;
  /** Absence after submission requires a separate owner-approved receipt. */
  replaceable?: false;
  signature: string | null;
  slot: number | null;
  error: unknown;
  lastValidBlockHeight: bigint;
  createdAt: number;
  updatedAt: number;
  history: StateTransition[];
}

export interface QuoteInput {
  recoveryTerms?: RecoveryTerms;
  /** Registers a replacement for an order released by the absence proofs (required: see register). It uses that
   * order's consent receipt before it runs out, at the consented quantity and cost (rev12-w-008/009). */
  replaces?: { requestId: string; consentId: string; currentCost: bigint };
  requestId: string;
  principal?: string;
  lastValidBlockHeight: bigint;
  now?: number;
}

export interface ChainStatusInput {
  slot: number;
  err: unknown;
  confirmationStatus?: "processed" | "confirmed" | "finalized" | null;
  now?: number;
}

export class OrderStateError extends Error {
  public override readonly name = "OrderStateError";
}

const TERMINAL: ReadonlySet<OrderState> = new Set<OrderState>([
  "reconciled-absent",
  "landed",
  "failed",
  "expired",
  "rejected",
]);

export function isTerminal(state: OrderState): boolean {
  return TERMINAL.has(state);
}

const UNKNOWN_MESSAGE = "Outcome unknown. Don't retry.";
// Stored history marker. The original expiry cannot release an order with this step.
const CHANGED_MESSAGE = "wallet signed a different message, awaiting chain reconciliation";
const ABSENCE_MESSAGE = "Finalized reconciliation found no execution.";
const CONTRADICTION_MESSAGE = "Chain status contradicts the absence release; incident recorded. Don't retry.";
/** The longest a fresh priced review stays open (rev12-w-009), as long as a chat order proposal. */
const CONSENT_REVIEW_MAX_MS = 120_000;

// Preserve the file store's versioned vocabulary. Older readers see a terminal rejection. New readers
// also see the reconciled reason. Every held order keeps one name, unknown-pending-reconciliation, whatever its note says.
function present(record: OrderRecord): OrderRecord {
  const view = structuredClone(record);
  for (const step of view.history) {
    if (step.state === "rejected" && step.note === ABSENCE_MESSAGE && record.absence) step.state = "reconciled-absent";
  }
  view.state = view.history.at(-1)!.state;
  return view;
}

function validSlot(value: unknown): value is number {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 0;
}

function canonicalBase58(text: string, size: 32 | 64): Uint8Array | null {
  if (typeof text !== "string" || text.length > (size === 32 ? 44 : 88) || !isBase58(text)) return null;
  const bytes = decodeBase58(text);
  return bytes.length === size && encodeBase58(bytes) === text ? bytes : null;
}

// Same signingPoint check as packages/frontier-wallet/src/proof.ts (private there).
// Node's Ed25519 verifier alone need not reject small-order points. Check both the
// public key and R. For points of order dividing eight, 4P has y = ±1.
function signingPoint(bytes: Uint8Array): boolean {
  if (!isOnCurve(bytes)) return false;
  const prime = (1n << 255n) - 19n;
  const d = 37095705934669439343138083508754565189542113879843219016388785533085940283555n;
  const encoded = Buffer.from(bytes);
  encoded[31] &= 127;
  let y = BigInt("0x" + encoded.reverse().toString("hex")), z = 1n;
  for (let i = 0; i < 2; i++) {
    const yy = y * y % prime, zz = z * z % prime;
    const mixed = 2n * yy * zz, fourth = d * yy * yy;
    y = (fourth + mixed - zz * zz) % prime;
    z = (zz * zz + d * mixed - fourth) % prime;
  }
  return z !== 0n && (y - z) % prime !== 0n && (y + z) % prime !== 0n;
}

/** Hash the same private copy that passed Ed25519 verification. */
function verifiedMessageDigest(payer: string | undefined, signature: string, answer?: WalletAnswer): string | null {
  try {
    const { signer, message } = answer ?? {};
    if (payer === undefined || signer !== payer || !types.isUint8Array(message)) return null;
    const keyBytes = canonicalBase58(payer, 32);
    const sig = canonicalBase58(signature, 64);
    if (!keyBytes || !sig || !signingPoint(keyBytes) || !signingPoint(sig.subarray(0, 32))) return null;
    const key = createPublicKey({ format: "jwk", key: {
      kty: "OKP", crv: "Ed25519", x: Buffer.from(keyBytes).toString("base64url"),
    } });
    const bytes = new Uint8Array(message);
    if (!bytes.length || !verify(null, bytes, key, sig)) return null;
    return createHash("sha256").update(bytes).digest("hex");
  } catch {
    // Unreadable answers and crypto failures provide no evidence. Never echo wallet input.
    return null;
  }
}

/**
 * Tracks orders from quote to a terminal state.
 *
 * Every transition is timestamped, because the interesting production question
 * is not "what state is it in" but "how long was it in the previous one".
 */
export class OrderReconciler {
  private readonly orders = new Map<string, OrderRecord>();
  private readonly persister: OrderPersister | null;
  private readonly reviews = new Map<string, FreshConsent>();
  private needsRecovery = false;

  /** A persister is called on every state change, so a restart does not lose an order. */
  constructor(options: { persister?: OrderPersister } = {}) {
    this.persister = options.persister === undefined ? null : options.persister;
    if (options.persister !== undefined) {
      for (const [id, record] of this.snapshot()) this.orders.set(id, record);
    }
  }

  private snapshot(): Map<string, OrderRecord> {
    const store = this.persister;
    if (store?.complete !== true || typeof store.all !== "function" || typeof store.save !== "function") {
      throw new OrderStateError("incomplete order store");
    }
    const records = store.all();
    if (!Array.isArray(records) || store.complete !== true) throw new OrderStateError("incomplete order snapshot");
    const result = new Map<string, OrderRecord>();
    for (const record of records) {
      if (orderRecordDefect(record) !== null || result.has(record.requestId)) {
        throw new OrderStateError("incomplete order snapshot");
      }
      const terms = record.recoveryTerms;
      if (terms !== undefined && (!terms || terms.synthetic !== true || terms.profile !== "test" || typeof terms.payer !== "string" || !terms.payer.trim() ||
          typeof terms.destination !== "string" || !terms.destination.trim() || !validSlot(terms.startSlot) ||
          typeof terms.remainingQuantity !== "string" || !/^[1-9]\d*$/.test(terms.remainingQuantity))) {
        throw new OrderStateError("incomplete recovery terms");
      }
      const absence = record.absence;
      const contradiction = record.contradiction;
      const release = record.history.findIndex(step => step.note === ABSENCE_MESSAGE);
      let after = record.history[release + 1];
      if (record.handoff && record.signature && record.replaceable === false &&
          after?.state === "unknown-pending-reconciliation" && after.note === CHANGED_MESSAGE) after = record.history[release + 2];
      if (absence !== undefined && (!absence || !terms || !(record.signature || record.handoff) ||
          record.history[release]?.state !== "rejected" || (contradiction === undefined ? after !== undefined
            : after?.note !== CONTRADICTION_MESSAGE || !["landed", "failed", "pending"].includes(after.state)) ||
          !record.history.some((step, index) => index < release && step.state === "unknown-pending-reconciliation") ||
          // A contradicted order's slot is the later status, not the one known at the release.
          !validSlot(absence.slot) || absence.slot < Math.max(terms.startSlot, contradiction === undefined ? record.slot ?? 0 : 0) ||
          !validSlot(absence.historyFromSlot) || absence.historyFromSlot > terms.startSlot ||
          typeof absence.blockHeight !== "string" || !/^\d+$/.test(absence.blockHeight) ||
          BigInt(absence.blockHeight) <= record.lastValidBlockHeight)) {
        throw new OrderStateError("incomplete absence receipt");
      }
      if (contradiction !== undefined && (!contradiction || !absence || !validSlot(contradiction.slot) ||
          !["processed", "confirmed", "finalized"].includes(contradiction.commitment) || !Number.isSafeInteger(contradiction.at) ||
          !(contradiction.replacement === null || (typeof contradiction.replacement === "string" && contradiction.replacement)))) {
        throw new OrderStateError("incomplete contradiction record");
      }
      const replaces = record.replaces;
      if (replaces !== undefined && (!replaces || !terms || typeof replaces.requestId !== "string" || !replaces.requestId ||
          typeof replaces.consentId !== "string" || !replaces.consentId)) {
        throw new OrderStateError("incomplete replacement");
      }
      const receipt = record.consentReceipt;
      if (receipt !== undefined && (!absence || !receipt || typeof receipt.consentId !== "string" ||
          !receipt.consentId || !Number.isSafeInteger(receipt.expiresAt) ||
          typeof receipt.currentCost !== "string" || !/^\d+$/.test(receipt.currentCost))) {
        throw new OrderStateError("incomplete consent receipt");
      }
      result.set(record.requestId, structuredClone(record));
    }
    return result;
  }

  private requireRecoveryTest(): void {
    if (process.env.BARK_FRONTIER_PROFILE !== "test") requireOwnerDecision("N1", "order reconciliation and fresh consent");
  }

  /**
   * Records a freshly quoted order.
   *
   * `principal` is the id of the authenticated API key that creates the order; only that key can
   * read the order through the API. Without one the order is bound to no key (null) and no key can
   * read it. It is set here once and no transition changes it. The rule is in order-record.ts.
   *
   * Fresh consent is mandatory (owner decision 6 Dec 2026 #7; t253u of 16 Dec 2026). While an order
   * released by the absence proofs stands and no replacement has used its consent, an order with
   * recovery terms for the same payer and destination is registered only as a replacement
   * (QuoteInput.replaces). Any other is refused with FreshConsentRequiredError, so it never exists to
   * be signed or handed to a wallet. One quoted before the release, while the released order was held,
   * is refused the same way when it is signed or handed to a wallet (requireReplacement). Once a
   * replacement has used the consent, a later order is a new order and only the holds apply
   * (requireNoHold). An order without recovery terms names no payer or destination, so it is not
   * compared, as in requireNoHold.
   */
  register(input: QuoteInput): OrderRecord {
    if (this.orders.has(input.requestId)) {
      throw new OrderStateError("Order already registered: " + input.requestId);
    }
    const terms = input.recoveryTerms;
    if (terms !== undefined) this.requireRecoveryTest();
    if (terms !== undefined && (!terms || typeof terms.payer !== "string" || !terms.payer.trim() ||
        typeof terms.destination !== "string" || !terms.destination.trim() ||
        !validSlot(terms.startSlot) || typeof terms.remainingQuantity !== "bigint" || terms.remainingQuantity <= 0n)) {
      throw new OrderStateError("invalid recovery terms");
    }
    const now = input.now ?? Date.now();
    const replaces = input.replaces;
    if (replaces !== undefined) this.requireConsent(replaces, terms, now);
    else if (terms !== undefined) this.requireNoOpenRelease(terms);
    const record: OrderRecord = {
      requestId: input.requestId,
      principal: input.principal ?? null,
      state: "quoted",
      ...(terms && { recoveryTerms: { ...terms, synthetic: true, profile: "test", remainingQuantity: terms.remainingQuantity.toString() } }),
      ...(replaces && { replaces: { requestId: replaces.requestId, consentId: replaces.consentId } }),
      signature: null,
      slot: null,
      error: null,
      lastValidBlockHeight: input.lastValidBlockHeight,
      createdAt: now,
      updatedAt: now,
      history: [{ state: "quoted", at: now }],
    };
    return this.commit(record);
  }

  /**
   * A replacement uses the consent receipt of the order it replaces (rev12-w-008): before the receipt
   * runs out, while that order is still released as absent, for the same payer, destination and
   * remaining quantity, and at the consented cost (rev12-w-009). A quote at any other cost needs its
   * own priced review. While another replacement holds the consent (holder), none is registered beside it.
   */
  private requireConsent(replaces: NonNullable<QuoteInput["replaces"]>, terms: RecoveryTerms | undefined, now: number): void {
    const original = typeof replaces?.requestId === "string" ? this.orders.get(replaces.requestId) : undefined;
    const receipt = original?.consentReceipt;
    const before = original?.recoveryTerms;
    if (!terms || !original || !receipt || !before || present(original).state !== "reconciled-absent" ||
        receipt.consentId !== replaces.consentId || typeof replaces.currentCost !== "bigint" ||
        receipt.currentCost !== replaces.currentCost.toString() || !(now < receipt.expiresAt) ||
        before.payer !== terms.payer || before.destination !== terms.destination ||
        before.remainingQuantity !== terms.remainingQuantity.toString() ||
        this.holder(original.requestId, true) !== undefined) {
      throw new FreshConsentRequiredError("fresh consent required");
    }
  }

  /**
   * The order released by the absence proofs is followed only by its replacement (t253u): while such an
   * order for this payer and destination stands (no chain status has contradicted the release) and no
   * replacement has used its consent, a new order without `replaces` is refused.
   */
  private requireNoOpenRelease(terms: Pick<RecoveryTerms, "payer" | "destination">): void {
    for (const other of this.orders.values()) {
      if (other.recoveryTerms?.payer === terms.payer && other.recoveryTerms.destination === terms.destination &&
          other.absence !== undefined && other.contradiction === undefined && this.holder(other.requestId, false) === undefined) {
        throw new FreshConsentRequiredError(
          "fresh consent required: an order for this payer and destination was released as absent; register its replacement");
      }
    }
  }

  /**
   * The same rule when an order is signed or handed to a wallet (t253u): an order quoted before the
   * release (for example while the released order was held) is no replacement either. Until a
   * replacement has used the consent, only a replacement is signed or handed to a wallet for that payer
   * and destination. A wallet's answer to a hand-off already recorded is not checked again (markSigned),
   * nor is the send of an order already signed (markSubmitted): their transaction exists already.
   */
  private requireReplacement(record: OrderRecord): void {
    if (record.recoveryTerms !== undefined && record.replaces === undefined) this.requireNoOpenRelease(record.recoveryTerms);
  }

  /**
   * The replacement that holds a released order's consent (t253u). A replacement uses the consent once it is
   * signed or handed to a wallet. With `open`, one still quoted holds it too, so that no second replacement
   * is registered beside it. One that closed unsigned (it expired, or was refused before any hand-off) never
   * used it: the receipt stays available for one new replacement while it lasts (probe P5).
   */
  private holder(requestId: string, open: boolean): OrderRecord | undefined {
    for (const other of this.orders.values()) {
      if (other.replaces?.requestId === requestId &&
          (other.signature !== null || handedToWallet(other) || (open && other.state === "quoted"))) return other;
    }
    return undefined;
  }

  /** A released order takes a new priced review while it has no consent receipt, or once that receipt ran out
   * with no replacement holding it (t253u, probe P5). Without this, a consent left to lapse would refuse
   * every later order for the same payer and destination for good. */
  private reviewable(record: OrderRecord, now: number): boolean {
    const receipt = record.consentReceipt;
    return receipt === undefined || (!(now < receipt.expiresAt) && this.holder(record.requestId, true) === undefined);
  }

  /**
   * "Don't retry" holds more than the one order (rev12-w-008). While an order is outcome-unknown, or
   * a chain status contradicted its absence release and no finalized status has decided it yet
   * (rev12-w-007), no other order for the same payer and destination is signed, handed to a wallet or
   * sent. Orders without recovery terms name neither, so they are not compared. A replacement also
   * waits on the order it replaces: once a chain status contradicts that release, it may have executed.
   * So does the order an incident names as the replacement without `replaces` (t253u, contradict), and
   * every other order for that payer and destination made after the release and by the incident's time
   * (madeWithin): each was a new order under the release, so each may be the retry. The name is fixed when
   * the incident is recorded, and the named order may end without a trade later (declined, reverted or
   * released itself), so holding it alone would let another such order run the trade twice. An order made
   * after the incident's time is a new order: the user was told "Don't retry" before it was made.
   */
  private requireNoHold(record: OrderRecord): void {
    const terms = record.recoveryTerms;
    for (const other of this.orders.values()) {
      if (!terms || other.requestId === record.requestId || other.recoveryTerms?.payer !== terms.payer ||
          other.recoveryTerms.destination !== terms.destination) continue;
      if (other.state === "unknown-pending-reconciliation") throw new OrderStateError(UNKNOWN_MESSAGE);
      const incident = other.contradiction;
      if (incident !== undefined && !isTerminal(other.state)) throw new OrderStateError(CONTRADICTION_MESSAGE);
      // A contradicted order was released first: the loader refuses a contradiction with no release step.
      // Without one, the window opens at the start, so the hold fails closed.
      if (incident !== undefined && (incident.replacement === record.requestId || this.madeWithin(record,
          other.history.find(step => step.note === ABSENCE_MESSAGE)?.at ?? -Infinity, incident.at))) {
        throw new OrderStateError("replaced order is no longer released as absent: " + record.requestId);
      }
    }
    if (record.replaces && this.get(record.replaces.requestId)?.state !== "reconciled-absent") {
      throw new OrderStateError("replaced order is no longer released as absent: " + record.requestId);
    }
  }

  /**
   * An order is made in a window if it was quoted, signed or handed to a wallet at or after `from` and at or
   * before `to`, all on the caller's clock, as every step is (t253u). One quoted before the window and signed
   * or handed over in it is made in it too. Both ends are inclusive: a step at the incident's own time may
   * have come before it (a clock of seconds gives many steps one time), so it is held (fail closed).
   */
  private madeWithin(other: OrderRecord, from: number, to: number): boolean {
    const within = (at: number) => at >= from && at <= to;
    return within(other.createdAt) || other.history.some(step =>
      within(step.at) && (step.state === "signed" || step.note === WALLET_HANDOFF_NOTE));
  }

  private checkRecovery(): void {
    if (this.needsRecovery) throw new OrderStateError("order persistence requires recovery");
    if (this.persister && !isDeepStrictEqual(this.snapshot(), this.orders)) {
      this.needsRecovery = true;
      throw new OrderStateError("order persistence requires recovery");
    }
  }

  private commit(next: OrderRecord): OrderRecord {
    this.checkRecovery();
    // Every registration and transition passes here. Refuse now what the store's loader would
    // refuse later: one such row makes every stored order unreadable on the next start.
    const defect = orderRecordDefect(next);
    if (defect !== null) throw new OrderStateError("Invalid order record: " + defect);
    const record = structuredClone(next);
    try {
      this.persister?.save(structuredClone(record));
    } catch (error) {
      // A writer may have committed before it lost the acknowledgement. Permit a
      // retry only if a readable snapshot still agrees with the pre-write state.
      this.needsRecovery = true;
      if (this.persister && isDeepStrictEqual(this.snapshot(), this.orders)) {
        this.needsRecovery = false;
      }
      throw error;
    }
    this.orders.set(record.requestId, record);
    return present(record);
  }

  get(requestId: string): OrderRecord | null {
    const record = this.orders.get(requestId);
    return record ? present(record) : null;
  }

  all(): OrderRecord[] {
    return [...this.orders.values()].map(present).sort((a, b) => b.createdAt - a.createdAt);
  }

  private transition(
    requestId: string,
    next: OrderState,
    at: number,
    note?: string,
    patch: Partial<Pick<OrderRecord, "signature" | "slot" | "error" | "handoff">> = {},
  ): OrderRecord {
    const record = this.orders.get(requestId);
    if (record === undefined) {
      throw new OrderStateError("Unknown order: " + requestId);
    }
    if (isTerminal(record.state)) {
      throw new OrderStateError(
        "Order " + requestId + " is already terminal (" + record.state + ")",
      );
    }
    if (record.state === next && record.history.at(-1)?.note === note &&
        (patch.slot === undefined || patch.slot === record.slot) &&
        (!Object.hasOwn(patch, "error") || isDeepStrictEqual(record.error, patch.error))) {
      return present(record);
    }
    const updated: OrderRecord = {
      ...record,
      ...patch,
      ...(next === "unknown-pending-reconciliation" ? { replaceable: false as const } : {}),
      state: next,
      updatedAt: at,
      history: [...record.history, { state: next, at, ...(note === undefined ? {} : { note }) }],
    };
    return this.commit(updated);
  }

  /**
   * The transaction is about to be handed to a wallet for signing. Record this before the hand-off:
   * from here on the wallet may sign it whether or not it answers, so the order is never expired.
   * Its answer is recorded with markSigned (a signature) or markRejected (a definite decline). With
   * no answer by the quote's height, expireStale holds it as unknown-pending-reconciliation.
   * After an absence release only a replacement is handed over for that payer and destination
   * (requireReplacement), until one has used the consent.
   *
   * `message` holds the serialized message that is handed over, the bytes the wallet signs. Its SHA-256
   * is kept as `handoff.messageSha256`. If the wallet never answers, the absence proofs (reconcileAbsence)
   * look for exactly that message. An order handed over without it stays held until a signature turns up
   * later. One order is handed over with one message; the same hand-off again adds nothing. A repeat
   * that names other bytes, or bytes where the first named none, or none where it named some, is
   * refused: a proof could miss the other message. Like a signature (markSigned), a message names one
   * transaction, so it belongs to one order only.
   */
  markHandedToWallet(requestId: string, now = Date.now(), message?: Uint8Array): OrderRecord {
    if (this.get(requestId)?.state !== "quoted") {
      throw new OrderStateError("Can only hand a quoted order to a wallet: " + requestId);
    }
    if (message !== undefined && !(message instanceof Uint8Array && message.length > 0)) {
      throw new OrderStateError("A wallet hand-off message must be non-empty bytes: " + requestId);
    }
    const record = this.orders.get(requestId)!;
    this.requireNoHold(record);
    this.requireReplacement(record);
    const handoff = message === undefined ? undefined : { messageSha256: createHash("sha256").update(message).digest("hex") };
    if (handedToWallet(record) && record.handoff?.messageSha256 !== handoff?.messageSha256) {
      throw new OrderStateError("Order " + requestId + " was handed to a wallet with another message");
    }
    for (const other of this.orders.values()) {
      if (handoff !== undefined && other.requestId !== requestId && other.handoff?.messageSha256 === handoff.messageSha256) {
        throw new OrderStateError("message already handed to a wallet for another order");
      }
    }
    return this.transition(requestId, "quoted", now, WALLET_HANDOFF_NOTE, handoff === undefined ? {} : { handoff });
  }

  /**
   * For a message hand-off, verify the registered payer's Ed25519 signature over the answer bytes.
   * Only a digest match permits sending. A changed message may already be on chain.
   * Hold it and poll its signature. Hand-offs without bytes keep the legacy path.
   *
   * A signature that arrives for an order already held after a wallet hand-off (the wallet answered
   * late, or the signature was found another way) is recorded on that order. The order stays held:
   * only chain status or the absence proofs resolve it.
   *
   * Such a signature may also arrive after the absence proofs released the order (exec-06). It is
   * recorded then too, as order-contract SPEC §1.4 asks. A matching answer leaves the release intact.
   * A changed message restores the hold because the proofs covered only the original bytes.
   * A chain status for either signature contradicts the release (contradict, rev12-w-007).
   */
  markSigned(requestId: string, signature: string, now = Date.now(), answer?: WalletAnswer): OrderRecord {
    const record = this.orders.get(requestId);
    if (record?.handoff === undefined && signature.length === 0) {
      throw new OrderStateError("A signed order needs a signature");
    }
    const late = record?.state === "unknown-pending-reconciliation" && record.signature === null && handedToWallet(record);
    // Released with no signature (releaseUnanswered). No status could contradict that release: it needs a signature.
    const released = record?.signature === null && record.absence !== undefined;
    if (record?.state !== "quoted" && !late && !released) {
      throw new OrderStateError("Can only sign a quoted order: " + requestId);
    }
    let digest: string | null = null;
    if (record.handoff !== undefined) {
      digest = verifiedMessageDigest(record.recoveryTerms?.payer, signature, answer);
      if (digest === null) throw new OrderStateError("A wallet answer needs a valid payer signature over its message");
      // Reading an answer can run a getter. Preserve any intervening transition.
      if (this.orders.get(requestId) !== record) throw new OrderStateError("Order changed during wallet verification");
    }
    // A signature names one transaction. Another order that holds it may already be on chain, so
    // recording it twice would count one transaction as two orders.
    for (const previous of this.orders.values()) {
      if (previous.requestId === requestId) continue;
      if (previous.signature === signature) {
        throw new OrderStateError("signature already recorded on another order");
      }
      if (digest !== null && previous.handoff?.messageSha256 === digest) {
        throw new OrderStateError("message already handed to a wallet for another order");
      }
    }
    const changed = digest !== null && digest !== record.handoff?.messageSha256;
    if (released) {
      if (!changed) return this.commit({ ...record, signature, updatedAt: now });
      const state = "unknown-pending-reconciliation";
      return this.commit({ ...record, state, signature, replaceable: false, updatedAt: now,
        history: [...record.history, { state, at: now, note: CHANGED_MESSAGE }] });
    }
    if (changed) {
      return this.transition(requestId, "unknown-pending-reconciliation", now, CHANGED_MESSAGE, { signature });
    }
    if (late) {
      return this.transition(requestId, "unknown-pending-reconciliation", now,
        "signature recorded after the wallet hand-off; awaiting reconciliation", { signature });
    }
    // A wallet's answer to a hand-off is recorded even under a hold: the hold was checked at the
    // hand-off, and the signature names a transaction that already exists. It is checked again
    // before the send (markSubmitted). The fresh-consent rule (requireReplacement) was checked there too.
    if (!handedToWallet(record)) {
      this.requireNoHold(record);
      this.requireReplacement(record);
    }
    return this.transition(requestId, "signed", now, undefined, { signature });
  }

  /**
   * The signed transaction was handed to an RPC or a sender. Under a hold (requireNoHold) this is
   * refused, so a caller that records it before the hand-off does not send. A send already made is
   * not lost: the order stays signed and, at its height, is held as unknown-pending-reconciliation
   * like any send that was never recorded.
   */
  markSubmitted(requestId: string, now = Date.now()): OrderRecord {
    const record = this.get(requestId);
    if (record === null) {
      throw new OrderStateError("Unknown order: " + requestId);
    }
    if (record.state !== "signed") {
      throw new OrderStateError("Can only submit a signed order: " + requestId);
    }
    this.requireNoHold(this.orders.get(requestId)!);
    return this.transition(requestId, "submitted", now);
  }

  /**
   * A definite refusal before anything was sent.
   *
   * A quoted order closes as rejected: nothing was signed, so nothing can be in flight. That includes
   * an order handed to a wallet that definitely reported it did not sign; a timeout or an unclear
   * wallet error is not a refusal and must not be reported here.
   *
   * A signed order does not close. The signed bytes stay valid until the height passes and may have
   * been sent another way (a wallet may broadcast them), so a sender's refusal proves nothing about
   * the chain. The order is held as unknown-pending-reconciliation and never becomes replaceable;
   * only a finalized landing or revert, or the absence proofs (reconcileAbsence), end it. The reason
   * is kept as the record's error; the history note is a fixed text.
   */
  markRejected(requestId: string, reason: unknown, now = Date.now()): OrderRecord {
    const state = this.orders.get(requestId)?.state;
    if (state !== "quoted" && state !== "signed") throw new OrderStateError("cannot reject after submission");
    if (state === "signed") {
      // A fixed note: the order route shows held notes, so a sender's reason text never becomes one.
      return this.transition(requestId, "unknown-pending-reconciliation", now,
        "sender refused a signed transaction; awaiting reconciliation", { error: reason });
    }
    return this.transition(requestId, "rejected", now, String(reason), { error: reason });
  }

  /**
   * Applies a chain status lookup.
   *
   * Missing status never proves absence, even beyond the quote deadline.
   *
   * Only a finalized status ends the order, as landed or failed. A confirmed or processed status
   * is recorded as pending with its slot, error and commitment level in the note, and polling
   * goes on: a confirmed block is one level below finality, and a revert that later disappears
   * with its block could still land (rev-fable-pm-52 F7; owner pick B2 asks for finality).
   *
   * Chain status is evidence about a signature. An order with none (quoted, closed before
   * signing, or held after a wallet hand-off with no answer) has nothing on chain to look up, so a
   * status for it is refused rather than applied: applied, it would park a never-signed order in
   * reconciliation or mark it landed with no signature (CLAUDE-execution-010).
   */
  applyChainStatus(
    requestId: string,
    status: ChainStatusInput | null | undefined,
    _currentBlockHeight: bigint,
    now = Date.now(),
  ): OrderRecord {
    const record = this.get(requestId);
    if (record === null) {
      throw new OrderStateError("Unknown order: " + requestId);
    }
    if (record.signature === null) {
      throw new OrderStateError("Chain status needs a signed order: " + requestId);
    }
    const observed = status != null && Number.isSafeInteger(status.slot) && status.slot >= 0 &&
      ["processed", "confirmed", "finalized"].includes(status.confirmationStatus ?? "") && status.err !== undefined;
    if (record.absence !== undefined && record.contradiction === undefined) {
      // An empty lookup preserves the release or the hold on a changed message.
      return observed ? this.contradict(requestId, status, now) : record;
    }
    if (isTerminal(record.state)) return record;

    if (!observed) {
      return this.transition(requestId, "unknown-pending-reconciliation", now, UNKNOWN_MESSAGE);
    }

    const finalized = status.confirmationStatus === "finalized";
    if (finalized && status.err !== null) {
      return this.transition(requestId, "failed", now, "landed and reverted", {
        slot: status.slot,
        error: status.err,
      });
    }

    if (finalized) {
      // The note text is older than the finality rule. It is kept because readers match it
      // (packages/harness scenarios); the state, not the note, says that this is final.
      return this.transition(requestId, "landed", now, "confirmed at slot " + status.slot, {
        slot: status.slot, error: null,
      });
    }
    const note = status.confirmationStatus === "confirmed" ? "confirmed, awaiting finality" : "processed, awaiting confirmation";
    return this.transition(requestId, "pending", now, note, {
      slot: status.slot, error: status.err,
    });
  }

  /**
   * A chain status for the signature of an order the absence proofs released: the release was wrong,
   * and a replacement made under its consent may execute the trade twice (rev12-w-007). The order
   * takes the state the status shows (pending until a finalized status) and keeps its absence receipt
   * and any consent receipt as evidence. The incident records the status and names that replacement.
   * No consent follows, and the absence proofs never release the order again.
   *
   * Every order for the same payer and destination made after the release is treated as its replacement
   * (t253u), whether the status is pending or already finalized: `replacement` is null only when there is
   * none. The incident names one: one that may still run (quoted, signed, handed to a wallet, held) or
   * landed before one that ended without a trade (expired, refused, declined by the wallet it was handed
   * to, reverted, or released as absent itself), then one that names this order in `replaces`, then the
   * later one in the book. A replacement that ended without a trade never ran under the consent, so it is
   * not the retry the hold must stop. The name is the record. The hold (requireNoHold) covers the named
   * order and every other order for the payer and destination made after the release and by this
   * incident's time, because the named one may still end without a trade after the incident is recorded.
   * An order is made after the release if it was quoted, signed or handed to a wallet at or after the
   * release step's time (madeWithin).
   */
  private contradict(requestId: string, status: ChainStatusInput, now: number): OrderRecord {
    const record = this.orders.get(requestId)!;
    const outcome: OrderState = status.confirmationStatus !== "finalized" ? "pending" : status.err === null ? "landed" : "failed";
    const terms = record.recoveryTerms!;
    const releasedAt = record.history.find(step => step.note === ABSENCE_MESSAGE)!.at;
    // An order that ended without a trade ranks below one that may still run: one that expired, was refused or
    // declined by its wallet (markRejected), reverted (failed), or was released as absent itself (stored as
    // rejected). Every other order is quoted, signed, handed to a wallet or held, or landed: the duplicate.
    const rank = (other: OrderRecord) => (other.replaces?.requestId === requestId ? 1 : 0) +
      (!isTerminal(other.state) || other.state === "landed" ? 2 : 0);
    let replacement: OrderRecord | null = null;
    for (const other of this.orders.values()) {
      if (other.requestId === requestId || (other.replaces?.requestId !== requestId &&
          (other.recoveryTerms?.payer !== terms.payer || other.recoveryTerms.destination !== terms.destination ||
           !this.madeWithin(other, releasedAt, Infinity)))) continue;
      if (replacement === null || rank(other) >= rank(replacement)) replacement = other;
    }
    return this.commit({ ...record, state: outcome, slot: status.slot, error: status.err, updatedAt: now,
      contradiction: { slot: status.slot, commitment: status.confirmationStatus as "processed" | "confirmed" | "finalized", at: now,
        replacement: replacement === null ? null : replacement.requestId },
      history: [...record.history, { state: outcome, at: now, note: CONTRADICTION_MESSAGE }] });
  }

  /** All fields describe one finalized bank. Account history spans the signed
   * order's entire validity window and matches transfers by its signature.
   *
   * These are the two proofs of owner pick B2: the block height read at finality is past the
   * order's height, so it can no longer land; and nothing matching it executed in the window. They
   * cover signed orders held after a send, a refusal or expiry without a recorded send.
   * A changed wallet message may have a different blockhash. The original height cannot prove
   * its expiry. Only chain status can resolve that hold.
   *
   * A held order with no signature has its own evidence, which is bound to the message
   * that was handed over (releaseUnanswered). Nor is an order released before: a chain status
   * contradicted that release (rev12-w-007), so these proofs were wrong once. Both paths pass the N1
   * fence first. */
  reconcileAbsence(requestId: string, evidence: Readonly<Record<string, unknown>>, now = Date.now()): OrderRecord {
    this.requireRecoveryTest();
    const record = this.orders.get(requestId);
    const terms = record?.recoveryTerms;
    if (record?.signature === null) return this.releaseUnanswered(record, evidence, now);
    if (!record || record.state !== "unknown-pending-reconciliation" || !terms || !record.signature || record.absence !== undefined ||
        (record.handoff !== undefined && record.history.some(step => step.note === CHANGED_MESSAGE)) ||
        evidence?.synthetic !== true || evidence.profile !== "test" ||
        evidence.signature !== record.signature || evidence.commitment !== "finalized" ||
        evidence.status !== null || typeof evidence.blockHeight !== "bigint" ||
        evidence.blockHeight <= record.lastValidBlockHeight || !validSlot(evidence.slot) ||
        evidence.slot < Math.max(terms.startSlot, record.slot ?? 0) || !validSlot(evidence.historyFromSlot) ||
        evidence.historyFromSlot > terms.startSlot || evidence.payer !== terms.payer ||
        evidence.destination !== terms.destination || evidence.matchingDebit !== false || evidence.matchingCredit !== false) {
      throw new OrderStateError("inconclusive finalized reconciliation");
    }
    return this.commit({ ...record, state: "rejected", updatedAt: now,
      absence: { slot: evidence.slot, blockHeight: evidence.blockHeight.toString(), historyFromSlot: evidence.historyFromSlot },
      history: [...record.history, { state: "rejected", at: now, note: ABSENCE_MESSAGE }] });
  }

  /**
   * The two proofs of owner pick B2 for a wallet that never answered (exec-06, asked for by the reviews
   * of #161 and #279). The order is held after a hand-off, with no signature. There is no signature to
   * look up, so the evidence is bound to the message that was handed over. It names that message by the
   * SHA-256 that markHandedToWallet recorded (`messageSha256`); an order handed over without one stays held.
   *
   * Proof A is as on the signed path: the block height read at finalized is past the order's height, so
   * that message can no longer land. Proof B: the payer's address history over the whole validity
   * window, from the quote's start slot to that finalized bank, holds no transaction whose message is
   * the one handed over (`matchingMessage: false`). Messages are compared by bytes or their hash,
   * never by a signature: evidence that names a signature, a status or a match by signature is a
   * guess, and is refused. Expiry alone is refused, and so are a read short of finalized, a window
   * that starts after the quote's start slot, another message and a matching one.
   *
   * Each evidence field is read once. The release is recorded as on the signed path: the same
   * absence receipt and the same history step, so the consent and hold rules apply unchanged.
   */
  private releaseUnanswered(record: OrderRecord, evidence: Readonly<Record<string, unknown>>, now: number): OrderRecord {
    const { synthetic, profile, messageSha256, commitment, blockHeight, slot, historyFromSlot, payer, matchingMessage,
      signature, status, matchingDebit, matchingCredit } = evidence ?? {};
    // An evidence getter may have delivered the wallet's answer.
    if (this.orders.get(record.requestId) !== record) throw new OrderStateError("Order changed during absence reconciliation");
    const terms = record.recoveryTerms;
    if (record.state !== "unknown-pending-reconciliation" || !terms || !record.handoff ||
        synthetic !== true || profile !== "test" || messageSha256 !== record.handoff.messageSha256 ||
        signature !== undefined || status !== undefined || matchingDebit !== undefined || matchingCredit !== undefined ||
        commitment !== "finalized" || typeof blockHeight !== "bigint" || blockHeight <= record.lastValidBlockHeight ||
        !validSlot(slot) || slot < terms.startSlot || !validSlot(historyFromSlot) || historyFromSlot > terms.startSlot ||
        payer !== terms.payer || matchingMessage !== false) {
      throw new OrderStateError("inconclusive finalized reconciliation");
    }
    return this.commit({ ...record, state: "rejected", updatedAt: now,
      absence: { slot, blockHeight: blockHeight.toString(), historyFromSlot },
      history: [...record.history, { state: "rejected", at: now, note: ABSENCE_MESSAGE }] });
  }

  /** A price refresh invalidates the previous review. Restart discards unaccepted reviews. Like every
   * other step it takes the caller's clock, and a review lasts at most two minutes (rev12-w-009). Once
   * consent is given, a new review waits until that receipt runs out with no replacement holding it. */
  requestFreshConsent(requestId: string, currentCost: bigint, expiresAt: number, now = Date.now()): FreshConsent {
    this.requireRecoveryTest();
    this.checkRecovery();
    this.reviews.delete(requestId);
    const record = this.get(requestId);
    if (record?.state !== "reconciled-absent" || !record.recoveryTerms || !record.absence ||
        !this.reviewable(record, now) || typeof currentCost !== "bigint" || currentCost < 0n ||
        !Number.isSafeInteger(expiresAt) || !Number.isSafeInteger(now) || expiresAt <= now ||
        expiresAt - now > CONSENT_REVIEW_MAX_MS) {
      throw new OrderStateError("fresh priced review unavailable");
    }
    const review: FreshConsent = { synthetic: true, profile: "test", requestId, consentId: randomUUID(), remainingQuantity: BigInt(record.recoveryTerms.remainingQuantity),
      currentCost, expiresAt };
    this.reviews.set(requestId, review);
    return { ...review };
  }

  /** Records a one-use consent in the synthetic model. It creates no signed or executable order: one
   * replacement may use it (QuoteInput.replaces). Refused once a chain status contradicts the release.
   * It replaces an earlier receipt only one that ran out with no replacement holding it (reviewable). */
  confirmFreshConsent(requestId: string, consentId: string, now = Date.now()): OrderRecord {
    this.requireRecoveryTest();
    const review = this.reviews.get(requestId);
    const record = this.orders.get(requestId);
    if (!record || this.get(requestId)?.state !== "reconciled-absent" || !this.reviewable(record, now) || !review ||
        review.consentId !== consentId || review.expiresAt <= now) {
      throw new OrderStateError("fresh consent required");
    }
    const result = this.commit({ ...record, updatedAt: now, consentReceipt: {
      consentId, currentCost: review.currentCost.toString(), expiresAt: review.expiresAt,
    } });
    this.reviews.delete(requestId);
    return result;
  }

  /**
   * Closes every unsigned quote that is no longer valid, and returns those records.
   *
   * Height is evidence about a quote, not about a signature. A signed order past its height may
   * already have been broadcast, so it is not closed and not returned here: it moves to
   * reconciliation, where inFlight() lists it and a later chain status can still record a landing.
   * A quote handed to a wallet that has not answered is held the same way, because the wallet may
   * have signed it; a signature that turns up later is recorded with markSigned.
   */
  expireStale(currentBlockHeight: bigint, now = Date.now()): OrderRecord[] {
    const expired: OrderRecord[] = [];
    for (const record of this.orders.values()) {
      if (record.state !== "quoted" && record.state !== "signed") {
        continue;
      }
      if (currentBlockHeight > record.lastValidBlockHeight) {
        const height = record.lastValidBlockHeight.toString();
        if (record.state === "signed" || handedToWallet(record)) {
          this.transition(
            record.requestId,
            "unknown-pending-reconciliation",
            now,
            (record.state === "signed" ? "signed" : "handed to a wallet") + " before block " + height + " passed; awaiting reconciliation",
          );
          continue;
        }
        expired.push(this.transition(record.requestId, "expired", now, "quote expired at block " + height));
      }
    }
    return expired;
  }

  /**
   * Orders that may be on chain and have a signature to look up, for a poller to re-check: sent, or
   * held. A held order with no signature yet (a wallet hand-off with no answer) is not listed: a
   * status lookup for it is refused. It stays held, visible through get() and all().
   */
  inFlight(): OrderRecord[] {
    return [...this.orders.values()].filter(
      (record) => record.signature !== null &&
        (record.state === "submitted" || record.state === "pending" || record.state === "unknown-pending-reconciliation"),
    ).map(present);
  }
}

/**
 * A registration refused for want of fresh consent (owner decision 6 Dec 2026 #7, B2 of 8 Dec 2026, t253u
 * of 16 Dec 2026). After the absence proofs release an order, an order for the same payer and destination
 * is registered only as its replacement, under its consent receipt, until a replacement has used that
 * consent. A refused registration creates no order, so nothing is signed or handed to a wallet for it. An
 * order quoted before the release is refused the same way when it is signed or handed to a wallet.
 */
export class FreshConsentRequiredError extends OrderStateError {
  constructor(message: string) {
    super(message);
    (this as { name: string }).name = "FreshConsentRequiredError";
  }
}
