/** Development-only F5 checks over the current scaffold interface; no payout logic. */
import { ledgerRepositoryContract } from "./repository.js";
import type { LedgerRepositoryAdapter } from "./repository.js";
import assert from "node:assert/strict";
import { isFrontierPending } from "@bark/frontier";
import type { accrue, settle, splitCreatorShare, holderWeights } from "../src/stubs.js";
import type { LedgerExactAmount } from "../src/harness.js";
import type { AssetIdentity } from "../src/types.js";
import {
  asset, budgetV2, claim, claimV2, closeV2, closureV2, collectionV2, costV2, deliveryV2, directions, earningV2,
  flatPeriodV2, handoffV2, holderPeriodV2, holderVariantsV2, journal, legV2, nativeV2, observeV2, observed, parties,
  period, reserveV2, salePeriodV2, scopeV2, vectors, vectorsV2,
} from "./vectors.synthetic.js";

/** Supply only isolated, offline synthetic implementations. Do not dispatch an external effect. */
export interface LedgerContractImplementation {
  readonly accrue: typeof accrue;
  readonly settle: typeof settle;
  readonly splitCreatorShare?: typeof splitCreatorShare;
  readonly holderWeights?: typeof holderWeights;
  /** Optional v2 port. Without it the six v2 cases stay vector-needed. */
  readonly v2?: LedgerContractImplementationV2;
}

/**
 * Optional v2 port (finding R3-G5-001). It carries what the v1 shapes cannot: exact rational
 * lot remainders with lot identities, ordered holder balance-time with exclusions and coverage,
 * and earnings kept apart from collections by physical identity. It also carries reservations
 * with one-use consent, handoffs, per-leg outcomes, recorded faults and one operating budget.
 * Synthetic and offline.
 */
export interface LedgerContractImplementationV2 {
  /** Opens one isolated synthetic project, asset and custody scope. */
  session(scope: ScopeV2): LedgerSessionV2;
  /** Balance-time of one holder period, or a refusal when coverage is not proven. */
  holderWeights(period: HolderHistoryV2): HolderWeightsV2 | "refused";
  /** Reads one persisted exact fraction (§5a.4); only canonical text is accepted. */
  storedFraction(stored: StoredFractionV2): LedgerExactAmount | "refused";
  /**
   * Optional. Opens a scope under the §4.8 fallback, where the provider pays rights natively and
   * custody funds only the top-up. Each owner's top-up waits for one qualified native payout to that owner,
   * the final native distribution. Without this member, mismatch-and-funded-topup stays vector-needed
   * after its mismatch half.
   */
  nativeSession?(scope: ScopeV2): LedgerSessionV2;
}

/** One persisted fraction as found in storage; any field may be missing or malformed. */
export interface StoredFractionV2 {
  readonly numerator?: unknown;
  readonly denominator?: unknown;
}

/** An effect observation. Nothing is defaulted: a missing field is missing evidence. */
export interface EffectObservationV2 {
  /**
   * Earning and collection as in §5a.3(7). Delivery: a payout for one claim leg. Closure: the end
   * of one leg's exposure. Cost: an operating expense. Native: a provider-native payout (§4.8).
   */
  readonly kind: "earning" | "collection" | "delivery" | "closure" | "cost" | "native";
  /** Physical identity: the transaction signature and the invocation path inside it. */
  readonly signature: string;
  readonly invocation: string;
  readonly genesis: string;
  readonly project: string;
  readonly asset: AssetIdentity;
  readonly status: "raw" | "simulated" | "confirmed" | "finalized";
  readonly reconciliation: "matched" | "unknown" | "mismatched";
  readonly succeeded: boolean;
  /** Occurrence time in seconds after the synthetic epoch. */
  readonly time: bigint;
  /**
   * Earning: creator units. Collection: gross units received into custody. Delivery, cost and
   * native payout: units credited at the destination. Closure: zero units.
   */
  readonly units: bigint;
  /** Collection only: units its conserved manifest attributes to this scope's beneficiaries. */
  readonly attributed?: bigint;
  /** Collection only: units for the scope's operating budget. They never back a beneficiary right. */
  readonly operating?: bigint;
  /** Delivery and closure: the claim leg it answers. Cost: the expense intent it spends. */
  readonly claim?: string;
  /** Delivery, closure and native payout: the owner whose destination it names. */
  readonly owner?: string;
  /** Delivery, closure and cost: units that left custody. */
  readonly debit?: bigint;
  /** Closure only: the exposure is permanently closed with no payout. */
  readonly closed?: boolean;
}

/** One claim leg: its request key, terms and one-use consent. */
export interface ClaimLegV2 {
  /** The request key. The same key with the same terms repeats; changed terms conflict. */
  readonly id: string;
  readonly owner: string;
  readonly units: bigint;
  readonly centsPerUnit: LedgerExactAmount;
  readonly consent: string;
}

/** One owner-level period [start, end) of the holder mint (§4.5). */
export interface HolderHistoryV2 {
  readonly start: bigint;
  readonly end: bigint;
  readonly mint: string;
  /** Every account and transition of the period was observed. */
  readonly complete: boolean;
  readonly supply: bigint;
  readonly accounts: readonly {
    readonly id: string; readonly owner: string; readonly opening: bigint; readonly closing: bigint;
  }[];
  /** Owners whose exclusion role is proven (the §4.5 exclusion registry). */
  readonly excludedOwners: readonly string[];
  /** Applied in time, then ordinal, order (chain order), whatever order they arrive in. */
  readonly transfers: readonly {
    readonly id: string; readonly time: bigint; readonly ordinal: bigint;
    readonly from: string; readonly to: string; readonly units: bigint;
  }[];
}

export interface HolderWeightsV2 {
  /** Unit-seconds per eligible owner; they sum to W. */
  readonly eligible: readonly { readonly owner: string; readonly unitSeconds: bigint }[];
  /** Unit-seconds per excluded owner: outside W, inside coverage. */
  readonly excluded: readonly { readonly owner: string; readonly unitSeconds: bigint }[];
}

export interface ScopeV2 {
  readonly project: string;
  readonly asset: AssetIdentity;
  readonly holderMint: string;
  readonly openingCustody: "verified-empty";
  /** Registered beneficiaries, one claim instruction each. */
  readonly owners: readonly string[];
  readonly excludedOwners: readonly string[];
  /** Policy authorities by effective time. A right keeps the one in force at its occurrence. */
  readonly authorities: readonly { readonly label: string; readonly from: bigint; readonly notice: bigint }[];
  /** Creator earnings go to the holder pool or one registered owner. */
  readonly recipient: "holders" | { readonly owner: string };
  readonly thresholdCents: bigint;
  /** The trusted clock reading for the whole session. */
  readonly now: bigint;
  /** An approved operating expense intent and its aggregate bound, in the scope asset. */
  readonly expenses?: { readonly intent: string; readonly maximum: bigint };
}

/**
 * A claim step is authorized, consented and then finalized by one matched delivery.
 * A reserve step commits every leg or none; each leg consumes its own consent.
 * A handoff passes one reserved leg to dispatch, under its bound terms and at most once. The kit hands
 * a leg off before it sends any payout for that leg (§4.7), so a port may fault a payout with no handoff.
 * A budget step reserves the approved bound of one expense intent, at most once.
 */
export type StepV2 =
  | { readonly kind: "observe"; readonly effect: EffectObservationV2 }
  | { readonly kind: "close"; readonly period: HolderHistoryV2; readonly earningsComplete: boolean }
  | {
    readonly kind: "claim"; readonly id: string; readonly owner: string; readonly units: bigint;
    readonly centsPerUnit: LedgerExactAmount;
  }
  | { readonly kind: "reserve"; readonly legs: readonly ClaimLegV2[] }
  | { readonly kind: "handoff"; readonly leg: ClaimLegV2 }
  | { readonly kind: "budget"; readonly intent: string };

export interface WitnessV2 {
  /** Beneficiary rights. A lot keeps its identity, owner and authority for life. */
  readonly lots: readonly {
    readonly id: string; readonly owner: string; readonly authority: string;
    readonly earned: LedgerExactAmount; readonly remaining: LedgerExactAmount;
  }[];
  /** Undistributed holder pools and held shares. */
  readonly pots: readonly { readonly id: string; readonly authority: string; readonly remaining: LedgerExactAmount }[];
  /** Finalized, matched discharges, by claim leg, or by effect for a native payout. */
  readonly payments: readonly { readonly claim: string; readonly owner: string; readonly units: bigint }[];
  /**
   * Whole beneficiary units still in custody, available or reserved, after every recorded movement.
   * A recorded debit of unknown size leaves it unknown (§5a.3(8)).
   */
  readonly backing: bigint | "unknown";
  /** Whole beneficiary units of backing held by open reservations (V). */
  readonly reserved: bigint;
  /** Consumed one-use consents. A release never returns one. */
  readonly consents: readonly string[];
  /** Claim legs handed off to dispatch. */
  readonly handoffs: readonly string[];
  /**
   * Custody debits this ledger did not authorize, with the units credited at the destination.
   * A debit or credit the evidence does not state is unknown.
   */
  readonly faults: readonly {
    readonly id: string; readonly debit: bigint | "unknown"; readonly credited: bigint | "unknown";
  }[];
  /** Whole operating units still in custody, available or reserved, after every recorded movement; unknown as for backing. */
  readonly operating: bigint | "unknown";
  /** Operating units still reserved under the approved expense bound. */
  readonly budget: bigint;
  /** Recognized earning and collection effects. */
  readonly effects: readonly { readonly id: string; readonly kind: "earning" | "collection" }[];
  /** The scope is quarantined: nothing new commits. */
  readonly held: boolean;
}

export interface LedgerSessionV2 {
  apply(step: StepV2): "accepted" | "refused";
  witness(): WitnessV2;
  /** Persists the session and opens a new one from the persisted form alone. */
  reopen(): LedgerSessionV2;
}

export interface ContractCaseResult {
  readonly id: string;
  readonly source: string;
  readonly status: "pass" | "fail" | "frontier-pending" | "vector-needed";
  readonly reason?: string;
}

interface ContractCase {
  readonly id: string;
  readonly source: string;
  /** A reason, if the necessary witness is still unavailable after probing the seam. */
  check(impl: LedgerContractImplementation): string | undefined;
}

const doc = "claims-ledger.md";

function accrueProbe(impl: LedgerContractImplementation, label: string): void {
  const p = period(label);
  impl.accrue(p, [journal(p, vectors.earning.earned, observed())]);
}

function settleProbe(impl: LedgerContractImplementation, label: string): void {
  const { request, entitlements } = claim(label);
  impl.settle(request, entitlements);
}

function splitProbe(impl: LedgerContractImplementation, label: string): void {
  if (!impl.splitCreatorShare) {
    accrueProbe(impl, label);
    return;
  }
  impl.splitCreatorShare({ asset: asset(), units: vectors.feesAndSplits.creator },
    directions(vectors.feesAndSplits.shares));
}

function holdersProbe(impl: LedgerContractImplementation, label: string): void {
  if (!impl.holderWeights) {
    accrueProbe(impl, label);
    return;
  }
  impl.holderWeights(period(label), [{ beneficiaryId: "synthetic-Alice", holding: { status: "unknown" } }]);
}

/**
 * TODO(frontier: F5): §4.1 requires evolved monetary interfaces for exact rational rights,
 * qualified effect evidence, policy, custody and atomic reservation/discharge. A probe
 * returning normally does not establish any of these witnesses. Do not infer them from
 * raw records, invent new expected values, or count a deferred vector as passed.
 */
