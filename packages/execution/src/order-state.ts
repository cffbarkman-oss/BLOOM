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

import { randomUUID } from "node:crypto";
import { requireOwnerDecision } from "@bark/frontier";
import { isDeepStrictEqual } from "node:util";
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
const ABSENCE_MESSAGE = "Finalized reconciliation found no execution.";

// Preserve the file store's versioned vocabulary. Older readers see a terminal
// rejection. New readers also see the reconciled reason. Every held order keeps
// one name, unknown-pending-reconciliation, whatever its note says.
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
      if (absence !== undefined && (!absence || !terms || !record.signature || record.state !== "rejected" ||
          record.history.at(-1)?.note !== ABSENCE_MESSAGE || !record.history.some(step => step.state === "unknown-pending-reconciliation") ||
          !validSlot(absence.slot) || absence.slot < Math.max(terms.startSlot, record.slot ?? 0) ||
          !validSlot(absence.historyFromSlot) || absence.historyFromSlot > terms.startSlot ||
          typeof absence.blockHeight !== "string" || !/^\d+$/.test(absence.blockHeight) ||
          BigInt(absence.blockHeight) <= record.lastValidBlockHeight)) {
        throw new OrderStateError("incomplete absence receipt");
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
    const record: OrderRecord = {
      requestId: input.requestId,
      principal: input.principal ?? null,
      state: "quoted",
      ...(terms && { recoveryTerms: { ...terms, synthetic: true, profile: "test", remainingQuantity: terms.remainingQuantity.toString() } }),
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
    patch: Partial<Pick<OrderRecord, "signature" | "slot" | "error">> = {},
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
   */
  markHandedToWallet(requestId: string, now = Date.now()): OrderRecord {
    if (this.get(requestId)?.state !== "quoted") {
      throw new OrderStateError("Can only hand a quoted order to a wallet: " + requestId);
    }
    return this.transition(requestId, "quoted", now, WALLET_HANDOFF_NOTE);
  }

  /**
   * The taker signed; the transaction is ready to send.
   *
   * A signature that arrives for an order already held after a wallet hand-off (the wallet answered
   * late, or the signature was found another way) is recorded on that order. The order stays held:
   * only chain status or the absence proofs resolve it.
   */
  markSigned(requestId: string, signature: string, now = Date.now()): OrderRecord {
    if (signature.length === 0) {
      throw new OrderStateError("A signed order needs a signature");
    }
    const record = this.orders.get(requestId);
    const late = record?.state === "unknown-pending-reconciliation" && record.signature === null && handedToWallet(record);
    if (record?.state !== "quoted" && !late) {
      throw new OrderStateError("Can only sign a quoted order: " + requestId);
    }
    // A signature names one transaction. Another order that holds it may already be on chain, so
    // recording it twice would count one transaction as two orders.
    for (const previous of this.orders.values()) {
      if (previous.requestId !== requestId && previous.signature === signature) {
        throw new OrderStateError("signature already recorded on another order");
      }
    }
    if (late) {
      return this.transition(requestId, "unknown-pending-reconciliation", now,
        "signature recorded after the wallet hand-off; awaiting reconciliation", { signature });
    }
    return this.transition(requestId, "signed", now, undefined, { signature });
  }

  /** The signed transaction was handed to an RPC or a sender. */
  markSubmitted(requestId: string, now = Date.now()): OrderRecord {
    const record = this.get(requestId);
    if (record === null) {
      throw new OrderStateError("Unknown order: " + requestId);
    }
    if (record.state !== "signed") {
      throw new OrderStateError("Can only submit a signed order: " + requestId);
    }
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
    if (isTerminal(record.state)) {
      return record;
    }

    if (status == null || !Number.isSafeInteger(status.slot) || status.slot < 0 ||
        !["processed", "confirmed", "finalized"].includes(status.confirmationStatus ?? "") ||
        status.err === undefined) {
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

  /** All fields describe one finalized bank. Account history spans the signed
   * order's entire validity window and matches transfers by its signature.
   *
   * These are the two proofs of owner pick B2: the block height read at finality is past the
   * order's height, so it can no longer land; and nothing matching it executed in the window. They
   * release any held order that has a signature, whether it was held after a recorded send, after a
   * sender refused it, or after its height passed with no send recorded. A held order with no
   * signature (a wallet hand-off with no answer) is not released here. */
  reconcileAbsence(requestId: string, evidence: Readonly<Record<string, unknown>>, now = Date.now()): OrderRecord {
    this.requireRecoveryTest();
    const record = this.orders.get(requestId);
    const terms = record?.recoveryTerms;
    if (!record || record.state !== "unknown-pending-reconciliation" || !terms || !record.signature ||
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

  /** A price refresh invalidates the previous review. Restart discards unaccepted reviews. */
  requestFreshConsent(requestId: string, currentCost: bigint, expiresAt: number): FreshConsent {
    this.requireRecoveryTest();
    this.checkRecovery();
    this.reviews.delete(requestId);
    const record = this.get(requestId);
    if (record?.state !== "reconciled-absent" || !record.recoveryTerms || !record.absence ||
        record.consentReceipt || typeof currentCost !== "bigint" || currentCost < 0n ||
        !Number.isSafeInteger(expiresAt) || expiresAt <= Date.now()) {
      throw new OrderStateError("fresh priced review unavailable");
    }
    const review: FreshConsent = { synthetic: true, profile: "test", requestId, consentId: randomUUID(), remainingQuantity: BigInt(record.recoveryTerms.remainingQuantity),
      currentCost, expiresAt };
    this.reviews.set(requestId, review);
    return { ...review };
  }

  /** Records a one-use consent in the synthetic model. It creates no signed or executable order. */
  confirmFreshConsent(requestId: string, consentId: string): OrderRecord {
    this.requireRecoveryTest();
    const review = this.reviews.get(requestId);
    const record = this.orders.get(requestId);
    const now = Date.now();
    if (!record || record.consentReceipt || !review || review.consentId !== consentId || review.expiresAt <= now) {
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
