import { isReadRecord, type RpcSignatureInfo, type RpcTransaction } from "@bark/solana";
import type { PumpLaunchWatcher } from "./watch.js";

/**
 * Launch gap fill.
 *
 * A logs subscription never replays what it missed while its socket was down.
 * This module lists the transactions of that gap, reads each one again and
 * hands its logs to the live watcher, which drops the launches it has already
 * reported.
 *
 * "filled" is a claim about evidence, so it needs proof at both ends. The
 * listing must hold an entry at or after `toSlot`: the node has caught up. It
 * must also hold an entry before `fromSlot`: the node's history goes back far
 * enough. A short or empty page proves neither. Every successful transaction
 * in between must then be read with its complete logs. Anything less is
 * "unfilled".
 *
 * One assumption remains. An entry in `toSlot` itself counts as proof, because
 * a node lists a slot only once it is confirmed, with all its transactions. A
 * provider that lists half-indexed slots breaks this, and nothing in its reply
 * would show it.
 *
 * "filled" says that the watcher received every trace, not that it understood
 * every event. As on the live feed, an event it cannot decode goes to
 * `onError`.
 *
 * What the host must do:
 *
 * 1. Start after the new subscription is acknowledged and its first
 *    notification has arrived. Never start in `onReconnect`, which fires
 *    before the new socket exists. A gap measured there is still growing.
 * 2. Read at confirmed commitment, the commitment of the live feed. A
 *    finalized listing also works, but it returns "node-behind" until
 *    finality catches up.
 * 3. Run one fill at a time per watcher. If the socket drops again before a
 *    fill succeeds, keep the oldest unfilled `fromSlot` and take the new
 *    `toSlot`.
 *
 * Nothing calls this module yet: the package index does not export it.
 */

/** The most rows a node returns for one getSignaturesForAddress call. */
const MAX_PAGE_SIZE = 1000;

/** Two slots that the live feed really observed: 0 < fromSlot <= toSlot. */
export interface LaunchGapRange {
  /** Slot of the last notification before the drop. The watcher writes 0 for "unknown", so 0 is refused. */
  fromSlot: number;
  /** Slot of the first notification after the new subscription was acknowledged. */
  toSlot: number;
}

export interface LaunchGapOptions {
  reads: {
    /**
     * Signatures newest first, for the pump program address or for any other
     * address that every launch is proven to mention. Pass `minContextSlot`
     * on to the node, so that a lagging replica refuses the page.
     */
    signatures(page: { before?: string; limit: number; minContextSlot: number }): Promise<readonly RpcSignatureInfo[]>;
    transaction(signature: string): Promise<RpcTransaction | null>;
  };
  watcher: Pick<PumpLaunchWatcher, "handle">;
  range: LaunchGapRange;
  /** Defaults: pageSize 1000, maxPages 5, maxTransactions 500, concurrency 4. */
  limits?: { pageSize?: number; maxPages?: number; maxTransactions?: number; concurrency?: number };
  /** Stops new reads and further deliveries. Reads already sent are awaited, never cancelled. */
  signal?: AbortSignal;
}

/**
 * - `node-behind`: the listing does not reach `toSlot` yet. Try again shortly.
 * - `history-ended`: the listing ran out before a slot below `fromSlot`.
 * - `page-cap`, `transaction-cap`: the gap is larger than the limits allow.
 * - `read-failed`: a listing page was rejected or malformed.
 * - `evidence-missing`: a transaction could not be read, did not match its
 *   listing, or had missing or truncated logs. Truncated logs never become
 *   whole, so a host that tries again needs a limit.
 * - `delivery-failed`: `onLaunch` or `onError` threw. After a throwing
 *   `onLaunch` the watcher counts the launch as reported. A later fill then
 *   skips it and can return "filled", so the host must recover the signatures
 *   in `unread` itself.
 * - `aborted`: the signal fired first.
 */
export type UnfilledReason = "node-behind" | "history-ended" | "page-cap" | "transaction-cap"
  | "read-failed" | "evidence-missing" | "delivery-failed" | "aborted";

export type LaunchGapResult =
  | {
    status: "filled";
    /** Successful transactions listed inside the range, all read and handed to the watcher. */
    examined: number;
    /** Launches delivered by this fill. Launches already seen live are not counted. */
    launches: number;
  }
  | {
    status: "unfilled";
    reason: UnfilledReason;
    launches: number;
    /**
     * Listed signatures without complete evidence or delivery, oldest first.
     * When the listing itself stopped early, the range can hold more
     * transactions than these.
     */
    unread: readonly string[];
    /** The range that stays unfilled: the one to try again. */
    range: LaunchGapRange;
  };

type ListedRow = Pick<RpcSignatureInfo, "signature" | "slot">;

const isPositive = (value: unknown): value is number => Number.isSafeInteger(value) && (value as number) > 0;

/** Copies the range and limits: a host that moves its cursor meanwhile must not move a running fill. */
function checked(range: LaunchGapRange, limits: LaunchGapOptions["limits"] = {}) {
  const { fromSlot, toSlot } = range;
  if (!isPositive(fromSlot) || !isPositive(toSlot) || fromSlot > toSlot) {
    throw new RangeError("a launch gap needs two observed slots: 0 < fromSlot <= toSlot");
  }
  const { pageSize = MAX_PAGE_SIZE, maxPages = 5, maxTransactions = 500, concurrency = 4 } = limits;
  for (const [name, value] of Object.entries({ pageSize, maxPages, maxTransactions, concurrency })) {
    if (!isPositive(value)) {
      throw new RangeError("launch gap limit " + name + " must be a positive safe integer");
    }
  }
  if (pageSize > MAX_PAGE_SIZE) {
    throw new RangeError("launch gap limit pageSize must not exceed " + MAX_PAGE_SIZE);
  }
  return { fromSlot, toSlot, pageSize, maxPages, maxTransactions, concurrency };
}

