import assert from "node:assert/strict";
import test from "node:test";
import { replayHistory } from "../src/f5-ledger.js";
import type { Direction, HistoryEvent, HistorySnapshot, Holding, PeriodInput } from "../src/f5-ledger.js";
import type { Rational } from "../src/rational.js";

// Synthetic §4.4–4.5, §5a.2 history witnesses. Use an independent
// integer lattice for this bounded cohort, not the oracle's rational
// operations. Each ordinary period has two equal-duration intervals;
// balances are at most 3 for each of three holders (denominator <=18).
// Earnings have denominator 1 or 2; splits are quarters. This lattice
// exactly represents every generated share, including cumulative carry.
const UNIT = 12_252_240n * 8n; // lcm(1..18) * (4 split quarters * 2)
const DURATION = 86_400n;
const HOLDERS = ["alice", "bob", "carol"] as const;
const BENEFICIARIES = [...HOLDERS, "charity", "creator"] as const;
const PENDING = ["charity", "holders"] as const;

type Amounts = Map<string, bigint>;
type Model = { earned: bigint; paid: bigint; rights: Amounts; discharges: Amounts; pools: Amounts };
const emptyModel = (): Model => ({ earned: 0n, paid: 0n, rights: new Map(), discharges: new Map(), pools: new Map() });
function increment(amounts: Amounts, key: string, units: bigint): void {
  amounts.set(key, (amounts.get(key) ?? 0n) + units);
}
function remainder(model: Model, owner: string): bigint {
  return (model.rights.get(owner) ?? 0n) - (model.discharges.get(owner) ?? 0n) * UNIT;
}
function commonUnits(value: Rational): bigint {
  assert.ok(value.numerator >= 0n && value.denominator > 0n);
  // Independently check canonical reduction as well as exact equality.
  let a = value.numerator;
  let b = value.denominator;
  while (b !== 0n) [a, b] = [b, a % b];
  assert.equal(a, 1n, "fraction must be reduced (including zero)");
  assert.equal(UNIT % value.denominator, 0n, "unexpected fractional unit");
  return value.numerator * (UNIT / value.denominator);
}

type Witness = {
  decision: HistorySnapshot["decision"];
  earned: bigint;
  paid: bigint;
  outstanding: ReadonlyArray<readonly [string, bigint]>;
  pending: ReadonlyArray<readonly [string, bigint]>;
};
function snapshot(model: Model, decision: Witness["decision"]): Witness {
  return {
    decision,
    earned: model.earned,
    paid: model.paid,
    outstanding: BENEFICIARIES.map(owner => [owner, remainder(model, owner)] as const).filter(([, amount]) => amount !== 0n),
    pending: PENDING.map(target => [target, model.pools.get(target) ?? 0n] as const).filter(([, amount]) => amount !== 0n),
  };
}

function assertSnapshot(actual: HistorySnapshot, expected: Witness): void {
  assert.equal(actual.decision, expected.decision);
  assert.equal(commonUnits(actual.accrued), expected.earned);
  assert.equal(actual.claimed, expected.paid);
  const outstanding = actual.outstanding.map(row => [row.owner, commonUnits(row.amount)] as const);
  const pending = actual.pending.map(row => [row.target, commonUnits(row.amount)] as const);
  assert.deepEqual(outstanding, expected.outstanding, "per-owner earned minus discharged");
  assert.deepEqual(pending, expected.pending, "exact pending allocations");
  const allocated = outstanding.reduce((sum, [, amount]) => sum + amount, 0n)
    + pending.reduce((sum, [, amount]) => sum + amount, 0n);
  assert.equal(allocated + actual.claimed * UNIT, expected.earned, "aggregate conservation at prefix");
}

// Fixed test seeds, not secrets. All economic quantities, even generated
// ones, remain bigint. Numbers are used only for loop counts/array indices.
function seeded(seed: bigint) {
  let state = seed;
  const mask = (1n << 64n) - 1n;
  return (bound: bigint): bigint => {
    assert.ok(bound > 0n);
    state = (state * 6364136223846793005n + 1442695040888963407n) & mask;
    return (state >> 32n) % bound;
  };
}
type Next = ReturnType<typeof seeded>;
type Triplet = readonly [bigint, bigint, bigint];
type Parts = Readonly<{ creator: bigint; holders: bigint; charity: bigint; charityPending: boolean }>;
const holderOnly: Parts = { creator: 0n, holders: 4n, charity: 0n, charityPending: false };
function split(parts: Parts): readonly Direction[] {
  return [
    { kind: "beneficiary", target: "creator", millionths: parts.creator * 250_000n },
    { kind: "holders", target: "holders", millionths: parts.holders * 250_000n },
    { kind: parts.charityPending ? "pending" : "beneficiary", target: "charity", millionths: parts.charity * 250_000n },
  ];
}
function holdings(balances: Triplet): readonly Holding[] {
  return HOLDERS.map((owner, i) => ({ owner, units: balances[i]! })).filter(row => row.units > 0n);
}
function triplet(next: Next): Triplet { return [next(4n), next(4n), next(4n)]; }
function parts(next: Next): Parts {
  const creator = next(5n);
  const holders = next(5n - creator);
  return { creator, holders, charity: 4n - creator - holders, charityPending: next(2n) === 0n };
}

