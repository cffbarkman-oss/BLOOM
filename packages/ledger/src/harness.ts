/** Development-only invariant checks over synthetic ledger observations, not accounting or payout policy. */
// TODO(frontier: F5) Real authoritative ledger observation adapter remains pending.
import fc from "fast-check";
import type { FundClass } from "./types.js";

export interface LedgerExactAmount {
  readonly numerator: bigint;
  readonly denominator: bigint;
}

export interface LedgerAssetInput {
  /** Opaque, full synthetic asset identity, not a ticker symbol or decimals. */
  readonly assetId: string;
  readonly accrued: LedgerExactAmount;
  readonly creatorShare: LedgerExactAmount;
  readonly serviceFee: bigint;
  readonly restrictedFee: bigint;
}

/**
 * The adapter arranges the named synthetic earnings and one fully qualified synthetic
 * claim. Qualification, policy and the representation of real evidence belong to F5.
 * No production rates, eligibility, allocation vector or payout timing are specified.
 */
export interface LedgerScenario {
  readonly synthetic: true;
  readonly size: "small" | "large";
  readonly assets: readonly LedgerAssetInput[];
  readonly claim: {
    readonly key: string;
    readonly assetId: string;
    readonly amount: bigint;
  };
}

/** Replay submits the exact same claim as the previous event. */
export type LedgerHarnessEvent =
  | { readonly kind: "accrue" }
  | { readonly kind: "claim"; readonly claim: LedgerScenario["claim"] };

export interface LedgerPostingGroup {
  readonly id: string;
  /** Separate sides so an imbalance is observable (unlike a paired JournalEntry). */
  readonly postings: readonly {
    readonly assetId: string;
    readonly side: "debit" | "credit";
    readonly amount: bigint;
  }[];
}

export interface LedgerBalanceWitness {
  readonly assetId: string;
  readonly fundClass: FundClass;
  readonly available: bigint;
  readonly reserved: bigint;
}

export interface LedgerEntitlementWitness {
  readonly assetId: string;
  /** Total exact unpaid right, including whole units and fractional residue. */
  readonly carry: LedgerExactAmount;
  readonly paid: bigint;
}

export interface LedgerSplitWitness {
  readonly assetId: string;
  readonly allocations: readonly {
    readonly source: "creator-share" | "service-fee" | "restricted-fee" | "other";
    readonly amount: LedgerExactAmount;
  }[];
  readonly pending: LedgerExactAmount;
}

export interface LedgerPaymentWitness {
  readonly claimKey: string;
  readonly assetId: string;
  readonly amount: bigint;
  readonly effectId: string;
}

/** Complete observation after each prefix. Payments are physical synthetic effects, not
 * receipts returned by replay; a second actual effect must appear as another row.
 * The adapter has one entitlement and one earning per asset in this narrow scenario.
 */
export interface LedgerObservation {
  readonly groups: readonly LedgerPostingGroup[];
  readonly balances: readonly LedgerBalanceWitness[];
  readonly entitlements: readonly LedgerEntitlementWitness[];
  readonly splits: readonly LedgerSplitWitness[];
  readonly payments: readonly LedgerPaymentWitness[];
}

export interface LedgerPropertyImplementation {
  /** Each scenario must open a fresh isolated offline session. */
  open(scenario: LedgerScenario): { apply(event: LedgerHarnessEvent): LedgerObservation };
}

type Property = "test-domain" | "conservation" | "nonnegative-class" | "exact-carry" |
  "claim-replay" | "creator-share";

function check(condition: boolean, property: Property, detail: string): asserts condition {
  if (!condition) throw new Error("ledger property [" + property + "]: " + detail);
}

function nonNegative(value: bigint): boolean {
  return typeof value === "bigint" && value >= 0n;
}

/** Test-only equality of a sum with an exact witness. No rounding, allocation or carry calculation. */
function exactSumEquals(parts: readonly LedgerExactAmount[], expected: LedgerExactAmount, property: Property): boolean {
  for (const amount of [...parts, expected]) {
    check(!!amount && nonNegative(amount.numerator) &&
      typeof amount.denominator === "bigint" && amount.denominator > 0n, property, "invalid exact amount");
  }
  let numerator = 0n;
  let denominator = 1n;
  for (const part of parts) {
    numerator = numerator * part.denominator + part.numerator * denominator;
    denominator *= part.denominator;
  }
  return numerator * expected.denominator === expected.numerator * denominator;
}

const classes: readonly FundClass[] = [
  "user-funds", "restricted-programme-funds", "beneficiary-liabilities", "bark-operating-money",
];

function checkConservation(scenario: LedgerScenario, groups: readonly LedgerPostingGroup[]): void {
  const known = new Set(scenario.assets.map(asset => asset.assetId));
  const seenAssets = new Set<string>();
  const seenGroups = new Set<string>();
  check(Array.isArray(groups) && groups.length > 0, "conservation", "missing posting groups");
  for (const group of groups) {
    check(typeof group.id === "string" && group.id.length > 0 && !seenGroups.has(group.id),
      "conservation", "missing or duplicate journal group identity");
    seenGroups.add(group.id);
    const totals = new Map<string, { debit: bigint; credit: bigint }>();
    check(Array.isArray(group.postings) && group.postings.length > 0, "conservation", "empty posting group");
    for (const row of group.postings) {
      check(known.has(row.assetId) && (row.side === "debit" || row.side === "credit") &&
        typeof row.amount === "bigint" && row.amount > 0n, "conservation", "invalid posting");
      let total = totals.get(row.assetId);
      if (!total) {
        // Explicit zero accumulator for observed postings, not a default balance.
        total = { debit: 0n, credit: 0n };
        totals.set(row.assetId, total);
      }
      if (row.side === "debit") total.debit += row.amount;
      else total.credit += row.amount;
      seenAssets.add(row.assetId);
    }
    for (const total of totals.values()) {
      check(total.debit === total.credit, "conservation", "unbalanced journal group for one asset");
    }
  }
  check(seenAssets.size === known.size, "conservation", "asset posting witness omitted");
}

