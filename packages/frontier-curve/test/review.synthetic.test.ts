import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import test from "node:test";
import { createTestEngine, recalibrate } from "../src/engine.js";
import { ConservativeIntegerPolicy, ExactRationalPolicy } from "../src/policy.js";
import { hypotheticalExit, preferred } from "./fixtures/f1.synthetic.js";

test("R3-G2-001 capped buy preserves raw reserve stage and incremental principal", () => {
  const fixture = { synthetic: true, profile: 'test', params: {
    maxSupply: 16n, saleInventory: 10n, netPoolTokens: 6n, grossPoolTokens: 6n,
    teamTokens: 0n, netQuoteTarget: 1n, tokenDecimals: 0,
    quoteAsset: { assetId: 'synthetic-quote', decimals: 0 },
    openingPrice: { numerator: 3n, denominator: 50n },
    terminalPrice: { numerator: 1n, denominator: 6n },
    feeRates: { serviceBps: 0, creatorBps: 0, restrictedSupportBps: 0, poolBps: 0 },
  }};
  const e = createTestEngine(fixture.params, ConservativeIntegerPolicy, 'bounded-exact-in');
  const q = e.quote(e.opening, 'buy', 'exact-in', 2n);
  assert.equal(q.amountOut, 10n);
  assert.deepEqual(q.exactAmountOut, { numerator: 10n, denominator: 1n });
  assert.equal(q.stateAfter.deviation.principalOvershoot, 1n);
  assert.deepEqual(q.reserveStage, { numerator: 25n, denominator: 2n });
  assert.equal(q.rawFloor, 12n);
  assert.deepEqual(q.incrementalPrincipalExcess, { numerator: 2n, denominator: 3n });
  assert.equal(q.rawFloor - q.amountOut, 2n);
  const exact = createTestEngine(fixture.params, ExactRationalPolicy, 'bounded-exact-in');
  const finish = exact.quote(exact.opening, 'buy', 'exact-in', 1n);
  assert.deepEqual(finish.reserveStage, { numerator: 10n, denominator: 1n });
  assert.deepEqual(finish.incrementalPrincipalExcess, { numerator: 0n, denominator: 1n });
});