function deferred(id: string, source: string, probe: (impl: LedgerContractImplementation, label: string) => void,
  reason: string): ContractCase {
  return { id, source: doc + " " + source, check(impl) { probe(impl, id); return reason; } };
}

type V2Member = "session" | "holderWeights" | "storedFraction";

/**
 * A case with a v2 check. Without the v2 port it only probes the v1 seam and stays vector-needed.
 * A run that returns a reason has checked its part and still lacks an optional member.
 */
function v2Case(id: string, source: string, probe: (impl: LedgerContractImplementation, label: string) => void,
  reason: string, members: readonly V2Member[], run: (port: LedgerContractImplementationV2) => string | void): ContractCase {
  return {
    id, source: doc + " " + source,
    check(impl) {
      const port = impl.v2;
      if (port === undefined) {
        probe(impl, id);
        return reason;
      }
      const missing = members.filter(name => typeof port[name] !== "function");
      if (missing.length > 0) return "the v2 port lacks " + missing.join(", ");
      const gap = run(port);
      return typeof gap === "string" ? gap : undefined;
    },
  };
}

// Exact rationals for the kit's own sums. Expected values are literals in vectors.synthetic.ts.
type Exact = LedgerExactAmount;
const DAY = 86400n;
const zero: Exact = { numerator: 0n, denominator: 1n };

function gcd(a: bigint, b: bigint): bigint {
  while (b !== 0n) [a, b] = [b, a % b];
  return a;
}

function lowest(numerator: bigint, denominator: bigint): Exact {
  const divisor = gcd(numerator, denominator);
  return { numerator: numerator / divisor, denominator: denominator / divisor };
}

function add(a: Exact, b: Exact): Exact {
  return lowest(a.numerator * b.denominator + b.numerator * a.denominator, a.denominator * b.denominator);
}

function sum(values: readonly Exact[]): Exact {
  return values.reduce(add, zero);
}

function whole(units: bigint): Exact {
  return { numerator: units, denominator: 1n };
}

function notAbove(a: Exact, b: Exact): boolean {
  return a.numerator * b.denominator <= b.numerator * a.denominator;
}

function shown(value: Exact): string {
  return value.numerator + "/" + value.denominator;
}

/** A canonical exact amount: bigint parts, a positive denominator, lowest terms, zero as 0/1. */
function exactOf(value: unknown, label: string): Exact {
  const amount = value as { readonly numerator?: unknown; readonly denominator?: unknown } | null;
  assert.ok(amount !== null && typeof amount === "object", label + ": exact amount missing");
  const { numerator, denominator } = amount;
  assert.ok(typeof numerator === "bigint" && typeof denominator === "bigint", label + ": exact amount missing");
  assert.ok(numerator >= 0n && denominator > 0n, label + ": not an unsigned exact amount");
  assert.equal(gcd(numerator, denominator), 1n, label + ": not in lowest terms");
  return { numerator, denominator };
}

function byId(a: { readonly id: string }, b: { readonly id: string }): number {
  return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
}

function distinct(ids: readonly unknown[], label: string): void {
  assert.ok(ids.every((id, i) => typeof id === "string" && id !== "" && ids.indexOf(id) === i),
    label + ": an identity is missing or repeated");
}

/** Whole units, or unknown after a debit of unknown size. Never negative, never another type. */
function countable(units: unknown): boolean {
  return units === "unknown" || (typeof units === "bigint" && units >= 0n);
}

/** Units a check computes with. An unknown balance fails here; it never counts as zero. */
function known(units: bigint | "unknown", label: string): bigint {
  assert.ok(typeof units === "bigint", label + " is unknown");
  return units;
}

/** Reads one complete witness in canonical order. A missing or malformed field fails. */
function witnessOf(session: LedgerSessionV2): WitnessV2 {
  const seen = session.witness();
  assert.ok(seen !== null && typeof seen === "object", "v2 witness missing");
  assert.ok([seen.lots, seen.pots, seen.payments, seen.effects, seen.consents, seen.handoffs, seen.faults].every(Array.isArray),
    "v2 witness incomplete");
  assert.equal(typeof seen.held, "boolean", "hold state missing");
  assert.ok(countable(seen.backing), "backing missing or negative");
  assert.ok([seen.reserved, seen.budget].every(units => typeof units === "bigint" && units >= 0n) && countable(seen.operating),
    "reserved or operating units missing or negative");
  // §5a.3(8): an unknown balance cannot back a new commitment.
  assert.ok(seen.held || (seen.backing !== "unknown" && seen.operating !== "unknown"), "an unknown balance must hold the scope");
  const lots = seen.lots.map(lot => {
    assert.ok(typeof lot.owner === "string" && lot.owner !== "" && typeof lot.authority === "string" &&
      lot.authority !== "", "lot owner or authority missing");
    const earned = exactOf(lot.earned, "lot earned");
    const remaining = exactOf(lot.remaining, "lot remaining");
    assert.ok(notAbove(remaining, earned), "lot remaining exceeds earned");
    return { id: lot.id, owner: lot.owner, authority: lot.authority, earned, remaining };
  }).sort(byId);
  const pots = seen.pots.map(pot => {
    assert.ok(typeof pot.authority === "string" && pot.authority !== "", "pot authority missing");
    return { id: pot.id, authority: pot.authority, remaining: exactOf(pot.remaining, "pot remaining") };
  }).sort(byId);
  const payments = seen.payments.map(payment => {
    assert.ok(typeof payment.owner === "string" && typeof payment.units === "bigint" && payment.units > 0n,
      "payment owner or units missing");
    return { claim: payment.claim, owner: payment.owner, units: payment.units };
  }).sort((a, b) => byId({ id: a.claim }, { id: b.claim }));
  const effects = seen.effects.map(effect => {
    assert.ok(effect.kind === "earning" || effect.kind === "collection", "effect kind missing");
    return { id: effect.id, kind: effect.kind };
  }).sort(byId);
  const faults = seen.faults.map(fault => {
    assert.ok(countable(fault.debit) && countable(fault.credited), "fault units missing or negative");
    return { id: fault.id, debit: fault.debit, credited: fault.credited };
  }).sort(byId);
  assert.ok(faults.every(fault => fault.debit !== "unknown") || seen.backing === "unknown" || seen.operating === "unknown",
    "a debit of unknown size left every balance known");
  const consents = [...seen.consents].sort();
  const handoffs = [...seen.handoffs].sort();
  distinct(lots.map(lot => lot.id), "lots");
  distinct(pots.map(pot => pot.id), "pots");
  distinct(payments.map(payment => payment.claim), "payments");
  distinct(effects.map(effect => effect.id), "effects");
  distinct(faults.map(fault => fault.id), "faults");
  distinct(consents, "consents");
  distinct(handoffs, "handoffs");
  return {
    lots, pots, payments, backing: seen.backing, reserved: seen.reserved, consents, handoffs, faults,
    operating: seen.operating, budget: seen.budget, effects, held: seen.held,
  };
}

/** One owner's rights and finalized payments. With no corrections, E = D + R must hold. */
function owned(witness: WitnessV2, owner: string) {
  const lots = witness.lots.filter(lot => lot.owner === owner);
  const earned = sum(lots.map(lot => lot.earned));
  const remaining = sum(lots.map(lot => lot.remaining));
  const paid = witness.payments.filter(payment => payment.owner === owner)
    .reduce((total, payment) => total + payment.units, 0n);
  assert.deepEqual(add(remaining, whole(paid)), earned, owner + ": earned is not paid plus remaining");
  return { lots, earned, remaining, paid };
}

function accept(session: LedgerSessionV2, step: StepV2, label: string): void {
  assert.equal(session.apply(step), "accepted", label);
}

/** A refusal leaves every witness as it was, hold state included. */
function refuse(session: LedgerSessionV2, step: StepV2, label: string): void {
  const before = witnessOf(session);
  assert.equal(session.apply(step), "refused", label);
  assert.deepEqual(witnessOf(session), before, label + ": the refusal changed the ledger");
}

/** Whatever the outcome, nothing changes, hold state included. */
function unchanged(session: LedgerSessionV2, step: StepV2, label: string): void {
  const before = witnessOf(session);
  const outcome = session.apply(step);
  assert.ok(outcome === "accepted" || outcome === "refused", label + ": outcome missing");
  assert.deepEqual(witnessOf(session), before, label + ": changed the ledger");
}

/** No right, pot, payment, backing or effect changes. The scope may become held. */
function inert(session: LedgerSessionV2, step: StepV2, label: string): void {
  const before = witnessOf(session);
  const outcome = session.apply(step);
  assert.ok(outcome === "accepted" || outcome === "refused", label + ": outcome missing");
  assert.deepEqual({ ...witnessOf(session), held: before.held }, before, label + ": changed an economic witness");
}

/**
 * The observation commits nothing: no discharge, release, consent, handoff or change of budget. Per §4.7
 * it may record its own actual custody debit as a fault and hold the scope. Backing (operating for a
 * cost) then falls by exactly that debit. A debit the evidence omits leaves that balance unknown.
 * An omitted credit is recorded as unknown, never as zero.
 */
function faultOnly(session: LedgerSessionV2, effect: EffectObservationV2, label: string): void {
  const before = witnessOf(session);
  const outcome = session.apply(observeV2(effect));
  assert.ok(outcome === "accepted" || outcome === "refused", label + ": outcome missing");
  const after = witnessOf(session);
  assert.ok(after.held || !before.held, label + ": lifted the hold");
  const added = after.faults.filter(fault => !before.faults.some(prior => prior.id === fault.id));
  assert.deepEqual(after.faults.filter(fault => !added.includes(fault)), before.faults, label + ": changed a recorded fault");
  if (added.length === 0) {
    assert.deepEqual({ ...after, held: before.held }, before, label + ": changed with no fault");
    return;
  }
  const debit = typeof effect.debit === "bigint" ? effect.debit : "unknown";
  const credited = typeof effect.units === "bigint" ? effect.units : "unknown";
  assert.deepEqual(added.map(fault => [fault.debit, fault.credited]), [[debit, credited]],
    label + ": fault misstates the movement");
  assert.equal(after.held, true, label + ": fault without a hold");
  const pool = effect.kind === "cost" ? "operating" : "backing";
  const was = before[pool];
  const left = was === "unknown" || debit === "unknown" ? "unknown" : was - debit;
  assert.deepEqual({ ...after, faults: before.faults }, { ...before, [pool]: left, held: true },
    label + ": changed beyond its debit");
}

/** Debit and credit of each recorded fault. An amount the evidence does not state is unknown. */
type Movements = readonly (readonly [debit: bigint | "unknown", credited: bigint | "unknown"])[];

/**
 * As faultOnly, for qualified evidence that states its debit. §4.7: an open scope records a proved
 * movement it cannot explain. It never drops one.
 */
function faultRecorded(session: LedgerSessionV2, effect: EffectObservationV2, recorded: Movements, label: string): void {
  faultOnly(session, effect, label);
  assert.deepEqual(witnessOf(session).faults.map(fault => [fault.debit, fault.credited]), recorded,
    label + " left its debit unrecorded");
}

/** A repeat of an accepted step returns its original result and changes nothing. */
function replay(session: LedgerSessionV2, step: StepV2, label: string): void {
  const before = witnessOf(session);
  assert.equal(session.apply(step), "accepted", label);
  assert.deepEqual(witnessOf(session), before, label + ": the repeat changed the ledger");
}