type PeriodCase = {
  first: Triplet;
  second: Triplet;
  openingKnown: boolean;
  complete: boolean;
  firstParts: Parts;
  secondParts: Parts;
  firstFee: Rational | null;
  secondFee: Rational | null;
};
function periodInput(index: number, spec: PeriodCase): PeriodInput {
  const start = BigInt(index) * DURATION;
  const middle = start + DURATION / 2n;
  const end = start + DURATION;
  return {
    start, end,
    opening: spec.openingKnown ? holdings(spec.first) : null,
    changes: [{ at: middle, holdings: holdings(spec.second) }],
    splits: [{ effectiveAt: start, directions: split(spec.firstParts) }, { effectiveAt: middle, directions: split(spec.secondParts) }],
    earnings: [
      ...(spec.firstFee === null ? [] : [{ id: `earning-${index}-first`, at: start, creator: spec.firstFee }]),
      ...(spec.secondFee === null ? [] : [{ id: `earning-${index}-second`, at: middle, creator: spec.secondFee }]),
    ],
    complete: spec.complete,
  };
}

function fixed(balances: Triplet, fee: bigint): PeriodCase {
  return { first: balances, second: balances, openingKnown: true, complete: true, firstParts: holderOnly, secondParts: holderOnly,
    firstFee: { numerator: fee, denominator: 1n }, secondFee: null };
}

function randomized(next: Next): PeriodCase {
  const complete = next(8n) !== 0n;
  const openingKnown = next(8n) !== 0n;
  function fee(): Rational | null {
    if (next(5n) === 0n) return null;
    // Large exact bigint edge mixed with common small and fractional values.
    const base = next(12n) === 0n ? (1n << 64n) - 1n : next(20n);
    const denominator = 1n + next(2n);
    const numerator = denominator === 2n ? 2n * base + 1n : base;
    return { numerator, denominator };
  }
  return {
    first: triplet(next), second: triplet(next), complete, openingKnown,
    firstParts: complete && openingKnown ? parts(next) : holderOnly,
    secondParts: complete && openingKnown ? parts(next) : holderOnly,
    firstFee: fee(), secondFee: fee(),
  };
}

// Compute predictions directly from the generating *independent fixture
// witnesses*, not an oracle result or a second generic period replayer.
function earn(model: Model, spec: PeriodCase): void {
  let h = 0n;
  for (const [fee, rates] of [[spec.firstFee, spec.firstParts], [spec.secondFee, spec.secondParts]] as const) {
    if (fee === null) continue;
    const total = fee.numerator * (UNIT / fee.denominator);
    assert.equal(total % 4n, 0n);
    model.earned += total;
    increment(model.rights, "creator", total / 4n * rates.creator);
    increment(rates.charityPending ? model.pools : model.rights, "charity", total / 4n * rates.charity);
    h += total / 4n * rates.holders;
  }
  const weights = spec.first.map((value, index) => value + spec.second[index]!);
  const w = weights.reduce((sum, value) => sum + value, 0n);
  if (!spec.complete || !spec.openingKnown || w === 0n) {
    increment(model.pools, "holders", h);
  } else {
    assert.equal(h % w, 0n);
    for (const [i, owner] of HOLDERS.entries()) increment(model.rights, owner, h / w * weights[i]!);
  }
}

