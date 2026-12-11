// Independent synthetic F5 reference. claims-ledger.md §§4.4–4.6, Q03.
// A single project, fee asset and compatible claimant group per owner. Inputs
// are normalized fixture facts, not evidence of real earning or delivery.
import { add, compare, floor, multiply, rational, subtract } from "./rational.js";
import type { Rational } from "./rational.js";

export type Direction = {
  readonly target: string;
  readonly kind: "beneficiary" | "holders" | "pending";
  readonly millionths: bigint;
};
export type SplitVersion = {
  readonly effectiveAt: bigint;
  readonly directions: readonly Direction[];
};
export type Holding = { readonly owner: string; readonly units: bigint };
// Each change supplies the complete eligible owner state after the effect.
// Input order at equal occurrence time is the synthetic finalized chain order.
export type HoldingChange = { readonly at: bigint; readonly holdings: readonly Holding[] };
export type Earning = { readonly id: string; readonly at: bigint; readonly creator: Rational };
export type PeriodInput = {
  readonly start: bigint;
  readonly end: bigint;
  readonly opening: readonly Holding[] | null;
  readonly changes: readonly HoldingChange[];
  readonly earnings: readonly Earning[];
  readonly splits: readonly SplitVersion[];
  // Holder coverage only; earnings in this model are a complete supplied manifest.
  readonly complete: boolean;
};
type Award = { readonly owner: string; readonly amount: Rational };
type Pool = { readonly target: string; readonly amount: Rational };
type Weight = { readonly owner: string; readonly weight: bigint };
export type PeriodResult = {
  readonly accrued: Rational;
  readonly weights: readonly Weight[] | null;
  readonly allocations: readonly Award[];
  readonly pending: readonly Pool[];
};

const WHOLE = 1_000_000n;
const zero = () => rational(0n);
const lexical = (a: string, b: string) => a < b ? -1 : a > b ? 1 : 0;
const byTime = <T extends { at: bigint }>(a: T, b: T) => a.at < b.at ? -1 : a.at > b.at ? 1 : 0;
type Amounts = Map<string, Rational>;

function increment(values: Amounts, key: string, delta: Rational): void {
  const next = add(values.get(key) ?? zero(), delta);
  if (next.numerator !== 0n) values.set(key, next);
}
function awards(values: Amounts): Award[] {
  return [...values].sort(([a], [b]) => lexical(a, b)).map(([owner, amount]) => ({ owner, amount }));
}
function pools(values: Amounts): Pool[] {
  return [...values].sort(([a], [b]) => lexical(a, b)).map(([target, amount]) => ({ target, amount }));
}

function validClock(t: bigint): boolean {
  return typeof t === "bigint" && t >= 0n;
}

function validSplit(directions: readonly Direction[]): boolean {
  let total = 0n;
  const targets = new Set<string>();
  for (const { target, kind, millionths } of directions) {
    if (!target || target === "unresolved-split" || targets.has(target) ||
        (kind !== "beneficiary" && kind !== "holders" && kind !== "pending") ||
        typeof millionths !== "bigint" || millionths < 0n || millionths > WHOLE) return false;
    targets.add(target);
    total += millionths;
  }
  return total === WHOLE;
}

function activeSplit(splits: readonly SplitVersion[], at: bigint): readonly Direction[] | null {
  // Select by earning occurrence, not arrival or collection (§4.4.2).
  // Ambiguous effective-version ties preserve the entire affected source.
  let effective: bigint | null = null;
  let chosen: readonly Direction[] | null = null;
  for (const split of splits) {
    if (split.effectiveAt > at) continue;
    if (effective === null || split.effectiveAt > effective) {
      chosen = split.directions;
      effective = split.effectiveAt;
    } else if (split.effectiveAt === effective) {
      chosen = null;
    }
  }
  return chosen && validSplit(chosen) ? chosen : null;
}

function periodWeights(input: PeriodInput): Weight[] | null {
  if (!input.complete || input.opening === null) return null;
  let cursor = input.start;
  let holdings = input.opening;
  const integral = new Map<string, bigint>();
  function integrate(until: bigint): boolean {
    const span = until - cursor;
    for (const { owner, units } of holdings) {
      if (!owner || typeof units !== "bigint" || units < 0n) return false;
      const weight = units * span + (integral.get(owner) ?? 0n);
      if (weight > 0n) integral.set(owner, weight);
    }
    cursor = until;
    return true;
  }
  for (const change of [...input.changes].sort(byTime)) {
    // §4.5: [start,end). At end the next period owns the effect.
    if (change.at === input.end) continue;
    if (!integrate(change.at)) return null;
    holdings = change.holdings;
  }
  if (!integrate(input.end)) return null;
  return [...integral].sort(([a], [b]) => lexical(a, b)).map(([owner, weight]) => ({ owner, weight }));
}

function validatePeriod(input: PeriodInput): void {
  if (!validClock(input.start) || !validClock(input.end) || input.end <= input.start) {
    throw new RangeError("invalid synthetic period bounds");
  }
  for (const { at } of [...input.earnings, ...input.changes]) {
    if (!validClock(at) || at < input.start || at > input.end) {
      throw new RangeError("event outside period and its closing boundary");
    }
  }
  const ids = new Set<string>();
  for (const earning of input.earnings) {
    if (!earning.id || ids.has(earning.id)) throw new RangeError("ambiguous earning effect identity");
    ids.add(earning.id);
    rational(earning.creator.numerator, earning.creator.denominator);
  }
  for (const split of input.splits) {
    if (!validClock(split.effectiveAt)) throw new RangeError("unknown split occurrence");
  }
}

