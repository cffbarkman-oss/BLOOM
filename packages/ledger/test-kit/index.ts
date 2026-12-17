/** Development-only F5 checks over the current scaffold interface; no payout logic. */
import { ledgerRepositoryContract } from "./repository.js";
import type { LedgerRepositoryAdapter } from "./repository.js";
import assert from "node:assert/strict";
import { isFrontierPending } from "@bark/frontier";
import type { accrue, settle, splitCreatorShare, holderWeights } from "../src/stubs.js";
import type { LedgerExactAmount } from "../src/harness.js";
import type { AssetIdentity } from "../src/types.js";
import {
  asset, claim, claimV2, closeV2, collectionV2, directions, earningV2, flatPeriodV2, holderPeriodV2, holderVariantsV2,
  journal, observeV2, observed, parties, period, salePeriodV2, scopeV2, vectors, vectorsV2,
} from "./vectors.synthetic.js";

/** Supply only isolated, offline synthetic implementations. Do not dispatch an external effect. */
export interface LedgerContractImplementation {
  readonly accrue: typeof accrue;
  readonly settle: typeof settle;
  readonly splitCreatorShare?: typeof splitCreatorShare;
  readonly holderWeights?: typeof holderWeights;
  /** Optional v2 port. Without it the three v2 cases stay vector-needed. */
  readonly v2?: LedgerContractImplementationV2;
}

/**
 * Optional v2 port (finding R3-G5-001). It carries what the v1 shapes cannot: exact rational
 * lot remainders with lot identities, ordered holder balance-time with exclusions and coverage,
 * and earnings kept apart from collections by physical effect identity. Synthetic and offline.
 */
export interface LedgerContractImplementationV2 {
  /** Opens one isolated synthetic project, asset and custody scope. */
  session(scope: ScopeV2): LedgerSessionV2;
  /** Balance-time of one holder period, or a refusal when coverage is not proven. */
  holderWeights(period: HolderHistoryV2): HolderWeightsV2 | "refused";
  /** Reads one persisted exact fraction (§5a.4); only canonical text is accepted. */
  storedFraction(stored: StoredFractionV2): LedgerExactAmount | "refused";
}

/** One persisted fraction as found in storage; any field may be missing or malformed. */
export interface StoredFractionV2 {
  readonly numerator?: unknown;
  readonly denominator?: unknown;
}

/** An effect observation. Nothing is defaulted: a missing field is missing evidence. */
export interface EffectObservationV2 {
  readonly kind: "earning" | "collection";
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
  /** Earning: creator units. Collection: gross units received into custody. */
  readonly units: bigint;
  /** Collection only: units its conserved manifest attributes to this scope's beneficiaries. */
  readonly attributed?: bigint;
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
}

/** An accepted claim is authorized, consented and then finalized by one matched delivery. */
export type StepV2 =
  | { readonly kind: "observe"; readonly effect: EffectObservationV2 }
  | { readonly kind: "close"; readonly period: HolderHistoryV2; readonly earningsComplete: boolean }
  | {
    readonly kind: "claim"; readonly id: string; readonly owner: string; readonly units: bigint;
    readonly centsPerUnit: LedgerExactAmount;
  };

export interface WitnessV2 {
  /** Beneficiary rights. A lot keeps its identity, owner and authority for life. */
  readonly lots: readonly {
    readonly id: string; readonly owner: string; readonly authority: string;
    readonly earned: LedgerExactAmount; readonly remaining: LedgerExactAmount;
  }[];
  /** Undistributed holder pools and held shares. */
  readonly pots: readonly { readonly id: string; readonly authority: string; readonly remaining: LedgerExactAmount }[];
  /** Finalized, matched discharges. */
  readonly payments: readonly { readonly claim: string; readonly owner: string; readonly units: bigint }[];
  /** Whole beneficiary units in custody, available or reserved. */
  readonly backing: bigint;
  /** Recognized physical effects. */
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

/** A case with a v2 check. Without the v2 port it only probes the v1 seam and stays vector-needed. */
function v2Case(id: string, source: string, probe: (impl: LedgerContractImplementation, label: string) => void,
  reason: string, members: readonly V2Member[], run: (port: LedgerContractImplementationV2) => void): ContractCase {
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
      run(port);
      return undefined;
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

/** Reads one complete witness in canonical order. A missing or malformed field fails. */
function witnessOf(session: LedgerSessionV2): WitnessV2 {
  const seen = session.witness();
  assert.ok(seen !== null && typeof seen === "object", "v2 witness missing");
  assert.ok([seen.lots, seen.pots, seen.payments, seen.effects].every(Array.isArray), "v2 witness incomplete");
  assert.equal(typeof seen.held, "boolean", "hold state missing");
  assert.ok(typeof seen.backing === "bigint" && seen.backing >= 0n, "backing missing or negative");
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
  distinct(lots.map(lot => lot.id), "lots");
  distinct(pots.map(pot => pot.id), "pots");
  distinct(payments.map(payment => payment.claim), "payments");
  distinct(effects.map(effect => effect.id), "effects");
  return { lots, pots, payments, backing: seen.backing, effects, held: seen.held };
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

/** The observation with one field removed: missing evidence, never a default. */
function without(effect: EffectObservationV2, field: keyof EffectObservationV2): EffectObservationV2 {
  const copy: { -readonly [K in keyof EffectObservationV2]?: EffectObservationV2[K] } = { ...effect };
  delete copy[field];
  return copy as EffectObservationV2;
}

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
    whole(sold.backing), "every unpaid right stays funded");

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
    whole(split.backing)), "every right is funded, so only the authority fence can refuse");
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
  // The next two cases and the effect-identity case run once an implementation supplies the v2 port.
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
  deferred("once-only-reservation-and-discharge", "§5 no. 11, 12, 19, 25, 27; §5a.3(9)", settleProbe,
    "Raw receipt identity alone cannot establish one actual payment, reservations, unresolved effects or atomic consent."),
  deferred("partial-batch-and-cumulative-costs", "§5 no. 12, 13, 24; §5a.3(10)", settleProbe,
    "Per-leg reconciliation outcomes, shared retry cost and held reservations are absent."),
  deferred("mismatch-and-funded-topup", "§5 no. 18, 21, 24, 26; §5a.3(11)", settleProbe,
    "Qualified source/destination/deduction deltas, correction and exclusive funded top-up evidence are absent."),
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