const claimFloor = (model: Model, owner: string): bigint => remainder(model, owner) / UNIT;
const SEEDS = [20261207n, 1n, 42n, 314159n, 2147483647n] as const;
const HISTORIES_PER_SEED = 400;
for (const seed of SEEDS) {
  test(`F5 every-prefix exact accrual minus claimed across 400 histories seed ${seed}`, t => {
    const next = seeded(seed);
    const coverage = {
      histories: 0, events: 0, closed: 0, claimed: 0, denied: 0, replays: 0,
      saleCarry: 0, wholeFromCarry: 0, fractional: 0, pending: 0, empty: 0,
      zeroHolder: 0, unknownHolder: 0, midSplit: 0, midHolding: 0, large: 0,
    };
    for (let i = 0; i < HISTORIES_PER_SEED; i++) {
      const model = emptyModel();
      const events: HistoryEvent[] = [];
      const expected: Witness[] = [];
      const record = (event: HistoryEvent, decision: Witness["decision"]) => {
        events.push(event);
        expected.push(snapshot(model, decision));
        coverage.events++;
        if (decision === "closed") coverage.closed++;
        if (decision === "claimed") coverage.claimed++;
        if (decision === "denied") coverage.denied++;
        if (decision === "replay") coverage.replays++;
        if (BENEFICIARIES.some(owner => remainder(model, owner) % UNIT !== 0n)) coverage.fractional++;
        if ([...model.pools.values()].some(amount => amount > 0n)) coverage.pending++;
      };
      const close = (index: number, spec: PeriodCase) => {
        const period = periodInput(index, spec);
        earn(model, spec);
        record({ kind: "close", period }, "closed");
        if (spec.firstFee === null && spec.secondFee === null) coverage.empty++;
        if ([...spec.first, ...spec.second].every(units => units === 0n)) coverage.zeroHolder++;
        if (!spec.complete || !spec.openingKnown) coverage.unknownHolder++;
        if (spec.firstFee !== null && spec.secondFee !== null &&
            (spec.firstParts.creator !== spec.secondParts.creator ||
             spec.firstParts.holders !== spec.secondParts.holders ||
             spec.firstParts.charity !== spec.secondParts.charity ||
             spec.firstParts.charityPending !== spec.secondParts.charityPending)) coverage.midSplit++;
        if (spec.first.some((units, j) => units !== spec.second[j])) coverage.midHolding++;
        if ([spec.firstFee, spec.secondFee].some(fee => fee !== null && fee.numerator > (1n << 53n))) coverage.large++;
        return period;
      };
      const claim = (owner: string, units: bigint, id: string) => {
        const event = { kind: "claim", owner, units, id } as const;
        if (units > 0n && units <= claimFloor(model, owner)) {
          increment(model.discharges, owner, units);
          model.paid += units;
          record(event, "claimed");
          return event;
        }
        record(event, "denied");
        return null;
      };
      try {
        // Every history begins with a literal §4.4 1/3 carry case. A
        // below-whole-unit request may not discard the claim. Alice sells
        // all holdings next period, yet retains her entire accrued 1/3;
        // later 2/3 earns one whole unit. No payout minimum is assumed to
        // delete rights; claims here represent synthetic finalized effects.
        const first = close(0, fixed([1n, 1n, 1n], 1n));
        claim("alice", 1n, "dust");
        record({ kind: "close", period: structuredClone(first) }, "replay");
        record({ kind: "close", period: { ...first, earnings: [{ id: "earning-0-first", at: 0n, creator: { numerator: 2n, denominator: 1n } }] } }, "denied");
        close(1, fixed([0n, 1n, 1n], 1n));
        assert.equal(remainder(model, "alice"), UNIT / 3n);
        coverage.saleCarry++;
        close(2, fixed([1n, 1n, 1n], 2n));
        assert.equal(remainder(model, "alice"), UNIT);
        const paid = claim("alice", 1n, "carry-finalized");
        assert.ok(paid);
        coverage.wholeFromCarry++;
        record({ ...paid }, "replay");
        record({ ...paid, units: 2n }, "denied");
        close(3, fixed([0n, 0n, 0n], 1n));
        close(4, { ...fixed([1n, 0n, 0n], 0n), firstFee: null });
        // Reusing the old effect after new earnings is still a replay or
        // conflict, even though both requested amounts would now fit.
        close(5, fixed([2n, 0n, 0n], 3n));
        assert.equal(claimFloor(model, "alice"), 3n);
        record({ ...paid }, "replay");
        record({ ...paid, units: 2n }, "denied");
        const end = 9 + Number(next(5n));
        for (let index = 6; index < end; index++) {
          const period = close(index, randomized(next));
          if (next(3n) === 0n) record({ kind: "close", period: structuredClone(period) }, "replay");
          const owner = BENEFICIARIES[Number(next(BigInt(BENEFICIARIES.length)))]!;
          const available = claimFloor(model, owner);
          const units = [0n, 1n, available, available + 1n][Number(next(4n))]!;
          const effect = claim(owner, units, `claim-${index}`);
          if (effect && next(2n) === 0n) record({ ...effect }, "replay");
        }
        const actual = replayHistory(events);
        assert.equal(actual.length, expected.length, "every input event has a snapshot");
        for (let j = 0; j < expected.length; j++) {
          try {
            assertSnapshot(actual[j]!, expected[j]!);
          } catch (error) {
            throw new Error(`prefix ${j} (${events[j]!.kind})`, { cause: error });
          }
        }
        assert.deepEqual(replayHistory(structuredClone(events)), actual, "cold replay of the same history");
        coverage.histories++;
      } catch (error) {
        throw new Error(`seed ${seed}, history ${i}`, { cause: error });
      }
    }
    assert.equal(coverage.histories, HISTORIES_PER_SEED);
    for (const [partition, amount] of Object.entries(coverage)) assert.ok(amount > 0, `seed ${seed}: empty ${partition} partition`);
    t.diagnostic(JSON.stringify(coverage));
  });
}