/**
 * Rows come from an untrusted node. An unclear `err` is malformed: read as a
 * failed transaction, it would silently hide a launch.
 */
function wellFormed(row: unknown): row is RpcSignatureInfo {
  return isReadRecord(row) && typeof row.signature === "string" && row.signature !== ""
    && Number.isSafeInteger(row.slot) && (row.slot as number) >= 0
    && Object.hasOwn(row, "err") && (row.err === null || typeof row.err === "string" || isReadRecord(row.err));
}

/** The log lines of one listed transaction, or undefined when the reply does not prove them. */
async function readTrace(row: ListedRow, reads: LaunchGapOptions["reads"]): Promise<string[] | undefined> {
  let reply: unknown;
  try {
    reply = await reads.transaction(row.signature);
  } catch {
    return undefined;
  }
  // The reply must be for this transaction, in the listed slot, and successful.
  if (!isReadRecord(reply) || reply.slot !== row.slot || !isReadRecord(reply.meta) || reply.meta.err !== null
    || !isReadRecord(reply.transaction) || !Array.isArray(reply.transaction.signatures)
    || reply.transaction.signatures[0] !== row.signature) {
    return undefined;
  }
  // An ordinary transaction logs its invocations, so an empty list counts as missing logs.
  const lines: unknown = reply.meta.logMessages;
  return Array.isArray(lines) && lines.length > 0 && lines.every((line) => typeof line === "string") ? lines : undefined;
}

/** Reads at most `concurrency` transactions at once and keeps the order of `rows`. */
async function readTraces(
  rows: readonly ListedRow[],
  reads: LaunchGapOptions["reads"],
  concurrency: number,
  aborted: () => boolean,
): Promise<ReadonlyArray<string[] | undefined>> {
  const traces: Array<string[] | undefined> = rows.map(() => undefined);
  // Every worker takes its next row from this one iterator.
  const remaining = rows.entries();
  const worker = async (): Promise<void> => {
    for (const [at, row] of remaining) {
      if (aborted()) return;
      traces[at] = await readTrace(row, reads);
    }
  };
  await Promise.all(Array.from({ length: Math.min(concurrency, rows.length) }, worker));
  return traces;
}

/**
 * Fills one gap and says whether that is proven. Both end slots are read
 * again, because the feed may have missed other transactions in them.
 *
 * Rejects with a RangeError, before any read, for a range or limit that is
 * not usable. Every other failure is an "unfilled" result.
 */
export async function fillLaunchGap(options: LaunchGapOptions): Promise<LaunchGapResult> {
  const { reads, watcher, signal } = options;
  const { fromSlot, toSlot, pageSize, maxPages, maxTransactions, concurrency } = checked(options.range, options.limits);
  const aborted = (): boolean => signal?.aborted === true;
  const listed: ListedRow[] = []; // newest first, as the node lists them
  const stop = (
    reason: UnfilledReason,
    launches = 0,
    unread: readonly string[] = listed.map((row) => row.signature).reverse(),
  ): LaunchGapResult => ({ status: "unfilled", reason, launches, unread, range: { fromSlot, toSlot } });

  let before: string | undefined;
  let last = Number.MAX_SAFE_INTEGER;
  let reachedStart = false;
  for (let page = 0; !reachedStart; page += 1) {
    if (aborted()) return stop("aborted");
    if (page === maxPages) return stop("page-cap");
    let batch: unknown;
    try {
      batch = await reads.signatures({ ...(before === undefined ? {} : { before }), limit: pageSize, minContextSlot: toSlot });
    } catch {
      return stop(aborted() ? "aborted" : "read-failed");
    }
    if (!Array.isArray(batch)) return stop("read-failed");
    if (batch.length === 0) return stop(page === 0 ? "node-behind" : "history-ended");
    if (page === 0 && wellFormed(batch[0]) && batch[0].slot < toSlot) return stop("node-behind");
    for (const row of batch as unknown[]) {
      if (!wellFormed(row) || row.slot > last) return stop("read-failed");
      last = row.slot;
      if (row.slot < fromSlot) {
        reachedStart = true;
        break;
      }
      before = row.signature;
      // Some providers repeat the cursor row at the top of the next page. Only
      // a row that is already listed is skipped, so this hides nothing.
      if (row.slot <= toSlot && row.err === null && listed.at(-1)?.signature !== row.signature) {
        listed.push({ signature: row.signature, slot: row.slot });
      }
    }
  }
  if (listed.length > maxTransactions) return stop("transaction-cap");

  const ordered = [...listed].reverse(); // launches are delivered oldest first
  const traces = await readTraces(ordered, reads, concurrency, aborted);
  if (aborted()) return stop("aborted");

  const unread: string[] = [];
  let launches = 0;
  let threw = false;
  for (const [at, row] of ordered.entries()) {
    // A launch handler may abort: the rest is then neither delivered nor claimed.
    if (aborted()) return stop("aborted", launches, [...unread, ...ordered.slice(at).map((left) => left.signature)]);
    const lines = traces[at];
    if (lines === undefined) {
      unread.push(row.signature);
      continue;
    }
    try {
      if (watcher.handle(row.signature, lines, null, row.slot) !== null) launches += 1;
    } catch {
      threw = true;
      unread.push(row.signature);
      continue;
    }
    // The runtime's own marker: a program can only print lines that start with "Program ".
    if (lines.includes("Log truncated")) unread.push(row.signature);
  }
  if (unread.length > 0) return stop(threw ? "delivery-failed" : "evidence-missing", launches, unread);
  return { status: "filled", examined: ordered.length, launches };
}
