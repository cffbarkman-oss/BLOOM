import assert from "node:assert/strict";
import test from "node:test";
import { opening, stateAt, quote, graduationBudget } from "../src/f1.js";
import type { CurveConfig, CurveState } from "../src/f1.js";

// Synthetic §4–§5a witnesses. No oracle arithmetic helpers are used here.
// Keep one COMMON unreduced denominator so every reserve/product test is
// an integer inequality. Enumeration, not the implementation's inversion,
// establishes greatest admissible output and least required input.
interface SmallState {
  readonly config: CurveConfig;
  readonly d: bigint;
  readonly x: bigint; // numerator of effective X
  readonly y: bigint; // numerator of effective Y
  readonly sold: bigint;
  readonly backing: bigint;
}
const D = 10000n;
const feeTuples: readonly CurveConfig["feeBps"][] = [
  [0n, 0n, 0n, 0n],
  [1000n, 0n, 0n, 0n],
  [60n, 3n, 5n, 12n],
  [5n, 5n, 0n, 0n],
  [2500n, 1250n, 250n, 1000n],
];
const min = (a: bigint, b: bigint) => a < b ? a : b;
const totalRate = (config: CurveConfig) => config.feeBps.reduce((a, b) => a + b, 0n);
const net = (gross: bigint, config: CurveConfig) => gross * (D - totalRate(config)) / D;

function feeShares(gross: bigint, config: CurveConfig): bigint[] {
  const shares = config.feeBps.map(rate => gross * rate / D);
  const remainders = config.feeBps.map(rate => gross * rate % D);
  let unallocated = gross - net(gross, config) - shares.reduce((a, b) => a + b, 0n);
  while (unallocated > 0n) {
    // Select a strictly larger remainder; identical values retain earlier
    // service/creator/support/pool position. Each remainder can win once.
    let best = 0;
    for (let i = 1; i < remainders.length; i++) {
      if (remainders[i] > remainders[best]) best = i;
    }
    assert.ok(remainders[best] > 0n, "nonzero fee needs a fractional share");
    shares[best]++;
    remainders[best] = 0n;
    unallocated--;
  }
  return shares;
}

// xorshift128plus, with fixed, explicitly labelled test seeds (not secrets).
const MASK = (1n << 64n) - 1n;
function seeded(seed: bigint) {
  let a = seed + 1n;
  let b = (seed + 1n) * 6364136223846793005n & MASK;
  return (bound: bigint): bigint => {
    assert.ok(bound > 0n);
    let x = a;
    const y = b;
    a = y;
    x ^= (x << 23n) & MASK;
    b = (x ^ y ^ (x >> 18n) ^ (y >> 5n)) & MASK;
    return ((b + y) & MASK) % bound;
  };
}

function smallState(next: ReturnType<typeof seeded>): SmallState {
  const S = 2n + next(17n);
  const B = 1n + next(S - 1n);
  const R = 1n + next(25n);
  const T = next(4n);
  const G = B + next(4n);
  const config: CurveConfig = Object.freeze({
    saleInventory: S, netPoolTokens: B, netQuoteTarget: R, teamTokens: T,
    grossPoolTokens: G, maxSupply: S + G + T,
    feeBps: Object.freeze(feeTuples[Number(next(BigInt(feeTuples.length)))]),
  });
  const d = S - B;
  const sold = next(S + 1n);
  const x = S * S - sold * d;
  // Enumerate the smallest actual quote backing that satisfies the
  // independently derived opening product; add bounded conservative drift.
  let backing = 0n;
  while (x * (R * B + backing * d) < S * S * R * B) {
    assert.ok(backing < R, "enumerated backing exceeded ideal terminal bound");
    backing++;
  }
  backing += next(5n);
  return { config, d, x, y: R * B + backing * d, sold, backing };
}

