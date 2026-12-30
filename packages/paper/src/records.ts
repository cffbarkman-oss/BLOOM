/** Local, synthetic order records. This service adds lifecycle metadata to the
 * original append-only ledger; it is not a quote issuer or an execution engine. */
import { randomUUID } from "node:crypto";
import {
  createPaperHyperliquidPreview, type PaperHyperliquidPreviewRecord, type PaperHyperliquidPreviewRequest,
} from "./hl-order-preview.js";
import { PaperLedger, PaperLedgerError, type PaperLedgerSnapshot } from "./ledger.js";
import { ReferenceSimulator, type PaperQuoteInput } from "./simulator.js";
import {
  PAPER_QUOTE_ASSET, referenceDisclosure,
  type PaperAccount, type PaperAccountId, type PaperFill, type PaperOrder,
  type PaperOrderId, type PaperResult, type SimulatedResultsDisclosure,
} from "./types.js";
import { validId, validTime } from "./validation.js";
import { requireSyntheticLeaderboardAccess, type SyntheticLeaderboardAccess } from "./leaderboard-access.js";

export const PAPER_RECORD_SIMULATOR = "reference-naive" as const;
/** Most Hyperliquid previews kept for one account. The next one is refused, and no old one is dropped. */
export const PAPER_HYPERLIQUID_PREVIEW_LIMIT = 1_000;
const LEADERBOARD_MAX_ACCOUNTS = 128;
const LEADERBOARD_MAX_ORDERS = 20_000;
interface RecordContext extends PaperResult {
  readonly simulator: typeof PAPER_RECORD_SIMULATOR;
}

export interface PaperOrderIntent {
  readonly mode: "paper";
  readonly simulator: typeof PAPER_RECORD_SIMULATOR;
  readonly accountId: PaperAccountId;
  readonly kind: "market" | "limit";
  readonly side: PaperOrder["side"];
  readonly baseAssetId: string;
  readonly baseUnits: bigint;
  readonly quoteRequestId: string;
  readonly createdAtMs: number;
  /** Exact fictional cents for the entire base quantity, recorded only.
   * This value is not a trigger, market price, reservation or authority. */
  readonly limitQuoteUnits: bigint | null;
}

export type PaperOrderStatus = "open" | "filled" | "rejected" | "cancelled";

export interface PaperOrderTransition extends RecordContext {
  readonly status: PaperOrderStatus;
  readonly atMs: number;
  readonly reason: string | null;
}

export interface PaperOrderRecord extends PaperOrder, RecordContext {
  readonly kind: PaperOrderIntent["kind"];
  readonly limitQuoteUnits: bigint | null;
  readonly status: PaperOrderStatus;
  readonly updatedAtMs: number;
  readonly fill: (PaperFill & RecordContext) | null;
  readonly reason: string | null;
  readonly transitions: readonly PaperOrderTransition[];
}

export interface PaperOrderHistoryPage extends RecordContext {
  readonly records: readonly PaperOrderRecord[];
  readonly nextCursor: string | null;
}

export interface PaperAccountArchive extends RecordContext {
  /** Existing retired ledger snapshot including the append-only reset receipt. */
  readonly snapshot: PaperLedgerSnapshot;
  readonly records: readonly PaperOrderRecord[];
}

export interface PaperAccountReset extends RecordContext {
  readonly account: PaperAccount;
  readonly archive: PaperAccountArchive;
}

/** Internal host-only input for the synthetic leaderboard. Only recorded
 * completed orders and a whole local account/reset inventory are transferred;
 * there are no balances, amounts, wallet addresses or market observations. */
export interface PaperLeaderboardPrivateAccount {
  readonly synthetic: true;
  readonly simulated: true;
  readonly creatorId: string;
  readonly accountId: PaperAccountId;
  readonly openedAtMs: number;
  readonly resetFrom: PaperAccountId | null;
  readonly status: PaperLedgerSnapshot["status"];
  readonly fills: readonly {
    readonly synthetic: true;
    readonly simulated: true;
    readonly quoteRequestId: string;
    readonly filledAtMs: number;
  }[];
}

export type PaperRecordsErrorCode =
  | "invalid-input" | "invalid-cursor" | "unknown-order" | "terminal-order" | "limit-unavailable"
  | "preview-limit";

export class PaperRecordsError extends Error implements RecordContext {
  override readonly name = "PaperRecordsError";
  readonly mode = "paper" as const;
  readonly simulator = PAPER_RECORD_SIMULATOR;

  constructor(
    readonly code: PaperRecordsErrorCode,
    readonly disclosure: SimulatedResultsDisclosure,
    message: string,
  ) {
    super(message);
  }
}

