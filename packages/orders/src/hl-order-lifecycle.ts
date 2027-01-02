/** Pure Hyperliquid testnet reconciliation. Keep the returned order for JSON replay.
 * Bind reader results to the queried account. Never reuse an intent ID.
 * No signing, sending or implicit clock. Replacement always needs fresh consent. */
import { createHash } from "node:crypto";

type Account = { network: "testnet"; user: string };
type Target = Account & { coin: string; clientOrderId: string };
type Side = "buy" | "sell";
type Id = bigint | string; // Decimal strings on JSON reload.
export type Draft = Account & { intentId: string; coin: string; side: Side; size: string };
export type Fill = {
  orderId: Id; clientOrderId: string | null; coin: string; side: Side;
  tradeId: Id; size: string; timeMs: number; known: boolean;
};
type Page = Account & { kind: "fills-read"; startMs: number; endMs: number } & ({
  status: "complete" | "incomplete";
  covered: { fromMs: number; toMs: number } | null; fills: readonly Fill[]; unmatchedFills: number;
} | { status: "unknown"; reason: "unavailable" | "wrong-source" | "invalid-response" });
type Status = Target & {
  kind: "status"; status: "open" | "filled" | "cancelled" | "rejected"; orderId: Id;
  statusAtMs: number; executedSize: string | null; originalSize: string | null;
};
export type Event = Page | Status | (Target & (
  | {
    kind: "signed";
    /** Venue time no later than send. Subtract maximum skew when using a local clock. */
    signedAtMs: number;
    expiresAtMs: number;
  }
  | { kind: "answer-lost" | "cancel-requested" }
  /** Only unknown-oid by client ID. Sample venue time BEFORE the lookup. */
  | { kind: "not-found"; venueMs: number }
  | ({ kind: "fill" } & Omit<Fill, "known">)
));
export type Order = Readonly<Draft & { clientOrderId: string; evidence: readonly Event[] }>;

function requireValid(ok: unknown): asserts ok {
  if (!ok) throw new TypeError("Invalid Hyperliquid testnet evidence");
}
function matches(s: string, pattern: RegExp) {
  return typeof s === "string" && pattern.test(s);
}
function account(user: string) {
  requireValid(matches(user, /^0x[\da-fA-F]{40}$/));
  return user.toLowerCase();
}
export function clientOrderId(user: string, intentId: string): string {
  requireValid(matches(intentId, /^[A-Za-z0-9._:-]{1,128}$/));
  const tuple = ["bark.hl.order.v1", "testnet", account(user), intentId];
  return "0x" + createHash("sha256").update(JSON.stringify(tuple)).digest("hex").slice(0, 32);
}
function id(value: Id, zero = false) {
  const s = typeof value === "bigint" ? String(value) : value;
  requireValid(matches(s, /^(0|[1-9]\d{0,19})$/) && (zero || s !== "0") && BigInt(s) < (1n << 64n));
  return s;
}
function time(ms: number) {
  requireValid(Number.isSafeInteger(ms) && ms >= 0);
  return ms;
}
// Same 30 decimal places as the testnet reader. Never round a fill.
function units(s: string) {
  requireValid(matches(s, /^(0|[1-9]\d{0,29})(\.\d{1,30})?$/));
  const [whole, fraction = ""] = s.split(".");
  return BigInt(whole + fraction.padEnd(30, "0"));
}
function show(n: bigint) {
  const s = n.toString().padStart(31, "0");
  return (s.slice(0, -30) + "." + s.slice(-30)).replace(/\.?0+$/, "");
}
// structuredClone snapshots own data once, discarding prototypes and refusing proxies.
// Check all indices on the private copy before using any list as evidence.
function dense<T>(list: readonly T[]) {
  requireValid(Array.isArray(list));
  const keys = Object.keys(list);
  requireValid(keys.length === list.length && keys.every((key, i) => key === String(i)));
  return list;
}
export function openOrder(input: Draft): Order {
  return draftOf(structuredClone(input));
}
function draftOf({ network, user, intentId, coin, side, size }: Draft): Order {
  requireValid(network === "testnet" && matches(coin, /^(?:[a-zA-Z0-9]+:)?[a-zA-Z0-9]+$/));
  requireValid((side === "buy" || side === "sell") && units(size) > 0n);
  return Object.freeze({ network, user: account(user), intentId, coin, side, size: show(units(size)),
    clientOrderId: clientOrderId(user, intentId), evidence: Object.freeze([]) });
}
function fill(f: Omit<Fill, "known">) {
  const { coin, side, clientOrderId, size, timeMs } = f;
  requireValid(typeof coin === "string" && coin && (side === "buy" || side === "sell"));
  requireValid(clientOrderId === null || matches(clientOrderId, /^0x[\da-f]{32}$/));
  requireValid(units(size) > 0n && time(timeMs) > 0);
  return { coin, side, clientOrderId, size: show(units(size)), timeMs, orderId: id(f.orderId), tradeId: id(f.tradeId, true) };
}

