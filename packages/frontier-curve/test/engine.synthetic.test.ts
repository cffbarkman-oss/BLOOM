import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import test from "node:test";
import { fileURLToPath } from "node:url";
import fc from "fast-check";
import { createTestEngine, recalibrate } from "../src/engine.js";
import { ConservativeIntegerPolicy, ExactRationalPolicy } from "../src/policy.js";
import { ceil, compare, floor, multiply, rational } from "../src/rational.js";
import { hypotheticalExit, preferred } from "./fixtures/f1.synthetic.js";

const p = preferred.params;
const policies = [ExactRationalPolicy, ConservativeIntegerPolicy];
const seeds = [0, 1, 42, 314159, 20261203, 2147483647];
const u64Max = (1n << 64n) - 1n;
const samples = process.env.BARK_LONG_PROPERTIES === "1" ? 10000 : 1000;

// Reserves share the given denominator. Clearing it on both sides lets us
// compare products without calling the engine's rational or rounding helpers.
function assertMaximalFloor(inputReserve: bigint, outputReserve: bigint, scale: bigint,
  input: bigint, output: bigint) {
  const product = inputReserve * outputReserve;
  const nextInput = inputReserve + scale * input;
  const nextOutput = outputReserve - scale * output;
  assert.ok(nextInput * nextOutput >= product, "floor decreases reserve product");
  assert.ok(nextInput * (nextOutput - scale) < product, "one more unit preserves reserve product");
}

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
      // The completing buy closes the sale: the state it returns takes no further trade.
      for (const side of ["buy","sell"] as const) for (const mode of ["exact-in","exact-out"] as const)
        assert.throws(() => e.quote(terminal,side,mode,1n),/sale closed/);
      // What a full exit would return is priced on the separately named hypothetical position.
      const position = hypotheticalExit(e,terminal.actualQuoteReserve);
      const sell = e.quote(position,"sell","exact-out",10000n);
      assert.equal(sell.amountOut,10000n);
      assert.ok(e.quote(position,"sell","exact-in",sell.amountIn-1n).amountOut < 10000n);
      assert.throws(() => e.quote(position,"sell","exact-out",position.actualQuoteReserve+1n));
      assert.throws(() => e.quote(position,"buy","exact-in",1n),/sale closed/);
    }
  });

  test(policy.name + " CLAUDE-money-curve-002 a completed sale stays closed on every path to completion", () => {
    for (const crossing of ["exact-out","partial-fill","bounded-exact-in"] as const) {
      const e = createTestEngine(p,policy,crossing);
      const cap = e.budget(e.opening);
      const first = e.quote(e.opening,"buy","exact-in",cap/2n).stateAfter;
      const completions = [
        e.quote(e.opening,"buy","exact-in",cap),
        e.quote(e.opening,"buy","exact-out",p.saleInventory),
        e.quote(first,"buy","exact-in",e.budget(first)),
        e.quote(first,"buy","exact-out",p.saleInventory-first.tokensSold),
        ...crossing === "partial-fill" ? [e.quote(e.opening,"buy","exact-in",cap+1n)] : [],
      ];
      for (const done of completions) {
        const closed = done.stateAfter;
        assert.equal(closed.tokensSold,p.saleInventory);
        assert.equal(e.budget(closed),0n);
        // The backing collected for graduation cannot be withdrawn and the sale cannot reopen.
        // The same position rebuilt from (sold, backing) is the same completed sale, not a way around it.
        const rebuilt = e.snapshot(closed.tokensSold,closed.actualQuoteReserve);
        assert.equal(e.budget(rebuilt),0n);
        for (const amount of [1n,closed.tokensSold,closed.actualQuoteReserve]) {
          for (const side of ["buy","sell"] as const) for (const mode of ["exact-in","exact-out"] as const)
            for (const state of [closed,rebuilt]) assert.throws(() => e.quote(state,side,mode,amount),/sale closed/);
        }
      }
      // Any sold-out rebuild is closed, whatever backing it names; one unit short of sold out it is open.
      const backing = completions[0].stateAfter.actualQuoteReserve;
      for (const amount of [backing,backing+1n,backing*2n]) for (const mode of ["exact-in","exact-out"] as const)
        assert.throws(() => e.quote(e.snapshot(p.saleInventory,amount),"sell",mode,1n),/sale closed/);
      const short = e.snapshot(p.saleInventory-1n,backing);
      assert.equal(e.quote(short,"sell","exact-in",1n).stateAfter.tokensSold,p.saleInventory-2n);
      // A rebuilt position completes and closes like any other.
      assert.throws(() => e.quote(e.quote(short,"buy","exact-out",1n).stateAfter,"sell","exact-in",1n),/sale closed/);
      // Only the separately named analysis entry prices an exit from the sold-out curve, and it takes no buy.
      // It is not one of the engine's own methods.
      assert.deepEqual(Object.keys(e).sort(),["budget","opening","progress","quote","snapshot","spotPrice"]);
      const exit = hypotheticalExit(e,backing);
      assert.deepEqual([exit.tokensSold,exit.actualQuoteReserve],[p.saleInventory,backing]);
      assert.ok(e.quote(exit,"sell","exact-in",p.saleInventory).stateAfter.actualQuoteReserve < backing);
      assert.throws(() => e.quote(exit,"buy","exact-in",1n),/sale closed/);
      // One unit short of completion the sale is still open in both directions.
      const open = e.quote(first,"buy","exact-out",p.saleInventory-first.tokensSold-1n).stateAfter;
      assert.ok(e.quote(open,"sell","exact-in",1n).stateAfter.tokensSold < open.tokensSold);
      const last = e.quote(open,"buy","exact-out",1n).stateAfter;
      assert.throws(() => e.quote(last,"sell","exact-in",1n),/sale closed/);
      // A sell that empties the curve does not close it, and selling back never completes it.
      const reopened = e.quote(first,"sell","exact-in",first.tokensSold).stateAfter;
      assert.equal(reopened.tokensSold,0n);
      assert.ok(e.quote(reopened,"buy","exact-in",1n).amountIn === 1n);
    }
  });

  test(policy.name + " CLAUDE-money-curve-001 fee fractions carry across trades and the charge is unchanged", () => {
    const D = 10000n;
    const rates = [60n,3n,5n,12n];
    const fee = rates.reduce((a,b) => a+b);
    const params = { ...p, feeRates: { serviceBps: 60, creatorBps: 3, restrictedSupportBps: 5, poolBps: 12 } };
    for (const crossing of ["exact-out","partial-fill","bounded-exact-in"] as const) {
      const e = createTestEngine(params,policy,crossing);
      let state = e.opening, basis = 0n, roundUps = 0n, word = 20261207n;
      const paid = [0n,0n,0n,0n];
      for (let i = 0; i < 1000; i++) {
        word = (word * 6364136223846793005n + 1442695040888963407n) & 0xffffffffffffffffn;
        // Mostly dust-sized trades, where a stateless split pays the small rows nothing at all.
        const size = 1n + (word >> 33n) % (i % 7 === 0 ? 100000n : 150n);
        const selling = i % 5 === 4 && state.tokensSold > 0n;
        const q = selling
          ? e.quote(state,"sell","exact-in",1n + (word >> 20n) % state.tokensSold)
          : e.quote(state,"buy","exact-in",size);
        const gross = selling ? q.rawFloor : q.amountIn;
        const parts = [q.fees.service,q.fees.creator,q.fees.restrictedSupport,q.fees.pool];
        // What the trader is charged is the same aggregate ceiling as before, and it is all assigned.
        assert.equal(q.fees.total,(gross*fee + D - 1n)/D);
        assert.equal(parts.reduce((a,b) => a+b),q.fees.total);
        assert.ok(parts.every(v => v >= 0n));
        // The same state always gives the same split: the carry belongs to the state, not the engine.
        assert.deepEqual(e.quote(state,selling ? "sell" : "buy","exact-in",q.amountIn).fees,q.fees);
        parts.forEach((v,k) => paid[k] += v);
        basis += gross; roundUps += q.fees.total*D - gross*fee;
        state = q.stateAfter;
        // After every trade each recipient is within the carry bound of its exact cumulative share.
        rates.forEach((rate,k) => {
          assert.ok(paid[k]*D > rate*basis - 3n*D, "row " + k + " eroded at trade " + i);
          assert.ok(paid[k]*D < rate*basis + roundUps + D, "row " + k + " overpaid at trade " + i);
        });
      }
      assert.ok(basis > 0n && paid.every(v => v > 0n));
      // A stateless split of the same trades would have paid the 3 bps row less than the bound allows.
      assert.ok(paid[1]*D > 3n*basis - 3n*D);
    }
    // With nothing carried the split is the published largest-remainder rule, unchanged.
    const e = createTestEngine(params,policy,"bounded-exact-in");
    const one = e.quote(e.opening,"buy","exact-in",100n);
    assert.deepEqual(one.fees,{ service: 1n, creator: 0n, restrictedSupport: 0n, pool: 0n, total: 1n });
    // Carried forward (in 1/10,000 units): service 6000 - 10000 + the 2000 round-up = -2000, pool 1200.
    // Trade two targets service 4000, pool 2400: service again. Trade three targets 2000 and 3600: pool.
    const two = e.quote(one.stateAfter,"buy","exact-in",100n);
    assert.deepEqual(two.fees,one.fees);
    const three = e.quote(two.stateAfter,"buy","exact-in",100n);
    assert.deepEqual(three.fees,{ service: 0n, creator: 0n, restrictedSupport: 0n, pool: 1n, total: 1n });
    // A rebuilt position carries nothing.
    const rebuilt = e.snapshot(one.stateAfter.tokensSold,one.stateAfter.actualQuoteReserve);
    assert.deepEqual(e.quote(rebuilt,"buy","exact-in",100n).fees,one.fees);
  });

  for (const suite of ["kit","properties"]) {
    test(policy.name + " unchanged v1 " + suite, () => {
      const script = new URL("../../../../scripts/frontier-curve-contract.synthetic.mjs",import.meta.url);
      const child = spawnSync(process.execPath,[fileURLToPath(script), policy.name, suite],{ encoding: "utf8" });
      assert.equal(child.status,0,child.stderr);
    });
  }

  test(policy.name + " seven invariants across admissible synthetic configurations", t => {
    for (const seed of seeds) {
      const coverage = { buyExactIn: 0, buyExactOut: 0, sellExactIn: 0, sellExactOut: 0,
        graduated: 0, crossed: 0, oneUnit: 0, u64Max: 0 };
      fc.assert(fc.property(fc.bigInt({min: 2n,max: 10000n}),
      fc.bigInt({min: 1n,max: 10000n}),fc.bigInt({min: 0n,max: 0xffffffffn}),
      fc.constantFrom("interior", "finish", "one-unit", "cross", "wide"), (b,target,selector,scenario) => {
        // With sale=2B the opening reserves are integral under both policies
        // and a zero-fee terminal buy consumes exactly the quote target.
        const wide = scenario === "wide";
        const r = wide ? u64Max : target;
        const sale = wide ? 2n*b : 3n*b + 1n;
        const params = { ...p, saleInventory: sale, netPoolTokens: b, grossPoolTokens: b, maxSupply: sale+b,
          netQuoteTarget: r, openingPrice: rational(r*b,sale*sale), terminalPrice: rational(r,b),
          feeRates: wide ? p.feeRates : { serviceBps: 60, creatorBps: 3, restrictedSupportBps: 5, poolBps: 12 } };
        const e = createTestEngine(params,policy,"bounded-exact-in");
        const opening = e.opening;
        const cap = e.budget(opening);
        const request = scenario === "interior" ? 1n + selector % cap : scenario === "one-unit" ? 1n : cap;
        if (scenario === "cross") {
          const partial = createTestEngine(params, policy, "partial-fill");
          const crossing = partial.quote(partial.opening, "buy", "exact-in", u64Max);
          assert.equal(crossing.request.amount, u64Max);
          assert.equal(crossing.amountIn, cap);
          assert.equal(crossing.unusedInput, u64Max - cap);
          assert.equal(crossing.amountOut, sale);
          assert.equal(crossing.stateAfter.tokensSold, sale);
          assert.equal(partial.budget(crossing.stateAfter), 0n);
          assert.ok(crossing.unusedInput > 0n);
          coverage.crossed++;
        }
        const buy = e.quote(opening,"buy","exact-in",request);
        assert.equal(buy.amountIn, request);
        assert.ok(buy.amountOut <= floor(buy.exactAmountOut));
        const after = buy.stateAfter;
        if (buy.amountOut > 0n) coverage.buyExactIn++;
        if (buy.request.amount === 1n) coverage.oneUnit++;
        if (wide) {
          assert.equal(buy.amountIn, u64Max);
          assert.equal(after.actualQuoteReserve, u64Max);
          assert.equal(after.tokensSold, sale);
          coverage.u64Max++;
        }
        if (after.tokensSold === sale && e.budget(after) === 0n) coverage.graduated++;
        // Design closed forms, using only configuration and requested gross.
        const gap = sale - b;
        const integer = policy === ConservativeIntegerPolicy;
        const x = integer ? sale * sale / gap : sale * sale;
        const y = integer ? (r * b + gap - 1n) / gap : r * b;
        const scale = integer ? 1n : gap;
        const retainedBps = wide ? 10000n : 9920n;
        const net = request * retainedBps / 10000n;
        const raw = x * net / (y + scale * net);
        assertMaximalFloor(y, x, scale, net, buy.rawFloor);
        assert.equal(buy.rawFloor, raw);
        assert.equal(buy.amountOut, raw < sale ? raw : sale);
        assert.ok(compare(e.spotPrice(after),e.spotPrice(opening)) >= 0);
        assert.ok(compare(multiply(after.x,after.y),multiply(opening.x,opening.y)) >= 0);
        assert.equal(after.tokensSold,buy.amountOut);
        assert.ok(after.tokensSold <= sale);
        if (buy.amountOut > 0n) {
          const exact = e.quote(opening,"buy","exact-out",buy.amountOut);
          assert.equal(exact.amountOut,buy.amountOut);
          coverage.buyExactOut++;
          assert.ok(exact.amountIn <= buy.amountIn);
          if (exact.amountIn > 1n)
            assert.ok(e.quote(opening,"buy","exact-in",exact.amountIn-1n).amountOut < exact.amountOut);
        }
        const fees = buy.fees;
        assert.equal(fees.total,fees.service + fees.creator + fees.restrictedSupport + fees.pool);
        assert.equal(after.actualQuoteReserve+fees.total,buy.amountIn);
        if (buy.amountOut > 0n) {
          // A completing buy closes the sale, rebuilt or not; the reverse trade is then the named hypothetical.
          const closed = after.tokensSold === sale;
          if (closed) for (const state of [after,e.snapshot(after.tokensSold,after.actualQuoteReserve)])
            assert.throws(() => e.quote(state,"sell","exact-in",buy.amountOut),/sale closed/);
          const exit = closed ? hypotheticalExit(e,after.actualQuoteReserve) : after;
          const sell = e.quote(exit,"sell","exact-in",buy.amountOut);
          const gross = (y + scale * net) * buy.amountOut / x;
          assertMaximalFloor(x - scale * buy.amountOut, y + scale * net, scale, buy.amountOut, sell.rawFloor);
          assert.equal(sell.rawFloor, gross);
          assert.equal(sell.amountOut, gross * retainedBps / 10000n);
          if (sell.amountOut > 0n) coverage.sellExactIn++;
          assert.ok(sell.amountOut <= buy.amountIn);
          if (sell.amountOut > 0n) {
            const exact = e.quote(exit,"sell","exact-out",sell.amountOut);
            assert.equal(exact.amountOut,sell.amountOut);
            coverage.sellExactOut++;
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
      }), { seed, numRuns: samples, examples: [
        [3n, 4n, 0n, "wide"], [3n, 4n, 0n, "finish"], [3n, 4n, 0n, "one-unit"], [3n, 4n, 0n, "cross"],
      ] });
      for (const [bucket, count] of Object.entries(coverage))
        assert.ok(count > 0, policy.name + " missing " + bucket + " at seed " + seed);
      t.diagnostic("synthetic=true profile=test seed=" + seed + " " + JSON.stringify(coverage));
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
