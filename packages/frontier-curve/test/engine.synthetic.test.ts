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
    // The fixed examples alone reach every bucket, so they are counted apart: each per-seed floor
    // below holds only if the generator itself still reaches the bucket (rev12-w-014, R3-G2-002).
    const examples: [bigint, bigint, bigint, "interior" | "finish" | "one-unit" | "cross" | "wide"][] = [
      [3n, 4n, 0n, "wide"], [3n, 4n, 0n, "finish"], [3n, 4n, 0n, "one-unit"], [3n, 4n, 0n, "cross"],
    ];
    const buckets = () => ({ buyExactIn: 0, buyExactOut: 0, sellExactIn: 0, sellExactOut: 0,
      graduated: 0, crossed: 0, oneUnit: 0, u64Max: 0 });
    for (const seed of seeds) {
      const coverage = buckets(), fixed = buckets();
      let run = 0, fixedRuns = 0;
      fc.assert(fc.property(fc.bigInt({min: 2n,max: 10000n}),
      fc.bigInt({min: 1n,max: 10000n}),fc.bigInt({min: 0n,max: 0xffffffffn}),
      fc.constantFrom("interior", "finish", "one-unit", "cross", "wide"), (b,target,selector,scenario) => {
        // fast-check runs the examples first and in order; only those runs count into `fixed`.
        // A generated case that repeats an example later is still a generated case.
        const args = [b, target, selector, scenario];
        const example = run < examples.length && examples[run].every((v, i) => v === args[i]);
        run++;
        if (example) fixedRuns++;
        const counts = example ? fixed : coverage;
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
          counts.crossed++;
        }
        const buy = e.quote(opening,"buy","exact-in",request);
        assert.equal(buy.amountIn, request);
        assert.ok(buy.amountOut <= floor(buy.exactAmountOut));
        const after = buy.stateAfter;
        if (buy.amountOut > 0n) counts.buyExactIn++;
        if (buy.request.amount === 1n) counts.oneUnit++;
        if (wide) {
          assert.equal(buy.amountIn, u64Max);
          assert.equal(after.actualQuoteReserve, u64Max);
          assert.equal(after.tokensSold, sale);
          counts.u64Max++;
        }
        if (after.tokensSold === sale && e.budget(after) === 0n) counts.graduated++;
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
          counts.buyExactOut++;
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
          if (sell.amountOut > 0n) counts.sellExactIn++;
          assert.ok(sell.amountOut <= buy.amountIn);
          if (sell.amountOut > 0n) {
            const exact = e.quote(exit,"sell","exact-out",sell.amountOut);
            assert.equal(exact.amountOut,sell.amountOut);
            counts.sellExactOut++;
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
      }), { seed, numRuns: samples, examples });
      // If the examples ever stopped running first, they would count as generated cases again.
      assert.equal(fixedRuns, examples.length, policy.name + " fixed examples did not run first at seed " + seed);
      for (const [bucket, count] of Object.entries(coverage))
        assert.ok(count > 0, policy.name + " missing " + bucket + " at seed " + seed);
      t.diagnostic("synthetic=true profile=test seed=" + seed + " " + JSON.stringify(coverage)
        + " examples=" + JSON.stringify(fixed));
    }
  });
}