function normalize(d: Order, e: Event): Event {
  const { network, user, coin, clientOrderId } = d;
  requireValid(e.network === network && account(e.user) === user);
  const { kind } = e;
  if (kind === "fills-read") {
    const { startMs, endMs, status } = e;
    requireValid(time(startMs) <= time(endMs));
    if (status === "unknown") {
      requireValid(["unavailable", "wrong-source", "invalid-response"].includes(e.reason));
      return { kind, network, user, startMs, endMs, status, reason: e.reason };
    }
    const { covered, unmatchedFills } = e;
    requireValid(status === "complete" || status === "incomplete");
    const range = covered === null ? null : Object.freeze({ fromMs: time(covered.fromMs), toMs: time(covered.toMs) });
    requireValid(!range || (startMs <= range.fromMs && range.fromMs <= range.toMs && range.toMs <= endMs));
    requireValid(status !== "complete" || (range?.fromMs === startMs && range.toMs === endMs));
    const fills = dense(e.fills).map(f => {
      requireValid(typeof f.known === "boolean" && startMs <= f.timeMs && f.timeMs <= endMs);
      return Object.freeze({ ...fill(f), known: f.known });
    });
    requireValid(unmatchedFills === fills.filter(f => !f.known).length);
    return { kind, network, user, startMs, endMs, status, covered: range, unmatchedFills, fills: Object.freeze(fills) };
  }
  requireValid(e.coin === coin && e.clientOrderId === clientOrderId);
  const target = { network, user, coin, clientOrderId };
  switch (kind) {
    case "signed":
      requireValid(time(e.signedAtMs) < time(e.expiresAtMs) && Number.isSafeInteger(e.expiresAtMs + 60_000));
      return { ...target, kind, signedAtMs: e.signedAtMs, expiresAtMs: e.expiresAtMs };
    case "answer-lost": case "cancel-requested": return { ...target, kind };
    case "not-found":
      requireValid(!Object.hasOwn(e, "orderId"));
      return { ...target, kind, venueMs: time(e.venueMs) };
    case "fill":
      requireValid(e.side === d.side && id(e.tradeId));
      return { ...fill(e), ...target, kind };
    case "status": {
      const { status, originalSize, executedSize, statusAtMs } = e;
      requireValid(["open", "filled", "cancelled", "rejected"].includes(status) && time(statusAtMs) > 0);
      requireValid(originalSize === null || units(originalSize) === units(d.size));
      return { ...target, kind, status, orderId: id(e.orderId), statusAtMs, originalSize,
        executedSize: executedSize === null ? null : show(units(executedSize)) };
    }
    default: throw new TypeError("Unknown evidence type");
  }
}

// Revalidate after reload. Canonical field order makes repeats idempotent.
function replay(input: Order, extra: Event[] = []): Order {
  const d = draftOf(input);
  requireValid(input.clientOrderId === d.clientOrderId);
  const sorted = [...dense(input.evidence), ...extra].map(e => {
    const event = Object.freeze(normalize(d, e));
    return { event, key: JSON.stringify(event) };
  }).sort((a, b) => a.key < b.key ? -1 : a.key > b.key ? 1 : 0);
  const distinct = sorted.filter((v, i) => v.key !== sorted[i - 1]?.key).map(v => v.event);
  return Object.freeze({ ...d, evidence: Object.freeze(distinct) });
}
export function record(order: Order, event: Event): Order {
  const copy = structuredClone({ order, event });
  return replay(copy.order, [copy.event]);
}

