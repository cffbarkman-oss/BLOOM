/**
 * Order lifecycle.
 *
 * A trading UI that shows one "failed" state is lying to the user. Four
 * different things can happen after a quote, and they need different actions:
 *
 *   expired  - the quote died before landing; nothing was attempted on chain
 *   rejected - the cluster refused it immediately; nothing is in flight
 *   failed   - it landed and reverted; funds moved, the trade did not happen
 *   landed   - it committed; settlement still has to be reconciled separately
 *
 * Block height bounds quote validity. A signature needs chain evidence to resolve
 * its outcome even after that height has passed, whether or not its submission
 * was recorded: the wallet may broadcast it, or the process may stop after the
 * send and before the record.
 *
 * This module is deliberately network-free: it takes chain status as input, so
 * the same state machine runs in a browser, a server, or a test.
 */

import { randomUUID } from "node:crypto";
import { requireOwnerDecision } from "@bark/frontier";
import { isDeepStrictEqual } from "node:util";
import { orderRecordDefect } from "./order-record.js";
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
          record.history.at(-1)?.note !== ABSENCE_MESSAGE || !record.history.some(step => step.state === "submitted") ||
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

  /** The taker signed; the transaction is ready to send. */
  markSigned(requestId: string, signature: string, now = Date.now()): OrderRecord {
    if (signature.length === 0) {
      throw new OrderStateError("A signed order needs a signature");
    }
    if (this.get(requestId)?.state !== "quoted") {
      throw new OrderStateError("Can only sign a quoted order: " + requestId);
    }
    for (const previous of this.orders.values()) {
      if (previous.requestId !== requestId && previous.signature === signature &&
          previous.history.some(step => step.state === "submitted")) {
        throw new OrderStateError("signature already submitted");
      }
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

  /** The sender refused it outright - nothing is in flight. */
  markRejected(requestId: string, reason: unknown, now = Date.now()): OrderRecord {
    const state = this.orders.get(requestId)?.state;
    if (state !== "quoted" && state !== "signed") throw new OrderStateError("cannot reject after submission");
    return this.transition(requestId, "rejected", now, String(reason), { error: reason });
  }

  /**
   * Applies a chain status lookup.
   *
   * Missing status never proves absence, even beyond the quote deadline.
   *
   * Chain status is evidence about a signature. An order with none (quoted, or closed before
   * signing) has nothing on chain to look up, so a status for it is refused rather than applied:
   * applied, it would park a never-signed order in reconciliation or mark it landed with no
   * signature (CLAUDE-execution-010).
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

    const confirmed = status.confirmationStatus === "confirmed" || status.confirmationStatus === "finalized";
    if (confirmed && status.err !== null) {
      return this.transition(requestId, "failed", now, "landed and reverted", {
        slot: status.slot,
        error: status.err,
      });
    }

    if (confirmed) {
      return this.transition(requestId, "landed", now, "confirmed at slot " + status.slot, {
        slot: status.slot, error: null,
      });
    }
    return this.transition(requestId, "pending", now, "processed, awaiting confirmation", {
      slot: status.slot, error: status.err,
    });
  }

  /** All fields describe one finalized bank. Account history spans the signed
   * order's entire validity window and matches transfers by its signature. */
  reconcileAbsence(requestId: string, evidence: Readonly<Record<string, unknown>>, now = Date.now()): OrderRecord {
    this.requireRecoveryTest();
    const record = this.orders.get(requestId);
    const terms = record?.recoveryTerms;
    if (!record || record.state !== "unknown-pending-reconciliation" || !terms ||
        !record.history.some(step => step.state === "submitted") || !record.signature ||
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
   */
  expireStale(currentBlockHeight: bigint, now = Date.now()): OrderRecord[] {
    const expired: OrderRecord[] = [];
    for (const record of this.orders.values()) {
      if (record.state !== "quoted" && record.state !== "signed") {
        continue;
      }
      if (currentBlockHeight > record.lastValidBlockHeight) {
        const height = record.lastValidBlockHeight.toString();
        if (record.state === "signed") {
          this.transition(
            record.requestId,
            "unknown-pending-reconciliation",
            now,
            "signed before block " + height + " passed; awaiting reconciliation",
          );
          continue;
        }
        expired.push(this.transition(record.requestId, "expired", now, "quote expired at block " + height));
      }
    }
    return expired;
  }

  /** Orders that may be on chain, for a poller to re-check: sent, or signed and past their height. */
  inFlight(): OrderRecord[] {
    return [...this.orders.values()].filter(
      (record) => record.state === "submitted" || record.state === "pending" || record.state === "unknown-pending-reconciliation",
    ).map(present);
  }
}
