/**
 * Literal witnesses copied from claims-ledger.md §5a.2, §5a.3 and §5a.4.
 * Labels and ISO timestamps adapt synthetic identifiers to the scaffold types;
 * they convey no qualified policy, custody, or settlement evidence.
 */
import type {
  AccrualPeriod, AssetIdentity, ClaimRequest, Entitlement, JournalEntry, RecordEvidence, SplitDirection,
} from "../src/types.js";
import type { ClaimLegV2, EffectObservationV2, HolderHistoryV2, ScopeV2, StepV2 } from "./index.js";

export const vectors = {
  synthetic: true,
  // §5a.3(1): gross fee decomposition and independently proven zero source.
  feesAndSplits: {
    gross: 100n, creator: 7n, service: 13n, restricted: 2n, external: 78n,
    zeroCreator: 0n, shares: [400000n, 500000n, 100000n],
    expected: [[14n, 5n], [7n, 2n], [7n, 10n]],
  },
  // §5a.2 split_vector_invalid_preserves_source; §5a.4 positive-rate total boundary.
  invalidSplit: { creator: 7n, shares: [999999n, 1000001n] },
  // §5a.3(7): receipt collection7 does not earn another 7; availability is unknown
  // before qualified backing evidence.
  earning: { earned: 7n, collected: 7n, additionalEarned: 2n, finalEarned: 9n },
  // §5a.3(9): one funded unit, final matched source−1/destination+1.
  reservation: { owed: 1n, expectedFinalDischarge: 1n },
} as const;

const PROJECT = "synthetic-project-P";
const BENEFICIARY = "synthetic-Alice";
const AT = "1970-01-01T00:00:00.000Z";

export function asset(id = "A"): AssetIdentity {
  return { kind: "chainAsset", chain: "synthetic-localnet", assetId: id, decimals: 3 };
}

function reference() {
  return { id: "synthetic-reference", source: "synthetic-fixture", observedAt: AT };
}

export function period(label: string): AccrualPeriod {
  return {
    synthetic: true, kind: "accrualPeriod", id: "synthetic-period-" + label,
    projectId: PROJECT, recordedAt: AT, startsAt: AT,
    endsAt: "1970-01-02T00:00:00.000Z", evidence: { status: "unknown" },
  };
}

export function journal(p: AccrualPeriod, amount: bigint, evidence: RecordEvidence): JournalEntry {
  return {
    synthetic: true, kind: "journalEntry", id: p.id + "-journal", projectId: PROJECT,
    recordedAt: AT, asset: asset(), amount, idempotencyKey: p.id + "-earning",
    debitAccount: { id: "synthetic-earning", fundClass: "beneficiary-liabilities" },
    creditAccount: { id: "synthetic-right", fundClass: "beneficiary-liabilities" },
    beneficiary: { status: "observed", value: BENEFICIARY, evidence: reference() },
    evidence,
  };
}

export function claim(label: string): { request: ClaimRequest; entitlements: readonly Entitlement[] } {
  const p = period(label);
  const request: ClaimRequest = {
    synthetic: true, id: p.id + "-claim", projectId: PROJECT,
    beneficiaryId: BENEFICIARY, beneficiaryInstructionId: "synthetic-instruction",
    assetOwed: asset(), amount: vectors.reservation.owed,
    idempotencyKey: p.id + "-settle", conversionConsent: { status: "unknown" },
  };
  // The documentation's initial one-unit right as a RAW scaffold record only.
  const entitlement: Entitlement = {
    synthetic: true, kind: "entitlement", id: p.id + "-right", projectId: PROJECT,
    beneficiaryId: BENEFICIARY, accrualPeriodId: p.id, recordedAt: AT, asset: asset(),
    amount: vectors.reservation.owed, carriedFraction: { millionthsOfBaseUnit: 0n },
    evidence: { status: "observed", reference: reference() },
  };
  return { request, entitlements: [entitlement] };
}

export function directions(shares: readonly bigint[]): readonly SplitDirection[] {
  return shares.map((shareMillionths, i) => ({
    source: "creator-share", beneficiaryInstructionId: "synthetic-split-" + i,
    shareMillionths, evidence: { status: "observed", reference: reference() },
  }));
}

export function observed(): RecordEvidence {
  return { status: "observed", reference: reference() };
}