type Phase = "draft" | "signed" | "open" | "partially-filled" | "filled" | "cancelled" | "rejected" | "expired" | "unknown";
type Reason = "answer-lost" | "venue-lost-order" | "contradictory-evidence";

/** executedSize is a lower bound until executionKnown. Null means no figure. */
export function view(input: Order) {
  const d = replay(structuredClone(input));
  const { evidence, clientOrderId } = d;
  const total = units(d.size);
  const signatures = evidence.filter(e => e.kind === "signed");
  const signed = signatures[0];
  const start = signed?.signedAtMs ?? 0;
  const deadline = signed ? signed.expiresAtMs + 60_000 : Infinity;
  const statuses = evidence.filter(e => e.kind === "status");
  const pages = evidence.filter(e => e.kind === "fills-read" && e.status !== "unknown");
  const history = pages.flatMap(p => p.fills);
  const trades = [...evidence.filter(e => e.kind === "fill"), ...history];
  // Resolve numeric-only rows after gathering every binding, even across conflicting reports.
  const linked = [...statuses, ...trades.filter(f => f.clientOrderId === clientOrderId && f.coin === d.coin && f.side === d.side)];
  const ids = Object.fromEntries(linked.map(f => [String(f.orderId), true]));
  let conflict = signatures.length > 1 || Object.keys(ids).length > 1;
  const refers = (f: Omit<Fill, "known">) => f.clientOrderId === clientOrderId || Object.hasOwn(ids, String(f.orderId));
  const belongs = (f: Omit<Fill, "known">) => refers(f) && f.side === d.side && f.coin === d.coin &&
    (f.clientOrderId === null || f.clientOrderId === clientOrderId);
  if (trades.some(f => refers(f) && !belongs(f))) conflict = true;
  const own = trades.filter(belongs).sort((a, b) => a.tradeId < b.tradeId ? -1 : a.tradeId > b.tradeId ? 1 : 0);
  let sum = 0n, largest = 0n, seen = -1;
  for (const [i, f] of own.entries()) {
    if (f.timeMs < start || f.tradeId === "0") conflict = true;
    const prev = own[i - 1];
    const n = units(f.size);
    if (prev?.tradeId !== f.tradeId) largest = 0n;
    else if (prev.size !== f.size || prev.timeMs !== f.timeMs) conflict = true;
    if (n > largest) { sum += n - largest; largest = n; }
    seen = Math.max(seen, f.timeMs);
  }
  if (sum === total && statuses.some(s => s.status === "open" && s.statusAtMs > seen)) conflict = true;

  let amount = sum, exact: bigint | null = null, cancelled = false, rejected = false, filled = false;
  let end = Infinity;
  function prove(n: bigint) {
    if ((exact !== null && exact !== n) || sum > n) conflict = true;
    exact = n;
    if (n > amount) amount = n;
  }
  for (const s of statuses) {
    if (s.statusAtMs < start) conflict = true;
    seen = Math.max(seen, s.statusAtMs);
    if (s.status === "open") {
      if (s.executedSize !== null) conflict = true;
      continue;
    }
    end = Math.min(end, s.statusAtMs);
    cancelled ||= s.status === "cancelled";
    rejected ||= s.status === "rejected";
    filled ||= s.status === "filled";
    if (s.executedSize !== null) prove(units(s.executedSize));
  }
  // Empty pages cannot erase earlier evidence. A resting order may fill after expiry.
  const unmatched = (f: Fill) => (!f.known || f.clientOrderId === null) && f.coin === d.coin && f.side === d.side && f.timeMs >= start;
  const ambiguous = history.filter(f => unmatched(f) && !belongs(f));
  const lookups = evidence.filter(e => e.kind === "not-found");
  const ruledOut = lookups.reduce((ms, e) => e.venueMs > deadline ? Math.min(ms, e.venueMs) : ms, Infinity);
  let expired = false;
  for (const p of pages) {
    if (p.status !== "complete") continue;
    const listed = Object.fromEntries(p.fills.filter(belongs).map(f => [String(f.tradeId), true]));
    if (own.some(f => p.startMs <= f.timeMs && f.timeMs <= p.endMs && !Object.hasOwn(listed, String(f.tradeId)))) conflict = true;
    if (p.startMs > start) continue;
    if (p.endMs >= end && (exact !== null || !ambiguous.some(f => f.timeMs <= end))) prove(sum);
    // Test each negative proof independently. Later bindings or ambiguity must
    // never hide a conflict between that proof and a positive execution.
    if (p.endMs >= ruledOut && !p.fills.some(f => f.clientOrderId === clientOrderId || unmatched(f))) expired = true;
  }
  const gone = lookups.reduce((ms, e) => Math.max(ms, e.venueMs), -1);
  const open = statuses.some(s => s.status === "open");
  if (amount > total || seen > end) conflict = true;
  if (rejected && (open || filled || cancelled || amount > 0n)) conflict = true;
  if (cancelled && (filled || amount === total)) conflict = true;
  if (filled && exact !== null && amount !== total) conflict = true;
  if (expired && (filled || amount > 0n || seen > gone || ((cancelled || rejected) && exact === null))) conflict = true;
  const requested = evidence.some(e => e.kind === "cancel-requested");
  function result(state: Phase, reason?: Reason) {
    const executionKnown = state === "expired" || state === "filled" ||
      ((state === "rejected" || state === "cancelled") && exact !== null);
    const canRetry = executionKnown && state !== "filled";
    return { state, reason, message: reason ? "Outcome unknown. Don't retry." : null,
      executedSize: amount > 0n || executionKnown ? show(amount) : null, executionKnown,
      canRetry, replacementSize: canRetry ? show(total - amount) : null,
      cancelRequest: !requested ? "none" : state === "filled" ? "too-late" : "requested" } as const;
  }
  if (conflict) return result("unknown", "contradictory-evidence");
  if (!signed) return evidence.length ? result("unknown", "answer-lost") : result("draft");
  if (amount === total) return result("filled");
  if (filled) return result("unknown", "answer-lost");
  if (cancelled) return result("cancelled");
  if (rejected) return result("rejected");
  if (seen >= 0 && gone >= seen) return result("unknown", "venue-lost-order");
  if (expired && seen < 0 && !ambiguous.length) return result("expired");
  if (amount > 0n) return result("partially-filled");
  if (seen >= 0) return result("open");
  if (gone >= 0 || requested || evidence.some(e => e.kind === "answer-lost" || e.kind === "fills-read")) {
    return result("unknown", "answer-lost");
  }
  return result("signed");
}