function buyAllowed(s: SmallState, principal: bigint, candidate: bigint): boolean {
  // (X-candidate)(Y+q) >= XY iff candidate*(Y+q) <= X*q.
  return candidate * (s.y + principal * s.d) <= s.x * principal;
}
function sellAllowed(s: SmallState, tokens: bigint, candidate: bigint): boolean {
  return candidate * (s.x + tokens * s.d) <= s.y * tokens;
}
function buyFloor(s: SmallState, principal: bigint): bigint {
  let largest = 0n;
  // Check all candidate integers up to the virtual reserve, not just
  // those below the sale cap. This independently witnesses cap excess.
  for (let candidate = 0n; candidate * s.d <= s.x; candidate++) {
    if (buyAllowed(s, principal, candidate)) largest = candidate;
  }
  assert.ok(!buyAllowed(s, principal, largest + 1n));
  return largest;
}
function sellFloor(s: SmallState, tokens: bigint): bigint {
  let largest = 0n;
  for (let candidate = 0n; candidate * s.d <= s.y; candidate++) {
    if (sellAllowed(s, tokens, candidate)) largest = candidate;
  }
  assert.ok(!sellAllowed(s, tokens, largest + 1n));
  assert.ok(largest <= s.backing, "virtual quote must not fund a sale");
  return largest;
}
function minimumGross(s: SmallState, output: bigint): bigint {
  if (output === 0n) return 0n;
  // All generated values are small. The explicit bound makes the search
  // fail, not loop forever or silently discard a generated state.
  for (let g = 1n; g <= 10000n; g++) {
    if (buyAllowed(s, net(g, s.config), output)) return g;
  }
  throw new Error("small-state buy minimality search exhausted");
}
function minimumTokens(s: SmallState, receipt: bigint): bigint {
  for (let t = 1n; t <= s.sold; t++) {
    if (net(sellFloor(s, t), s.config) >= receipt) return t;
  }
  throw new Error("feasible small-state sell has no debit");
}
function minimumSellGross(s: SmallState, receipt: bigint): bigint {
  for (let h = 1n; h <= s.backing; h++) {
    if (net(h, s.config) >= receipt) return h;
  }
  throw new Error("feasible small-state sell has no gross receipt");
}

function equalFraction(actual: { numerator: bigint; denominator: bigint }, n: bigint, d: bigint) {
  assert.ok(actual.denominator > 0n);
  assert.ok(actual.numerator >= 0n);
  assert.equal(actual.numerator * d, n * actual.denominator);
}
function assertState(actual: CurveState, expected: SmallState) {
  assert.equal(actual.sold, expected.sold);
  assert.equal(actual.backing, expected.backing);
  equalFraction(actual.x, expected.x, expected.d);
  equalFraction(actual.y, expected.y, expected.d);
}
type Quoted = Extract<ReturnType<typeof quote>, { status: "quoted" }>;
function quoted(result: ReturnType<typeof quote>): Quoted {
  assert.equal(result.status, "quoted");
  if (result.status !== "quoted") throw new Error("unexpected quote refusal");
  return result;
}

function checkBuy(s: SmallState, q: Quoted, debit: bigint, receipt: bigint) {
  assert.equal(q.debit, debit);
  assert.equal(q.receipt, receipt);
  const principal = net(debit, s.config);
  assert.equal(q.principal, principal);
  assert.equal(q.feeTotal, debit - principal);
  assert.deepEqual(q.fees, feeShares(debit, s.config));
  assert.equal(q.executable, receipt > 0n);
  equalFraction(q.stage, s.x * principal, s.y + principal * s.d);
  const after = {
    ...s, x: s.x - receipt * s.d, y: s.y + principal * s.d,
    sold: s.sold + receipt, backing: s.backing + principal,
  };
  assertState(q.state, after);
  assert.ok(after.x > 0n && after.y > 0n);
  assert.ok(after.x * after.y >= s.x * s.y);
  if (receipt > 0n) assert.ok(after.y * s.x > s.y * after.x, "buy spot must increase");
  assert.ok(after.sold <= s.config.saleInventory);
  return after;
}
function checkSell(s: SmallState, q: Quoted, tokens: bigint, gross: bigint, receipt: bigint) {
  assert.equal(q.debit, tokens);
  assert.equal(q.receipt, receipt);
  assert.equal(q.principal, gross);
  assert.equal(q.feeTotal, gross - receipt);
  assert.deepEqual(q.fees, feeShares(gross, s.config));
  assert.equal(q.executable, receipt > 0n);
  equalFraction(q.stage, s.y * tokens, s.x + tokens * s.d);
  const after = {
    ...s, x: s.x + tokens * s.d, y: s.y - gross * s.d,
    sold: s.sold - tokens, backing: s.backing - gross,
  };
  assertState(q.state, after);
  assert.ok(after.x > 0n && after.y > 0n && after.sold >= 0n && after.backing >= 0n);
  assert.ok(after.x * after.y >= s.x * s.y);
  assert.ok(after.y * s.x < s.y * after.x, "sell spot must decrease");
  return after;
}

