import { requireAssumption, requireDecision } from "@bark/frontier-gates/decisions";
import { profile } from "@bark/frontier-gates/profile";

if (profile !== "test") requireDecision(requireAssumption("DECISION-Q01-CURVE-R").question);
requireAssumption("ASSUME-Q01-CANDIDATE-PATHS");

requireAssumption("ASSUME-Q03-ZERO-FEE-PLANNING");

export const paths = ["dbc-damm", "launchlab-cpmm"] as const;
export type Path = typeof paths[number];
export const modes = ["exact-out", "partial-fill", "bounded-exact-in"] as const;
export type Mode = typeof modes[number];
export const Q = 1n << 64n;
export const U = Q - 1n;
export interface State {
  base: bigint; quote: bigint; // virtual trading reserves
  sqrt: bigint; liquidity: bigint; // DBC one-segment encoding
  inventory: bigint; raised: bigint; threshold: bigint; migrationBase: bigint;
  migrated: boolean;
}
export type Instruction =
  | { kind: "migrate"; permission: boolean }
  | { kind: "trade"; side: "buy" | "sell"; mode: Mode; cap: bigint; target: bigint };
export interface Effect {
  status: "fill" | "migration" | "closed" | "permission" | "threshold" | "limit" | "width";
  debit: bigint; receipt: bigint; unused: bigint; successorBase: bigint; successorQuote: bigint;
  baseFee: bigint; quoteFee: bigint; post: State;
}
export interface ProviderFillAdapter {
  predict(state: State, ix: Instruction): Effect;
}
const ceil = (a: bigint, b: bigint) => (a + b - 1n) / b;

// Zero trade fees and plain synthetic mints. Only one DBC liquidity interval.
function exchange(path: Path, s: State, buy: boolean, exactOut: boolean, amount: bigint) {
  const x = buy ? s.quote : s.base;
  const y = buy ? s.base : s.quote;
  if (path === "launchlab-cpmm") {
    const debit = exactOut ? ceil(x * amount, y - amount) : amount;
    const receipt = exactOut ? amount : y * amount / (x + amount);
    return { debit, receipt, sqrt: s.sqrt };
  }
  const p = s.sqrt;
  const l = s.liquidity;
  if (buy) {
    const sqrt = exactOut ? ceil(l * p, l - amount * p) : p + amount * Q * Q / l;
    return { sqrt, debit: exactOut ? ceil(l * (sqrt - p), Q * Q) : amount,
      receipt: exactOut ? amount : l * (sqrt - p) / (p * sqrt) };
  }
  const sqrt = exactOut ? p - ceil(amount * Q * Q, l) : ceil(l * p, l + amount * p);
  return { sqrt, debit: exactOut ? ceil(l * (p - sqrt), p * sqrt) : amount,
    receipt: exactOut ? amount : l * (p - sqrt) / (Q * Q) };
}

function predict(path: Path, s: State, ix: Instruction): Effect {
  const unchanged: Effect = { status: "limit", debit: 0n, receipt: 0n, unused: ix.kind === "trade" ? ix.cap : 0n,
    successorBase: 0n, successorQuote: 0n, baseFee: 0n, quoteFee: 0n, post: { ...s } };
  if (s.migrated) return { ...unchanged, status: "closed" };
  if (ix.kind === "migrate") {
    // Only the literal true grants permission. Truthy values such as "false" or 1 do not.
    if (ix.permission !== true) return { ...unchanged, status: "permission" };
    if (s.inventory !== 0n || s.raised !== s.threshold) return { ...unchanged, status: "threshold" };
    // Compounding fixture charges the SDK model's 20 bps on each deposit.
    const baseFee = path === "dbc-damm" ? s.migrationBase / 500n : 0n;
    const quoteFee = path === "dbc-damm" ? s.raised / 500n : 0n;
    return { ...unchanged, status: "migration", baseFee, quoteFee, successorBase: s.migrationBase - baseFee,
      successorQuote: s.raised - quoteFee, post: { ...s, migrationBase: 0n, raised: 0n, migrated: true } };
  }
  // Without this check a missing target fills with no minimum receipt, and an unknown side sells.
  if (ix.kind !== "trade" || !["buy", "sell"].includes(ix.side) || !modes.includes(ix.mode) ||
      typeof ix.cap !== "bigint" || typeof ix.target !== "bigint") throw new TypeError("Invalid synthetic instruction");
  if (ix.cap < 0n || ix.target < 0n || ix.cap > U || ix.target > U) return { ...unchanged, status: "width" };
  const buy = ix.side === "buy";
  const available = buy ? s.inventory : s.raised;
  if (s.raised >= s.threshold || (buy && available === 0n)) return { ...unchanged, status: "closed" };
  const exactOut = ix.mode === "exact-out";
  if (ix.cap === 0n || ix.target > available || (exactOut && ix.target === 0n)) return unchanged;
  const outReserve = buy ? s.base : s.quote;
  if (exactOut && (ix.target >= outReserve || (path === "dbc-damm" && (buy
    ? ix.target * s.sqrt >= s.liquidity : ceil(ix.target * Q * Q, s.liquidity) >= s.sqrt)))) return unchanged;
  if (buy && ix.mode === "bounded-exact-in" && ix.cap > s.threshold - s.raised) return unchanged;
  const cap = buy && ix.mode === "partial-fill" && ix.cap > s.threshold - s.raised ? s.threshold - s.raised : ix.cap;
  const { debit, receipt, sqrt } = exchange(path, s, buy, exactOut, exactOut ? ix.target : cap);
  if (sqrt >= Q * Q || (buy ? s.quote : s.base) + debit > U) return { ...unchanged, status: "width" };
  if (debit > ix.cap || receipt === 0n || receipt < ix.target || receipt > available ||
      (buy && debit > s.threshold - s.raised)) return unchanged;
  const baseDelta = buy ? -receipt : debit;
  const quoteDelta = buy ? debit : -receipt;
  return { ...unchanged, status: "fill", debit, receipt, unused: ix.cap - debit,
    post: { ...s, sqrt, base: s.base + baseDelta, quote: s.quote + quoteDelta,
      inventory: s.inventory + baseDelta, raised: s.raised + quoteDelta } };
}

export const adapters: Record<Path, ProviderFillAdapter> = {
  "dbc-damm": { predict: (s, ix) => predict("dbc-damm", s, ix) },
  "launchlab-cpmm": { predict: (s, ix) => predict("launchlab-cpmm", s, ix) },
};