/** End each fill read at or after the lookup it supports. */
export function resyncPlan(input: readonly Order[]) {
  const lookups: Target[] = [];
  const fillReads: (Account & { startMs: number; knownOrders: Id[] })[] = [];
  const sorted = dense(structuredClone(input)).map(d => replay(d))
    .sort((a, b) => a.clientOrderId < b.clientOrderId ? -1 : a.clientOrderId > b.clientOrderId ? 1 : 0);
  for (const [i, d] of sorted.entries()) {
    const { network, user, coin, clientOrderId, evidence } = d;
    const prev = sorted[i - 1];
    if (prev?.clientOrderId === clientOrderId) {
      requireValid(prev.user === user && prev.coin === coin && prev.size === d.size && prev.side === d.side);
    }
    const signatures = evidence.filter(e => e.kind === "signed");
    if (!signatures.length) continue;
    let read = fillReads.find(r => r.user === user);
    if (!read) {
      read = { network, user, startMs: signatures[0].signedAtMs, knownOrders: [] };
      fillReads.push(read);
    }
    for (const e of signatures) read.startMs = Math.min(read.startMs, e.signedAtMs);
    if (!read.knownOrders.includes(clientOrderId)) {
      read.knownOrders.push(clientOrderId);
      lookups.push({ network, user, coin, clientOrderId });
    }
    for (const e of evidence) {
      if (e.kind !== "status" && e.kind !== "fill") continue;
      const oid = BigInt(e.orderId);
      if (!read.knownOrders.includes(oid)) read.knownOrders.push(oid);
    }
    requireValid(read.knownOrders.length <= 2_000);
  }
  for (const r of fillReads) r.knownOrders.sort();
  return { lookups, fillReads };
}