/** The §5a.3(9) tuple (E, R, D, A_v, V) summed over the scope's owners. */
function tuple(witness: WitnessV2): readonly Exact[] {
  const paid = witness.payments.reduce((total, payment) => total + payment.units, 0n);
  return [sum(witness.lots.map(lot => lot.earned)), sum(witness.lots.map(lot => lot.remaining)), whole(paid),
    whole(known(witness.backing, "backing") - witness.reserved), whole(witness.reserved)];
}

function tupleOf(values: readonly bigint[]): readonly Exact[] {
  return values.map(units => whole(units));
}

/** Every order-preserving interleaving of two step lists (§5a.5). */
function interleavings<T>(a: readonly T[], b: readonly T[]): (readonly T[])[] {
  if (a.length === 0 || b.length === 0) return [[...a, ...b]];
  return [...interleavings(a.slice(1), b).map(rest => [a[0], ...rest]),
    ...interleavings(a, b.slice(1)).map(rest => [b[0], ...rest])];
}

/** Every order of a short list (§5a.5). */
function permutations<T>(values: readonly T[]): (readonly T[])[] {
  if (values.length <= 1) return [[...values]];
  return values.flatMap((value, i) =>
    permutations([...values.slice(0, i), ...values.slice(i + 1)]).map(rest => [value, ...rest]));
}

/** The observation or leg with one field removed: missing evidence, never a default. */
function without<T extends object>(value: T, field: keyof T): T {
  const copy: { -readonly [K in keyof T]?: T[K] } = { ...value };
  delete copy[field];
  return copy as T;
}

/**
 * The fields that identify one physical effect and qualify it (§5a.2 finality_qualification_matrix).
 * An observation without one of them is missing evidence, never the in-scope value.
 */
const identity = ["signature", "invocation", "status", "succeeded", "genesis", "project", "asset", "reconciliation"] as const;

/** One completed, funded holder day: H = 1 earned at its start, 1 collected, then closed. */
function holderDay(session: LedgerSessionV2, day: bigint, balances: readonly (readonly [string, bigint])[],
  label: string): void {
  accept(session, observeV2(earningV2(label + "-earning-" + day, 1n, day * DAY)), label + " earning");
  accept(session, observeV2(collectionV2(label + "-backing-" + day, 1n)), label + " backing");
  accept(session, closeV2(flatPeriodV2(day, balances)), label + " close");
}

/** §5a.3(2), §5a.4: exact 1/3 carry, compatible and blocked lot identities, and a canonical reopen. */
function carryAndLots(port: LedgerContractImplementationV2): void {
  const v = vectorsV2.carry;
  const { alice, bob, carol } = parties;
  const everyone = [alice, bob, carol];
  const s = port.session(scopeV2("holders"));
  let day = 0n;
  for (const [right, backing] of v.rightAfterDay.map((right, i) => [right, v.backingAfterDay[i]] as const)) {
    const balance = day === v.reducedDay ? v.reducedBalance : 1n;
    holderDay(s, day, everyone.map(owner => [owner, balance] as const), "carry");
    day++;
    const w = witnessOf(s);
    for (const owner of everyone) {
      const rights = owned(w, owner);
      assert.deepEqual([rights.earned, rights.remaining, rights.paid], [right, right, 0n], owner + " after day " + day);
      for (const lot of rights.lots) assert.deepEqual(lot.earned, v.lot, "each day's share is exactly 1/3");
    }
    assert.equal(w.backing, backing, "backing after day " + day);
    if (right.numerator / right.denominator === 0n) {
      for (const owner of everyone) refuse(s, claimV2(owner + "-day-" + day, owner, 1n), "no whole unit yet");
    }
  }
  accept(s, claimV2("alice-day-3", alice, v.payment), "Alice finalizes one whole unit");
  let w = witnessOf(s);
  const payer = owned(w, alice);
  assert.deepEqual([payer.earned, payer.remaining, payer.paid], [whole(1n), zero, v.payment], "Alice E = 1, D = 1, R = 0/1");
  for (const lot of payer.lots) assert.deepEqual(lot.remaining, zero, "a drawn lot is stored as 0/1");
  for (const owner of [bob, carol]) assert.deepEqual(owned(w, owner).remaining, whole(v.othersRemaining), owner + " keeps R = 1");
  assert.equal(w.backing, v.backingAfterPayment, "backing after one payment");
  const paid = w.payments.reduce((total, payment) => total + payment.units, 0n);
  assert.deepEqual(add(sum(w.lots.map(lot => lot.remaining)), whole(paid)), whole(v.settled), "D + R = 3");
  for (; day < v.days; day++) holderDay(s, day, everyone.map(owner => [owner, 1n] as const), "carry");
  w = witnessOf(s);
  for (const owner of everyone) {
    const rights = owned(w, owner);
    assert.deepEqual(rights.earned, whole(v.earned), owner + " earned 10 over 30 days");
    assert.deepEqual(rights.remaining, whole(owner === alice ? v.payerRemaining : v.othersAfterDays), owner + " remaining");
  }
  assert.equal(w.backing, v.backingAfterDays, "backing after 30 days");
  // Canonical reopen: the persisted form alone gives the same exact lots, which stay live.
  const reopened = s.reopen();
  assert.deepEqual(witnessOf(reopened), w, "reopen changed the exact state");
  refuse(reopened, claimV2("alice-after-reopen", alice, v.earned), "more than the remaining 9 after reopen");
  // The reopened 1/3 lots still sum exactly, so all nine remaining units pay out.
  accept(reopened, claimV2("alice-rest", alice, v.payerRemaining), "the remaining 9 after reopen");
  const rest = witnessOf(reopened);
  const drained = owned(rest, alice);
  assert.deepEqual([drained.earned, drained.remaining, drained.paid], [whole(v.earned), zero, v.earned], "Alice E = D = 10");
  assert.equal(rest.backing, v.backingAfterDays - v.payerRemaining, "the reopened claim debits backing once");

  // A later sale leaves the seller's prior 1/3, and the funding obligation, in place.
  const sale = port.session(scopeV2("holders"));
  holderDay(sale, 0n, everyone.map(owner => [owner, 1n] as const), "sale");
  const kept = owned(witnessOf(sale), alice).lots;
  accept(sale, observeV2(earningV2("sale-earning-1", 1n, DAY)), "sale earning");
  accept(sale, observeV2(collectionV2("sale-backing-1", 1n)), "sale backing");
  accept(sale, closeV2(salePeriodV2()), "sale close");
  const sold = witnessOf(sale);
  const seller = owned(sold, alice);
  assert.deepEqual(seller.lots.filter(lot => kept.some(prior => prior.id === lot.id)), kept, "a later sale changed the prior 1/3");
  assert.deepEqual([seller.earned, seller.remaining], [v.lot, v.lot], "the seller earns nothing after the sale");
  assert.deepEqual(add(sum(sold.lots.map(lot => lot.remaining)), sum(sold.pots.map(pot => pot.remaining))),
    whole(known(sold.backing, "backing")), "every unpaid right stays funded");

  // Two lots of 3/5 and 2/5 under one authority together pay one unit.
  // Nothing else joins the scope.
  const l = vectorsV2.lots;
  const oneScope = scopeV2("holders");
  const one = port.session(oneScope);
  let next = 0n;
  for (const [a, b] of l.balances) holderDay(one, next++, [[alice, a], [bob, b]], "compatible");
  refuse(one, observeV2({ ...earningV2("foreign-project", 1n), project: "synthetic-project-Q" }), "another project");
  refuse(one, observeV2({ ...earningV2("foreign-asset", 1n), asset: asset("A-prime") }), "another asset");
  const before = witnessOf(one);
  const pair = owned(before, alice).lots;
  assert.deepEqual(pair.map(lot => shown(lot.remaining)).sort(), l.compatible.map(shown).sort(), "Alice holds 3/5 and 2/5");
  assert.ok(pair.every(lot => lot.authority === oneScope.authorities[0].label), "both lots share one authority");
  accept(one, claimV2("alice-compatible", alice, l.claim), "one unit from two compatible lots");
  const drawn = witnessOf(one);
  const alicePaid = owned(drawn, alice);
  assert.deepEqual(alicePaid.lots.map(lot => [lot.id, lot.remaining]), pair.map(lot => [lot.id, zero]), "both lots fully drawn");
  assert.equal(alicePaid.paid, l.claim, "one unit paid");
  assert.deepEqual(owned(drawn, bob).lots, owned(before, bob).lots, "the claim touched another owner's lots");

  // Two lots of 3/5 under two authorities: aggregate 6/5, but no group holds a whole unit.
  const twoScope = scopeV2("holders", 2);
  const two = port.session(twoScope);
  const [[a, b]] = l.balances;
  holderDay(two, 0n, [[alice, a], [bob, b]], "blocked");
  holderDay(two, twoScope.authorities[1].from / DAY, [[alice, a], [bob, b]], "blocked");
  const split = witnessOf(two);
  const lots = owned(split, alice).lots;
  const labels = twoScope.authorities.map(authority => authority.label);
  assert.deepEqual(lots.map(lot => lot.authority).sort(), labels, "one lot under each authority");
  for (const lot of lots) assert.deepEqual(lot.remaining, l.blocked, "each authority holds 3/5");
  const aggregate = sum(lots.map(lot => lot.remaining));
  assert.deepEqual(aggregate, l.aggregate, "aggregate R = 6/5");
  assert.equal(aggregate.numerator / aggregate.denominator, l.whole, "aggregate whole part");
  assert.deepEqual(lowest(aggregate.numerator % aggregate.denominator, aggregate.denominator), l.residue, "6/5 = 1 + 1/5");
  for (const label of labels) {
    const group = sum(lots.filter(lot => lot.authority === label).map(lot => lot.remaining));
    assert.equal(group.numerator / group.denominator, l.eligibleWhole, label + ": eligible floor is 0");
  }
  assert.ok(notAbove(add(sum(split.lots.map(lot => lot.remaining)), sum(split.pots.map(pot => pot.remaining))),
    whole(known(split.backing, "backing"))), "every right is funded, so only the authority fence can refuse");
  refuse(two, claimV2("alice-blocked", alice, l.claim), "a blocked lot completed a whole unit");

  // §5a.4 and the §5a.3(2) codec: canonical text reads exactly; anything else is refused.
  for (const [numerator, denominator, n, d] of vectorsV2.stored.accepted) {
    const read = port.storedFraction({ numerator, denominator });
    assert.notEqual(read, "refused", numerator + "/" + denominator + " was refused");
    assert.deepEqual(exactOf(read, numerator + "/" + denominator), { numerator: n, denominator: d });
  }
  for (const stored of vectorsV2.stored.refused as readonly StoredFractionV2[]) {
    assert.equal(port.storedFraction(stored), "refused",
      "accepted " + String(stored.numerator) + "/" + String(stored.denominator));
  }
}

