// Hand-authored synthetic witnesses from claims-ledger.md §§4.4–4.6,
// §5a.3 (1–3). Expected fractions are literal n/d, not calculator outputs.
import type { Direction, Earning, Holding, PeriodInput, PeriodResult } from "./f5-ledger.js";
import type { Rational } from "./rational.js";
import type { OracleVector } from "./types.js";

type Vector = OracleVector<PeriodInput> & { readonly expected: PeriodResult };
const r = (numerator: bigint, denominator = 1n): Rational => ({ numerator, denominator });
const hold = (owner: string, units: bigint): Holding => ({ owner, units });
const earn = (id: string, at: bigint, numerator: bigint, denominator = 1n): Earning =>
  ({ id, at, creator: r(numerator, denominator) });
const dir = (kind: Direction["kind"], target: string, millionths: bigint): Direction =>
  ({ kind, target, millionths });
const holderOnly = [dir("holders", "holders", 1000000n)];
const creatorOnly = [dir("beneficiary", "Creator", 1000000n)];
const split = [
  dir("beneficiary", "Creator", 400000n),
  dir("holders", "holders", 500000n),
  dir("pending", "charity", 100000n),
];
const epoch = 86400n;
const input = (changes: Partial<PeriodInput>): PeriodInput => ({
  start: 0n, end: epoch, opening: [], changes: [],
  earnings: [], splits: [{ effectiveAt: 0n, directions: holderOnly }], complete: true,
  ...changes,
});
const weight = (owner: string, weight: bigint) => ({ owner, weight });
const allocated = (owner: string, numerator: bigint, denominator = 1n) =>
  ({ owner, amount: r(numerator, denominator) });
const pending = (target: string, numerator: bigint, denominator = 1n) =>
  ({ target, amount: r(numerator, denominator) });
const vector = (id: string, period: PeriodInput, expected: PeriodResult): Vector =>
  ({ id: "f5.period." + id, synthetic: true, input: period, expected });