function exactInBuyWitness(s: SmallState, q: Quoted, debit: bigint) {
  const n = s.x * debit * (D - totalRate(s.config));
  const d = s.y * D + debit * (D - totalRate(s.config)) * s.d;
  equalFraction(q.exact, min(n, (s.config.saleInventory - s.sold) * d), d);
}
function exactInSellWitness(s: SmallState, q: Quoted, tokens: bigint) {
  equalFraction(q.exact, s.y * tokens * (D - totalRate(s.config)), (s.x + tokens * s.d) * D);
}

const SEEDS = [20261203n, 1n, 42n, 314159n, 2147483647n] as const;
const STATES_PER_SEED = 200;
for (const seed of SEEDS) {
  test(`F1 R exhaustive small-state floor optimality and ceil minimality seed ${seed}`, t => {
    const next = seeded(seed);
    const coverage = {
      states: 0, feeFree: 0, feeBearing: 0, fractionalReserve: 0, nonzeroTeam: 0,
      additionalGross: 0, interior: 0, terminal: 0, buyFloor: 0, sellFloor: 0,
      buyExactOut: 0, sellExactOut: 0, buyDust: 0, sellDust: 0, cap: 0,
      rawCapExcess: 0, positiveRoundTrip: 0, exactDivision: 0, fractionalOutput: 0,
      positiveBuy: 0, positiveSell: 0, nonCap: 0, budgetPredecessor: 0,
      sellExactDivision: 0, sellFractionalOutput: 0,
    };
    const feePartitions = new Set<CurveConfig["feeBps"]>();
    for (let i = 0; i < STATES_PER_SEED; i++) {
      try {
        const s = smallState(next);
        const { config } = s;
        feePartitions.add(config.feeBps);
        const S = config.saleInventory;
        const remaining = S - s.sold;
        const initial = opening(config);
        assertState(initial, {
          ...s, x: S * S, y: config.netQuoteTarget * config.netPoolTokens,
          sold: 0n, backing: 0n,
        });
        const p = stateAt(config, s.sold, s.backing);
        assertState(p, s);
        Object.freeze(p.x);
        Object.freeze(p.y);
        Object.freeze(p);
        const expectedBudget = minimumGross(s, remaining);
        assert.equal(graduationBudget(config, p), expectedBudget);
        coverage.states++;
        if (totalRate(config) === 0n) coverage.feeFree++;
        else coverage.feeBearing++;
        if (s.x % s.d || s.y % s.d) coverage.fractionalReserve++;
        if (config.teamTokens > 0n) coverage.nonzeroTeam++;
        if (config.grossPoolTokens > config.netPoolTokens) coverage.additionalGross++;
        if (s.sold > 0n && remaining > 0n) coverage.interior++;

        if (remaining > 0n) {
          // Include one-unit, randomized interior, and finishing neighbors on
          // every state. Use a Set to avoid double-counting duplicate cases.
          const debits = new Set([1n, 1n + next(expectedBudget), expectedBudget]);
          if (expectedBudget > 1n) debits.add(expectedBudget - 1n);
          for (const debit of debits) {
            const raw = buyFloor(s, net(debit, config));
            const receipt = min(remaining, raw);
            const request = Object.freeze({ side: "buy", mode: "exact-in", amount: debit } as const);
            const q = quoted(quote(config, p, request));
            const after = checkBuy(s, q, debit, receipt);
            exactInBuyWitness(s, q, debit);
            assert.deepEqual(quote(config, p, request), q, "identical immutable input changed quote");
            coverage.buyFloor++;
            if (receipt === 0n) coverage.buyDust++;
            if (receipt === remaining) coverage.cap++;
            else if (receipt > 0n) coverage.nonCap++;
            if (debit === expectedBudget - 1n) {
              assert.ok(receipt < remaining, "budget predecessor completed sale");
              coverage.budgetPredecessor++;
            }
            if (raw > remaining) coverage.rawCapExcess++;
            if ((s.x * net(debit, config)) % (s.y + net(debit, config) * s.d) === 0n) coverage.exactDivision++;
            else coverage.fractionalOutput++;
            if (receipt > 0n) {
              coverage.positiveBuy++;
              const h = sellFloor(after, receipt);
              const back = quoted(quote(config, q.state, { side: "sell", mode: "exact-in", amount: receipt }));
              const final = checkSell(after, back, receipt, h, net(h, config));
              assert.equal(final.sold, s.sold);
              assert.equal(final.x, s.x);
              assert.ok(final.backing >= s.backing && back.receipt <= debit);
              if (back.executable) coverage.positiveRoundTrip++;
            }
          }
          const receipt = 1n + next(remaining);
          const debit = minimumGross(s, receipt);
          const q = quoted(quote(config, p, { side: "buy", mode: "exact-out", amount: receipt }));
          checkBuy(s, q, debit, receipt);
          equalFraction(q.exact, s.y * receipt * D, (s.x - receipt * s.d) * (D - totalRate(config)));
          assert.ok(!buyAllowed(s, net(debit - 1n, config), receipt));
          coverage.buyExactOut++;
          assert.equal(quote(config, p, { side: "buy", mode: "exact-in", amount: expectedBudget + 1n }).status, "refused");
          assert.equal(quote(config, p, { side: "buy", mode: "exact-out", amount: remaining + 1n }).status, "refused");
        } else {
          coverage.terminal++;
          assert.equal(expectedBudget, 0n);
          assert.equal(quote(config, p, { side: "buy", mode: "exact-in", amount: 1n }).status, "refused");
          assert.equal(quote(config, p, { side: "buy", mode: "exact-out", amount: 1n }).status, "refused");
        }
        if (s.sold > 0n) {
          for (const tokens of new Set([1n, 1n + next(s.sold), s.sold])) {
            const h = sellFloor(s, tokens);
            const request = Object.freeze({ side: "sell", mode: "exact-in", amount: tokens } as const);
            const q = quoted(quote(config, p, request));
            checkSell(s, q, tokens, h, net(h, config));
            exactInSellWitness(s, q, tokens);
            assert.deepEqual(quote(config, p, request), q);
            coverage.sellFloor++;
            if (q.receipt === 0n) coverage.sellDust++;
            else coverage.positiveSell++;
            if (s.y * tokens % (s.x + tokens * s.d) === 0n) coverage.sellExactDivision++;
            else coverage.sellFractionalOutput++;
          }
          const maxReceipt = net(sellFloor(s, s.sold), config);
          if (maxReceipt > 0n) {
            const receipt = 1n + next(maxReceipt);
            const tokens = minimumTokens(s, receipt);
            const gross = minimumSellGross(s, receipt);
            const q = quoted(quote(config, p, { side: "sell", mode: "exact-out", amount: receipt }));
            checkSell(s, q, tokens, gross, receipt);
            equalFraction(q.exact, s.x * gross, s.y - gross * s.d);
            assert.ok(net(sellFloor(s, tokens - 1n), config) < receipt);
            coverage.sellExactOut++;
          }
          assert.equal(quote(config, p, { side: "sell", mode: "exact-out", amount: maxReceipt + 1n }).status, "refused");
        }
        assert.equal(quote(config, p, { side: "sell", mode: "exact-in", amount: s.sold + 1n }).status, "refused");
        assertState(p, s);
      } catch (error) {
        throw new Error(`seed ${seed}, state ${i}`, { cause: error });
      }
    }
    assert.equal(coverage.states, STATES_PER_SEED);
    assert.equal(feePartitions.size, feeTuples.length, "missing fee partition");
    for (const [partition, count] of Object.entries(coverage)) {
      assert.ok(count > 0, `seed ${seed}: empty partition ${partition}`);
    }
    t.diagnostic(JSON.stringify(coverage));
  });
}