/** §5a.3(3): ordered balance-time with exclusions and coverage, then one distribution and never another. */
function holderCoverage(port: LedgerContractImplementationV2): void {
  const v = vectorsV2.holders;
  const variants = holderVariantsV2();
  const { alice, bob } = parties;
  const weigh = (span: HolderHistoryV2, label: string) => {
    const result = port.holderWeights(span);
    assert.ok(result !== "refused" && result !== null && typeof result === "object" &&
      Array.isArray(result.eligible) && Array.isArray(result.excluded), label + ": balance-time missing");
    const listed = (owners: HolderWeightsV2["eligible"]) => owners.map(({ owner, unitSeconds }) => {
      assert.ok(typeof owner === "string" && typeof unitSeconds === "bigint" && unitSeconds >= 0n, label + ": malformed weight");
      return [owner, unitSeconds] as const;
    }).filter(([, unitSeconds]) => unitSeconds > 0n).sort(([x], [y]) => x < y ? -1 : x > y ? 1 : 0);
    const eligible = listed(result.eligible);
    const excluded = listed(result.excluded);
    assert.ok(eligible.every(([owner]) => !span.excludedOwners.includes(owner)), label + ": an excluded owner is in W");
    assert.ok(excluded.every(([owner]) => span.excludedOwners.includes(owner)), label + ": an eligible owner is outside W");
    return { eligible, excluded };
  };
  const base = weigh(holderPeriodV2, "§5a.3(3) period");
  assert.deepEqual(base.eligible, v.eligible, "Alice 151200 and Bob 194400 unit-seconds");
  assert.deepEqual(base.excluded, v.excluded, "the excluded pool holds 432000 outside W");
  const W = base.eligible.reduce((total, [, unitSeconds]) => total + unitSeconds, 0n);
  assert.equal(W, v.W, "W");
  assert.equal(W + base.excluded.reduce((total, [, unitSeconds]) => total + unitSeconds, 0n), v.accounted,
    "accounted balance-time is 9 × 86400");
  assert.deepEqual(base.eligible.map(([, unitSeconds]) => lowest(unitSeconds, W)), v.ratios, "ratios 7/16 and 9/16");
  for (const [name, span] of Object.entries(variants.equivalent)) {
    assert.deepEqual(weigh(span, name), base, name + " changed the integral");
  }
  assert.deepEqual(weigh(variants.startTransfer, "t = 0").eligible, v.startTransfer, "a transfer at t = 0 applies at once");
  assert.deepEqual(weigh(variants.nextDay, "t = 86400").eligible, v.nextDay, "a transfer at 86400 applies to the next day");
  const empty = weigh(variants.allExcluded, "all excluded");
  assert.deepEqual([empty.eligible, empty.excluded], [[], v.excluded], "known W = 0");
  variants.incomplete.forEach((span, i) => {
    assert.equal(port.holderWeights(span), "refused", "incomplete coverage " + i + " was weighed");
  });

  const scope = scopeV2("holders");
  const funded = () => {
    const opened = port.session(scope);
    accept(opened, observeV2(earningV2("holder-earning", v.pot)), "H = 13 earned");
    accept(opened, observeV2(collectionV2("holder-backing", v.pot)), "13 collected");
    return opened;
  };
  const potOf = (witness: WitnessV2) => sum(witness.pots.map(pot => pot.remaining));
  // Unknown order, a missing interval or account, missing role evidence or incomplete earnings each hold H.
  const s = funded();
  for (const span of [...variants.incomplete, variants.missingRole]) refuse(s, closeV2(span), "an incomplete close");
  refuse(s, closeV2(holderPeriodV2, false), "a close with incomplete earnings");
  let w = witnessOf(s);
  assert.deepEqual([w.lots.length, potOf(w)], [0, whole(v.pot)], "H stays pending until coverage is complete");
  refuse(s, claimV2("alice-uncovered", alice, 1n), "a payout before a complete close");
  accept(s, closeV2(holderPeriodV2), "complete close");
  w = witnessOf(s);
  for (const [i, owner] of [alice, bob].entries()) {
    const rights = owned(w, owner);
    assert.deepEqual([rights.earned, rights.remaining], [v.rights[i], v.rights[i]], owner + " right");
  }
  assert.deepEqual(potOf(w), zero, "the pot is consumed once");
  accept(s, claimV2("alice-5", alice, v.claims[0]), "Alice claims 5");
  accept(s, claimV2("bob-7", bob, v.claims[1]), "Bob claims 7");
  const settled = witnessOf(s);
  for (const [i, owner] of [alice, bob].entries()) {
    const rights = owned(settled, owner);
    assert.deepEqual([rights.remaining, rights.paid], [v.remaining[i], v.claims[i]], owner + " after the claim");
  }
  assert.equal(settled.payments.reduce((total, payment) => total + payment.units, 0n), v.paid, "D = 12");
  assert.deepEqual(sum(settled.lots.map(lot => lot.remaining)), v.left, "R = 11/16 + 5/16 = 1");
  assert.equal(settled.backing, v.backing, "backing 1");
  for (const owner of [alice, bob]) refuse(s, claimV2(owner + "-fraction", owner, 1n), "a payable whole unit");
  unchanged(s, closeV2(variants.equivalent.permuted), "the same close in another ingest order");
  assert.equal(s.apply(closeV2(variants.changedManifest)), "refused", "a changed manifest");
  assert.deepEqual(witnessOf(s), { ...settled, held: true }, "a changed manifest must hold, not distribute again");

  // Late contradictory evidence after payment holds the scope and distributes nothing.
  const late = funded();
  accept(late, closeV2(holderPeriodV2), "complete close");
  accept(late, claimV2("alice-5", alice, v.claims[0]), "Alice claims 5");
  const paidOnce = witnessOf(late);
  assert.equal(late.apply(observeV2(earningV2("holder-late-earning", 1n, DAY / 2n))), "refused", "a late earning");
  assert.deepEqual(witnessOf(late), { ...paidOnce, held: true }, "a late earning must hold, not distribute");

  // With complete all-excluded evidence, a known W of zero closes with H pending and pays nothing.
  const none = funded();
  accept(none, closeV2(variants.allExcluded), "all-excluded close");
  const nobody = witnessOf(none);
  assert.deepEqual([nobody.lots.length, potOf(nobody)], [0, whole(v.pot)], "H = 13 stays pending");
  refuse(none, claimV2("alice-none", alice, 1n), "a payout from a known empty denominator");
}

/** §5a.3(7): earning kept apart from collection, effect identity, finality and a conserved manifest. */
function effectIdentity(port: LedgerContractImplementationV2): void {
  const v = vectorsV2.effects;
  const { alice } = parties;
  const scope = scopeV2({ owner: alice });
  const earned = earningV2("fee-effect", v.earned);
  const collected = collectionV2("fee-receipt", v.collected);
  const extra = earningV2("fee-effect", v.additionalEarned, 0n, "1");
  const extraBacking = collectionV2("fee-receipt", v.additionalEarned, "1");
  const opened = () => {
    const fresh = port.session(scope);
    accept(fresh, observeV2(earned), "final earning");
    return fresh;
  };
  const totals = (witness: WitnessV2) => {
    const rights = owned(witness, alice);
    return [rights.earned, rights.remaining, rights.paid, witness.backing];
  };
  // A final eligible earning gives E = R = 7 and D = 0 with no backing, so nothing can be paid.
  const s = opened();
  let w = witnessOf(s);
  assert.deepEqual([...totals(w), w.held], [whole(v.earned), whole(v.earned), 0n, 0n, false], "E = R = 7 without backing");
  assert.deepEqual(w.effects.map(effect => effect.kind), ["earning"], "one earning effect");
  refuse(s, claimV2("alice-unbacked", alice, 1n), "credit without backing evidence");
  // Raw, simulated and confirmed observations never add, nor do they downgrade the final one.
  for (const status of ["raw", "simulated", "confirmed"] as const) {
    unchanged(s, observeV2({ ...earningV2("fee-effect-pending", v.earned), status }), status + " earning");
    unchanged(s, observeV2({ ...earned, status }), status + " copy after the final one");
  }
  // A final collection with a conserved manifest funds 7 and earns nothing: E = 7, not 14.
  accept(s, observeV2(collected), "final collection");
  w = witnessOf(s);
  assert.deepEqual(totals(w), [whole(v.earned), whole(v.earned), 0n, v.collected], "a collection funds, it does not earn");
  assert.deepEqual(w.effects.map(effect => effect.kind).sort(), ["collection", "earning"], "two distinct effects");
  unchanged(s, observeV2(collected), "the collection via another poll");
  unchanged(s, observeV2(earned), "the earning via another poll");
  // Another invocation path in the same signature is a distinct and legitimate +2 effect.
  accept(s, observeV2(extra), "+2 earned on another invocation path");
  accept(s, observeV2(extraBacking), "+2 funded on another invocation path");
  w = witnessOf(s);
  assert.deepEqual(totals(w), [whole(v.finalEarned), whole(v.finalEarned), 0n, v.finalEarned], "E = R = 9, backing 9");
  assert.equal(w.effects.length, 4, "four distinct physical effects");
  unchanged(s, observeV2(extra), "the +2 again");

  // One missing or wrong field each, in a fresh scope so that a hold cannot hide the next one.
  const candidate = earningV2("fee-effect-variant", v.additionalEarned, 0n, "2");
  const receipt = collectionV2("fee-receipt-variant", v.additionalEarned, "2");
  const wrong: readonly (readonly [string, EffectObservationV2])[] = [
    ["finality omitted", without(candidate, "status")],
    ["unknown reconciliation", { ...candidate, reconciliation: "unknown" }],
    ["mismatched reconciliation", { ...candidate, reconciliation: "mismatched" }],
    ["failed transaction", { ...candidate, succeeded: false }],
    ["another genesis", { ...candidate, genesis: "synthetic-other-genesis" }],
    ["another asset", { ...candidate, asset: asset("A-prime") }],
    ["another project", { ...candidate, project: "synthetic-project-Q" }],
    ["missing invocation", without(candidate, "invocation")],
    ["missing occurrence time", without(candidate, "time")],
    ["missing units", without(candidate, "units")],
    ["missing signature", without(candidate, "signature")],
    ["confirmed collection", { ...receipt, status: "confirmed" }],
    ["unattributed collection", without(receipt, "attributed")],
    // A shared receipt of 11: attributing only 6 is incomplete, attributing 12 exceeds it.
    ["partial attribution", collectionV2("fee-shared-receipt", v.receipt, "0", v.partial)],
    ["over-attribution", collectionV2("fee-shared-receipt", v.receipt, "0", v.overstated)],
  ];
  for (const [label, effect] of wrong) {
    const fresh = opened();
    accept(fresh, observeV2(collected), "final collection");
    inert(fresh, observeV2(effect), label);
  }
  // §5a.4: a missing time or amount is unknown evidence, never a recorded zero, so the complete effect still counts once.
  for (const [label, field] of [["missing occurrence time", "time"], ["missing units", "units"]] as const) {
    const fresh = opened();
    inert(fresh, observeV2(without(candidate, field)), label);
    accept(fresh, observeV2(candidate), label + ": the complete effect was refused");
    assert.deepEqual(owned(witnessOf(fresh), alice).earned, whole(v.finalEarned), label + ": the complete effect did not count once");
  }
  // The same physical effect relabeled to another project still counts once.
  inert(opened(), observeV2({ ...earned, project: "synthetic-project-Q" }), "relabeled project");
  // Different content for the same physical effect quarantines the scope.
  const conflict = opened();
  const first = witnessOf(conflict);
  assert.equal(conflict.apply(observeV2({ ...earned, units: v.earned + 1n })), "refused", "changed content");
  assert.deepEqual(witnessOf(conflict), { ...first, held: true }, "changed content for one effect must hold the scope");
  // Ingest order does not matter: collections first gives the same state.
  const ingest = (effects: readonly EffectObservationV2[]) => {
    const fresh = port.session(scope);
    for (const effect of effects) accept(fresh, observeV2(effect), "permuted ingest");
    return witnessOf(fresh);
  };
  assert.deepEqual(ingest([collected, extraBacking, extra, earned]), ingest([earned, collected, extra, extraBacking]),
    "ingest order changed the state");
}

