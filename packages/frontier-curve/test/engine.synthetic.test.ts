import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import test from "node:test";
import { fileURLToPath } from "node:url";
import fc from "fast-check";
import { createTestEngine, recalibrate } from "../src/engine.js";
import { ConservativeIntegerPolicy, ExactRationalPolicy } from "../src/policy.js";
import { ceil, compare, floor, multiply, rational } from "../src/rational.js";
import { preferred } from "./fixtures/f1.synthetic.js";

const p = preferred.params;
const policies = [ExactRationalPolicy, ConservativeIntegerPolicy];
const seeds = [0, 1, 42, 314159, 20261203, 2147483647];
const samples = process.env.BARK_LONG_PROPERTIES === "1" ? 2000 : 200;

test("signed rational normalization and directed rounding", () => {
  assert.deepEqual(rational(0n,7n),rational(0n));
  assert.deepEqual(rational(-6n,4n),{ numerator: -3n, denominator: 2n });
  assert.equal(floor(rational(-6n,4n)), -2n);
  assert.equal(ceil(rational(-6n,4n)), -1n);
  assert.throws(() => rational(1n,0n));
});

test("F1 public access and non-test internal composition require Q01", () => {
  for (const profile of ["localnet","devnet","mainnet"]) {
    for (const file of ["index","policy","engine"]) {
      const url = new URL("../src/" + file + ".js",import.meta.url);
      const child = spawnSync(process.execPath,["--input-type=module","-e",
        'await import(process.argv[1]).then(() => process.exit(1), e => { if (e.name !== "OwnerDecisionPending") throw e })',url.href],
      { env: { BARK_FRONTIER_PROFILE: profile }, encoding: "utf8" });
      assert.equal(child.status,0,child.stderr);
    }
  }
});

test("A02 preferred zero-fee differential, per trade in base units", t => {
  const rows = policies.map(policy => {
    const e = createTestEngine(p,policy,"bounded-exact-in");
    const q = e.quote(e.opening,"buy","exact-out",p.saleInventory);
    assert.deepEqual(e.progress(q.stateAfter),rational(1n));
    assert.equal(q.stateAfter.deviation.principalOvershoot,e.opening.deviation.principalOvershoot);
    assert.deepEqual(q.stateAfter.deviation.terminalCrossProductDrift,e.opening.deviation.terminalCrossProductDrift);
    assert.equal(q.stateAfter.deviation.saleInventoryEffect,0n);
    return { opening: e.opening, q, spot: e.spotPrice(q.stateAfter) };
  });
  const [r,i] = rows;
  assert.deepEqual(r.opening.x,rational(3200000000000000n,3n));
  assert.deepEqual(r.opening.y,rational(25000000000n,3n));
  assert.deepEqual(i.opening.x,rational(1066666666666666n));
  assert.deepEqual(i.opening.y,rational(8333333334n));
  assert.equal(r.q.amountIn,25000000000n);
  assert.equal(i.q.amountIn,25000000003n);
  assert.deepEqual(r.spot,rational(1n,8000n));
  assert.deepEqual(i.spot,rational(33333333337n,266666666666666n));
  assert.deepEqual(r.q.stateAfter.deviation.terminalCrossProductDrift,rational(0n));
  assert.deepEqual(i.q.stateAfter.deviation.terminalCrossProductDrift,rational(29334n));
  assert.equal(i.q.stateAfter.deviation.principalOvershoot,3n);
  assert.equal(r.opening.deviation.saleInventoryEffect,0n);
  assert.equal(i.opening.deviation.saleInventoryEffect,-16001n);
  t.diagnostic("synthetic=true profile=test full buy exact-out I−R debit=3 receipt=0");
});

