/**
 * Trade progress for the trading client: one plain status per order, as a snapshot or as a live stream.
 *
 * `GET /orders/:requestId` keeps its JSON order. A client asks for progress with the Accept header:
 *
 *   application/vnd.bark.trade-status+json   one TradeStatus
 *   text/event-stream                        the same TradeStatus now, and again after every change
 *
 * Both are read-only and pass the same key, scope, rate limit and order-ownership checks as the order.
 * The server reads the order through the host's `orders` port. It never asks a chain or a wallet.
 *
 * Stream frames:
 *
 *   event: status   data: TradeStatus. The first one is the snapshot. Each frame is complete, so a lost one is harmless.
 *   event: bye      data: { reason }. The stream ends here on purpose:
 *                     final        the status can no longer change; do not reconnect
 *                     reconnect    planned end (stream age or server shutdown); connect again
 *                     unavailable  the order can't be read any more; connect again for the reason
 *
 * One key may hold 8 open streams. The next one gets 429 with Retry-After.
 *
 * To reconnect, repeat the request. There is no replay position: the new stream starts with a snapshot.
 * `revision` only rises for one order. A client that mixes snapshots and streams drops a lower revision.
 *
 * `reason` is the stable code to switch on or to translate. `message` is its English explanation.
 */

import type { ServerResponse } from "node:http";
import type { OrderRecord } from "@bark/execution";
import type { HttpLimits } from "./http-limits.js";

export const TRADE_STATUS_TYPE = "application/vnd.bark.trade-status+json";

export type TradeStatusName =
  | "awaiting-review" | "submitted" | "processed" | "confirmed" | "finalized" | "failed" | "expired" | "unknown";

const MESSAGES = {
  "review": "Review this trade and approve it to continue. Nothing has been signed or sent.",
  "wallet-approval": "Approve or decline this trade in your wallet. The wallet has not answered yet.",
  "signed": "You approved this trade, but there is no record yet that it was sent. Wait, and don't approve it again.",
  "sent": "The transaction was sent. No block is known to include it yet.",
  "in-block": "A block includes the transaction. It is not confirmed yet and can still be dropped.",
  "confirmed": "The network confirmed the transaction. It is not final yet.",
  "reverting": "A block includes the transaction, but it reported an error. Wait for the final result before you try again.",
  "finalized": "The transaction succeeded and is final.",
  "reverted": "The transaction ran and failed, and that is final. The trade did not happen. The network may still have charged a fee.",
  "wallet-rejected": "The wallet declined this trade. Nothing was sent and no funds moved. Request a new quote if you still want to trade.",
  "refused": "This trade was refused before anything was signed. Nothing was sent and no funds moved.",
  "quote-expired": "The quote ran out before the trade was approved. Nothing was sent and no funds moved. Request a new quote to trade.",
  "not-executed": "The transaction ran out of time. Finalized checks found no execution. A new trade needs your fresh approval.",
  "contradicted": "An earlier check found no execution, but the chain now shows this transaction. Don't retry.",
  "outcome-unknown": "Outcome unknown. Don't retry. The trade may still have gone through.",
  "unrecognized": "The progress of this trade can't be read. Don't retry.",
} as const;

export type TradeStatusReason = keyof typeof MESSAGES;

/** Everything the client sees. Stored notes, upstream errors and the key id never leave the server process. */
export interface TradeStatus {
  readonly requestId: string;
  readonly status: TradeStatusName;
  readonly reason: TradeStatusReason;
  readonly message: string;
  /** True when no later update can change the status. */
  readonly final: boolean;
  /** The public transaction id. Null when there is none, and when the stored text has another shape. */
  readonly signature: string | null;
  /** The slot of the latest chain answer. */
  readonly slot: number | null;
  /** Milliseconds since the epoch. */
  readonly updatedAt: number;
  /** The number of recorded steps. */
  readonly revision: number;
}

// Step notes of OrderReconciler. They are the only record of a wallet hand-off and of a commitment level.
const WALLET_NOTE = "handed to a wallet; awaiting its answer";
const CONFIRMED_NOTE = "confirmed, awaiting finality";
const PROCESSED_NOTE = "processed, awaiting confirmation";