function identifier(value: unknown): value is string {
  return typeof value === "string" && value.length > 0 && value.length <= 128 &&
    !/[\s/\\\u0000-\u001f\u007f]/.test(value);
}

function positiveUnits(value: unknown): value is bigint {
  return typeof value === "bigint" && value > 0n;
}

function encodeHistoryCursor(accountId: PaperAccountId, orderId: PaperOrderId): string {
  return Buffer.from(JSON.stringify([1, "paper-orders", accountId, orderId]), "utf8").toString("base64url");
}

function decodeHistoryCursor(value: unknown, accountId: PaperAccountId): PaperOrderId | null {
  if (typeof value !== "string" || value.length > 1024 || !/^[A-Za-z0-9_-]+$/.test(value)) return null;
  try {
    const decoded: unknown = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(Buffer.from(value, "base64url")));
    if (!Array.isArray(decoded) || decoded.length !== 4 || decoded[0] !== 1 || decoded[1] !== "paper-orders" ||
        decoded[2] !== accountId || !validId(decoded[3], "paper:order:")) return null;
    const orderId = decoded[3] as PaperOrderId;
    return encodeHistoryCursor(accountId, orderId) === value ? orderId : null;
  } catch {
    return null;
  }
}

/** One local journal, not a durable or distributed lifecycle. A reset retains
 * the retired journal and closes every still-open record in that account.
 * No fill can be supplied directly to this service; only ReferenceSimulator
 * results enter its private ledger after the ledger's existing checks. */
export class PaperRecords {
  readonly #ledger: PaperLedger;
  readonly #simulator: ReferenceSimulator;
  readonly #disclosure: SimulatedResultsDisclosure;
  readonly #records = new Map<PaperOrderId, PaperOrderRecord>();
  readonly #archives = new Map<PaperAccountId, PaperAccountArchive>();
  readonly #accounts = new Set<PaperAccountId>();
  /** Oldest first. Kept apart from the orders, because a preview is not one. */
  readonly #hyperliquidPreviews = new Map<PaperAccountId, PaperHyperliquidPreviewRecord[]>();

  constructor(seed: number, configPath?: string | URL) {
    this.#ledger = new PaperLedger(seed, configPath);
    this.#simulator = new ReferenceSimulator(seed);
    this.#disclosure = referenceDisclosure(seed);
  }

  #context(): RecordContext {
    return { mode: "paper", simulator: PAPER_RECORD_SIMULATOR, disclosure: this.#disclosure };
  }

  #fail(code: PaperRecordsErrorCode, message: string): never {
    throw new PaperRecordsError(code, this.#disclosure, message);
  }

  createAccount(creatorId: string, atMs: number): PaperAccount {
    const account = this.#ledger.createAccount(creatorId, atMs);
    this.#accounts.add(account.id);
    return account;
  }

  snapshot(accountId: PaperAccountId): PaperLedgerSnapshot {
    return this.#ledger.snapshot(accountId);
  }