// Optional v2 port (R3-G5-001). The expected values below are copied from
// claims-ledger.md §5a.3(2), (3), (7), (9), (10), (11), §5a.4 and §5a.5. The few
// values marked "hand-derived" apply a stated rule to an input that those vectors ask
// for. None comes from an implementation run.
const BOB = "synthetic-Bob";
const CAROL = "synthetic-Carol";
const POOL = "synthetic-pool";
const MINT = "synthetic-mint-M";
const DAY = 86400n;

export const parties = { alice: BENEFICIARY, bob: BOB, carol: CAROL, pool: POOL } as const;

export const vectorsV2 = {
  synthetic: true,
  // §5a.3(2): three equally weighted owners, H = 1 per completed day, each day funded in full.
  carry: {
    // On the second day each owner holds 2, so the 2/6 share must be stored as 1/3.
    reducedDay: 1n, reducedBalance: 2n,
    lot: { numerator: 1n, denominator: 3n },
    rightAfterDay: [{ numerator: 1n, denominator: 3n }, { numerator: 2n, denominator: 3n }, { numerator: 1n, denominator: 1n }],
    backingAfterDay: [1n, 2n, 3n],
    payment: 1n, backingAfterPayment: 2n, othersRemaining: 1n, settled: 3n,
    days: 30n, earned: 10n, payerRemaining: 9n, othersAfterDays: 10n, backingAfterDays: 29n,
  },
  // §5a.3(2): 3/5 plus 2/5 under one authority pays 1; 3/5 plus 3/5 under two pays nothing.
  lots: {
    // Owner balances (Alice, Bob) per period; inputs chosen to yield the documented lots.
    balances: [[3n, 2n], [2n, 3n]],
    compatible: [{ numerator: 3n, denominator: 5n }, { numerator: 2n, denominator: 5n }],
    blocked: { numerator: 3n, denominator: 5n },
    aggregate: { numerator: 6n, denominator: 5n }, whole: 1n, residue: { numerator: 1n, denominator: 5n },
    eligibleWhole: 0n, claim: 1n,
  },
  // §5a.4 exact-fraction rows and the §5a.3(2) codec: canonical text only, never a guess.
  stored: {
    accepted: [
      ["0", "1", 0n, 1n], ["1", "3", 1n, 3n], ["2", "3", 2n, 3n], ["1", "1", 1n, 1n], ["18", "77", 18n, 77n],
      // A v1 millionths record proves only 333333/1000000, not 1/3.
      ["333333", "1000000", 333333n, 1000000n],
      ["9007199254740993", "1", 9007199254740993n, 1n],
      ["18446744073709551615", "1", 18446744073709551615n, 1n],
      ["18446744073709551616", "1", 18446744073709551616n, 1n],
      ["36893488147419103230", "1", 36893488147419103230n, 1n],
    ],
    refused: [
      { numerator: "1", denominator: "0" }, { numerator: "1", denominator: "-1" }, { numerator: "-1", denominator: "3" },
      { numerator: "0", denominator: "2" }, { numerator: "2", denominator: "6" }, { numerator: "3", denominator: "3" },
      { numerator: "01", denominator: "1" }, { numerator: "-0", denominator: "1" }, { numerator: "1e3", denominator: "1" },
      { numerator: "1.0", denominator: "1" }, { numerator: "", denominator: "1" }, { numerator: null, denominator: "1" },
      { denominator: "3" }, { numerator: 1, denominator: "3" }, { numerator: "1", denominator: 3 },
    ],
  },
  // §5a.3(3): unequal owner integrals over [0, 86400) and the two claims that follow.
  holders: {
    pot: 13n,
    eligible: [[BENEFICIARY, 151200n], [BOB, 194400n]],
    excluded: [[POOL, 432000n]],
    W: 345600n, accounted: 777600n,
    ratios: [{ numerator: 7n, denominator: 16n }, { numerator: 9n, denominator: 16n }],
    rights: [{ numerator: 91n, denominator: 16n }, { numerator: 117n, denominator: 16n }],
    claims: [5n, 7n],
    remaining: [{ numerator: 11n, denominator: 16n }, { numerator: 5n, denominator: 16n }],
    paid: 12n, left: { numerator: 1n, denominator: 1n }, backing: 1n,
    // Hand-derived: a transfer at t = 0 applies at once, and one at 86400 applies from the next day.
    startTransfer: [[BENEFICIARY, 64800n], [BOB, 280800n]],
    nextDay: [[BENEFICIARY, 86400n], [BOB, 259200n]],
  },
  // §5a.3(7): earned 7, collected 7, a second invocation path +2, shared receipt 11.
  effects: { ...vectors.earning, receipt: 11n, partial: 6n, overstated: 12n },
  // §5a.3(9): one funded unit at 500 cents. Every tuple below is (E, R, D, A_v, V).
  reservation: {
    units: 1n, initial: [1n, 1n, 0n, 1n, 0n], reserved: [1n, 1n, 0n, 0n, 1n], paid: [1n, 0n, 1n, 0n, 0n],
    // §5a.5: C(4,2) read-reserve and C(6,3) read-reserve-handoff interleavings of two workers.
    schedules: [6, 20],
    // Hand-derived: one spare funded unit, so only the key and consent rules can refuse.
    // Also hand-derived: a balanced payout of 2 over-pays a leg of 1.
    spare: 2n,
  },
  // §5a.3(10): legs 3, 5 and 7 of A, then an operating budget in B.
  batch: {
    legs: [3n, 5n, 7n], total: 15n,
    start: [15n, 15n, 0n, 15n, 0n], reserved: [15n, 15n, 0n, 0n, 15n],
    mixed: [15n, 12n, 3n, 7n, 5n], outstanding: [0n, 5n, 7n], later: [15n, 7n, 8n, 7n, 0n],
    // §5a.5: all 6 orderings of the three independent leg outcomes.
    orderings: 6,
    expenses: {
      backing: 4n, bound: 3n, cost: 2n, physical: 2n, reserved: 1n, free: 1n, retry: 1n,
      // Hand-derived: one receipt of 6 B funds a right of 2 B and the operating backing.
      right: 2n, received: 6n,
    },
    // Hand-derived: Carol holds 7, so a batch that asks her for 8 reserves nothing.
    over: 8n,
  },
  // §5a.3(11): source −4, destination +3 against a reservation of 3.
  mismatch: {
    earned: 8n, reserve: 3n, debit: 4n, credited: 3n, backing: 4n, shortfall: 4n, unexplained: 1n,
    // Hand-derived: a receipt of 1 finalized before the mismatch stays, and backing ends at 4 minus 1.
    prior: 1n,
    // Hand-derived: a delivery debiting the reserved 3 but crediting 2 withholds one unit.
    // Also hand-derived: a balanced delivery of 2 under-pays the leg of 3.
    withheld: 2n,
  },
  // §5a.3(11) fallback (§4.8): owed 9, native net 4, approved funding 5, top-up 5.
  topUp: { owed: 9n, native: 4n, remaining: 5n, funding: 5n, topUp: 5n, paid: 9n, over: 10n },
} as const;