for (const policy of policies) {
  test(policy.name + " finishing strategies and exact-output minimality", () => {
    for (const crossing of ["exact-out","partial-fill","bounded-exact-in"] as const) {
      const e = createTestEngine(p,policy,crossing);
      const cap = e.budget(e.opening);
      const buy = (amount: bigint) => e.quote(e.opening,"buy","exact-in",amount);
      if (crossing === "partial-fill") assert.equal(buy(cap+1n).unusedInput,1n);
      else assert.throws(() => buy(cap+1n),crossing === "exact-out" ? /requires exact-out/ : /above remaining/);
      assert.ok(buy(cap-1n).amountOut < p.saleInventory);
      const terminal = buy(cap).stateAfter;
      const sell = e.quote(terminal,"sell","exact-out",10000n);
      assert.equal(sell.amountOut,10000n);
      assert.ok(e.quote(terminal,"sell","exact-in",sell.amountIn-1n).amountOut < 10000n);
      assert.throws(() => e.quote(terminal,"sell","exact-out",terminal.actualQuoteReserve+1n));
      assert.throws(() => e.quote(terminal,"buy","exact-in",1n));
    }
  });

  for (const suite of ["kit","properties"]) {
    test(policy.name + " unchanged v1 " + suite, () => {
      const script = new URL("../../../../scripts/frontier-curve-contract.synthetic.mjs",import.meta.url);
      const child = spawnSync(process.execPath,[fileURLToPath(script), policy.name, suite],{ encoding: "utf8" });
      assert.equal(child.status,0,child.stderr);
    });
  }

  test(policy.name + " seven invariants across admissible synthetic configurations", () => {
    for (const seed of seeds) {
      let positiveBuys = 0, positiveSells = 0, finishes = 0;
      fc.assert(fc.property(fc.bigInt({min: 2n,max: 10000n}),
      fc.bigInt({min: 1n,max: 10000n}),fc.bigInt({min: 0n,max: 0xffffffffn}), (b,r,selector) => {
        const sale = 3n*b + 1n;
        const params = { ...p, saleInventory: sale, netPoolTokens: b, grossPoolTokens: b, maxSupply: sale+b,
          netQuoteTarget: r, openingPrice: rational(r*b,sale*sale), terminalPrice: rational(r,b),
          feeRates: { serviceBps: 60, creatorBps: 3, restrictedSupportBps: 5, poolBps: 12 } };
        const e = createTestEngine(params,policy,"bounded-exact-in");
        const opening = e.opening;
        const request = 1n + selector % e.budget(opening);
        const buy = e.quote(opening,"buy","exact-in",request);
        assert.equal(buy.amountIn, request);
        assert.ok(buy.amountOut <= floor(buy.exactAmountOut));
        const after = buy.stateAfter;
        if (buy.amountOut > 0n) positiveBuys++;
        if (after.tokensSold === sale && e.budget(after) === 0n) finishes++;
        // Design closed forms, using only configuration and requested gross.
        const gap = sale - b;
        const integer = policy === ConservativeIntegerPolicy;
        const x = integer ? sale * sale / gap : sale * sale;
        const y = integer ? (r * b + gap - 1n) / gap : r * b;
        const scale = integer ? 1n : gap;
        const net = request * 9920n / 10000n;
        const raw = x * net / (y + scale * net);
        assert.equal(buy.rawFloor, raw);
        assert.equal(buy.amountOut, raw < sale ? raw : sale);
        assert.ok(compare(e.spotPrice(after),e.spotPrice(opening)) >= 0);
        assert.ok(compare(multiply(after.x,after.y),multiply(opening.x,opening.y)) >= 0);
        assert.equal(after.tokensSold,buy.amountOut);
        assert.ok(after.tokensSold <= sale);
        if (buy.amountOut > 0n) {
          const exact = e.quote(opening,"buy","exact-out",buy.amountOut);
          assert.equal(exact.amountOut,buy.amountOut);
          assert.ok(exact.amountIn <= buy.amountIn);
          if (exact.amountIn > 1n)
            assert.ok(e.quote(opening,"buy","exact-in",exact.amountIn-1n).amountOut < exact.amountOut);
        }
        const fees = buy.fees;
        assert.equal(fees.total,fees.service + fees.creator + fees.restrictedSupport + fees.pool);
        assert.equal(after.actualQuoteReserve+fees.total,buy.amountIn);
        if (buy.amountOut > 0n) {
          const sell = e.quote(after,"sell","exact-in",buy.amountOut);
          const gross = (y + scale * net) * buy.amountOut / x;
          assert.equal(sell.rawFloor, gross);
          assert.equal(sell.amountOut, gross * 9920n / 10000n);
          if (sell.amountOut > 0n) positiveSells++;
          assert.ok(sell.amountOut <= buy.amountIn);
          if (sell.amountOut > 0n) {
            const exact = e.quote(after,"sell","exact-out",sell.amountOut);
            assert.equal(exact.amountOut,sell.amountOut);
            assert.ok(exact.amountIn <= sell.amountIn);
          }
          assert.ok(compare(multiply(sell.stateAfter.x,sell.stateAfter.y),multiply(after.x,after.y)) >= 0);
        }
        const deduction = selector % (sale-b);
        const revised = recalibrate(params,deduction);
        assert.equal(revised.maxSupply,params.maxSupply);
        assert.equal(revised.saleInventory+revised.grossPoolTokens,params.maxSupply);
        assert.equal(revised.netPoolTokens,b);
        assert.equal(revised.grossPoolTokens-b,deduction);
      }),{seed,numRuns:samples});
      assert.ok(positiveBuys && positiveSells && finishes, policy.name + " missing partition at seed " + seed);
    }
  });
}

test("synthetic per-trade differential across a shared request history", t => {
  const engines = policies.map(policy => createTestEngine(p,policy,"partial-fill"));
  const states = engines.map(e => e.opening);
  const history = [
    ["buy","exact-in",1234567n], ["buy","exact-out",1234567n],
    ["sell","exact-in",1234567n], ["sell","exact-out",1n],
    ["buy","exact-in",30000000000n],
  ] as const;
  for (const [side,mode,amount] of history) {
    const [r,i] = engines.map((e,index) => {
      const q = e.quote(states[index],side,mode,amount);
      states[index] = q.stateAfter;
      return q;
    });
    t.diagnostic(`synthetic=true profile=test ${side} ${mode} ${amount} I−R debit=${i.amountIn-r.amountIn} receipt=${i.amountOut-r.amountOut} backing=${i.stateAfter.actualQuoteReserve-r.stateAfter.actualQuoteReserve}`);
  }
});