export const f5PeriodVectors: readonly Vector[] = [
  // §5a.3 (1): only reconciled creator share 7 participates, not gross 100.
  vector("creator-share-7", input({
    splits: [{ effectiveAt: 0n, directions: split }],
    earnings: [earn("fee", 1n, 7n)],
  }), {
    accrued: r(7n), weights: [],
    allocations: [allocated("Creator", 14n, 5n)],
    pending: [pending("charity", 7n, 10n), pending("holders", 7n, 2n)],
  }),
  // §4.4: separate 600 service and 50 restricted units cannot enter C.
  vector("creator-share-30", input({
    opening: [hold("Alice", 1n)],
    splits: [{ effectiveAt: 0n, directions: split }],
    earnings: [earn("fee", 3n, 30n)],
  }), {
    accrued: r(30n), weights: [weight("Alice", 86400n)],
    allocations: [allocated("Alice", 15n), allocated("Creator", 12n)],
    pending: [pending("charity", 3n)],
  }),
  // §4.4, §5a.3 (2), Q03: no beneficiary fraction is lost to Bark residual.
  vector("thirds-persist-below-payout-minimum", input({
    opening: [hold("Carol", 1n), hold("Alice", 1n), hold("Bob", 1n)],
    earnings: [earn("fee", 20n, 1n)],
  }), {
    accrued: r(1n), weights: [weight("Alice", 86400n), weight("Bob", 86400n), weight("Carol", 86400n)],
    allocations: [allocated("Alice", 1n, 3n), allocated("Bob", 1n, 3n), allocated("Carol", 1n, 3n)],
    pending: [],
  }),
  vector("unequal-rational-source", input({
    opening: [hold("Alice", 2n), hold("Bob", 5n)],
    earnings: [earn("fee", 20n, 7n, 5n)],
  }), {
    accrued: r(7n, 5n), weights: [weight("Alice", 172800n), weight("Bob", 432000n)],
    allocations: [allocated("Alice", 2n, 5n), allocated("Bob", 1n)],
    pending: [],
  }),
  // §4.5, §5a.3 (3): normalized eligible holdings only; excluded pool units absent.
  vector("unequal-owner-integrals", input({
    opening: [hold("Alice", 3n), hold("Bob", 1n)],
    changes: [
      { at: 21600n, holdings: [hold("Alice", 1n), hold("Bob", 3n)] },
      { at: 64800n, holdings: [hold("Alice", 2n), hold("Bob", 2n)] },
      { at: epoch, holdings: [hold("Carol", 4n)] },
    ],
    earnings: [earn("fee", 100n, 13n)],
  }), {
    accrued: r(13n), weights: [weight("Alice", 151200n), weight("Bob", 194400n)],
    allocations: [allocated("Alice", 91n, 16n), allocated("Bob", 117n, 16n)],
    pending: [],
  }),
  // §4.5: the same owner can have more than one eligible account.
  vector("same-owner-accounts-aggregate", input({
    opening: [hold("Alice", 2n), hold("Bob", 1n), hold("Alice", 1n)],
    changes: [
      { at: 21600n, holdings: [hold("Alice", 1n), hold("Bob", 3n)] },
      { at: 64800n, holdings: [hold("Alice", 1n), hold("Bob", 2n), hold("Alice", 1n)] },
    ],
    earnings: [earn("fee", 100n, 13n)],
  }), {
    accrued: r(13n), weights: [weight("Alice", 151200n), weight("Bob", 194400n)],
    allocations: [allocated("Alice", 91n, 16n), allocated("Bob", 117n, 16n)],
    pending: [],
  }),
  // §4.5: exact [T, T+86400), same timestamp transitions have zero elapsed time.
  vector("same-timestamp-zero-duration", input({
    opening: [hold("Alice", 1n)],
    changes: [
      { at: 43200n, holdings: [hold("Carol", 1n)] },
      { at: 43200n, holdings: [hold("Bob", 1n)] },
    ],
    earnings: [earn("fee", 1n, 3n)],
  }), {
    accrued: r(3n), weights: [weight("Alice", 43200n), weight("Bob", 43200n)],
    allocations: [allocated("Alice", 3n, 2n), allocated("Bob", 3n, 2n)],
    pending: [],
  }),
  vector("starting-boundary-event", input({
    opening: [hold("Alice", 1n)],
    changes: [{ at: 0n, holdings: [hold("Bob", 1n)] }],
    earnings: [earn("fee", 0n, 3n)],
  }), {
    accrued: r(3n), weights: [weight("Bob", 86400n)],
    allocations: [allocated("Bob", 3n)],
    pending: [],
  }),
  vector("ending-boundary-event", input({
    opening: [hold("Alice", 1n)],
    changes: [{ at: epoch, holdings: [hold("Bob", 1n)] }],
    earnings: [earn("before", epoch - 1n, 3n), earn("next", epoch, 4n)],
  }), {
    accrued: r(3n), weights: [weight("Alice", 86400n)],
    allocations: [allocated("Alice", 3n)],
    pending: [],
  }),
  vector("next-period-boundary-event", input({
    start: epoch, end: 2n * epoch,
    opening: [hold("Alice", 1n)],
    changes: [{ at: epoch, holdings: [hold("Bob", 1n)] }],
    earnings: [earn("next", epoch, 4n)],
  }), {
    accrued: r(4n), weights: [weight("Bob", 86400n)],
    allocations: [allocated("Bob", 4n)],
    pending: [],
  }),
  vector("single-holder-noninteger", input({
    opening: [hold("Alice", 37n)],
    earnings: [earn("fee", 1n, 3n, 7n)],
  }), {
    accrued: r(3n, 7n), weights: [weight("Alice", 3196800n)],
    allocations: [allocated("Alice", 3n, 7n)],
    pending: [],
  }),
  vector("empty-earnings-with-holders", input({ opening: [hold("Alice", 1n)] }), {
    accrued: r(0n), weights: [weight("Alice", 86400n)], allocations: [], pending: [],
  }),
  vector("known-zero-holder-period", input({ earnings: [earn("fee", 200n, 13n)] }), {
    accrued: r(13n), weights: [], allocations: [], pending: [pending("holders", 13n)],
  }),
  vector("unknown-history-holds-observed-subset", input({
    opening: [hold("Alice", 1n)], complete: false, earnings: [earn("fee", 200n, 13n)],
  }), {
    accrued: r(13n), weights: null, allocations: [], pending: [pending("holders", 13n)],
  }),
  vector("unknown-opening-not-zero-holders", input({
    opening: null, earnings: [earn("fee", 200n, 13n)],
  }), {
    accrued: r(13n), weights: null, allocations: [], pending: [pending("holders", 13n)],
  }),
  // §4.4, §4.6: prequalified synthetic split versions apply by occurrence.
  vector("split-version-changes-mid-period", input({
    opening: [hold("Alice", 2n)],
    earnings: [earn("old", 43199n, 7n), earn("at", 43200n, 3n), earn("new", 43201n, 5n)],
    splits: [
      { effectiveAt: 0n, directions: creatorOnly },
      { effectiveAt: 43200n, directions: [dir("beneficiary", "Creator", 250000n), dir("holders", "holders", 750000n)] },
    ],
  }), {
    accrued: r(15n), weights: [weight("Alice", 172800n)],
    allocations: [allocated("Alice", 6n), allocated("Creator", 9n)], pending: [],
  }),
  vector("missing-effective-split", input({
    earnings: [earn("fee", 1n, 7n)], splits: [{ effectiveAt: 2n, directions: creatorOnly }],
  }), {
    accrued: r(7n), weights: [], allocations: [], pending: [pending("unresolved-split", 7n)],
  }),
  ...([
    ["sum-below-million", [dir("beneficiary", "Creator", 999999n)]],
    ["sum-above-million", [dir("beneficiary", "Creator", 1000001n)]],
    ["negative-direction", [dir("beneficiary", "Creator", -1n), dir("holders", "holders", 1000001n)]],
    ["duplicate-direction", [dir("beneficiary", "Creator", 500000n), dir("beneficiary", "Creator", 500000n)]],
  ] as const).map(([id, directions]) => vector(id, input({
    earnings: [earn("fee", 1n, 7n)], splits: [{ effectiveAt: 0n, directions }],
  }), {
    accrued: r(7n), weights: [], allocations: [], pending: [pending("unresolved-split", 7n)],
  })),
  vector("valid-zero-direction", input({
    earnings: [earn("fee", 1n, 7n)],
    splits: [{ effectiveAt: 0n, directions: [...creatorOnly, dir("holders", "holders", 0n)] }],
  }), {
    accrued: r(7n), weights: [], allocations: [allocated("Creator", 7n)], pending: [],
  }),
  vector("zero-earning-canonical", input({
    opening: [hold("Alice", 1n)], earnings: [earn("fee", 1n, 0n)],
  }), {
    accrued: r(0n), weights: [weight("Alice", 86400n)], allocations: [], pending: [],
  }),
  // §4.4 exact fractions, beyond safe JS integers.
  vector("u64-odd-unit-not-rounded", input({
    opening: [hold("Alice", 1n), hold("Bob", 1n)],
    earnings: [earn("fee", 1n, 18446744073709551615n)],
  }), {
    accrued: r(18446744073709551615n), weights: [weight("Alice", 86400n), weight("Bob", 86400n)],
    allocations: [allocated("Alice", 18446744073709551615n, 2n), allocated("Bob", 18446744073709551615n, 2n)],
    pending: [],
  }),
];