test("R3-G2-003 one-unit requests, cap neighbors and wide bigint curve", () => {
  const toy = { synthetic: true, profile: 'test', params: {
    maxSupply: 15n, saleInventory: 12n, netPoolTokens: 3n, grossPoolTokens: 3n,
    teamTokens: 0n, netQuoteTarget: 9n, tokenDecimals: 0,
    quoteAsset: { assetId: 'synthetic-quote', decimals: 0 },
    openingPrice: { numerator: 3n, denominator: 16n },
    terminalPrice: { numerator: 3n, denominator: 1n },
    feeRates: { serviceBps: 1000, creatorBps: 0, restrictedSupportBps: 0, poolBps: 0 },
  }};
  const U = 18446744073709551615n;
  const a = 4611686018427387903n;
  const wide = { synthetic: true, profile: 'test', params: { ...toy.params,
    maxSupply: 3n*a, saleInventory: 2n*a, netPoolTokens: a, grossPoolTokens: a,
    netQuoteTarget: a, openingPrice: { numerator: 1n, denominator: 4n },
    terminalPrice: { numerator: 1n, denominator: 1n },
    feeRates: { serviceBps: 0, creatorBps: 0, restrictedSupportBps: 0, poolBps: 0 },
  }};
  for (const policy of [ExactRationalPolicy, ConservativeIntegerPolicy]) {
    const e = createTestEngine(toy.params, policy, 'bounded-exact-in');
    const at = (sold: bigint, x: bigint, y: bigint, backing: bigint) =>
      [sold, { numerator: x, denominator: 1n }, { numerator: y, denominator: 1n }, backing];
    const state = (q: ReturnType<typeof e.quote>) =>
      [q.stateAfter.tokensSold, q.stateAfter.x, q.stateAfter.y, q.stateAfter.actualQuoteReserve];
    assert.equal(e.budget(e.opening), 10n);
    assert.deepEqual(state(e.quote(e.opening, "buy", "exact-in", 10n)), at(12n, 4n, 12n, 9n));
    assert.equal(e.quote(e.opening, "buy", "exact-in", 9n).stateAfter.actualQuoteReserve, 8n);
    const dust = e.quote(e.opening, 'buy', 'exact-in', 1n);
    assert.equal(dust.amountOut, 0n);
    assert.equal(dust.fees.total, 1n);
    assert.equal(dust.stateAfter.actualQuoteReserve, 0n);
    assert.deepEqual(dust.exactAmountOut, { numerator: 48n, denominator: 13n });
    assert.equal(dust.provisional, true); // do not persist dust as a trade
    assert.deepEqual(dust.request, { side: "buy", mode: "exact-in", amount: 1n });
    assert.equal(dust.dust, true);
    const two = e.quote(e.opening, 'buy', 'exact-in', 2n);
    assert.deepEqual([two.amountOut, two.stateAfter.actualQuoteReserve], [4n, 1n]);
    const oneOut = e.quote(e.opening, 'buy', 'exact-out', 1n);
    assert.equal(oneOut.amountIn, 2n);
    assert.equal(oneOut.amountOut, 1n);
    const buy = e.quote(e.opening, 'buy', 'exact-in', 5n);
    assert.equal(buy.amountOut, 9n);
    assert.deepEqual(state(buy), at(9n, 7n, 7n, 4n));
    assert.deepEqual(buy.reserveStage, { numerator: 64n, denominator: 7n });
    assert.deepEqual(buy.exactAmountOut, { numerator: 48n, denominator: 5n });
    const sellDust = e.quote(buy.stateAfter, 'sell', 'exact-in', 1n);
    assert.equal(sellDust.amountOut, 0n);
    assert.deepEqual(sellDust.exactAmountOut, { numerator: 63n, denominator: 80n });
    const twoSold = e.quote(buy.stateAfter, 'sell', 'exact-in', 2n);
    assert.deepEqual(twoSold.reserveStage, { numerator: 14n, denominator: 9n });
    assert.equal(twoSold.dust, true);
    const oneQuote = e.quote(buy.stateAfter, 'sell', 'exact-out', 1n);
    assert.equal(oneQuote.amountIn, 3n);
    assert.equal(oneQuote.amountOut, 1n);
    const sell = e.quote(buy.stateAfter, 'sell', 'exact-in', 9n);
    assert.equal(sell.amountOut, 2n);
    assert.deepEqual(state(sell), at(0n, 16n, 4n, 1n));
    assert.deepEqual(sell.reserveStage, { numerator: 63n, denominator: 16n });
    assert.deepEqual(sell.exactAmountOut, { numerator: 567n, denominator: 160n });
    assert.equal(sell.stateAfter.actualQuoteReserve, 1n);
    assert.equal(e.budget(buy.stateAfter), 7n);
    assert.equal(e.quote(buy.stateAfter, 'buy', 'exact-in', 6n).amountOut, 2n);
    const finish = e.quote(buy.stateAfter, 'buy', 'exact-in', 7n);
    assert.equal(finish.stateAfter.tokensSold, 12n);
    assert.equal(finish.stateAfter.actualQuoteReserve, 10n);
    assert.deepEqual(finish.incrementalPrincipalExcess, { numerator: 3n, denominator: 4n });
    assert.equal(e.budget(finish.stateAfter), 0n);
    assert.throws(() => e.quote(buy.stateAfter, 'buy', 'exact-in', 8n));
    assert.throws(() => e.quote(finish.stateAfter, 'buy', 'exact-in', 1n));
    assert.throws(() => e.quote(finish.stateAfter, 'buy', 'exact-out', 1n));
    const earlyTarget = createTestEngine({ ...wide.params, maxSupply: 8n, saleInventory: 6n,
      netPoolTokens: 2n, grossPoolTokens: 2n, netQuoteTarget: 8n,
      openingPrice: { numerator: 4n, denominator: 9n }, terminalPrice: { numerator: 4n, denominator: 1n } },
      policy, "bounded-exact-in");
    const first = earlyTarget.quote(earlyTarget.opening, "buy", "exact-in", 1n);
    assert.deepEqual(state(first), at(1n, 8n, 5n, 1n));
    const second = earlyTarget.quote(first.stateAfter, "buy", "exact-in", 7n);
    assert.deepEqual(state(second), at(5n, 4n, 12n, 8n));
    assert.equal(earlyTarget.budget(second.stateAfter), 4n);
    const revised = recalibrate(toy.params, 8n);
    assert.deepEqual([revised.saleInventory, revised.grossPoolTokens, revised.openingPrice],
      [4n, 11n, { numerator: 27n, denominator: 16n }]);
    for (const deduction of [9n, 10n]) assert.throws(() => recalibrate(toy.params, deduction));
    const w = createTestEngine(wide.params, policy, 'bounded-exact-in');
    assert.equal(w.budget(w.opening), a);
    assert.equal(w.quote(w.opening, 'buy', 'exact-in', a-1n).amountOut, 9223372036854775804n);
    assert.equal(w.quote(w.opening, 'buy', 'exact-in', a).amountOut, 9223372036854775806n);
    for (const amount of [a+1n,U-1n,U,U+1n]) {
      assert.throws(() => w.quote(w.opening, 'buy', 'exact-in', amount)); // budget, not width
    }
    const partial = createTestEngine(wide.params, policy, 'partial-fill');
    const max = partial.quote(partial.opening, 'buy', 'exact-in', U);
    assert.deepEqual(max.request, { side: "buy", mode: "exact-in", amount: U });
    assert.equal(max.amountIn, a);
    assert.equal(max.amountOut, 9223372036854775806n);
    assert.equal(max.unusedInput, 13835058055282163712n);
    assert.equal(partial.budget(max.stateAfter), 0n);
  }
});

