/** Local simulation record store only. No price, fee, claim or live settlement authority. */
import { randomUUID } from "node:crypto";
import { isDeepStrictEqual } from "node:util";
import { loadPaperConfig, type PaperConfig } from "./config.js";
import {
  PAPER_QUOTE_ASSET, referenceDisclosure,
  type PaperAccount, type PaperAccountId, type PaperFill, type PaperOrder,
  type PaperReceiptId, type PaperResult, type SimulatedResultsDisclosure,
} from "./types.js";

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

function nonempty(value: unknown): value is string {
  return typeof value === "string" && value.trim().length > 0;
}

function namespaced(value: unknown, prefix: string): boolean {
  return typeof value === "string" && value.startsWith(prefix) && nonempty(value.slice(prefix.length));
}

function timestamp(value: unknown): value is number {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 0;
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
    if (!nonempty(creatorId) || !timestamp(openedAtMs)) {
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
    if (!namespaced(accountId, "paper:account:")) {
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

  #activeAt(accountId: PaperAccountId, atMs: number): PaperLedgerSnapshot {
    const snapshot = this.snapshot(accountId);
    if (snapshot.status !== "active") this.#fail("retired-account", "Paper account was retired by reset");
    if (!timestamp(atMs) || atMs < snapshot.receipts.at(-1)!.atMs) {
      this.#fail("invalid-input", "Paper event time must not precede existing account history");
    }
    return snapshot;
  }

  refill(accountId: PaperAccountId): PaperRefillDenial {
    this.#events(accountId);
    return { ...this.#result(), accountId, status: "denied", reason: "paper-refill-disabled" };
  }

  resetAccount(accountId: PaperAccountId, atMs: number): PaperAccount {
    const previous = this.#activeAt(accountId, atMs);
    const allocation = this.#newAllocation(previous.account.creatorId, atMs, accountId);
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
    if (!namespaced(input.id, "paper:order:") ||
        !nonempty(input.baseAssetId) || input.baseAssetId === PAPER_QUOTE_ASSET ||
        !nonempty(input.quoteRequestId) || (input.side !== "buy" && input.side !== "sell") ||
        typeof input.baseUnits !== "bigint" || input.baseUnits <= 0n || !timestamp(input.createdAtMs)) {
      this.#fail("invalid-input", "Invalid paper order");
    }
    this.#activeAt(input.accountId, input.createdAtMs);
    if (this.#log.some((receipt) => receipt.kind === "order-recorded" && receipt.order.id === input.id)) {
      this.#fail("duplicate-id", "Duplicate paper order id");
    }
    // Explicit field selection keeps unrelated or live metadata out of the ledger.
    const order: PaperOrder = {
      ...this.#result(), id: input.id, accountId: input.accountId,
      baseAssetId: input.baseAssetId, side: input.side, baseUnits: input.baseUnits,
      quoteRequestId: input.quoteRequestId, createdAtMs: input.createdAtMs,
    };
    const receipt: PaperReceipt = {
      ...this.#receiptBase(order.accountId, order.createdAtMs), kind: "order-recorded", order,
    };
    this.#log.push(receipt);
    return structuredClone(receipt);
  }

  /** Record one full reference fill per order. The caller already supplied the all-in amounts.
   * Enforce the minimum disclosed delay, not price attestation or an exact quote arrival time.
   */
  recordFill(input: PaperFill): PaperReceipt {
    this.#validateResult(input);
    if (!namespaced(input.id, "paper:fill:") || !namespaced(input.orderId, "paper:order:") ||
        !nonempty(input.baseAssetId) || input.baseAssetId === PAPER_QUOTE_ASSET ||
        !nonempty(input.quoteRequestId) || (input.side !== "buy" && input.side !== "sell") ||
        typeof input.baseUnits !== "bigint" || input.baseUnits <= 0n ||
        typeof input.quoteUnits !== "bigint" || input.quoteUnits <= 0n || !timestamp(input.filledAtMs)) {
      this.#fail("invalid-input", "Invalid paper fill");
    }
    const snapshot = this.#activeAt(input.accountId, input.filledAtMs);
    if (this.#log.some((receipt) => receipt.kind === "fill-recorded" && receipt.fill.id === input.id)) {
      this.#fail("duplicate-id", "Duplicate paper fill id");
    }
    const order = snapshot.orders.find((candidate) => candidate.id === input.orderId);
    if (order === undefined) this.#fail("unknown-order", "No paper order with that id in this account");
    if (snapshot.fills.some((fill) => fill.orderId === order.id)) {
      this.#fail("fill-already-recorded", "Paper order already has a fill");
    }
    if (input.quoteRequestId !== order.quoteRequestId || input.side !== order.side ||
        input.baseAssetId !== order.baseAssetId || input.baseUnits !== order.baseUnits ||
        input.filledAtMs < order.createdAtMs + this.#disclosure.latencyModel.delayMs) {
      this.#fail("fill-order-mismatch", "Paper fill does not match the registered full order");
    }
    const held = snapshot.balance.baseBalances.find((entry) => entry.baseAssetId === input.baseAssetId)?.baseUnits ?? 0n;
    if ((input.side === "buy" && snapshot.balance.quoteUnits < input.quoteUnits) ||
        (input.side === "sell" && held < input.baseUnits)) {
      this.#fail("insufficient-paper-balance", "Insufficient fictional paper balance");
    }
    const fill: PaperFill = {
      ...this.#result(), id: input.id, orderId: input.orderId, accountId: input.accountId,
      baseAssetId: input.baseAssetId, side: input.side, baseUnits: input.baseUnits,
      quoteUnits: input.quoteUnits, quoteRequestId: input.quoteRequestId, filledAtMs: input.filledAtMs,
    };
    const receipt: PaperReceipt = {
      ...this.#receiptBase(fill.accountId, fill.filledAtMs), kind: "fill-recorded", fill,
    };
    this.#log.push(receipt);
    return structuredClone(receipt);
  }
}
