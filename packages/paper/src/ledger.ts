/** Local simulation record store only. No price, fee, claim or live settlement authority. */
import { randomUUID } from "node:crypto";
import { isDeepStrictEqual } from "node:util";
import { loadPaperConfig, type PaperConfig } from "./config.js";
import {
  PAPER_QUOTE_ASSET, referenceDisclosure,
  type PaperAccount, type PaperAccountId, type PaperFill, type PaperOrder,
  type PaperOrderId, type PaperReceiptId, type PaperResult, type SimulatedResultsDisclosure,
} from "./types.js";
import { identifier, validId, validTime } from "./validation.js";

interface ReceiptBase extends PaperResult {
  readonly id: PaperReceiptId;
  readonly accountId: PaperAccountId;
  readonly atMs: number;
}

export type PaperReceipt = ReceiptBase & (
  | { readonly kind: "founding-allocation"; readonly account: PaperAccount; readonly quoteUnits: bigint }
  | { readonly kind: "order-recorded"; readonly order: PaperOrder }
  | { readonly kind: "fill-recorded"; readonly fill: PaperFill }
  | { readonly kind: "reset"; readonly nextAccountId: PaperAccountId }
);

export interface PaperBalanceSnapshot extends PaperResult {
  readonly accountId: PaperAccountId;
  readonly quoteAsset: typeof PAPER_QUOTE_ASSET;
  readonly quoteUnits: bigint;
  readonly baseBalances: readonly { readonly baseAssetId: string; readonly baseUnits: bigint }[];
}

export interface PaperLedgerSnapshot extends PaperResult {
  readonly account: PaperAccount;
  readonly status: "active" | "retired";
  readonly balance: PaperBalanceSnapshot;
  readonly orders: readonly PaperOrder[];
  readonly fills: readonly PaperFill[];
  readonly receipts: readonly PaperReceipt[];
}

export interface PaperRefillDenial extends PaperResult {
  readonly accountId: PaperAccountId;
  readonly status: "denied";
  readonly reason: "paper-refill-disabled";
}

export type PaperLedgerErrorCode =
  | "invalid-input" | "unknown-account" | "retired-account" | "existing-account"
  | "duplicate-id" | "unknown-order" | "fill-already-recorded" | "fill-order-mismatch"
  | "insufficient-paper-balance";

export class PaperLedgerError extends Error implements PaperResult {
  override readonly name = "PaperLedgerError";
  readonly mode = "paper" as const;

  constructor(
    readonly code: PaperLedgerErrorCode,
    readonly disclosure: SimulatedResultsDisclosure,
    message: string,
  ) {
    super(message);
  }
}

/** The facts one write check needs. `order` is the live log row, so a view never leaves the ledger. */
interface AccountView {
  readonly creatorId: string;
  readonly status: PaperLedgerSnapshot["status"];
  readonly lastAtMs: number;
  readonly quoteUnits: bigint;
  /** Units held of the asked asset; zero before its first fill, or when none was asked for. */
  readonly heldUnits: bigint;
  readonly order: PaperOrder | undefined;
  readonly orderFilled: boolean;
}

/**
 * In-memory append-only ledger for a toy account. Every balance is derived from this ledger's
 * founding allocation and explicitly supplied paper fills; no external balance is observed.
 * A reset retires the prior account without mutating any old event or carrying holdings forward.
 * TODO(Q08): durable append store and retention policy, if a host needs one.
 */
export class PaperLedger {
  readonly #config: PaperConfig;
  readonly #disclosure: SimulatedResultsDisclosure;
  readonly #log: PaperReceipt[] = [];
  readonly #namespace = randomUUID();
  #sequence = 0;

  constructor(seed: number, configPath?: string | URL) {
    this.#disclosure = referenceDisclosure(seed);
    this.#config = loadPaperConfig(configPath);
  }

  #fail(code: PaperLedgerErrorCode, message: string): never {
    throw new PaperLedgerError(code, this.#disclosure, message);
  }

  #result(): PaperResult {
    return { mode: "paper", disclosure: this.#disclosure };
  }