/** 64 bytes in base58. Signed transaction bytes are longer, and a URL has other characters. */
const SIGNATURE = /^[1-9A-HJ-NP-Za-km-z]{64,88}$/u;

/** The highest level reported since the order became pending. A lower answer after it is from a slower node. */
function commitment({ history, contradiction }: OrderRecord): "processed" | "confirmed" | null {
  let level: "processed" | "confirmed" | null = null;
  for (let at = history.length - 1; at >= 0 && history[at]!.state === "pending"; at -= 1) {
    const { note } = history[at]!;
    if (note === CONFIRMED_NOTE) return "confirmed";
    if (note === PROCESSED_NOTE) level = "processed";
    // The step that contradicts an absence release has its own note. Its level is in the incident.
    else if (contradiction?.commitment === "confirmed") return "confirmed";
    else if (contradiction?.commitment === "processed") level = "processed";
  }
  return level;
}

function progress(record: OrderRecord): readonly [TradeStatusName, TradeStatusReason] {
  const { history } = record;
  // Finalized evidence decides, whatever was stored after it. An expiry or a refusal decides only while
  // nothing was signed: a signature may be on chain. Older rows hold such an order for reconciliation.
  const unsigned = record.signature === null && record.absence === undefined;
  const decided = history.find(({ state }) => state === "landed" || state === "failed" ||
    (unsigned && (state === "expired" || state === "rejected")));
  const inWallet = history.some(({ state, note }) => state === "quoted" && note === WALLET_NOTE);
  const contradicted = record.contradiction !== undefined;
  switch (decided?.state ?? (history.at(-1)?.state === record.state ? record.state : undefined)) {
    case "quoted": return ["awaiting-review", inWallet ? "wallet-approval" : "review"];
    // Signed bytes may be sent without a record of it. Submission is not known.
    case "signed": return ["unknown", "signed"];
    case "submitted": return ["submitted", "sent"];
    case "pending": {
      const level = commitment(record);
      if (level === null) return ["unknown", "unrecognized"];
      if (contradicted) return [level, "contradicted"];
      if (record.error !== null) return [level, "reverting"];
      return level === "confirmed" ? ["confirmed", "confirmed"] : ["processed", "in-block"];
    }
    case "landed": return ["finalized", contradicted ? "contradicted" : "finalized"];
    case "failed": return ["failed", contradicted ? "contradicted" : "reverted"];
    case "reconciled-absent": return ["expired", "not-executed"];
    case "expired": return decided ? ["expired", "quote-expired"] : ["unknown", "outcome-unknown"];
    case "rejected":
      if (decided) return ["failed", inWallet ? "wallet-rejected" : "refused"];
      // The file store keeps an absence release under this older name.
      return record.absence === undefined ? ["unknown", "outcome-unknown"] : ["expired", "not-executed"];
    case "unknown-pending-reconciliation": return ["unknown", "outcome-unknown"];
    default: return ["unknown", "unrecognized"];
  }
}

export function tradeStatus(record: OrderRecord): TradeStatus {
  const [status, reason] = progress(record);
  return {
    requestId: record.requestId,
    status,
    reason,
    message: MESSAGES[reason],
    // Not "not-executed": a later chain answer can still contradict an absence release.
    final: status === "finalized" || status === "failed" || reason === "quote-expired",
    signature: record.signature !== null && SIGNATURE.test(record.signature) ? record.signature : null,
    slot: record.slot,
    updatedAt: record.updatedAt,
    revision: record.history.length,
  };
}

/** The representation that an Accept header asks for by name. Anything else gets the JSON order. */
export function orderRepresentation(accept: string | undefined): "order" | "snapshot" | "stream" {
  let chosen: "order" | "snapshot" | "stream" = "order";
  let best = 0;
  for (const range of (accept ?? "").split(",")) {
    const [type, ...parameters] = range.split(";").map(part => part.trim().toLowerCase());
    const named = type === "text/event-stream" ? "stream" : type === TRADE_STATUS_TYPE ? "snapshot"
      : type === "application/json" ? "order" : null;
    const quality = parameters.find(parameter => parameter.startsWith("q="));
    const weight = quality === undefined ? 1 : Number(quality.slice(2));
    if (named !== null && weight > best) { chosen = named; best = weight; }
  }
  return chosen;
}