function checkBalances(scenario: LedgerScenario, balances: readonly LedgerBalanceWitness[]): void {
  check(Array.isArray(balances) && balances.length === scenario.assets.length * classes.length,
    "nonnegative-class", "incomplete balance witnesses");
  for (const asset of scenario.assets) {
    for (const fundClass of classes) {
      const matches = balances.filter(row => row.assetId === asset.assetId && row.fundClass === fundClass);
      check(matches.length === 1, "nonnegative-class", "missing or duplicate class balance");
      check(nonNegative(matches[0].available) && nonNegative(matches[0].reserved),
        "nonnegative-class", "negative or missing class balance");
    }
  }
}

function checkObservation(scenario: LedgerScenario, observation: LedgerObservation, claimed: boolean,
  previousEffect: string | undefined): string | undefined {
  checkConservation(scenario, observation.groups);
  checkBalances(scenario, observation.balances);

  const payments = observation.payments;
  check(Array.isArray(payments) && payments.length === (claimed ? 1 : 0),
    "claim-replay", "expected one actual payment after the synthetic claim and no new effect on replay");
  const effect = payments[0];
  if (claimed) {
    check(effect.claimKey === scenario.claim.key && effect.assetId === scenario.claim.assetId &&
      effect.amount === scenario.claim.amount && typeof effect.effectId === "string" && effect.effectId.length > 0,
      "claim-replay", "payment witness does not match the synthetic claim");
    check(previousEffect === undefined || effect.effectId === previousEffect,
      "claim-replay", "replay substituted a payment effect");
  }
  check(Array.isArray(observation.entitlements) && observation.entitlements.length === scenario.assets.length,
    "exact-carry", "missing entitlement witnesses");
  check(Array.isArray(observation.splits) && observation.splits.length === scenario.assets.length,
    "creator-share", "missing split witnesses");
  for (const asset of scenario.assets) {
    const entitlements = observation.entitlements.filter(row => row.assetId === asset.assetId);
    check(entitlements.length === 1, "exact-carry", "missing or duplicate entitlement");
    const { carry, paid } = entitlements[0];
    check(nonNegative(paid) && paid === (effect?.assetId === asset.assetId ? effect.amount : 0n),
      "exact-carry", "paid witness does not match effects");
    check(exactSumEquals([carry, { numerator: paid, denominator: 1n }], asset.accrued, "exact-carry"),
      "exact-carry", "paid plus carry differs from exact accrued amount");

    const splits = observation.splits.filter(row => row.assetId === asset.assetId);
    check(splits.length === 1, "creator-share", "missing or duplicate split");
    const { allocations, pending } = splits[0];
    check(Array.isArray(allocations) && allocations.every(row => row.source === "creator-share"),
      "creator-share", "allocation source is not creator share");
    check(exactSumEquals([...allocations.map(row => row.amount), pending], asset.creatorShare, "creator-share"),
      "creator-share", "allocations plus pending differ from exact creator share");
  }
  return effect?.effectId;
}

function runScenario(impl: LedgerPropertyImplementation, size: LedgerScenario["size"], salt: number,
  reverse: boolean, serviceFee: bigint, restrictedFee: bigint): void {
  // Literal, independent synthetic earning facts; there is no fee or entitlement calculation.
  const large = size === "large";
  const assetA = "synthetic-localnet-mint-a-" + salt;
  const assetB = "synthetic-localnet-mint-b-" + salt;
  const accruedA = Object.freeze({ numerator: large ? 27021597764222980n : 5n, denominator: 3n });
  const accruedB = Object.freeze({ numerator: 3n, denominator: 7n });
  const assets = [
    Object.freeze({ assetId: assetA, accrued: accruedA, creatorShare: accruedA, serviceFee, restrictedFee }),
    Object.freeze({ assetId: assetB, accrued: accruedB, creatorShare: accruedB, serviceFee: restrictedFee,
      restrictedFee: serviceFee }),
  ];
  const claim = Object.freeze({ key: "synthetic-claim-" + salt, assetId: assetA, amount: large ? 9007199254740993n : 1n });
  const scenario: LedgerScenario = Object.freeze({
    synthetic: true, size, assets: Object.freeze(reverse ? assets.reverse() : assets), claim,
  });
  const session = impl.open(scenario);
  checkObservation(scenario, session.apply(Object.freeze({ kind: "accrue" })), false, undefined);
  const event = Object.freeze({ kind: "claim", claim } as const);
  const effect = checkObservation(scenario, session.apply(event), true, undefined);
  checkObservation(scenario, session.apply(event), true, effect);
}

/** Reusable, deterministic invariant runner. Fast-check reports seed/path/counterexample.
 * Both integer scales and exact fractional residues are exercised in every generated case.
 * An adapter must supply real observations of the isolated synthetic run, not an assertion of success.
 */
export function runLedgerProperties(impl: LedgerPropertyImplementation, seed: number): void {
  check(Number.isSafeInteger(seed), "test-domain", "integer seed required");
  fc.assert(fc.property(
    fc.integer(), fc.boolean(), fc.bigInt({ min: 1n, max: 2n ** 64n }), fc.bigInt({ min: 1n, max: 2n ** 64n }),
    (salt, reverse, serviceFee, restrictedFee) => {
      runScenario(impl, "small", salt, reverse, serviceFee, restrictedFee);
      runScenario(impl, "large", salt, reverse, serviceFee, restrictedFee);
    },
  ), { seed, numRuns: 100 });
}