/**
 * §5a.3(9), §5a.5: one reservation per lot and consent, one handoff, no payment from an unqualified
 * outcome, one discharge per physical effect and one release per qualified closure.
 */
function onceOnly(port: LedgerContractImplementationV2): void {
  const v = vectorsV2.reservation;
  const { alice, bob } = parties;
  const scope = scopeV2({ owner: alice });
  const funded = (units: bigint) => {
    const opened = port.session(scope);
    accept(opened, observeV2(earningV2("reserved-earning", units)), "a final earning");
    accept(opened, observeV2(collectionV2("reserved-backing", units)), "its backing");
    return opened;
  };
  const first = legV2("worker-1", alice, v.units);
  const second = legV2("worker-2", alice, v.units);
  const s = funded(v.units);
  assert.deepEqual(tuple(witnessOf(s)), tupleOf(v.initial), "initial tuple (1, 1, 0, 1, 0)");
  accept(s, reserveV2(first), "the first reservation");
  let w = witnessOf(s);
  assert.deepEqual(tuple(w), tupleOf(v.reserved), "reserved tuple (1, 1, 0, 0, 1)");
  assert.deepEqual([w.consents, w.handoffs, w.payments], [[first.consent], [], []], "exactly one consent consumed");
  // A second worker cannot reserve the lot again, with its own consent or with the spent one.
  refuse(s, reserveV2(second), "a second worker reserved the same lot");
  refuse(s, reserveV2({ ...second, consent: first.consent }), "a second worker repeated the consent");
  replay(s, reserveV2(first), "the same key and terms");
  refuse(s, reserveV2({ ...first, units: v.spare }), "the same key with changed terms");
  // One handoff, under the reserved terms only.
  refuse(s, handoffV2({ ...first, units: v.spare }), "a handoff with changed terms");
  refuse(s, handoffV2(second), "a handoff of an unreserved leg");
  accept(s, handoffV2(first), "the handoff");
  unchanged(s, handoffV2(first), "a second handoff");
  assert.deepEqual(witnessOf(s).handoffs, [first.id], "one handoff");
  // No unqualified outcome pays or releases, so the reservation and the tuple stay.
  const paid = deliveryV2("worker-1-payout", first);
  const outcomes: readonly (readonly [string, EffectObservationV2])[] = [
    ["simulated", { ...paid, status: "simulated" }],
    ["confirmed", { ...paid, status: "confirmed" }],
    ["raw", { ...paid, status: "raw" }],
    ["unknown", { ...paid, reconciliation: "unknown" }],
    ["timeout", closureV2("worker-1-timeout", first, false)],
    ["lease expiry", closureV2("worker-1-lease-expiry", first, false)],
    ["revoked after handoff", closureV2("worker-1-revoked", first, false)],
    // Closures that are not final and matched release nothing either.
    ["simulated closure", { ...closureV2("worker-1-closed-simulated", first), status: "simulated" }],
    ["confirmed closure", { ...closureV2("worker-1-closed-confirmed", first), status: "confirmed" }],
    ["raw closure", { ...closureV2("worker-1-closed-raw", first), status: "raw" }],
    ["unreconciled closure", { ...closureV2("worker-1-closed-unreconciled", first), reconciliation: "unknown" }],
  ];
  for (const [label, effect] of outcomes) unchanged(s, observeV2(effect), label + " outcome");
  // A matched final payout (source −1, destination +1, no other cost) discharges once.
  accept(s, observeV2(paid), "the matched final payout");
  w = witnessOf(s);
  assert.deepEqual(tuple(w), tupleOf(v.paid), "paid tuple (1, 0, 1, 0, 0)");
  assert.deepEqual(w.payments, [{ claim: first.id, owner: alice, units: v.units }], "one finalized receipt");
  unchanged(s, observeV2(paid), "the same final evidence again");
  replay(s, reserveV2(first), "the settled key and terms");
  refuse(s, reserveV2({ ...first, units: v.spare }), "the settled key with changed terms");

  // A paid leg is never released, nor paid by a second physical payout. A second reservation
  // makes a wrong release show in V. With the spare unit, custody ends at zero, not below,
  // after the recorded debit.
  const twice = funded(v.spare);
  accept(twice, reserveV2(first), "the first reservation");
  accept(twice, reserveV2(second), "the second reservation");
  accept(twice, handoffV2(first), "the handoff");
  accept(twice, observeV2(paid), "the matched final payout");
  unchanged(twice, observeV2(closureV2("worker-1-closed-after-pay", first)), "a closure of the paid leg");
  faultRecorded(twice, deliveryV2("worker-1-payout-again", first), [[v.units, v.units]], "a second payout of the paid leg");

  // With a spare funded unit, only the key and consent rules can refuse.
  const spare = funded(v.spare);
  accept(spare, reserveV2(first), "the first reservation");
  refuse(spare, reserveV2({ ...first, centsPerUnit: { numerator: 600n, denominator: 1n }, consent: "synthetic-consent-repriced" }),
    "the same key with a changed price");
  refuse(spare, reserveV2({ ...second, consent: first.consent }), "a new key with the spent consent");
  // Missing data never passes. A leg that lacks a field, or has an empty consent, reserves nothing.
  for (const field of ["id", "owner", "units", "centsPerUnit", "consent"] as const) {
    refuse(spare, reserveV2(without(second, field)), "a leg without its " + field);
  }
  refuse(spare, reserveV2({ ...second, consent: "" }), "a leg with an empty consent");
  accept(spare, reserveV2(second), "a new key with its own consent");
  // Both legs are handed off, so only the payout's physical identity can refuse the second one.
  for (const leg of [first, second]) accept(spare, handoffV2(leg), "the handoff");
  accept(spare, observeV2(paid), "the first payout");
  // The same physical payout presented for the other reserved key is no second discharge.
  inert(spare, observeV2({ ...paid, claim: second.id }), "the payout relabeled to another key");

  // A qualified no-effect closure releases once, to the initial tuple. Its consent stays spent.
  const r = funded(v.units);
  accept(r, reserveV2(first), "the reservation");
  accept(r, handoffV2(first), "the handoff");
  const closed = closureV2("worker-1-closed", first);
  accept(r, observeV2(closed), "a qualified no-effect closure");
  w = witnessOf(r);
  assert.deepEqual(tuple(w), tupleOf(v.initial), "released to (1, 1, 0, 1, 0)");
  assert.deepEqual([w.consents, w.payments], [[first.consent], []], "one consent consumed, one release, no receipt");
  unchanged(r, observeV2(closed), "the same closure again");
  unchanged(r, observeV2(closureV2("worker-1-closed-again", first)), "a second closure of the leg");
  unchanged(r, reserveV2(first), "the released key");
  const fresh = legV2("worker-1-retry", alice, v.units);
  refuse(r, reserveV2({ ...fresh, consent: first.consent }), "a fresh attempt with the spent consent");
  accept(r, reserveV2(fresh), "a fresh attempt with fresh consent");
  w = witnessOf(r);
  assert.deepEqual([tuple(w), w.consents], [tupleOf(v.reserved), [first.consent, fresh.consent].sort()],
    "two consents consumed for one release");
  // A late payout of the released leg discharges nothing. Its actual debit becomes a held fault.
  faultRecorded(r, deliveryV2("worker-1-late-payout", first), [[v.units, v.units]], "a late payout of the released leg");
  // A leg released before any handoff is not handed off later. Here no earlier handoff can refuse it.
  const undispatched = funded(v.units);
  accept(undispatched, reserveV2(first), "the reservation");
  accept(undispatched, observeV2(closed), "a qualified closure before any handoff");
  w = witnessOf(undispatched);
  assert.deepEqual(tuple(w), tupleOf(v.initial), "undispatched closure released to (1, 1, 0, 1, 0)");
  assert.deepEqual([w.consents, w.handoffs, w.payments, w.held], [[first.consent], [], [], false], "undispatched closure consumes consent, no handoff, no receipt, unheld");
  refuse(undispatched, handoffV2(first), "a handoff of a leg released before its handoff");
  // Nor is a leg that was paid first. The payout may discharge the leg. A ledger that pays only handed-off
  // legs faults instead, recording the proved debit and holding the scope. Either way no handoff may follow.
  const unsent = funded(v.units);
  accept(unsent, reserveV2(first), "the reservation");
  const beforeUnsent = witnessOf(unsent);
  const unsentOutcome = unsent.apply(observeV2(paid));
  assert.ok(unsentOutcome === "accepted" || unsentOutcome === "refused", "payout before handoff: outcome missing");
  w = witnessOf(unsent);
  const unsentFaults = w.faults.filter(fault => !beforeUnsent.faults.some(prior => prior.id === fault.id));
  if (unsentFaults.length === 0) {
    assert.equal(unsentOutcome, "accepted", "payout before handoff without fault must be accepted");
    assert.equal(w.held, beforeUnsent.held, "payout before handoff without fault must not hold the scope");
    assert.deepEqual(tuple(w), tupleOf(v.paid), "payout before handoff discharged to (1, 0, 1, 0, 0)");
    assert.deepEqual([w.consents, w.handoffs, w.payments], [[first.consent], [], [{ claim: first.id, owner: alice, units: v.units }]], "payout before handoff preserves consent, creates no handoff, records one receipt");
  } else {
    assert.deepEqual(w.faults.filter(fault => !unsentFaults.includes(fault)), beforeUnsent.faults, "payout before handoff: changed a recorded fault");
    assert.deepEqual(unsentFaults.map(fault => [fault.debit, fault.credited]), [[v.units, v.units]], "payout before handoff left its debit unrecorded");
    assert.equal(w.held, true, "payout before handoff: fault without a hold");
    const was = beforeUnsent.backing;
    const left = was === "unknown" ? "unknown" : was - v.units;
    assert.deepEqual({ ...w, faults: beforeUnsent.faults }, { ...beforeUnsent, backing: left, held: true }, "payout before handoff: changed beyond its debit");
  }
  refuse(unsent, handoffV2(first), "a handoff of a leg paid before its handoff");

  // Each row holds one missing or wrong field and runs in a fresh funded scope, leg reserved. A payout's
  // leg is also handed off, so only that field can refuse it. Such evidence never discharges or releases.
  // Only the actual debit may be recorded, as a held fault. A row that lists its movement is qualified
  // evidence of a debit, so the open scope must record it (§4.7).
  const missing: readonly (readonly [label: string, effect: EffectObservationV2, recorded?: Movements])[] = [
    ["a payout that names an unreserved leg", { ...paid, claim: second.id }, [[v.units, v.units]]],
    ["a payout without its claim", without(paid, "claim"), [[v.units, v.units]]],
    ["a payout without its owner", without(paid, "owner"), [[v.units, v.units]]],
    ["a payout without its debit", without(paid, "debit")],
    ["a payout without its units", without(paid, "units"), [[v.units, "unknown"]]],
    ["a closure without its claim", without(closed, "claim")],
    ["a closure without its owner", without(closed, "owner")],
    ["a closure without its closed flag", without(closed, "closed")],
    ["a closure without its debit", without(closed, "debit")],
    ["a closure without its units", without(closed, "units")],
    // §4.7: an unexplained effect is a mismatch, never a clean release.
    ["a closure that reports a debit", { ...closed, debit: v.units }],
    ["a closure that credits units", { ...closed, units: v.units }],
    // §4.7, §5a.3(9): a payout or closure must name the leg's owner. A payout must also credit its
    // whole debit. A mismatched payout records its actual debit.
    ["a payout to another owner", { ...paid, owner: bob }, [[v.units, v.units]]],
    ["a payout that withholds its credit", deliveryV2("worker-1-withheld", first, 0n, v.units), [[v.units, 0n]]],
    ["a closure for another owner", { ...closed, owner: bob }],
    // §5a.2 finality_qualification_matrix: a failed transaction never discharges or releases.
    // Nor does another genesis, project or asset.
    ["a failed payout", { ...paid, succeeded: false }],
    ["a payout on another genesis", { ...paid, genesis: "synthetic-other-genesis" }],
    ["a payout in another project", { ...paid, project: "synthetic-project-Q" }],
    ["a failed closure", { ...closed, succeeded: false }],
    ["a closure on another genesis", { ...closed, genesis: "synthetic-other-genesis" }],
    ["a closure in another project", { ...closed, project: "synthetic-project-Q" }],
    ["a closure in another asset", { ...closed, asset: asset("A-prime") }],
    // §5 no. 12, §4.7: a mismatched verdict keeps the reservation. It never discharges or releases.
    ["a payout with a mismatched verdict", { ...paid, reconciliation: "mismatched" }],
    ["a closure with a mismatched verdict", { ...closed, reconciliation: "mismatched" }],
    // Missing data never passes. Evidence without one identity field neither discharges nor releases.
    ...identity.flatMap((field): (readonly [string, EffectObservationV2])[] =>
      [["a payout without its " + field, without(paid, field)], ["a closure without its " + field, without(closed, field)]]),
  ];
  for (const [label, effect, recorded] of missing) {
    const lacking = funded(v.units);
    accept(lacking, reserveV2(first), label + ": the reservation");
    if (effect.kind === "delivery") accept(lacking, handoffV2(first), label + ": the handoff");
    if (recorded === undefined) faultOnly(lacking, effect, label);
    else faultRecorded(lacking, effect, recorded, label);
  }
  // §5a.3(9): a payout discharges only by debiting and crediting exactly its leg's units. A balanced
  // payout above the leg discharges nothing. It records its actual debit as a held fault.
  const overpaid = funded(v.spare);
  accept(overpaid, reserveV2(first), "the reservation");
  accept(overpaid, handoffV2(first), "the handoff");
  faultRecorded(overpaid, deliveryV2("worker-1-overpaid", first, v.spare, v.spare), [[v.spare, v.spare]],
    "a balanced payout above the leg");

  // §5a.5: two workers in every interleaving. The first reservation wins. The other worker
  // gets neither a reservation nor a handoff.
  type Step = Turn[1];
  const workers = [first, second] as const;
  const shapes: readonly (readonly [readonly Step[], number])[] = [
    [["read", "reserve"], v.schedules[0]], [["read", "reserve", "handoff"], v.schedules[1]],
  ];
  for (const [steps, count] of shapes) {
    const plans = interleavings(steps.map((step): Turn => [0, step]), steps.map((step): Turn => [1, step]));
    assert.equal(plans.length, count, steps.join(", ") + " interleavings");
    for (const plan of plans) {
      const race = funded(v.units);
      const label = plan.map(([worker, step]) => step + " " + (worker + 1)).join(", ");
      const winner = plan.filter(([, step]) => step === "reserve")[0][0];
      for (const [worker, step] of plan) {
        if (step === "read") {
          witnessOf(race);
          continue;
        }
        const outcome = race.apply(step === "reserve" ? reserveV2(workers[worker]) : handoffV2(workers[worker]));
        assert.equal(outcome, worker === winner ? "accepted" : "refused", label + ": " + step + " " + (worker + 1));
      }
      const end = witnessOf(race);
      assert.deepEqual([tuple(end), end.consents, end.handoffs, end.payments],
        [tupleOf(v.reserved), [workers[winner].consent], steps.length === 3 ? [workers[winner].id] : [], []],
        label + ": one reservation, one consent and at most one handoff");
    }
  }
}