test("R3-G2-003 signed history differences and preferred fee-bearing endpoints", () => {
  const fixture = { synthetic: true, profile: 'test', requests: [
    ['buy', 'exact-in', 1234567n], ['buy', 'exact-out', 1234567n],
    ['sell', 'exact-in', 1234567n], ['sell', 'exact-out', 1n],
    ['buy', 'exact-in', 30000000000n],
  ] as const };
  const policies = [ExactRationalPolicy, ConservativeIntegerPolicy];
  const engines = policies.map(p => createTestEngine(preferred.params,p,'partial-fill'));
  const states = engines.map(e => e.opening);
  const actual = fixture.requests.map(([side, mode, amount]) => {
    const [r,i] = engines.map((e,k) => {
      const q = e.quote(states[k], side, mode, amount);
      states[k] = q.stateAfter;
      return q;
    });
    return [i.amountIn-r.amountIn, i.amountOut-r.amountOut,
      i.stateAfter.actualQuoteReserve-r.stateAfter.actualQuoteReserve];
  });
  assert.deepEqual(actual, [
    [0n,-13n,0n], [0n,0n,0n], [0n,0n,0n], [0n,0n,0n], [2n,13n,2n],
  ]);
  const p = { ...preferred.params, feeRates: {
    serviceBps: 60, creatorBps: 3, restrictedSupportBps: 5, poolBps: 12,
  } };
  for (const [policy,gross,principal] of [
    [ExactRationalPolicy,25201612904n,25000000000n],
    [ConservativeIntegerPolicy,25201612907n,25000000003n],
  ] as const) {
    const e = createTestEngine(p,policy,'bounded-exact-in');
    assert.equal(e.budget(e.opening),gross);
    assert.ok(e.quote(e.opening,'buy','exact-in',gross-1n).amountOut < p.saleInventory);
    const q = e.quote(e.opening,'buy','exact-in',gross);
    const integer = policy === ConservativeIntegerPolicy;
    assert.equal(q.rawFloor, integer ? 800000000007999n : 800000000000000n);
    assert.deepEqual(q.stateAfter.x, integer ? { numerator: 266666666666666n, denominator: 1n } :
      { numerator: 800000000000000n, denominator: 3n });
    assert.deepEqual(q.stateAfter.y, integer ? { numerator: 33333333337n, denominator: 1n } :
      { numerator: 100000000000n, denominator: 3n });
    assert.deepEqual(q.request, { side: "buy", mode: "exact-in", amount: gross });
    assert.equal(q.amountIn,gross);
    assert.equal(q.amountOut,800000000000000n);
    assert.equal(q.fees.total,201612904n);
    assert.equal(q.stateAfter.actualQuoteReserve,principal);
    assert.equal(q.stateAfter.tokensSold,p.saleInventory);
    const f = e.quote(e.opening,'buy','exact-in',10001n).fees;
    assert.deepEqual(f,{service:61n,creator:3n,restrictedSupport:5n,pool:12n,total:81n});
  }
});

test("F01 activation requires Q01", () => {
  const child = spawnSync(process.execPath, ["--input-type=module", "-e", 'import "@bark/frontier-curve"'], {
    env: { BARK_FRONTIER_PROFILE: "test", BARK_FRONTIER_F01: "test" }, encoding: "utf8"
  });
  assert.equal(child.status, 1);
  assert.match(child.stderr, /OwnerDecisionPending/);
});

