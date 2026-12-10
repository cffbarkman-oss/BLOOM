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

import { isDeepStrictEqual } from "node:util";
import { orderRecordDefect } from "./order-record.js";
import type { OrderPersister } from "./order-store.js";

export type OrderState =
  | "quoted"
  | "signed"
  | "submitted"
  | "unknown-pending-reconciliation"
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

export interface OrderRecord {
  requestId: string;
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
  requestId: string;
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
  "landed",
  "failed",
  "expired",
  "rejected",
]);

export function isTerminal(state: OrderState): boolean {
  return TERMINAL.has(state);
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
  private needsRecovery = false;

  /** A persister is called on every state change, so a restart does not lose an order. */
  constructor(options: { persister?: OrderPersister } = {}) {
    this.persister = options.persister ?? null;
    if (this.persister?.complete === false) throw new OrderStateError("incomplete order store");
    for (const record of this.persister?.all?.() ?? []) {
      this.orders.set(record.requestId, structuredClone(record));
    }
  }

  /** Records a freshly quoted order. */
  register(input: QuoteInput): OrderRecord {
    if (this.orders.has(input.requestId)) {
      throw new OrderStateError("Order already registered: " + input.requestId);
    }
    const now = input.now ?? Date.now();
    const record: OrderRecord = {
      requestId: input.requestId,
      state: "quoted",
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

  private commit(next: OrderRecord): OrderRecord {
    if (this.needsRecovery) throw new OrderStateError("order persistence requires recovery");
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
      const snapshot = this.persister?.all?.();
      if (snapshot && isDeepStrictEqual(new Map(snapshot.map(r => [r.requestId, r])), this.orders)) {
        this.needsRecovery = false;
      }
      throw error;
    }
    this.orders.set(record.requestId, record);
    return structuredClone(record);
  }

  get(requestId: string): OrderRecord | null {
    return structuredClone(this.orders.get(requestId) ?? null);
  }

  all(): OrderRecord[] {
    return structuredClone([...this.orders.values()]).sort((a, b) => b.createdAt - a.createdAt);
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
      return structuredClone(record);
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
      return this.transition(requestId, "unknown-pending-reconciliation", now, "awaiting reconciliation");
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
    return structuredClone([...this.orders.values()].filter(
      (record) => record.state === "submitted" || record.state === "pending" || record.state === "unknown-pending-reconciliation",
    ));
  }
}