/** One worker's step in a §5a.5 schedule. */
type Turn = readonly [worker: 0 | 1, step: "read" | "reserve" | "handoff"];

/**
 * §5a.3(10), §5a.5: three legs reserved as one group, their outcomes in any order, held
 * reservations, no retry and one cumulative cost bound.
 */
function partialBatch(port: LedgerContractImplementationV2): void {
  const v = vectorsV2.batch;
  const { alice, bob, carol } = parties;
  const owners = [alice, bob, carol];
  const legs = owners.map((owner, i) => legV2("batch-" + i, owner, v.legs[i]));
  const [three, five, seven] = legs;
  const opened = () => {
    const fresh = port.session(scopeV2("holders"));
    accept(fresh, observeV2(earningV2("batch-earning", v.total)), "H = 15 earned");
    accept(fresh, observeV2(collectionV2("batch-backing", v.total)), "15 collected");
    accept(fresh, closeV2(flatPeriodV2(0n, owners.map((owner, i) => [owner, v.legs[i]] as const))), "rights of 3, 5 and 7");
    return fresh;
  };
  const s = opened();
  let w = witnessOf(s);
  assert.deepEqual(tuple(w), tupleOf(v.start), "start tuple (15, 15, 0, 15, 0)");
  owners.forEach((owner, i) => assert.deepEqual(owned(w, owner).remaining, whole(v.legs[i]), owner + " owns one obligation"));
  // One group: a leg that cannot reserve leaves the batch unreserved.
  refuse(s, reserveV2(legV2("batch-try-0", alice, v.legs[0]), legV2("batch-try-1", bob, v.legs[1]),
    legV2("batch-try-2", carol, v.over)), "a batch with one unreservable leg");
  // Two legs of one batch never share a one-use consent (§5a.3(9)).
  refuse(s, reserveV2(three, { ...five, consent: three.consent }, seven), "a batch whose legs share one consent");
  // Three separately dispatched obligations: one reservation, then one handoff per leg.
  const dispatch = (session: LedgerSessionV2) => {
    accept(session, reserveV2(...legs), "reserve all three legs");
    const afterReserve = witnessOf(session);
    assert.deepEqual(tuple(afterReserve), tupleOf(v.reserved), "reserved tuple before handoff (15, 15, 0, 0, 15)");
    assert.deepEqual([afterReserve.consents, afterReserve.handoffs], [legs.map(leg => leg.consent).sort(), []],
      "reservation consumes all three consents and creates no handoff");
    const dispatched: string[] = [];
    for (const leg of legs) {
      const beforeHandoff = witnessOf(session);
      accept(session, handoffV2(leg), "a handoff of each leg");
      dispatched.push(leg.id);
      const afterHandoff = witnessOf(session);
      assert.deepEqual(afterHandoff.handoffs, [...dispatched].sort(), "handoff records only dispatched legs");
      assert.deepEqual({ ...afterHandoff, handoffs: beforeHandoff.handoffs }, beforeHandoff,
        "handoff changes only handoffs");
    }
  };
  dispatch(s);
  assert.deepEqual(tuple(witnessOf(s)), tupleOf(v.reserved), "reserved tuple (15, 15, 0, 0, 15)");
  // Leg 3 is matched and final, leg 5 only confirmed, leg 7 closed with no beneficiary effect.
  const outcomes: readonly (readonly [EffectObservationV2, boolean])[] = [
    [deliveryV2("batch-payout-3", three), true],
    [{ ...deliveryV2("batch-payout-5", five), status: "confirmed" }, false],
    [closureV2("batch-closed-7", seven), true],
  ];
  const resolveLegs = (session: LedgerSessionV2, sequence: readonly (readonly [EffectObservationV2, boolean])[]) => {
    for (const [effect, counts] of sequence) {
      if (counts) accept(session, observeV2(effect), "a qualified leg outcome");
      else unchanged(session, observeV2(effect), "an unresolved leg outcome");
    }
    return witnessOf(session);
  };
  w = resolveLegs(s, outcomes);
  assert.deepEqual(tuple(w), tupleOf(v.mixed), "after the three outcomes (15, 12, 3, 7, 5)");
  owners.forEach((owner, i) => assert.deepEqual(owned(w, owner).remaining, whole(v.outstanding[i]), owner + " outstanding"));
  assert.deepEqual(w.payments, [{ claim: three.id, owner: alice, units: v.legs[0] }], "exactly one matched receipt");
  assert.deepEqual([w.consents, w.handoffs], [legs.map(leg => leg.consent).sort(), legs.map(leg => leg.id).sort()],
    "no new attempt or handoff");
  const mixed = w;
  const sequences = permutations(outcomes);
  assert.equal(sequences.length, v.orderings, "outcome orderings");
  for (const sequence of sequences) {
    const fresh = opened();
    dispatch(fresh);
    assert.deepEqual(resolveLegs(fresh, sequence), mixed, "another outcome order changed the state");
  }
  // Repeats change nothing, and nothing retries. Leg 5 stays reserved, blocking a second claim.
  for (const [effect] of outcomes) unchanged(s, observeV2(effect), "a repeated outcome");
  unchanged(s, observeV2(closureV2("batch-timeout-5", five, false)), "a leg 5 timeout");
  refuse(s, reserveV2(legV2("batch-bob-again", bob, v.legs[1])), "a second claim beside the unresolved leg 5");
  accept(s, observeV2(deliveryV2("batch-payout-5", five)), "leg 5 later matched and final");
  w = witnessOf(s);
  assert.deepEqual(tuple(w), tupleOf(v.later), "after leg 5 (15, 7, 8, 7, 0)");
  assert.deepEqual(w.payments, [three, five].map(leg => ({ claim: leg.id, owner: leg.owner, units: leg.units })),
    "two receipts");
  // A paid or released leg is never dispatched again.
  refuse(s, handoffV2(three), "a handoff of paid leg 3");
  // A fresh plan for leg 7 needs fresh consent.
  unchanged(s, reserveV2(seven), "the released leg 7 key");
  refuse(s, handoffV2(seven), "a handoff of released leg 7");
  const retry = legV2("batch-retry-2", carol, v.legs[2]);
  refuse(s, reserveV2({ ...retry, consent: seven.consent }), "a leg 7 plan with the spent consent");
  accept(s, reserveV2(retry), "a leg 7 plan with fresh consent");
  assert.equal(witnessOf(s).reserved, v.legs[2], "leg 7 reserved again");

  // The approved operating budget in B: one aggregate cost bound across attempts, apart from beneficiary
  // rights. A funded right of 2 B shares the receipt, so any cost drawn from its backing shows.
  const x = v.expenses;
  const intent = "synthetic-intent-batch-retries";
  const costScope: ScopeV2 = { ...scopeV2({ owner: alice }), asset: asset("B"), expenses: { intent, maximum: x.bound } };
  const inB = (effect: EffectObservationV2) => observeV2({ ...effect, asset: asset("B") });
  const fundB = (fresh: LedgerSessionV2) => {
    accept(fresh, inB(earningV2("batch-right", x.right)), "a right of 2 B");
    accept(fresh, inB(collectionV2("batch-operating", x.received, "0", x.right, x.backing)), "6 B: 2 backing, 4 operating");
    return fresh;
  };
  const budgeted = () => {
    const fresh = fundB(port.session(costScope));
    accept(fresh, budgetV2(intent), "the bound of 3 B");
    return fresh;
  };
  const liability = (witness: WitnessV2) =>
    [witness.lots, witness.pots, witness.payments, witness.backing, witness.reserved, witness.faults];
  const b = fundB(port.session(costScope));
  w = witnessOf(b);
  assert.deepEqual([owned(w, alice).remaining, w.backing, w.reserved, w.operating], [whole(x.right), x.right, 0n, x.backing],
    "a funded right of 2 B beside 4 B operating");
  const rights = liability(w);
  accept(b, budgetV2(intent), "the bound of 3 B");
  w = witnessOf(b);
  assert.deepEqual(liability(w), rights, "the budget moved a beneficiary liability");
  assert.deepEqual([w.operating, w.budget], [x.backing, x.bound], "B backing 4 with 3 reserved");
  accept(b, inB(costV2("batch-cost", intent, x.cost)), "a failed attempt costing 2 B");
  w = witnessOf(b);
  assert.deepEqual(liability(w), rights, "the expense moved a beneficiary liability");
  assert.deepEqual([w.operating, w.budget, known(w.operating, "operating") - w.budget], [x.physical, x.reserved, x.free],
    "B backing 2: 1 reserved and 1 free");
  unchanged(b, inB(costV2("batch-cost", intent, x.cost)), "the same cost again");
  unchanged(b, budgetV2(intent), "a new attempt reserving the bound again");
  refuse(b, budgetV2("synthetic-intent-other"), "an unapproved expense intent");
  // Only operating units back the bound (§4.3). With one unit too few the bound is refused, even though
  // beneficiary backing would cover the gap. One more operating unit makes it fit exactly.
  const short = port.session(costScope);
  accept(short, inB(earningV2("batch-right", x.right)), "a right of 2 B");
  accept(short, inB(collectionV2("batch-operating-short", x.right + x.bound - 1n, "0", x.right, x.bound - 1n)),
    "4 B: 2 backing, 2 operating");
  refuse(short, budgetV2(intent), "a bound above its operating backing");
  accept(short, inB(collectionV2("batch-operating-rest", 1n, "0", 0n, 1n)), "1 B more for operations");
  accept(short, budgetV2(intent), "a bound equal to its operating backing");
  w = witnessOf(short);
  assert.deepEqual([w.backing, w.operating, w.budget], [x.right, x.bound, x.bound], "the whole operating backing is reserved");
  // The bound has only 1 B left. A further cost of 2 is unexplained and holds, while a cost of exactly 1 fits.
  const over = budgeted();
  accept(over, inB(costV2("batch-cost", intent, x.cost)), "a failed attempt costing 2 B");
  const fits = witnessOf(over);
  over.apply(inB(costV2("batch-cost-over", intent, x.cost)));
  const after = witnessOf(over);
  assert.deepEqual(after.faults.map(fault => [fault.debit, fault.credited]), [[x.cost, x.cost]],
    "a cost above the remaining bound is recorded untruncated");
  assert.deepEqual({ ...after, faults: fits.faults }, { ...fits, operating: known(fits.operating, "operating") - x.cost, held: true },
    "a cost above the remaining bound must hold and keep the bound unspent");
  const exactly = budgeted();
  accept(exactly, inB(costV2("batch-cost", intent, x.cost)), "a failed attempt costing 2 B");
  accept(exactly, inB(costV2("batch-cost-retry", intent, x.retry)), "a retry costing exactly 1 B");
  w = witnessOf(exactly);
  assert.deepEqual([w.operating, w.budget], [x.physical - x.retry, 0n], "the bound is used up");
  // One missing or wrong field each, in a fresh budgeted scope: no spend and no funding, at most a held fault.
  // A row that lists its movement is qualified evidence of a debit, so the open scope must record it (§4.7).
  // Both effects are built in B, so a removed asset stays removed.
  const cost: EffectObservationV2 = { ...costV2("batch-cost", intent, x.cost), asset: asset("B") };
  const more: EffectObservationV2 = { ...collectionV2("batch-more", x.right), asset: asset("B") };
  const lacking: readonly (readonly [label: string, effect: EffectObservationV2, recorded?: Movements])[] = [
    ["a cost under an unapproved intent", { ...cost, claim: "synthetic-intent-other" }, [[x.cost, x.cost]]],
    ["a cost without its intent", without(cost, "claim"), [[x.cost, x.cost]]],
    ["a cost without its debit", without(cost, "debit")],
    ["a cost without its units", without(cost, "units"), [[x.cost, "unknown"]]],
    // §4.7: the approved bound pays a cost only when its credit explains its whole debit.
    ["a cost that withholds its credit", { ...cost, units: x.cost - 1n }, [[x.cost, x.cost - 1n]]],
    ["a collection without its operating units", without(more, "operating")],
    ...identity.map((field): readonly [string, EffectObservationV2] => ["a cost without its " + field, without(cost, field)]),
  ];
  for (const [label, effect, recorded] of lacking) {
    if (recorded === undefined) faultOnly(budgeted(), effect, label);
    else faultRecorded(budgeted(), effect, recorded, label);
  }
  // §5 no. 1, §5a.3(10): units of A never net against B. A cost in A spends none of the B bound, and it
  // takes nothing from B custody either, not even as a fault. A has the same decimals as B.
  inert(budgeted(), observeV2({ ...cost, asset: asset() }), "a cost in asset A");
}