test("R3-G2-003 aggregate fee steps, tie order, high fee and incomplete rates", () => {
  const ordinary = { serviceBps: 60, creatorBps: 3, restrictedSupportBps: 5, poolBps: 12 };
  for (const policy of [ExactRationalPolicy, ConservativeIntegerPolicy]) {
    const engine = (feeRates: typeof ordinary) => createTestEngine({ ...preferred.params, feeRates }, policy, "bounded-exact-in");
    for (const [rates, gross, expected] of [
      [ordinary, 9999n, [60n, 3n, 5n, 12n]], [ordinary, 10000n, [60n, 3n, 5n, 12n]],
      [{ serviceBps: 5, creatorBps: 5, restrictedSupportBps: 0, poolBps: 0 }, 1000n, [1n, 0n, 0n, 0n]],
      [{ serviceBps: 5, creatorBps: 5, restrictedSupportBps: 0, poolBps: 0 }, 1n, [1n, 0n, 0n, 0n]],
      [{ serviceBps: 9999, creatorBps: 0, restrictedSupportBps: 0, poolBps: 0 }, 9999n, [9999n, 0n, 0n, 0n]],
      [{ serviceBps: 9999, creatorBps: 0, restrictedSupportBps: 0, poolBps: 0 }, 10000n, [9999n, 0n, 0n, 0n]],
      [{ serviceBps: 0, creatorBps: 0, restrictedSupportBps: 0, poolBps: 0 }, 1n, [0n, 0n, 0n, 0n]]
    ] as const) {
      const e = engine(rates);
      const q = e.quote(e.opening, "buy", "exact-in", gross);
      assert.deepEqual([q.fees.service, q.fees.creator, q.fees.restrictedSupport, q.fees.pool], expected);
      assert.equal(q.stateAfter.actualQuoteReserve, gross - expected.reduce<bigint>((a,b) => a+b, 0n));
    }
    assert.throws(() => engine({ ...ordinary, serviceBps: 9980 }), /aggregate fee/);
    const incomplete = { ...ordinary };
    Reflect.deleteProperty(incomplete, "poolBps");
    assert.throws(() => engine(incomplete), /fee component/);
  }
});

test("preferred fee at u64 maximum on an independently scaled mathematical curve", () => {
  const u = (1n << 64n) - 1n;
  // This calibration admits the full fee vector. Wide D has a smaller finishing budget.
  const params = { ...preferred.params, saleInventory: 2n*u, grossPoolTokens: u, netPoolTokens: u,
    maxSupply: 3n*u, netQuoteTarget: u, openingPrice: { numerator: 1n, denominator: 4n },
    terminalPrice: { numerator: 1n, denominator: 1n },
    feeRates: { serviceBps: 60, creatorBps: 3, restrictedSupportBps: 5, poolBps: 12 } };
  for (const policy of [ExactRationalPolicy, ConservativeIntegerPolicy]) {
    const engine = createTestEngine(params, policy, "bounded-exact-in");
    const q = engine.quote(engine.opening, "buy", "exact-in", u);
    assert.deepEqual(q.fees, { service: 110680464442257310n, creator: 5534023222112865n,
      restrictedSupport: 9223372036854776n, pool: 22136092888451462n, total: 147573952589676413n });
    assert.equal(q.stateAfter.actualQuoteReserve, 18299170121119875202n);
  }
});

test("S89 seed-zero positive controls finish and return a positive net sell", () => {
  for (const [policy, b, target, closingGross, sellNet] of [
    [ExactRationalPolicy, 1735n, 2n, 3n, 1n],
    [ConservativeIntegerPolicy, 3n, 4n, 6n, 4n]
  ] as const) {
    const sale = 3n*b + 1n;
    const params = { ...preferred.params, saleInventory: sale, netPoolTokens: b, grossPoolTokens: b,
      maxSupply: sale+b, netQuoteTarget: target, openingPrice: { numerator: target*b, denominator: sale*sale },
      terminalPrice: { numerator: target, denominator: b },
      feeRates: { serviceBps: 60, creatorBps: 3, restrictedSupportBps: 5, poolBps: 12 } };
    const e = createTestEngine(params, policy, "bounded-exact-in");
    assert.equal(e.budget(e.opening), closingGross);
    const buy = e.quote(e.opening, "buy", "exact-in", closingGross);
    assert.deepEqual([buy.amountOut, buy.stateAfter.tokensSold, buy.stateAfter.actualQuoteReserve],
      [sale, sale, closingGross-1n]);
    assert.equal(e.budget(buy.stateAfter), 0n);
    // The finishing buy closes the sale, rebuilt or not; the positive net sell is priced on the named hypothetical.
    for (const state of [buy.stateAfter, e.snapshot(sale, closingGross-1n)])
      assert.throws(() => e.quote(state, "sell", "exact-in", sale), /sale closed/);
    const sell = e.quote(hypotheticalExit(e, closingGross-1n), "sell", "exact-in", sale);
    assert.deepEqual([sell.amountOut, sell.stateAfter.tokensSold, sell.stateAfter.actualQuoteReserve],
      [sellNet, 0n, 0n]);
  }
});