function holderAccount(id: string, owner: string, opening: bigint, closing: bigint) {
  return { id: "synthetic-account-" + id, owner, opening, closing };
}

function holderTransfer(id: string, time: bigint, ordinal: bigint, from: string, to: string, units: bigint) {
  return { id: "synthetic-transfer-" + id, time, ordinal, from: "synthetic-account-" + from, to: "synthetic-account-" + to, units };
}

/** §5a.3(3): mint M over [0, 86400). Alice holds 2 + 1, Bob 1, the excluded pool 5; supply 9. */
export const holderPeriodV2: HolderHistoryV2 = {
  start: 0n, end: DAY, mint: MINT, complete: true, supply: 9n, excludedOwners: [POOL],
  accounts: [holderAccount("a1", BENEFICIARY, 2n, 1n), holderAccount("a2", BENEFICIARY, 1n, 1n),
    holderAccount("b", BOB, 1n, 2n), holderAccount("p", POOL, 5n, 5n)],
  transfers: [holderTransfer("1", 21600n, 0n, "a1", "b", 2n), holderTransfer("2", 64800n, 0n, "b", "a1", 1n)],
};

/** Malformed on purpose: the field a test names is missing. */
function lacking(period: object): HolderHistoryV2 {
  return period as HolderHistoryV2;
}