/**
 * §5a.3(11): a mismatched delivery is recorded. It discharges nothing and holds the scope. Then
 * the §4.8 fallback: a native payout discharges without earning; the funded top-up waits for it.
 */
function mismatchAndTopUp(port: LedgerContractImplementationV2): string | void {
  const v = vectorsV2.mismatch;
  const { alice, bob } = parties;
  const scope = scopeV2({ owner: alice });
  const leg = legV2("mismatch", alice, v.reserve);
  const opened = () => {
    const fresh = port.session(scope);
    accept(fresh, observeV2(earningV2("mismatch-earning", v.earned)), "E = R = 8");
    accept(fresh, observeV2(collectionV2("mismatch-backing", v.earned)), "backing 8");
    return fresh;
  };
  const s = opened();
  accept(s, reserveV2(leg), "reserve 3");
  accept(s, handoffV2(leg), "hand off 3");
  // A delivery in A-prime discharges nothing, though it has the same decimals as A.
  inert(s, observeV2({ ...deliveryV2("mismatch-other-asset", leg), asset: asset("A-prime") }), "a delivery in A'");
  const before = witnessOf(s);
  const wrong = deliveryV2("mismatch-payout", leg, v.credited, v.debit);
  s.apply(observeV2(wrong));
  const w = witnessOf(s);
  const rights = owned(w, alice);
  assert.deepEqual([rights.earned, rights.remaining, rights.paid], [whole(v.earned), whole(v.earned), 0n],
    "no matched discharge: D = 0, R = 8");
  assert.equal(w.backing, v.backing, "actual remaining backing 4");
  assert.deepEqual(add(whole(known(w.backing, "backing")), whole(v.shortfall)), rights.remaining, "a coverage shortfall of 4");
  assert.deepEqual(w.faults.map(fault =>
    [fault.debit, fault.credited, known(fault.debit, "the debit") - known(fault.credited, "the credit")]),
    [[v.debit, v.credited, v.unexplained]], "the debit of 4 with 1 unexplained is recorded");
  assert.equal(w.held, true, "the affected scope is unavailable");
  assert.deepEqual({ ...w, backing: before.backing, faults: before.faults, held: before.held }, before,
    "the mismatch changed another witness");
  // No receipt and no automatic repeat, even for a delivery that would have matched. Its actual
  // debit may still be recorded as a fault (§4.7).
  unchanged(s, observeV2(wrong), "the same evidence again");
  faultOnly(s, deliveryV2("mismatch-repeat", leg), "a matching delivery for the held leg");
  // §5a.2 settlement-mismatch with a withheld amount. The delivery credits less than its debit, so it
  // discharges nothing. Its actual debit is recorded as a held fault. Beside the handed-off leg of 3,
  // this scope reserves a waiting leg of 1 and holds 1 operating unit for an approved expense.
  const intent = "synthetic-intent-held";
  const waiting = legV2("mismatch-waiting", alice, v.prior);
  const staged = () => {
    const fresh = port.session({ ...scope, expenses: { intent, maximum: 1n } });
    accept(fresh, observeV2(earningV2("mismatch-earning", v.earned)), "E = R = 8");
    accept(fresh, observeV2(collectionV2("mismatch-backing", v.earned + 1n, "0", v.earned, 1n)), "backing 8, operating 1");
    accept(fresh, reserveV2(leg), "reserve 3");
    accept(fresh, handoffV2(leg), "hand off 3");
    accept(fresh, reserveV2(waiting), "reserve the waiting leg");
    return fresh;
  };
  const withholding = staged();
  faultRecorded(withholding, deliveryV2("mismatch-withheld", leg, v.withheld, v.reserve), [[v.reserve, v.withheld]],
    "a delivery that withholds one unit");
  // §4.7: nothing new commits while the scope is held. An open copy accepts each step, and after the debit
  // of 3 the held scope still has free rights, 1 free unit of backing and its operating unit. So only the
  // hold can refuse.
  const steps: readonly (readonly [string, StepV2])[] = [
    ["a closure of the disputed leg", observeV2(closureV2("mismatch-closed", leg))],
    ["a closure of another leg", observeV2(closureV2("mismatch-waiting-closed", waiting))],
    ["a handoff", handoffV2(waiting)],
    ["a budget", budgetV2(intent)],
    ["a new reservation", reserveV2(legV2("mismatch-new", alice, v.prior))],
  ];
  for (const [label, step] of steps) {
    accept(staged(), step, label + " in the open scope");
    refuse(withholding, step, label + " in the held scope");
  }
  // A balanced delivery below the leg pays only part of it. It discharges nothing and records its actual debit.
  const short = opened();
  accept(short, reserveV2(leg), "reserve 3");
  accept(short, handoffV2(leg), "hand off 3");
  faultRecorded(short, deliveryV2("mismatch-short", leg, v.withheld, v.withheld), [[v.withheld, v.withheld]],
    "a balanced delivery below the leg");
  // A mismatch never deletes a receipt finalized for another leg.
  const p = opened();
  const earlier = legV2("mismatch-earlier", alice, v.prior);
  accept(p, reserveV2(earlier), "reserve the earlier leg");
  accept(p, handoffV2(earlier), "hand off the earlier leg");
  accept(p, observeV2(deliveryV2("mismatch-earlier-payout", earlier)), "the earlier leg is paid");
  accept(p, reserveV2(leg), "reserve 3");
  accept(p, handoffV2(leg), "hand off 3");
  p.apply(observeV2(wrong));
  const kept = witnessOf(p);
  assert.deepEqual([kept.payments, kept.backing, kept.held],
    [[{ claim: earlier.id, owner: alice, units: v.prior }], v.backing - v.prior, true],
    "a mismatch deleted another leg's receipt");

  const nativeSession = port.nativeSession;
  if (typeof nativeSession !== "function") return "the v2 port lacks nativeSession";
  const t = vectorsV2.topUp;
  const owed = () => {
    const fresh = nativeSession.call(port, scope);
    accept(fresh, observeV2(earningV2("native-earning", t.owed)), "owed 9");
    return fresh;
  };
  const n = owed();
  const native = nativeV2("native-payout", alice, t.native);
  accept(n, observeV2(native), "a matched native net delivery of 4");
  let x = witnessOf(n);
  let topped = owned(x, alice);
  assert.deepEqual([topped.earned, topped.remaining, topped.paid, x.backing], [whole(t.owed), whole(t.remaining), t.native, 0n],
    "the native payout discharges 4 and earns nothing");
  unchanged(n, observeV2(native), "the native payout again");
  const topUp = legV2("top-up", alice, t.topUp);
  refuse(n, reserveV2(topUp), "a top-up before its source is funded");
  accept(n, observeV2(collectionV2("top-up-funding", t.funding)), "approved funding of 5");
  x = witnessOf(n);
  assert.deepEqual([owned(x, alice).earned, x.backing], [whole(t.owed), t.funding], "the funding is not an earning");
  accept(n, reserveV2(topUp), "reserve the top-up");
  accept(n, handoffV2(topUp), "hand off the top-up");
  accept(n, observeV2(deliveryV2("top-up-payout", topUp)), "the verified top-up of 5");
  x = witnessOf(n);
  topped = owned(x, alice);
  assert.deepEqual([topped.earned, topped.remaining, topped.paid, x.backing], [whole(t.owed), zero, t.paid, 0n],
    "after the top-up: D = 9, R = 0");
  assert.deepEqual(x.payments.map(payment => payment.units).sort((a, b) => a < b ? -1 : a > b ? 1 : 0),
    [t.native, t.topUp], "one receipt per effect");
  // Unknown n, another destination or another asset: no top-up, and the right remains owed.
  const variants: readonly (readonly [string, EffectObservationV2])[] = [
    ["unknown n", { ...native, reconciliation: "unknown" }],
    ["a confirmed native payout", { ...native, status: "confirmed" }],
    ["a raw native payout", { ...native, status: "raw" }],
    ["a simulated native payout", { ...native, status: "simulated" }],
    ["missing native units", without(native, "units")],
    ["missing native owner", without(native, "owner")],
    ["a native payout to another owner", nativeV2("native-payout", bob, t.native)],
    ["a native payout in A'", { ...native, asset: asset("A-prime") }],
    // §5a.2 finality_qualification_matrix: no discharge from a failed transaction, another genesis or
    // another project. Missing data never passes: a native payout without one identity field discharges nothing.
    ["a failed native payout", { ...native, succeeded: false }],
    ["a native payout on another genesis", { ...native, genesis: "synthetic-other-genesis" }],
    ["a native payout in another project", { ...native, project: "synthetic-project-Q" }],
    // §4.7, §4.8: a mismatched native payout discharges nothing.
    ["a mismatched native payout", { ...native, reconciliation: "mismatched" }],
    ...identity.map((field): readonly [string, EffectObservationV2] =>
      ["a native payout without its " + field, without(native, field)]),
  ];
  const funded = () => {
    const fresh = owed();
    accept(fresh, observeV2(collectionV2("top-up-funding", t.funding)), "approved funding of 5");
    return fresh;
  };
  for (const [label, effect] of variants) {
    const fresh = funded();
    inert(fresh, observeV2(effect), label);
    refuse(fresh, reserveV2(topUp), label + ": an automatic top-up");
  }
  // n = 10 exceeds the owed 9: a mismatch, never a negative top-up.
  const over = funded();
  const ready = witnessOf(over);
  assert.equal(over.apply(observeV2(nativeV2("native-payout", alice, t.over))), "refused", "n = 10 was accepted");
  assert.deepEqual(witnessOf(over), { ...ready, held: true }, "n = 10 must hold and discharge nothing");
  refuse(over, reserveV2(topUp), "n = 10: an automatic top-up");
  return undefined;
}