const POLL_MS = 500;
const HEARTBEAT_MS = 5_000;
const STREAMS_PER_KEY = 8;
const STREAMS_PER_SERVER = 512;

/** Counts one more open stream for the key. Returns its release, or null when the key or the server is full. */
export function takeStreamPlace(open: Map<string, number>, keyId: string): (() => void) | null {
  let total = 0;
  for (const count of open.values()) total += count;
  const held = open.get(keyId) ?? 0;
  if (held >= STREAMS_PER_KEY || total >= STREAMS_PER_SERVER) return null;
  open.set(keyId, held + 1);
  let released = false;
  return () => {
    if (released) return;
    released = true;
    const left = (open.get(keyId) ?? 1) - 1;
    if (left > 0) open.set(keyId, left);
    else open.delete(keyId);
  };
}

export interface TradeStatusStream {
  readonly res: ServerResponse;
  readonly headers: Readonly<Record<string, string>>;
  readonly first: TradeStatus;
  /** Reads the order again behind the same access checks. Null when this caller may not see it any more. */
  readonly read: () => TradeStatus | null;
  /** True once the server is shutting down. */
  readonly closing: () => boolean;
  readonly limits: HttpLimits;
  /** Called when the response is over, possibly more than once. */
  readonly release: () => void;
}

/**
 * Sends the snapshot, then follows the order until it is final, the client leaves or the stream is old.
 *
 * The stream lives inside the server's transport limits. It ends itself before the response deadline, so
 * the client's credential is checked in full again on each reconnect. The heartbeat beats the idle limit.
 * A slow reader gets no backlog: while its buffer is full nothing is written, and then only the newest status.
 */
export function streamTradeStatus({ res, headers, first, read, closing, limits, release }: TradeStatusStream): void {
  const stop = (): void => {
    clearInterval(poll);
    clearInterval(heartbeat);
    clearTimeout(age);
  };
  const bye = (reason: "final" | "reconnect" | "unavailable"): void => {
    stop();
    res.end("event: bye\ndata: " + JSON.stringify({ reason }) + "\n\n");
  };
  let sent = { revision: -1, text: "" };
  const send = (status: TradeStatus): void => {
    const text = JSON.stringify(status);
    // Fewer steps than already sent means an old read, never progress.
    if (status.revision < sent.revision || text === sent.text) return;
    sent = { revision: status.revision, text };
    res.write("event: status\ndata: " + text + "\n\n");
    if (status.final) bye("final");
  };
  const follow = (): void => {
    if (closing()) { bye("reconnect"); return; }
    if (res.writableNeedDrain) return;
    let next: TradeStatus | null = null;
    try { next = read(); } catch { /* The reason stays on the server; a reconnect gets the ordinary error. */ }
    if (next === null) bye("unavailable");
    else send(next);
  };
  const poll = setInterval(follow, POLL_MS);
  const heartbeat = setInterval(() => { if (!res.writableNeedDrain) res.write(": keep-alive\n\n"); },
    Math.max(1, Math.min(HEARTBEAT_MS, Math.floor(limits.idleTimeoutMs / 2))));
  const age = setTimeout(() => { bye("reconnect"); }, Math.floor(limits.requestTimeoutMs * 5 / 6));
  res.once("close", () => { stop(); release(); });
  res.writeHead(200, { ...headers, "content-type": "text/event-stream; charset=utf-8", "content-language": "en",
    "cache-control": "no-store", "x-accel-buffering": "no" });
  res.write("retry: 1000\n\n");
  send(first);
  // A pipelined request waits behind another response and never learns that its client left. It gets no stream.
  if (res.socket === null) {
    if (!first.final) bye("reconnect");
    release();
  }
}