/** §5a.3(3) variants: equivalent manifests, boundary events and incomplete coverage. */
export function holderVariantsV2() {
  const base = holderPeriodV2;
  const [t1, t2] = base.transfers;
  const twenty = Array.from({ length: 20 }, (_, i) => holderAccount("h" + i, "synthetic-holder-" + i, 1n, 1n));
  const [t3, t4, t5] = [holderTransfer("3", 43200n, 0n, "a2", "b", 1n), holderTransfer("4", 43200n, 1n, "b", "a2", 1n),
    holderTransfer("5", 43200n, 2n, "a2", "a1", 1n)];
  const sameInstant = { ...base, accounts: [holderAccount("a1", BENEFICIARY, 2n, 2n), holderAccount("a2", BENEFICIARY, 1n, 0n),
    holderAccount("b", BOB, 1n, 2n), holderAccount("p", POOL, 5n, 5n)], transfers: [t1, t3, t4, t5, t2] };
  return {
    // Same balance-time: one merged Alice account, permuted ingest, an exact replay,
    // same-instant opposite and intra-owner moves in known canonical order.
    equivalent: {
      merged: { ...base, accounts: [holderAccount("a", BENEFICIARY, 3n, 2n), holderAccount("b", BOB, 1n, 2n),
        holderAccount("p", POOL, 5n, 5n)],
      transfers: [holderTransfer("1", 21600n, 0n, "a", "b", 2n), holderTransfer("2", 64800n, 0n, "b", "a", 1n)] },
      permuted: { ...base, accounts: [...base.accounts].reverse(), transfers: [t2, t1] },
      replayed: { ...base, transfers: [t1, t2, t1] },
      sameInstant,
      // Arrival order 2, 5, 1, 3, 4: transfer 3 overdraws a2 unless chain order is applied first.
      scrambled: { ...sameInstant, accounts: [...sameInstant.accounts].reverse(), transfers: [t2, t5, t1, t3, t4] },
    },
    startTransfer: { ...base, accounts: [holderAccount("a1", BENEFICIARY, 2n, 1n), holderAccount("a2", BENEFICIARY, 1n, 0n),
      holderAccount("b", BOB, 1n, 3n), holderAccount("p", POOL, 5n, 5n)],
    transfers: [holderTransfer("0", 0n, 0n, "a2", "b", 1n), t1, t2] },
    nextDay: { ...base, start: DAY, end: 2n * DAY, accounts: [holderAccount("a1", BENEFICIARY, 1n, 0n),
      holderAccount("a2", BENEFICIARY, 1n, 1n), holderAccount("b", BOB, 2n, 3n), holderAccount("p", POOL, 5n, 5n)],
    transfers: [holderTransfer("6", DAY, 0n, "a1", "b", 1n)] },
    // Known W = 0: complete evidence that every unit is excluded.
    allExcluded: { ...base, supply: 5n, accounts: [holderAccount("p", POOL, 5n, 5n)], transfers: [] },
    incomplete: [
      { ...base, complete: false },
      lacking({ ...base, transfers: [t1, { ...t2, time: undefined }] }),
      lacking({ ...base, transfers: [t1, { ...t2, ordinal: undefined }] }),
      { ...base, transfers: [t1, t2, holderTransfer("7", 64800n, 0n, "a2", "b", 1n)] },
      { ...base, transfers: [t1, t2, { ...t1, units: 1n }] },
      { ...base, transfers: [t1] },
      { ...base, supply: 21n, accounts: twenty, transfers: [] },
    ],
    missingRole: lacking({ ...base, excludedOwners: undefined }),
    // A different but self-consistent manifest for the same period.
    changedManifest: { ...base, accounts: [holderAccount("a1", BENEFICIARY, 2n, 0n), holderAccount("a2", BENEFICIARY, 1n, 1n),
      holderAccount("b", BOB, 1n, 3n), holderAccount("p", POOL, 5n, 5n)], transfers: [t1] },
  } satisfies Record<string, HolderHistoryV2 | readonly HolderHistoryV2[] | Record<string, HolderHistoryV2>>;
}

/** A period in which each listed owner keeps one constant balance. */
export function flatPeriodV2(day: bigint, balances: readonly (readonly [string, bigint])[]): HolderHistoryV2 {
  return {
    start: day * DAY, end: (day + 1n) * DAY, mint: MINT, complete: true, excludedOwners: [POOL],
    supply: balances.reduce((total, [, balance]) => total + balance, 0n),
    accounts: balances.map(([owner, balance]) => holderAccount(owner, owner, balance, balance)),
    transfers: [],
  };
}

