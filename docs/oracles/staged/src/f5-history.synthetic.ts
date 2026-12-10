// Literal synthetic histories from claims-ledger.md §§4.4, 4.5 and Q03.
// The principal-only fixture has one fee asset and one compatible claim group.
import { rational } from "./rational.js";
import type { HistoryEvent, HistorySnapshot, PeriodInput } from "./f5-ledger.js";

type Vector = {
  readonly id: string;
  readonly synthetic: true;
  readonly input: readonly HistoryEvent[];
  readonly expected: readonly HistorySnapshot[];
};
const r = rational;
const award = (owner: string, n: bigint, d = 1n) => ({ owner, amount: r(n, d) });
const pending = (target: string, n: bigint, d = 1n) => ({ target, amount: r(n, d) });
const period = (start: bigint, id: string, owners: readonly string[], n = 1n): PeriodInput => ({
  start, end: start + 86_400n, opening: owners.map(owner => ({ owner, units: 1n })),
  changes: [], earnings: [{ id, at: start, creator: r(n) }],
  splits: [{ effectiveAt: 0n, directions: [{ kind: "holders", target: "holder-pool", millionths: 1_000_000n }] }],
  complete: true,
});
const close = (p: PeriodInput): HistoryEvent => ({ kind: "close", period: p });
const claim = (id: string, owner: string, units: bigint): HistoryEvent => ({ kind: "claim", id, owner, units });
const snapshot = (
  decision: HistorySnapshot["decision"], accrued: bigint, claimed: bigint,
  outstanding: HistorySnapshot["outstanding"], pools: HistorySnapshot["pending"] = [],
): HistorySnapshot => ({ decision, accrued: r(accrued), claimed, outstanding, pending: pools });

const one = period(0n, "earn-one", ["Alice", "Bob", "Carol"]);
const two = period(86_400n, "earn-two", ["Alice", "Bob", "Carol"]);
const three = period(172_800n, "earn-three", ["Alice", "Bob", "Carol"]);
const aThird = [award("Alice", 1n, 3n), award("Bob", 1n, 3n), award("Carol", 1n, 3n)];
const twoThirds = [award("Alice", 2n, 3n), award("Bob", 2n, 3n), award("Carol", 2n, 3n)];
const whole = [award("Alice", 1n), award("Bob", 1n), award("Carol", 1n)];
const paid = claim("paid-alice", "Alice", 1n);
const paidRemaining = [award("Bob", 1n), award("Carol", 1n)];
const emptyOwners = period(86_400n, "zero-holders", []);
const sellerLeaves = period(172_800n, "next-earning", ["Bob"]);
const sellerRemaining = [award("Alice", 1n, 3n), award("Bob", 4n, 3n), award("Carol", 1n, 3n)];

export const f5HistoryVectors: readonly Vector[] = [
  {
    id: "f5.history.three-thirds-and-discharge", synthetic: true,
    input: [close(one), claim("too-small", "Alice", 1n), close(two), close(three), paid,
      paid, claim("paid-alice", "Bob", 1n), close(three)],
    expected: [
      snapshot("closed", 1n, 0n, aThird),
      snapshot("denied", 1n, 0n, aThird),
      snapshot("closed", 2n, 0n, twoThirds),
      snapshot("closed", 3n, 0n, whole),
      snapshot("claimed", 3n, 1n, paidRemaining),
      snapshot("replay", 3n, 1n, paidRemaining),
      snapshot("denied", 3n, 1n, paidRemaining),
      snapshot("replay", 3n, 1n, paidRemaining),
    ],
  },
  {
    id: "f5.history.sold-rights-and-empty-holder-period", synthetic: true,
    input: [close(one), close(emptyOwners), close(sellerLeaves), claim("bob-one", "Bob", 1n)],
    expected: [
      snapshot("closed", 1n, 0n, aThird),
      snapshot("closed", 2n, 0n, aThird, [pending("holder-pool", 1n)]),
      snapshot("closed", 3n, 0n, sellerRemaining, [pending("holder-pool", 1n)]),
      snapshot("claimed", 3n, 1n, aThird, [pending("holder-pool", 1n)]),
    ],
  },
  {
    id: "f5.history.overlap-and-effect-reuse", synthetic: true,
    input: [close(one), close({ ...one, earnings: [{ id: "changed", at: 0n, creator: r(9n) }] }),
      close(period(43_200n, "overlap", ["Alice"])), close(period(86_400n, "earn-one", ["Alice"])),
      close(two)],
    expected: [
      snapshot("closed", 1n, 0n, aThird),
      snapshot("denied", 1n, 0n, aThird),
      snapshot("denied", 1n, 0n, aThird),
      snapshot("denied", 1n, 0n, aThird),
      snapshot("closed", 2n, 0n, twoThirds),
    ],
  },
];