// §4.4: allocate only already-attributed creator share, never gross or
// operating allocation. No residual leaves the beneficiary class. Below-
// minimum and fractional rights remain exact, including pending pools.
export function allocatePeriod(input: PeriodInput): PeriodResult {
  validatePeriod(input);
  const allocated: Amounts = new Map();
  const pending: Amounts = new Map();
  const holderPools: Amounts = new Map();
  let accrued = zero();
  const weights = periodWeights(input);
  const denominator = weights?.reduce((sum, w) => sum + w.weight, 0n);
  for (const earning of input.earnings) {
    if (earning.at === input.end) continue;
    const creator = rational(earning.creator.numerator, earning.creator.denominator);
    accrued = add(accrued, creator);
    const directions = activeSplit(input.splits, earning.at);
    if (directions === null) {
      increment(pending, "unresolved-split", creator);
      continue;
    }
    for (const direction of directions) {
      const share = multiply(creator, rational(direction.millionths, WHOLE));
      const destination = direction.kind === "holders" ? holderPools :
        direction.kind === "pending" ? pending : allocated;
      increment(destination, direction.target, share);
    }
  }
  for (const [target, holderShare] of holderPools) {
    if (weights === null || denominator === undefined || denominator === 0n) {
      increment(pending, target, holderShare);
      continue;
    }
    for (const { owner, weight } of weights) {
      increment(allocated, owner, multiply(holderShare, rational(weight, denominator)));
    }
  }
  return { accrued, weights, allocations: awards(allocated), pending: pools(pending) };
}

// Synthetic history: one close event carries its complete earning manifest,
// and one claim event represents an already-qualified finalized principal
// discharge (no charge, reservation, funding or signing semantics).
export type HistoryEvent =
  | { readonly kind: "close"; readonly period: PeriodInput }
  | { readonly kind: "claim"; readonly id: string; readonly owner: string; readonly units: bigint };
export type HistorySnapshot = {
  readonly decision: "closed" | "claimed" | "replay" | "denied";
  readonly accrued: Rational;
  readonly claimed: bigint;
  readonly outstanding: readonly Award[];
  readonly pending: readonly Pool[];
};

// Strict equality of fixture content, ignoring property insertion order,
// retaining array/chain order. No lossy amount encoding in the replay fence.
function same(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  if (typeof a !== "object" || typeof b !== "object" || a === null || b === null) return false;
  if (Array.isArray(a) || Array.isArray(b)) {
    return Array.isArray(a) && Array.isArray(b) && a.length === b.length &&
      a.every((value, i) => same(value, b[i]));
  }
  const left = a as Record<string, unknown>;
  const right = b as Record<string, unknown>;
  return Object.keys(left).length === Object.keys(right).length &&
    Object.keys(left).every(key => Object.hasOwn(right, key) && same(left[key], right[key]));
}

export function replayHistory(events: readonly HistoryEvent[]): readonly HistorySnapshot[] {
  const closed: PeriodInput[] = [];
  const sources = new Set<string>();
  const claims = new Map<string, Extract<HistoryEvent, { kind: "claim" }>>();
  const outstanding: Amounts = new Map();
  const pending: Amounts = new Map();
  let accrued = zero();
  let claimed = 0n;
  const history: HistorySnapshot[] = [];
  for (const event of events) {
    let decision: HistorySnapshot["decision"] = "denied";
    if (event.kind === "close") {
      const p = event.period;
      if (closed.some(previous => same(previous, p))) decision = "replay";
      else if (!closed.some(previous => p.start < previous.end && previous.start < p.end)) {
        const earnedIds = p.earnings.filter(e => e.at >= p.start && e.at < p.end).map(e => e.id);
        if (!earnedIds.some(id => sources.has(id))) {
          const result = allocatePeriod(p);
          accrued = add(accrued, result.accrued);
          for (const { owner, amount } of result.allocations) increment(outstanding, owner, amount);
          for (const { target, amount } of result.pending) increment(pending, target, amount);
          for (const id of earnedIds) sources.add(id);
          closed.push(p);
          decision = "closed";
        }
      }
    } else {
      const prior = claims.get(event.id);
      const balance = outstanding.get(event.owner) ?? zero();
      if (prior) {
        if (same(prior, event)) decision = "replay";
      } else if (event.id && event.owner && typeof event.units === "bigint" &&
          event.units > 0n && event.units <= floor(balance)) {
        const remaining = subtract(balance, rational(event.units));
        if (remaining.numerator === 0n) outstanding.delete(event.owner);
        else outstanding.set(event.owner, remaining);
        claimed += event.units;
        claims.set(event.id, event);
        decision = "claimed";
      }
    }
    // §4.4 conservation includes every unallocated purpose pool, not just
    // the currently payable whole units. Check every prefix independently
    // of whether the current event was admitted.
    const liabilities = [...outstanding.values(), ...pending.values()].reduce(add, zero());
    if (compare(add(liabilities, rational(claimed)), accrued) !== 0) {
      throw new Error("synthetic history does not conserve accrued principal");
    }
    history.push({ decision, accrued, claimed, outstanding: awards(outstanding), pending: pools(pending) });
  }
  return history;
}