/** Day two of §5a.3(2): Alice sells her one unit to Bob at the start of the day. */
export function salePeriodV2(): HolderHistoryV2 {
  return {
    start: DAY, end: 2n * DAY, mint: MINT, complete: true, excludedOwners: [POOL], supply: 3n,
    accounts: [holderAccount(BENEFICIARY, BENEFICIARY, 1n, 0n), holderAccount(BOB, BOB, 1n, 2n),
      holderAccount(CAROL, CAROL, 1n, 1n)],
    transfers: [holderTransfer("sale", DAY, 0n, BENEFICIARY, BOB, 1n)],
  };
}

export function scopeV2(recipient: ScopeV2["recipient"], authorities: 1 | 2 = 1): ScopeV2 {
  const first = { label: "synthetic-authority-1", from: 0n, notice: 0n };
  // §5a.3(5) with aligned n = 0: the first ordinary boundary is 7 × 86400.
  const second = { label: "synthetic-authority-2", from: 7n * DAY, notice: 0n };
  return {
    project: PROJECT, asset: asset(), holderMint: MINT, openingCustody: "verified-empty",
    owners: [BENEFICIARY, BOB, CAROL], excludedOwners: [POOL],
    authorities: authorities === 2 ? [first, second] : [first], recipient,
    // §5a.3(3): a qualified threshold of 500 cents; claims are priced at 500 cents per base unit.
    thresholdCents: 500n, now: 31n * DAY,
  };
}

export function earningV2(signature: string, units: bigint, time = 0n, invocation = "0"): EffectObservationV2 {
  return {
    kind: "earning", signature: "synthetic-" + signature, invocation, genesis: "synthetic-localnet",
    project: PROJECT, asset: asset(), status: "finalized", reconciliation: "matched", succeeded: true, time, units,
  };
}

export function collectionV2(signature: string, units: bigint, invocation = "0", attributed = units,
  operating = 0n): EffectObservationV2 {
  return { ...earningV2(signature, units, 0n, invocation), kind: "collection", attributed, operating };
}

/** A finalized delivery for one leg: `debit` left custody and `units` reached the destination. */
export function deliveryV2(signature: string, leg: ClaimLegV2, units = leg.units, debit = units): EffectObservationV2 {
  return { ...earningV2(signature, units), kind: "delivery", claim: leg.id, owner: leg.owner, debit };
}

/** A finalized closure of one leg. When `closed`, the exposure is permanently closed and nothing moved. */
export function closureV2(signature: string, leg: ClaimLegV2, closed = true): EffectObservationV2 {
  return { ...earningV2(signature, 0n), kind: "closure", claim: leg.id, owner: leg.owner, debit: 0n, closed };
}

/** A finalized cost, paid from the operating budget of one approved expense intent. */
export function costV2(signature: string, intent: string, units: bigint): EffectObservationV2 {
  return { ...earningV2(signature, units), kind: "cost", claim: intent, debit: units };
}

/** A finalized provider-native payout to an owner. It never touches custody. */
export function nativeV2(signature: string, owner: string, units: bigint): EffectObservationV2 {
  return { ...earningV2(signature, units), kind: "native", owner };
}

/** A leg priced at 500 cents per base unit, with its one-use consent. */
export function legV2(id: string, owner: string, units: bigint, consent = "synthetic-consent-" + id): ClaimLegV2 {
  return { id: "synthetic-claim-" + id, owner, units, centsPerUnit: { numerator: 500n, denominator: 1n }, consent };
}

export function reserveV2(...legs: readonly ClaimLegV2[]): StepV2 {
  return { kind: "reserve", legs };
}

export function handoffV2(leg: ClaimLegV2): StepV2 {
  return { kind: "handoff", leg };
}

export function budgetV2(intent: string): StepV2 {
  return { kind: "budget", intent };
}

export function observeV2(effect: EffectObservationV2): StepV2 {
  return { kind: "observe", effect };
}

export function closeV2(period: HolderHistoryV2, earningsComplete = true): StepV2 {
  return { kind: "close", period, earningsComplete };
}

export function claimV2(id: string, owner: string, units: bigint): StepV2 {
  return { kind: "claim", id: "synthetic-claim-" + id, owner, units, centsPerUnit: { numerator: 500n, denominator: 1n } };
}