const cases: readonly ContractCase[] = [
  {
    id: "unknown-source-not-observed",
    source: doc + " §5 no. 9, 20; §5a.3(7)",
    check(impl) {
      const p = period("unknown-source");
      let rows: ReturnType<typeof accrue>;
      try {
        rows = impl.accrue(structuredClone(p), [journal(p, vectors.earning.earned, { status: "unknown" })]);
      } catch (error) {
        if (isFrontierPending(error) || !(error instanceof Error)) throw error;
        return "unknown-source refusal needs a typed denial result; an exception alone is not evidence";
      }
      // There is no qualified observation in this input. This is not an assertion
      // of a zero total or of settlement; only of non-promotion to observed credit.
      assert.ok(Array.isArray(rows), "expected an entitlement record array");
      for (const row of rows) {
        assert.equal(row.synthetic, true, "lost synthetic provenance");
        assert.equal(row.projectId, p.projectId, "wrong project");
        assert.equal(row.accrualPeriodId, p.id, "wrong period");
        assert.equal(typeof row.amount, "bigint");
        assert.ok(row.amount >= 0n, "negative right");
        assert.notEqual(row.evidence.status, "observed", "promoted unknown source to observed entitlement");
      }
      return undefined;
    },
  },
  {
    id: "zero-creator-no-credit",
    source: doc + " §5 no. 3, 23; §5a.3(1)",
    check(impl) {
      if (!impl.splitCreatorShare) {
        accrueProbe(impl, "zero-creator");
        return "splitCreatorShare not supplied";
      }
      const rows = impl.splitCreatorShare({ asset: asset(), units: vectors.feesAndSplits.zeroCreator },
        directions(vectors.feesAndSplits.shares));
      // The vector explicitly gives zero source and no positive credit. This
      // checks returned allocation amounts only, not backing or posting state.
      assert.ok(Array.isArray(rows), "expected creator allocation array");
      for (const row of rows) {
        assert.deepEqual(row.amount.asset, asset(), "creator allocation changed asset");
        assert.equal(row.amount.units, 0n, "zero creator source produced a nonzero allocation");
      }
      return undefined;
    },
  },
  {
    id: "invalid-split-no-credit",
    source: doc + " §5 no. 3, 23; §5a.2 split_vector_invalid_preserves_source; §5a.4",
    check(impl) {
      if (!impl.splitCreatorShare) {
        accrueProbe(impl, "invalid-split");
        return "splitCreatorShare not supplied";
      }
      let missingDenial = false;
      for (const share of vectors.invalidSplit.shares) {
        let rows: ReturnType<typeof splitCreatorShare>;
        try {
          rows = impl.splitCreatorShare({ asset: asset(), units: vectors.invalidSplit.creator },
            directions([share]));
        } catch (error) {
          if (isFrontierPending(error) || !(error instanceof Error)) throw error;
          missingDenial = true;
          continue;
        }
        assert.ok(Array.isArray(rows), "expected creator allocation array");
        for (const row of rows) {
          assert.equal(row.amount.units, 0n, "invalid vector produced a nonzero direct allocation");
        }
      }
      // The separate pending-source invariant remains deferred below.
      return missingDenial ? "typed rejection needed to distinguish refusal of invalid directions from an implementation error" : undefined;
    },
  },
  {
    id: "native-receipt-binding",
    source: doc + " §5 no. 9, 18, 28; §5a.3(9, 11)",
    check(impl) {
      const { request, entitlements } = claim("native-binding");
      let result: ReturnType<typeof settle>;
      try {
        result = impl.settle(structuredClone(request), structuredClone(entitlements));
      } catch (error) {
        if (isFrontierPending(error) || !(error instanceof Error)) throw error;
        return "typed refusal and full claim proof are absent; a thrown error is not settlement evidence";
      }
      // Receipt identity fields are observable on the scaffold. Raw receipts
      // are not verified payment; do not interpret the amount as paid.
      assert.equal(result.synthetic, true, "lost synthetic provenance");
      assert.equal(result.kind, "claimReceipt");
      assert.equal(result.claimRequestId, request.id, "wrong claim");
      assert.equal(result.projectId, request.projectId, "wrong project");
      assert.equal(result.beneficiaryId, request.beneficiaryId, "wrong beneficiary");
      assert.equal(result.idempotencyKey, request.idempotencyKey, "wrong request key");
      assert.deepEqual(result.asset, request.assetOwed, "receipt not bound to owed asset");
      assert.equal(typeof result.amount, "bigint");
      assert.ok(result.amount >= 0n, "negative receipt amount");
      return undefined;
    },
  },

  // Unrepresentable vector checks. Probes reach the relevant current boundary,
  // but cannot testify to the documented missing witnesses if an impl returns.
  deferred("fees-and-splits-exact", "§5 no. 3, 15, 23; §5a.3(1)", splitProbe,
    "Exact allocations 14/5, 7/2, 7/10, pending pools, approved split vector and residual service source are not exposed by the integer allocation shape."),
  // Each v2Case below runs once an implementation supplies the v2 port.
  v2Case("fractions-carry-and-lots", "§5 no. 4, 7, 10; §5a.3(2); §5a.4", accrueProbe,
    "Exact 1/3 carry, compatible/blocked lot identities, paid witnesses and canonical reopen are absent; millionths cannot encode 1/3.",
    ["session", "storedFraction"], carryAndLots),
  v2Case("holder-history-and-coverage", "§5 no. 5, 6, 7, 23; §5a.3(3)", holdersProbe,
    "Complete ordered balance-time, exclusion, coverage and pending-pot witnesses are absent from snapshot HolderObservation.",
    ["session", "holderWeights"], holderCoverage),
  deferred("claim-threshold-and-charge-bounds", "§5 no. 10, 24; §5a.3(4)", settleProbe,
    "Qualified price bounds, aggregate charges, expiry, minimum net and policy approvals are absent from ClaimRequest."),
  deferred("notice-epochs", "§5 no. 7, 16; §5a.3(5)", accrueProbe,
    "Effective policy versions, approved notice and canonical occurrence times are absent."),
  deferred("boost-window-and-role-fence", "§5 no. 17, 25; §5a.3(6)", settleProbe,
    "Restricted funding, project-wide reserved/spent budget, actor separation, time and policy revision witnesses are absent."),
  v2Case("earning-collection-and-effect-identity", "§5 no. 8, 9, 23; §5a.3(7)", accrueProbe,
    "Earning/collection distinction, reconciled physical occurrences, finality and conservation manifest are absent.",
    ["session"], effectIdentity),
  deferred("custody-and-principal-segregation", "§5 no. 1, 2, 14, 22; §5a.3(8)", accrueProbe,
    "A paired JournalEntry is not a committed posting group; exclusive backing, reserve state and protected principal evidence are absent."),
  v2Case("once-only-reservation-and-discharge", "§5 no. 11, 12, 19, 25, 27; §5a.3(9)", settleProbe,
    "Raw receipt identity alone cannot establish one actual payment, reservations, unresolved effects or an atomic consent.",
    ["session"], onceOnly),
  v2Case("partial-batch-and-cumulative-costs", "§5 no. 12, 13, 24; §5a.3(10)", settleProbe,
    "Per-leg reconciliation outcomes, shared retry cost and held reservations are absent.",
    ["session"], partialBatch),
  // Its top-up half also needs the optional nativeSession member.
  v2Case("mismatch-and-funded-topup", "§5 no. 18, 21, 24, 26; §5a.3(11)", settleProbe,
    "Qualified source/destination/deduction deltas, correction and exclusive funded top-up evidence are absent.",
    ["session"], mismatchAndTopUp),
  deferred("authorization-recovery-and-status", "§5 no. 19, 20, 25, 27, 28, 29; §5a.3(12)", settleProbe,
    "Scoped reads, authenticated authority, current generations, atomic commit/recovery and work-admission witnesses are absent."),
];

/** All cases run independently; a wrong ordinary exception is a fail, never pending. */
export function runContractKit(impl: LedgerContractImplementation): readonly ContractCaseResult[] {
  return cases.map(({ id, source, check }): ContractCaseResult => {
    try {
      const reason = check(impl);
      return reason === undefined ? { id, source, status: "pass" }
        : { id, source, status: "vector-needed", reason };
    } catch (error) {
      if (isFrontierPending(error) && error.item === "F5") {
        return { id, source, status: "frontier-pending", reason: error.site };
      }
      return { id, source, status: "fail", reason: error instanceof Error ? error.message : String(error) };
    }
  });
}

export { ledgerRepositoryContract };
export type { LedgerRepositoryAdapter };