test("F1 R refuses invalid configuration, inconsistent reserve and nonpositive requests", () => {
  const valid = { maxSupply: 15n, saleInventory: 12n, teamTokens: 0n, netPoolTokens: 3n,
    grossPoolTokens: 3n, netQuoteTarget: 9n, feeBps: [0n, 0n, 0n, 0n] } as const;
  for (const invalid of [
    { ...valid, saleInventory: 3n, maxSupply: 6n },
    { ...valid, maxSupply: 16n },
    { ...valid, netQuoteTarget: 0n },
    { ...valid, netPoolTokens: 4n },
    { ...valid, feeBps: [10000n, 0n, 0n, 0n] as const },
    { ...valid, feeBps: [0n, -1n, 0n, 0n] as const },
  ]) assert.throws(() => opening(invalid));
  assert.throws(() => stateAt(valid, 13n, 9n));
  assert.throws(() => stateAt(valid, 1n, 0n));
  assert.throws(() => stateAt(valid, 0n, -1n));
  const state = opening(valid);
  const inconsistent = { ...state, y: { numerator: 2n, denominator: 1n } };
  assert.equal(quote(valid, inconsistent, { side: "buy", mode: "exact-in", amount: 5n }).status, "refused");
  for (const side of ["buy", "sell"] as const) {
    for (const mode of ["exact-in", "exact-out"] as const) {
      for (const amount of [0n, -1n]) {
        assert.equal(quote(valid, state, { side, mode, amount }).status, "refused");
      }
    }
  }
});