  #receiptBase(accountId: PaperAccountId, atMs: number): ReceiptBase {
    return {
      ...this.#result(), accountId, atMs,
      id: `paper:receipt:${this.#namespace}:${++this.#sequence}`,
    };
  }

  #newAllocation(creatorId: string, atMs: number, resetFrom: PaperAccountId | null): PaperReceipt & { kind: "founding-allocation" } {
    const id: PaperAccountId = `paper:account:${this.#namespace}:${++this.#sequence}`;
    const account: PaperAccount = {
      ...this.#result(), id, creatorId, openedAtMs: atMs, resetFrom, quoteAsset: PAPER_QUOTE_ASSET,
    };
    return {
      ...this.#receiptBase(id, atMs), kind: "founding-allocation",
      account, quoteUnits: this.#config.foundingAllocationUnits,
    };
  }

  createAccount(creatorId: string, openedAtMs: number): PaperAccount {
    if (!identifier(creatorId) || !validTime(openedAtMs)) {
      this.#fail("invalid-input", "Creator id and opening time are required");
    }
    // A creator with any prior history must use reset rather than creating a parallel refill.
    if (this.#log.some((receipt) => receipt.kind === "founding-allocation" && receipt.account.creatorId === creatorId)) {
      this.#fail("existing-account", "A paper account already exists; reset to start a new history");
    }
    const allocation = this.#newAllocation(creatorId, openedAtMs, null);
    this.#log.push(allocation);
    return structuredClone(allocation.account);
  }

  #events(accountId: PaperAccountId): PaperReceipt[] {
    if (!validId(accountId, "paper:account:")) {
      this.#fail("invalid-input", "Expected a paper account id");
    }
    const receipts = this.#log.filter((receipt) => receipt.accountId === accountId);
    if (receipts.length === 0) this.#fail("unknown-account", "Unknown paper account");
    return receipts;
  }

  getAccount(accountId: PaperAccountId): PaperAccount {
    return this.snapshot(accountId).account;
  }

  snapshot(accountId: PaperAccountId): PaperLedgerSnapshot {
    const receipts = this.#events(accountId);
    const founding = receipts[0]!;
    if (founding.kind !== "founding-allocation") throw new Error("Invalid paper ledger history");
    let quoteUnits = founding.quoteUnits;
    let status: PaperLedgerSnapshot["status"] = "active";
    const holdings = new Map<string, bigint>();
    const orders: PaperOrder[] = [];
    const fills: PaperFill[] = [];
    for (const receipt of receipts) {
      if (receipt.kind === "order-recorded") orders.push(receipt.order);
      if (receipt.kind === "reset") status = "retired";
      if (receipt.kind !== "fill-recorded") continue;
      const fill = receipt.fill;
      fills.push(fill);
      const held = holdings.get(fill.baseAssetId) ?? 0n; // locally complete ledger, zero before the first fill
      holdings.set(fill.baseAssetId, held + (fill.side === "buy" ? fill.baseUnits : -fill.baseUnits));
      quoteUnits += fill.side === "buy" ? -fill.quoteUnits : fill.quoteUnits;
    }
    return structuredClone({
      ...this.#result(), account: founding.account, status,
      balance: {
        ...this.#result(), accountId, quoteAsset: PAPER_QUOTE_ASSET, quoteUnits,
        baseBalances: [...holdings].map(([baseAssetId, baseUnits]) => ({ baseAssetId, baseUnits })),
      },
      orders, fills, receipts,
    });
  }

  /**
   * Read an account's current facts in one pass over the log, without cloning or collecting its
   * history. It refuses the same ids as snapshot() and derives status and units by the same rules.
   */
  #view(accountId: PaperAccountId, orderId?: PaperOrderId, baseAssetId?: string): AccountView {
    if (!validId(accountId, "paper:account:")) {
      this.#fail("invalid-input", "Expected a paper account id");
    }
    let creatorId: string | undefined;
    let status: AccountView["status"] = "active";
    let lastAtMs = 0;
    let quoteUnits = 0n;
    let heldUnits = 0n;
    let order: PaperOrder | undefined;
    let orderFilled = false;
    for (const receipt of this.#log) {
      if (receipt.accountId !== accountId) continue;
      lastAtMs = receipt.atMs;
      if (receipt.kind === "founding-allocation") {
        creatorId = receipt.account.creatorId;
        quoteUnits += receipt.quoteUnits;
      } else if (receipt.kind === "reset") {
        status = "retired";
      } else if (receipt.kind === "order-recorded") {
        if (receipt.order.id === orderId) order = receipt.order;
      } else {
        const fill = receipt.fill;
        quoteUnits += fill.side === "buy" ? -fill.quoteUnits : fill.quoteUnits;
        if (fill.baseAssetId === baseAssetId) heldUnits += fill.side === "buy" ? fill.baseUnits : -fill.baseUnits;
        if (fill.orderId === orderId) orderFilled = true;
      }
    }
    // Every account opens with its founding allocation, so a missing creator means no receipts.
    if (creatorId === undefined) this.#fail("unknown-account", "Unknown paper account");
    return { creatorId, status, lastAtMs, quoteUnits, heldUnits, order, orderFilled };
  }

  /** Status and latest ledger event time, for a caller that does not need the account's history. */
  activity(accountId: PaperAccountId): { readonly status: PaperLedgerSnapshot["status"]; readonly lastAtMs: number } {
    const { status, lastAtMs } = this.#view(accountId);
    return { status, lastAtMs };
  }

  #activeAt(accountId: PaperAccountId, atMs: number, orderId?: PaperOrderId, baseAssetId?: string): AccountView {
    const view = this.#view(accountId, orderId, baseAssetId);
    if (view.status !== "active") this.#fail("retired-account", "Paper account was retired by reset");
    if (!validTime(atMs) || atMs < view.lastAtMs) {
      this.#fail("invalid-input", "Paper event time must not precede existing account history");
    }
    return view;
  }

  refill(accountId: PaperAccountId): PaperRefillDenial {
    this.#events(accountId);
    return { ...this.#result(), accountId, status: "denied", reason: "paper-refill-disabled" };
  }

  resetAccount(accountId: PaperAccountId, atMs: number): PaperAccount {
    const previous = this.#activeAt(accountId, atMs);
    const allocation = this.#newAllocation(previous.creatorId, atMs, accountId);
    this.#log.push(
      { ...this.#receiptBase(accountId, atMs), kind: "reset", nextAccountId: allocation.accountId },
      allocation,
    );
    return structuredClone(allocation.account);
  }

  #validateResult(value: PaperResult): void {
    if (value === null || typeof value !== "object" || value.mode !== "paper" ||
        !isDeepStrictEqual(value.disclosure, this.#disclosure)) {
      this.#fail("invalid-input", "Expected paper mode and the ledger's canonical simulation disclosure");
    }
  }

  registerOrder(input: PaperOrder): PaperReceipt {
    this.#validateResult(input);
    // Read each field once, before any check or ledger read. Only this copy is used from here on,
    // so an accessor or a later change cannot make the recorded order differ from the checked one.
    // Explicit field selection keeps unrelated or live metadata out of the ledger.
    const order: PaperOrder = {
      ...this.#result(), id: input.id, accountId: input.accountId,
      baseAssetId: input.baseAssetId, side: input.side, baseUnits: input.baseUnits,
      quoteRequestId: input.quoteRequestId, createdAtMs: input.createdAtMs,
    };
    if (!validId(order.id, "paper:order:") ||
        !identifier(order.baseAssetId) || order.baseAssetId === PAPER_QUOTE_ASSET ||
        !identifier(order.quoteRequestId) || (order.side !== "buy" && order.side !== "sell") ||
        typeof order.baseUnits !== "bigint" || order.baseUnits <= 0n || !validTime(order.createdAtMs)) {
      this.#fail("invalid-input", "Invalid paper order");
    }
    this.#activeAt(order.accountId, order.createdAtMs);
    if (this.#log.some((receipt) => receipt.kind === "order-recorded" && receipt.order.id === order.id)) {
      this.#fail("duplicate-id", "Duplicate paper order id");
    }
    const receipt: PaperReceipt = {
      ...this.#receiptBase(order.accountId, order.createdAtMs), kind: "order-recorded", order,
    };
    this.#log.push(receipt);
    return structuredClone(receipt);
  }

  /** Record one full reference fill per order. The caller already supplied the all-in amounts.
   * Enforce the minimum disclosed delay, not price attestation or an exact quote arrival time.
   * There is no upper bound here: a trigger order may fill long after it was created. The
   * simulator refuses a quote dated implausibly far ahead, before any fill exists.
   */
  recordFill(input: PaperFill): PaperReceipt {
    this.#validateResult(input);
    // One read per field, as in registerOrder: only this copy is checked and recorded.
    const fill: PaperFill = {
      ...this.#result(), id: input.id, orderId: input.orderId, accountId: input.accountId,
      baseAssetId: input.baseAssetId, side: input.side, baseUnits: input.baseUnits,
      quoteUnits: input.quoteUnits, quoteRequestId: input.quoteRequestId, filledAtMs: input.filledAtMs,
    };
    if (!validId(fill.id, "paper:fill:") || !validId(fill.orderId, "paper:order:") ||
        !identifier(fill.baseAssetId) || fill.baseAssetId === PAPER_QUOTE_ASSET ||
        !identifier(fill.quoteRequestId) || (fill.side !== "buy" && fill.side !== "sell") ||
        typeof fill.baseUnits !== "bigint" || fill.baseUnits <= 0n ||
        typeof fill.quoteUnits !== "bigint" || fill.quoteUnits <= 0n || !validTime(fill.filledAtMs)) {
      this.#fail("invalid-input", "Invalid paper fill");
    }
    const { order, orderFilled, quoteUnits, heldUnits } =
      this.#activeAt(fill.accountId, fill.filledAtMs, fill.orderId, fill.baseAssetId);
    if (this.#log.some((receipt) => receipt.kind === "fill-recorded" && receipt.fill.id === fill.id)) {
      this.#fail("duplicate-id", "Duplicate paper fill id");
    }
    if (order === undefined) this.#fail("unknown-order", "No paper order with that id in this account");
    if (orderFilled) this.#fail("fill-already-recorded", "Paper order already has a fill");
    if (fill.quoteRequestId !== order.quoteRequestId || fill.side !== order.side ||
        fill.baseAssetId !== order.baseAssetId || fill.baseUnits !== order.baseUnits ||
        fill.filledAtMs < order.createdAtMs + this.#disclosure.latencyModel.delayMs) {
      this.#fail("fill-order-mismatch", "Paper fill does not match the registered full order");
    }
    if ((fill.side === "buy" && quoteUnits < fill.quoteUnits) ||
        (fill.side === "sell" && heldUnits < fill.baseUnits)) {
      this.#fail("insufficient-paper-balance", "Insufficient fictional paper balance");
    }
    const receipt: PaperReceipt = {
      ...this.#receiptBase(fill.accountId, fill.filledAtMs), kind: "fill-recorded", fill,
    };
    this.#log.push(receipt);
    return structuredClone(receipt);
  }
}