  /** Full local inventory, not a user-supplied candidate list. Restricted to
   * synthetic host code; never forward this private projection through HTTP. */
  syntheticLeaderboardInventory(access: SyntheticLeaderboardAccess): readonly PaperLeaderboardPrivateAccount[] {
    requireSyntheticLeaderboardAccess(access);
    // Bound all records, including cancelled/open/rejected orders and retired
    // accounts, before reading any snapshots. Never rank a truncated subset.
    if (this.#accounts.size > LEADERBOARD_MAX_ACCOUNTS || this.#records.size > LEADERBOARD_MAX_ORDERS) {
      throw new RangeError("Synthetic paper leaderboard capacity exceeded; complete inventory required");
    }
    return [...this.#accounts].map(accountId => {
      const { account, status, fills } = this.#ledger.snapshot(accountId);
      return {
        synthetic: true, simulated: true,
        creatorId: account.creatorId, accountId, openedAtMs: account.openedAtMs,
        resetFrom: account.resetFrom, status,
        fills: fills.map(fill => ({
          synthetic: true, simulated: true, quoteRequestId: fill.quoteRequestId, filledAtMs: fill.filledAtMs,
        })),
      };
    });
  }

  #accountRecords(accountId: PaperAccountId): PaperOrderRecord[] {
    return [...this.#records.values()].filter(row => row.accountId === accountId).reverse();
  }

  /** Latest ledger or lifecycle event time; a cancel or rejection has no ledger receipt. */
  #latestAt(accountId: PaperAccountId, activity = this.#ledger.activity(accountId)): number {
    let latest = activity.lastAtMs;
    for (const row of this.#accountRecords(accountId)) {
      latest = Math.max(latest, row.updatedAtMs);
    }
    return latest;
  }

  #activeAt(accountId: PaperAccountId, atMs?: number): void {
    const activity = this.#ledger.activity(accountId);
    if (activity.status !== "active") {
      throw new PaperLedgerError("retired-account", this.#disclosure, "Paper account was retired by reset");
    }
    if (atMs !== undefined && (!validTime(atMs) || atMs < this.#latestAt(accountId, activity))) {
      this.#fail("invalid-input", "Paper event time must not precede local history");
    }
  }

  #lookup(accountId: PaperAccountId, orderId: PaperOrderId): PaperOrderRecord {
    if (!validId(orderId, "paper:order:")) this.#fail("invalid-input", "Expected a paper order id");
    const row = this.#records.get(orderId);
    if (!row || row.accountId !== accountId) this.#fail("unknown-order", "No paper order with that id in this account");
    return row;
  }

  #requireOpen(accountId: PaperAccountId, orderId: PaperOrderId): PaperOrderRecord {
    const row = this.#lookup(accountId, orderId);
    if (row.status !== "open") this.#fail("terminal-order", "Paper order is not open");
    return row;
  }

  createOrder(input: PaperOrderIntent): PaperOrderRecord {
    if (input == null || input.mode !== "paper" || input.simulator !== PAPER_RECORD_SIMULATOR ||
        (input.kind !== "market" && input.kind !== "limit") ||
        (input.side !== "buy" && input.side !== "sell") || !identifier(input.baseAssetId) ||
        input.baseAssetId === PAPER_QUOTE_ASSET || !positiveUnits(input.baseUnits) ||
        !identifier(input.quoteRequestId) || !validTime(input.createdAtMs) ||
        (input.kind === "market" ? input.limitQuoteUnits !== null : !positiveUnits(input.limitQuoteUnits))) {
      this.#fail("invalid-input", "Invalid paper order intent");
    }
    this.#activeAt(input.accountId, input.createdAtMs);
    const order: PaperOrder = {
      mode: "paper", disclosure: this.#disclosure, id: `paper:order:${randomUUID()}`,
      accountId: input.accountId, side: input.side, baseAssetId: input.baseAssetId,
      baseUnits: input.baseUnits, quoteRequestId: input.quoteRequestId, createdAtMs: input.createdAtMs,
    };
    const receipt = this.#ledger.registerOrder(order);
    if (receipt.kind !== "order-recorded") throw new Error("Unexpected paper order receipt");
    const record: PaperOrderRecord = {
      ...receipt.order, ...this.#context(), kind: input.kind, limitQuoteUnits: input.limitQuoteUnits,
      status: "open", updatedAtMs: order.createdAtMs, fill: null, reason: null,
      transitions: [{ ...this.#context(), status: "open", atMs: order.createdAtMs, reason: null }],
    };
    this.#records.set(record.id, record);
    return structuredClone(record);
  }

  getOrder(accountId: PaperAccountId, orderId: PaperOrderId): PaperOrderRecord {
    this.#ledger.activity(accountId); // refuses an invalid or unknown account first
    return structuredClone(this.#lookup(accountId, orderId));
  }

  #finish(
    row: PaperOrderRecord, status: Exclude<PaperOrderStatus, "open">, atMs: number,
    reason: string | null, fill: PaperFill | null = null,
  ): PaperOrderRecord {
    const next: PaperOrderRecord = {
      ...row, status, updatedAtMs: atMs, reason,
      fill: fill === null ? null : { ...fill, ...this.#context() },
      transitions: [...row.transitions, { ...this.#context(), status, atMs, reason }],
    };
    this.#records.set(row.id, next);
    return structuredClone(next);
  }

  /** Trusted host only: the quote is independently supplied, not caller fill
   * amounts. Rejection time is the supplied local synthetic event timestamp
   * or (if absent) the latest journal timestamp. A successful fill always
   * uses exactly the simulator's timestamp and amounts, never that event time. */
  simulate(accountId: PaperAccountId, orderId: PaperOrderId, quote: PaperQuoteInput, atMs?: number): PaperOrderRecord {
    this.#activeAt(accountId, atMs);
    const row = this.#requireOpen(accountId, orderId);
    if (row.kind === "limit") {
      // TODO(frontier: F15) Limit intent is only a record. No trigger, expiry or fill model.
      this.#fail("limit-unavailable", "Limit orders are records only");
    }
    const result = this.#simulator.simulate(row, quote, atMs);
    if (result.status === "rejected") {
      return this.#finish(row, "rejected", atMs ?? this.#latestAt(accountId), result.reason);
    }
    this.#activeAt(accountId, result.fill.filledAtMs);
    try {
      const receipt = this.#ledger.recordFill(result.fill);
      if (receipt.kind !== "fill-recorded") throw new Error("Unexpected paper fill receipt");
      return this.#finish(row, "filled", receipt.fill.filledAtMs, null, receipt.fill);
    } catch (error) {
      if (error instanceof PaperLedgerError && error.code === "insufficient-paper-balance") {
        // The reference simulator provided a candidate; the ledger refused it.
        // No fill or balance delta is recorded.
        return this.#finish(row, "rejected", result.fill.filledAtMs, error.code);
      }
      throw error;
    }
  }

  cancel(accountId: PaperAccountId, orderId: PaperOrderId, atMs: number): PaperOrderRecord {
    if (!validTime(atMs)) this.#fail("invalid-input", "Invalid cancellation time");
    this.#activeAt(accountId, atMs);
    return this.#finish(this.#requireOpen(accountId, orderId), "cancelled", atMs, "user-cancelled");
  }

  /** Latest creation first, stable append-order ties, independent of status
   * changes. Inserting a new order cannot make an existing cursor repeat. */
  allRecords(accountId: PaperAccountId): readonly PaperOrderRecord[] {
    this.#ledger.activity(accountId); // refuses an invalid or unknown account first
    return structuredClone(this.#accountRecords(accountId));
  }

  history(accountId: PaperAccountId, options: { readonly cursor?: string; readonly limit?: number } = {}): PaperOrderHistoryPage {
    this.#ledger.activity(accountId); // refuses an invalid or unknown account first
    const records = this.#accountRecords(accountId); // live rows: only the chosen page is cloned
    const limit = options.limit ?? 50;
    if (!Number.isSafeInteger(limit) || limit < 1 || limit > 200) {
      this.#fail("invalid-input", "Invalid paper history limit");
    }
    let start = 0;
    if (options.cursor !== undefined) {
      const position = decodeHistoryCursor(options.cursor, accountId);
      const index = records.findIndex(row => row.id === position);
      if (index < 0) this.#fail("invalid-cursor", "Invalid paper history cursor");
      start = index + 1;
    }
    const page = records.slice(start, start + limit);
    const nextCursor = start + page.length < records.length && page.length > 0
      ? encodeHistoryCursor(accountId, page.at(-1)!.id) : null;
    return structuredClone({ ...this.#context(), records: page, nextCursor });
  }

  /** Keeps a Hyperliquid order preview for an active account. This is not an order: it cannot be simulated,
   * filled or cancelled. It has no effect on the balance, on orders or on the times they may have. Its own
   * time must not be before the opening of the account or before the previous preview.
   *
   * Throws a `PaperHyperliquidPreviewError` when the preview itself is refused. */
  recordHyperliquidPreview(input: PaperHyperliquidPreviewRequest): PaperHyperliquidPreviewRecord {
    const record = createPaperHyperliquidPreview(this.#disclosure.seed, input);
    const { accountId, recordedAtMs } = record;
    this.#activeAt(accountId);
    const kept = this.#hyperliquidPreviews.get(accountId) ?? [];
    if (recordedAtMs < (kept.at(-1)?.recordedAtMs ?? this.#ledger.getAccount(accountId).openedAtMs)) {
      this.#fail("invalid-input", "Preview time must not precede the account or its previous preview");
    }
    if (kept.length >= PAPER_HYPERLIQUID_PREVIEW_LIMIT) {
      this.#fail("preview-limit", "Paper account cannot hold more Hyperliquid previews");
    }
    kept.push(record);
    this.#hyperliquidPreviews.set(accountId, kept);
    return record;
  }

  /** The account's Hyperliquid previews, latest first. They stay readable after a reset, under the retired
   * account. They are not orders, so the order history, archive and export do not contain them. */
  hyperliquidPreviews(accountId: PaperAccountId): readonly PaperHyperliquidPreviewRecord[] {
    this.#ledger.activity(accountId); // refuses an invalid or unknown account first
    return [...(this.#hyperliquidPreviews.get(accountId) ?? [])].reverse();
  }

  reset(accountId: PaperAccountId, atMs: number): PaperAccountReset {
    if (!validTime(atMs)) this.#fail("invalid-input", "Invalid reset time");
    this.#activeAt(accountId, atMs);
    const account = this.#ledger.resetAccount(accountId, atMs);
    this.#accounts.add(account.id);
    for (const row of this.#accountRecords(accountId)) {
      if (row.status === "open") this.#finish(row, "cancelled", atMs, "account-reset");
    }
    const archive: PaperAccountArchive = {
      ...this.#context(), snapshot: this.snapshot(accountId), records: this.#accountRecords(accountId),
    };
    this.#archives.set(accountId, archive);
    return structuredClone({ ...this.#context(), account, archive });
  }

  archive(accountId: PaperAccountId): PaperAccountArchive | undefined {
    this.snapshot(accountId);
    const archive = this.#archives.get(accountId);
    return archive === undefined ? undefined : structuredClone(archive);
  }
}
