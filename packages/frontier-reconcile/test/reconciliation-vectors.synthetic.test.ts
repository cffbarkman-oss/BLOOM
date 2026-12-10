import assert from "node:assert/strict";
import test from "node:test";
import fc from "fast-check";
import { classify, units } from "../src/model.synthetic.js";
import { asset, evidence, plan, seeds } from "./fixture.synthetic.js";

test("finality, execution coverage, identities and all independent balances precede settlement", () => {
  assert.equal(classify(plan,evidence).outcome,"matched");
  for (const patch of [{ commitment:"confirmed" },{ message:"other" },{ binding:"other" },{ block:"" },{ complete:false },
    { footprint:"unknown" },{ exposure:"unknown" },{ execution:"rolled-back" },{ balances:evidence.balances.slice(1) },
    { movements:evidence.movements.slice(1), balances:[] }] as const)
    assert.notEqual(classify(plan,{ ...evidence, ...patch }).outcome,"matched");
  for (const patch of [{ amount:94n },{ to:"donation" },{ asset:"wrong-denomination" }]) {
    const verdict = classify(plan,{ ...evidence, movements:[{ ...evidence.movements[0], ...patch },evidence.movements[1]] });
    assert.equal(verdict.outcome,"mismatch");
    assert.equal(verdict.differences[0].units, "amount" in patch ? -1n : null);
  }
  assert.throws(() => classify(plan,{ ...evidence, movements:[evidence.movements[0],evidence.movements[0]] }),/duplicate/);
  const balances = evidence.balances.map(b => ({ ...b, closing:b.closing + 1n }));
  assert.equal(classify(plan,{ ...evidence, balances }).outcome,"mismatch");
  const partial = { ...evidence, branch:"partial" as const,preLiquidity:60n,movements:[{ index:"0",from:"payer",to:"vault",asset,amount:60n }],
    balances:[{ account:"payer",asset,opening:120n,closing:60n },{ account:"vault",asset,opening:8n,closing:68n }] };
  assert.equal(classify(plan,partial).outcome,"partial");
  assert.equal(classify({ ...plan,partial:undefined },partial).outcome,"mismatch");
});

test("per-leg signed base units and independent compartment equations over all ten seeds", () => {
  const max = 2n ** 64n - 1n;
  const large = 2n ** 53n;
  assert.equal(classify({ ...plan,full:[{ ...plan.full[0],amount:large }] },{ ...evidence,
    movements:[{ ...evidence.movements[0],amount:large+1n }],balances:[] }).differences[0].units,1n);
  for (const n of [-1n,max+1n]) assert.throws(() => units(n));
  for (const n of [0n,1n,2n**53n-1n,2n**53n,2n**53n+1n,max-1n,max]) assert.equal(units(n),n);
  for (const seed of seeds) fc.assert(fc.property(fc.bigInt({ min:1n,max:max-1n }),fc.integer({ min:-1,max:1 }), (n,delta) => {
    const expected = { ...plan.full[0],amount:n };
    const observed = { ...evidence.movements[0],amount:n+BigInt(delta) };
    const w = { ...evidence,movements:[observed],balances:[
      { account:"payer",asset,opening:max,closing:max-observed.amount },{ account:"vault",asset,opening:0n,closing:observed.amount }] };
    const r = classify({ ...plan,full:[expected],partial:undefined },w);
    assert.equal(r.differences[0].units,BigInt(delta));
    assert.equal(r.outcome,delta === 0 ? "matched" : "mismatch");
  }),{ seed,numRuns:10000 });
});

test("canonical scalar codec, exact rational bounds and original gross capacity properties", async () => {
  const { parseUnits } = await import("../src/scalar.synthetic.js");
  const { compareRatio } = await import("../src/model.synthetic.js");
  const max = 2n ** 64n - 1n;
  for (const bad of ["00","+1","-0","1.0","1e3"," 1","",String(max+1n),9007199254740992]) assert.throws(() => parseUnits(bad));
  assert.equal(compareRatio(4n,6n,2n,3n),0);
  assert.equal(compareRatio(2n,3n,666667n,1000000n),-1);
  assert.throws(() => compareRatio(1n,0n,1n,2n));
  for (const seed of seeds) {
    fc.assert(fc.property(fc.bigInt({ min:0n,max }),n => assert.equal(parseUnits(n.toString()),n)),{ seed,numRuns:10000 });
    fc.assert(fc.property(fc.bigInt({ min:0n,max }),fc.bigInt({ min:1n,max }),fc.bigInt({ min:1n,max }), (a,b,k) => {
      assert.equal(compareRatio(a,b,a*k,b*k),0);
      assert.equal(compareRatio(a,b,a*k+1n,b*k),-1);
    }),{ seed,numRuns:10000 });

  }
});

test("N02 transit, explicit fee and returned reserve conserve gross across every compartment", () => {
  const edges = [
    ["payer","transit",100n],["payer","network",3n],["transit","vault",90n],
    ["transit","service",4n],["transit","restricted",1n],["transit","reserve",5n],["reserve","payer",5n],
  ] as const;
  const full = edges.map(([from,to,amount],i) => ({ index:String(i),from,to,amount,asset }));
  const transfers = (values: [string,string,bigint][]) => values.map(([from,to,amount],i) => ({ index:String(i),from,to,asset,amount }));
  const observed = transfers([["payer","transit",100n],["payer","network",3n],["transit","vault",90n],["transit","service",4n],
    ["transit","restricted",1n],["transit","reserve",5n],["reserve","payer",5n]]);
  const accounts = ["payer","transit","network","vault","service","restricted","reserve"];
  const balances = accounts.map((account,i) => ({ account,asset,opening:i === 0 ? 120n : 0n,closing:[22n,0n,3n,90n,4n,1n,0n][i] }));
  const w = { ...evidence,balances,movements:observed };
  assert.equal(classify({ ...plan,full },w).outcome,"matched");
  assert.equal(classify({ ...plan,full },w).gross?.[0].units,103n);
  const short = structuredClone(w);
  short.movements[2].amount--;
  short.movements[4].amount++;
  short.balances[3].closing--;
  short.balances[5].closing++;
  assert.equal(classify({ ...plan,full },short).outcome,"mismatch");
  assert.deepEqual(classify({ ...plan,full },short).differences.map(d => d.units),[0n,0n,-1n,0n,1n,0n,0n]);
  assert.equal(classify({ ...plan,full },{ ...w,balances:balances.slice(0,-1) }).outcome,"finalized-unreconciled");
  assert.equal(classify({ ...plan,full },{ ...w,balances:[],movements:[] }).outcome,"finalized-unreconciled");
});

test("N03 spendable and withheld units require different compartments", () => {
  for (const [credit,withheld] of [[10n,0n],[9n,1n],[0n,10n]]) {
    const full = [{ ...plan.full[0],amount:credit },{ ...plan.full[1],to:"withheld",amount:withheld }];
    const w = { ...evidence,movements:[{ ...evidence.movements[0],amount:10n-withheld },
      { ...evidence.movements[1],to:"withheld",amount:10n-credit }],balances:[
        { account:"payer",asset,opening:10n,closing:0n },{ account:"vault",asset,opening:0n,closing:credit },
        { account:"withheld",asset,opening:0n,closing:withheld }] };
    assert.equal(classify({ ...plan,full },w).outcome,"matched");
    assert.equal(classify({ ...plan,full },{ ...w,balances:w.balances.slice(0,2) }).outcome,"finalized-unreconciled");
  }
});