test("synthetic per-trade differential across a shared request history", async t => {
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

  // test-curve-01: a test-side executable reducer over generated 1-64 step mixed histories.
  // The engine quote is pure and provisional; this reducer decides what is realized. It predicts
  // every outcome from closed forms it derives itself (no engine rounding helpers), realizes only
  // accepted trades with a positive receipt, and after every prefix checks the engine's state
  // against its own per-asset books. Synthetic, test profile, offline; not a qualification artefact.
  await t.test("test-curve-01 executable 1-64 step mixed histories conserve backing and fees", st => {
    const D = 10000n;
    const up = (a: bigint, b: bigint) => (a + b - 1n) / b; // a >= 0, b > 0
    const zeroFee = { serviceBps: 0, creatorBps: 0, restrictedSupportBps: 0, poolBps: 0 };
    // 0% is the default fee configuration (owner F1 B), so it is drawn twice as often as each rate sheet.
    // The other sheets are the synthetic rates the suites above already use; no rate is new here.
    const sheets = [zeroFee, zeroFee, { serviceBps: 60, creatorBps: 3, restrictedSupportBps: 5, poolBps: 12 },
      { serviceBps: 5, creatorBps: 5, restrictedSupportBps: 0, poolBps: 0 },
      { serviceBps: 1000, creatorBps: 0, restrictedSupportBps: 0, poolBps: 0 }];
    const kinds = [["buy","exact-in"],["buy","exact-out"],["sell","exact-in"],["sell","exact-out"]] as const;
    const crossings = ["exact-out","partial-fill","bounded-exact-in"] as const;
    const sizes = ["unit","small","within","limit","over","zero","negative","number"] as const;
    // Requests at or past the limit close the sale or are refused, so they are drawn less often to
    // let histories run deep before the completion latch; invalid amounts stay in every history.
    const size = fc.oneof({ arbitrary: fc.constantFrom("limit","over"), weight: 1 },
      { arbitrary: fc.constantFrom("unit","small","small","within","within","within","within"), weight: 8 },
      { arbitrary: fc.constantFrom("zero","negative","number"), weight: 1 });
    const step = fc.record({ kind: fc.integer({ min: 0, max: 3 }), size,
      selector: fc.bigInt({ min: 0n, max: u64Max }), quoteOnly: fc.integer({ min: 0, max: 5 }).map(v => v === 0) });
    const config = fc.record({ coarse: fc.boolean(), b: fc.bigInt({ min: 2n, max: 60n }),
      target: fc.bigInt({ min: 1n, max: 200n }), sheet: fc.integer({ min: 0, max: sheets.length - 1 }),
      crossing: fc.constantFrom(...crossings) });
    type Step = { kind: number; size: typeof sizes[number]; selector: bigint; quoteOnly: boolean };
    type Config = { coarse: boolean; b: bigint; target: bigint; sheet: number; crossing: typeof crossings[number] };
    for (const policy of policies) {
      const integer = policy === ConservativeIntegerPolicy;
      const seen = { shortest: 64, longest: 0, accepted: 0, zeroFeeAccepted: 0, feeAccepted: 0, capped: 0,
        quoteOnly: 0, buyDust: 0, sellDust: 0, feeOnlyDust: 0, closed: 0, blocked: {} as Record<string, number> };
      const history = (c: Config, steps: Step[]) => {
        const b = c.coarse ? c.b : p.netPoolTokens;
        const S = c.coarse ? 3n*c.b + 1n : p.saleInventory;
        const r = c.coarse ? c.target : p.netQuoteTarget;
        const feeRates = sheets[c.sheet];
        const params = c.coarse ? { ...p, saleInventory: S, netPoolTokens: b, grossPoolTokens: b, maxSupply: S+b,
          netQuoteTarget: r, openingPrice: rational(r*b,S*S), terminalPrice: rational(r,b), feeRates } : { ...p, feeRates };
        const rates = [feeRates.serviceBps,feeRates.creatorBps,feeRates.restrictedSupportBps,feeRates.poolBps].map(BigInt);
        const aggregate = rates.reduce((a,v) => a+v);
        const fee = (gross: bigint) => up(gross*aggregate, D);
        const grossFor = (net: bigint) => up(net*D, D - aggregate);
        // The documented split, modelled here so every recipient's amount is pinned, not just the sum:
        // each recipient's target is its carry plus its exact share (ten-thousandths of a unit); whole
        // units of a non-negative target are allocated, units left over go one each to the largest
        // positive remainders (earlier recipient on a tie), over-allocated units come back from the
        // least-owed holder of a unit, and the round-up above the exact shares is credited to the
        // recipient furthest ahead (earliest on a tie). The carry it returns is what the next trade owes.
        const split = (gross: bigint, carry: readonly bigint[]) => {
          const exact = rates.map(rate => gross*rate);
          const total = fee(gross);
          const target = exact.map((v,i) => carry[i] + v);
          const units = target.map(v => v > 0n ? v / D : 0n);
          const owed = target.map((v,i) => v - units[i]*D);
          let left = total - units.reduce((a,v) => a+v);
          const order = [0,1,2,3].filter(i => owed[i] > 0n)
            .sort((a,b) => owed[a] === owed[b] ? a - b : owed[b] > owed[a] ? 1 : -1);
          for (; left > 0n; left--) {
            const i = order.shift();
            assert.ok(i !== undefined, "fee unit without a remainder");
            units[i] += 1n; owed[i] -= D;
          }
          for (; left < 0n; left++) {
            let i = -1;
            for (let j = 0; j < 4; j++) if (units[j] > 0n && (i < 0 || owed[j] <= owed[i])) i = j;
            assert.ok(i >= 0, "fee unit to take back without a holder");
            units[i] -= 1n; owed[i] += D;
          }
          let ahead = 0;
          for (let i = 1; i < 4; i++) if (owed[i] < owed[ahead]) ahead = i;
          owed[ahead] += total*D - exact.reduce((a,v) => a+v);
          return { units, carry: owed };
        };
        // Opening reserves from the design closed form: x = X/k - sold, y = Y/k + backing.
        const k = integer ? 1n : S - b;
        const X = integer ? S*S/(S-b) : S*S;
        const Y = integer ? up(r*b, S-b) : r*b;
        const cap = (sold: bigint, backing: bigint) => {
          const left = S - sold;
          return left === 0n ? 0n : grossFor(up((Y + k*backing)*left, X - k*sold - k*left));
        };
        type Outcome = { error: RegExp } | { amountIn: bigint; amountOut: bigint; fee: bigint; unused: bigint;
          sold: bigint; backing: bigint };
        const predict = (sold: bigint, backing: bigint, closed: boolean, side: "buy" | "sell",
          mode: "exact-in" | "exact-out", amount: bigint): Outcome => {
          if (typeof amount !== "bigint" || amount <= 0n) return { error: /invalid request/ };
          if (closed) return { error: /sale closed/ };
          const x = X - k*sold, y = Y + k*backing, left = S - sold;
          if (side === "buy") {
            let gross = amount;
            if (mode === "exact-out") {
              if (amount > left) return { error: /output exceeds inventory/ };
              gross = grossFor(up(y*amount, x - k*amount));
            } else if (amount > cap(sold,backing)) {
              if (c.crossing === "exact-out") return { error: /requires exact-out finishing request/ };
              if (c.crossing === "bounded-exact-in") return { error: /above remaining budget/ };
              gross = cap(sold,backing);
            }
            const principal = gross - fee(gross);
            const raw = x*principal / (y + k*principal);
            const out = mode === "exact-out" ? amount : raw < left ? raw : left;
            return { amountIn: gross, amountOut: out, fee: fee(gross), unused: mode === "exact-in" ? amount - gross : 0n,
              sold: sold + out, backing: backing + principal };
          }
          let tokens = amount, gross: bigint;
          if (mode === "exact-out") {
            gross = grossFor(amount);
            if (gross > backing) return { error: /insufficient backing/ };
            tokens = up(x*gross, y - k*gross);
          } else gross = y*amount / (x + k*amount);
          if (tokens > sold || gross > backing) return { error: /oversell/ };
          return { amountIn: tokens, amountOut: gross - fee(gross), fee: fee(gross), unused: 0n,
            sold: sold - tokens, backing: backing - gross };
        };
        const e = createTestEngine(params,policy,c.crossing);
        // Realized books: the engine position plus each asset's holders, updated only by accepted trades.
        let state = e.opening, sold = 0n, backing = 0n, closed = false;
        let paid = 0n, received = 0n, tokens = 0n, inventory = S, basis = 0n, roundUps = 0n, product = X*Y;
        const earned = [0n,0n,0n,0n];
        let carry: readonly bigint[] = [0n,0n,0n,0n];
        const realized: { side: "buy" | "sell"; mode: "exact-in" | "exact-out"; amount: bigint;
          quote: ReturnType<typeof e.quote> }[] = [];
        const sameReserves = (s: typeof state) => {
          assert.equal(s.x.numerator*k, (X - k*s.tokensSold)*s.x.denominator);
          assert.equal(s.y.numerator*k, (Y + k*s.actualQuoteReserve)*s.y.denominator);
        };
        sameReserves(state);
        for (const { kind, size, selector, quoteOnly } of steps) {
          const [side,mode] = kinds[kind];
          // Threshold on every prefix: the engine's remaining budget is the closed-form minimal gross.
          assert.equal(e.budget(state), cap(sold,backing));
          const limit = side === "buy" ? (mode === "exact-in" ? cap(sold,backing) : S - sold)
            : mode === "exact-in" ? sold : backing - fee(backing);
          const amount = size === "unit" ? 1n : size === "small" ? 1n + selector % 7n
            : size === "within" ? 1n + selector % (limit > 0n ? limit : 1n) : size === "limit" ? limit
            : size === "over" ? limit + 1n : size === "zero" ? 0n : size === "negative" ? -1n - selector % 3n
            : 1 as unknown as bigint;
          const expected = predict(sold,backing,closed,side,mode,amount);
          if ("error" in expected) {
            // Blocked: the engine refuses for the independently predicted reason, and again on retry.
            for (let attempt = 0; attempt < 2; attempt++) assert.throws(() => e.quote(state,side,mode,amount),expected.error);
            seen.blocked[expected.error.source] = (seen.blocked[expected.error.source] ?? 0) + 1;
            continue;
          }
          const q = e.quote(state,side,mode,amount);
          assert.deepEqual(q.request, { side, mode, amount });
          assert.deepEqual([q.amountIn, q.amountOut, q.fees.total, q.unusedInput],
            [expected.amountIn, expected.amountOut, expected.fee, expected.unused]);
          assert.deepEqual([q.stateAfter.tokensSold, q.stateAfter.actualQuoteReserve], [expected.sold, expected.backing]);
          if (side === "buy" && mode === "exact-in") assert.equal(q.amountIn + q.unusedInput, amount);
          const parts = [q.fees.service, q.fees.creator, q.fees.restrictedSupport, q.fees.pool];
          assert.equal(parts.reduce((a,v) => a+v), q.fees.total);
          parts.forEach((v,i) => assert.ok(rates[i] === 0n ? v === 0n : v >= 0n, "fee component " + i));
          // Each recipient's amount is the modelled split from the realized carry only.
          const modelled = split(side === "buy" ? q.amountIn : q.amountOut + q.fees.total, carry);
          assert.deepEqual(parts, modelled.units);
          assert.equal(q.dust, q.amountOut === 0n);
          // A repeated quote from the same realized state is identical: the quote itself realizes nothing.
          assert.deepEqual(e.quote(state,side,mode,amount), q);
          if (q.dust) {
            // Zero receipt is not executable: the reducer leaves the realized position and books as
            // they are. The pure quote still returns a moved hypothetical successor (tokens or
            // principal shifted, fees charged), so non-persistence is the caller's duty.
            // characterization, not qualification: research-01-curve-dust
            assert.notEqual(q.stateAfter, state);
            assert.ok(q.amountIn > 0n && (q.stateAfter.tokensSold !== sold || q.stateAfter.actualQuoteReserve !== backing
              || q.fees.total > 0n));
            if (side === "buy") seen.buyDust++; else seen.sellDust++;
            if (q.fees.total > 0n) seen.feeOnlyDust++;
            continue;
          }
          if (quoteOnly) { seen.quoteOnly++; continue; }
          // Accepted: realize it and close every asset's books.
          realized.push({ side, mode, amount, quote: q });
          const gross = side === "buy" ? q.amountIn : q.amountOut + q.fees.total;
          if (side === "buy") { paid += q.amountIn; tokens += q.amountOut; inventory -= q.amountOut; }
          else { received += q.amountOut; tokens -= q.amountIn; inventory += q.amountIn; }
          parts.forEach((v,i) => earned[i] += v);
          carry = modelled.carry;
          basis += gross; roundUps += q.fees.total*D - gross*aggregate;
          if (q.unusedInput > 0n) seen.capped++;
          seen.accepted++;
          if (aggregate === 0n) seen.zeroFeeAccepted++; else seen.feeAccepted++;
          state = q.stateAfter; sold = expected.sold; backing = expected.backing;
          closed = side === "buy" && sold === S;
          // Quote asset: everything the trader paid less what it received is backing or a fee component.
          assert.equal(paid - received, state.actualQuoteReserve + earned.reduce((a,v) => a+v));
          // Token asset: the wallet is the engine's sold count, and the books' unsold inventory is what the
          // engine's token reserve still holds of the allocation (k·x = X − k·sold, so k·inventory = k·S − X + k·x).
          assert.equal(tokens, state.tokensSold);
          assert.equal((k*inventory + X - k*S)*state.x.denominator, k*state.x.numerator);
          sameReserves(state);
          const next = (X - k*sold)*(Y + k*backing);
          assert.ok(next >= product, "reserve product decreased");
          product = next;
          // Each fee recipient stays within the carry bound of its exact share; a zero-rate one gets nothing.
          rates.forEach((rate,i) => {
            if (rate === 0n) assert.equal(earned[i], 0n);
            assert.ok(earned[i]*D > rate*basis - 3n*D, "component " + i + " eroded");
            assert.ok(earned[i]*D < rate*basis + roundUps + D, "component " + i + " overpaid");
          });
          if (aggregate === 0n) assert.equal(paid - received, state.actualQuoteReserve);
        }
        if (closed) seen.closed++;
        seen.shortest = Math.min(seen.shortest, steps.length);
        seen.longest = Math.max(seen.longest, steps.length);
        // Replaying only the realized trades from a fresh engine gives the same quotes, fee split and
        // position: blocked, dust and quote-only calls left nothing behind, including the fee carry.
        const replay = createTestEngine(params,policy,c.crossing);
        let again = replay.opening;
        for (const { side, mode, amount, quote } of realized) {
          const q = replay.quote(again,side,mode,amount);
          assert.deepEqual(q, quote);
          again = q.stateAfter;
        }
        assert.deepEqual([again.tokensSold, again.actualQuoteReserve, again.x, again.y],
          [sold, backing, state.x, state.y]);
      };
      const longest: Step[] = Array.from({ length: 64 }, (_, i) => ({ kind: i % 4,
        size: sizes[i % sizes.length], selector: BigInt(i)*7919n, quoteOnly: i % 9 === 8 }));
      for (const seed of seeds) {
        fc.assert(fc.property(config, fc.array(step, { minLength: 1, maxLength: 64, size: "max" }), history),
          { seed, numRuns: samples / 10, examples: [
            [{ coarse: true, b: 3n, target: 4n, sheet: 2, crossing: "partial-fill" }, longest],
            [{ coarse: false, b: 2n, target: 1n, sheet: 0, crossing: "exact-out" }, longest.slice(0, 1)],
          ] });
      }
      // Scripted small fee-bearing history, pinned by literals rather than by the model above: 64 buys
      // of gross 7-11 on the 60/3/5/12 sheet each charge one unit (exact shares 3.44/0.17/0.29/0.69
      // over the run), and the carry spreads the 64 units as 46/3/4/11. Crediting every round-up to
      // one recipient instead gives 62/0/1/1.
      {
        const e = createTestEngine({ ...p, feeRates: { serviceBps: 60, creatorBps: 3, restrictedSupportBps: 5, poolBps: 12 } },
          policy, "partial-fill");
        let state = e.opening;
        const books = [0n,0n,0n,0n,0n];
        for (let i = 0n; i < 64n; i++) {
          const q = e.quote(state,"buy","exact-in",7n + i % 5n);
          assert.equal(q.amountIn, 7n + i % 5n);
          [q.fees.service, q.fees.creator, q.fees.restrictedSupport, q.fees.pool, q.fees.total].forEach((v,j) => books[j] += v);
          state = q.stateAfter;
        }
        assert.deepEqual(books, [46n,3n,4n,11n,64n]);
      }
      st.diagnostic("synthetic=true profile=test " + policy.name + " " + JSON.stringify(seen));
      assert.equal(seen.shortest, 1);
      assert.equal(seen.longest, 64);
      for (const [name, count] of Object.entries(seen)) if (typeof count === "number")
        assert.ok(count > 0, policy.name + " mixed histories missing " + name);
      for (const reason of ["invalid request","sale closed","output exceeds inventory","requires exact-out finishing request",
        "above remaining budget","insufficient backing","oversell"])
        assert.ok((seen.blocked[reason] ?? 0) > 0, policy.name + " mixed histories never blocked: " + reason);
    }
  });
});
